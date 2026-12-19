import type { ClientMessage, IceCandidate, ReportReason, ServerMessage } from '../../shared/protocol.ts';
import { SERVER_URL } from './config.ts';
import { clearPass, deviceId, savePass } from './identity.ts';

// Replaced by the server's list (with TURN) once the bot check passes.
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
const CAMERA_CONSTRAINTS = { width: 640, height: 480 };

export type Status = 'idle' | 'starting' | 'waiting' | 'chatting' | 'partner_left' | 'disconnected' | 'banned';

export interface BanInfo {
  until: number | null;
  underReview: boolean;
}

export interface ChatLine {
  id: number;
  from: 'me' | 'stranger' | 'system';
  text: string;
}

export interface SessionState {
  status: Status;
  matchNumber: number;
  lines: ChatLine[];
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  microphoneOn: boolean;
  cameraOn: boolean;
  cameraStarting: boolean;
  peerCameraOn: boolean;
  textOnly: boolean;
  peerTextOnly: boolean;
  videoFailed: boolean;
  reconnectOffer: Extract<ServerMessage, { type: 'reconnect_offer' }>['offer'];
  ban: BanInfo | null;
  notice: string | null;
}

const initialState: SessionState = {
  status: 'idle',
  matchNumber: 0,
  lines: [],
  localStream: null,
  remoteStream: null,
  microphoneOn: false,
  cameraOn: false,
  cameraStarting: false,
  peerCameraOn: true,
  textOnly: false,
  peerTextOnly: false,
  videoFailed: false,
  reconnectOffer: null,
  ban: null,
  notice: null,
};

function wsUrl(): string {
  return `${SERVER_URL.replace(/^http/, 'ws')}/ws`;
}

export class GistSession {
  private state: SessionState = initialState;
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private cameraSender: RTCRtpSender | null = null;
  private iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  private pendingCandidates: IceCandidate[] = [];
  private lineId = 0;
  private pendingStart: AbortController | null = null;
  // Handle server messages in order so ICE never races ahead of its offer.
  private queue: Promise<void> = Promise.resolve();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): SessionState => this.state;

  private set(patch: Partial<SessionState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private addLine(from: ChatLine['from'], text: string): void {
    this.set({ lines: [...this.state.lines, { id: ++this.lineId, from, text }] });
  }

  private send(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  async start(proof: { turnstileToken: string } | { pass: string }): Promise<void> {
    if (this.state.status !== 'idle') return;
    const start = new AbortController();
    this.pendingStart = start;
    this.set({ ...initialState, status: 'starting' });

    let localStream: MediaStream | null = null;
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        video: CAMERA_CONSTRAINTS,
        audio: true,
      });
    } catch {
      // Continue in text-only mode when the browser cannot provide media.
    }
    if (start.signal.aborted) {
      localStream?.getTracks().forEach((track) => track.stop());
      return;
    }
    this.pendingStart = null;
    if (!localStream) this.addLine('system', 'Camera or microphone not available. You are in text-only mode.');
    this.set({ localStream, textOnly: localStream === null });
    this.syncLocalMedia();
    if (localStream) for (const track of localStream.getTracks()) this.watchLocalTrack(localStream, track);

    const ws = new WebSocket(wsUrl());
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.send({
        type: 'join',
        textOnly: this.state.textOnly,
        deviceId: deviceId(),
        turnstileToken: 'turnstileToken' in proof ? proof.turnstileToken : '',
        ...('pass' in proof ? { pass: proof.pass } : {}),
      });
    };
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data as string) as ServerMessage;
      this.queue = this.queue.then(() => {
        if (this.ws === ws) return this.handle(msg);
      }).catch((err) => console.error(err));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.closePeer();
      this.state.localStream?.getTracks().forEach((t) => t.stop());
      this.set({
        status: 'disconnected', localStream: null, reconnectOffer: null,
        microphoneOn: false, cameraOn: false, cameraStarting: false, peerCameraOn: true,
      });
      this.addLine('system', 'Lost connection to the server.');
    };
  }

  private syncLocalMedia(): void {
    const tracks = this.state.localStream?.getTracks() ?? [];
    const cameraOn = tracks.some((track) => track.kind === 'video' && track.readyState === 'live' && track.enabled);
    const cameraChanged = this.state.cameraOn !== cameraOn;
    this.set({
      microphoneOn: tracks.some((track) => track.kind === 'audio' && track.readyState === 'live' && track.enabled),
      cameraOn,
    });
    if (cameraChanged && this.state.status === 'chatting') this.send({ type: 'camera_state', enabled: cameraOn });
  }

  private watchLocalTrack(stream: MediaStream, track: MediaStreamTrack): void {
    track.addEventListener('ended', () => {
      if (this.state.localStream !== stream) return;
      stream.removeTrack(track);
      this.syncLocalMedia();
    });
  }

  toggleMicrophone(): void {
    const tracks = this.state.localStream?.getAudioTracks().filter((track) => track.readyState === 'live') ?? [];
    const enabled = !tracks.some((track) => track.enabled);
    for (const track of tracks) track.enabled = enabled;
    this.syncLocalMedia();
  }

  async toggleCamera(): Promise<void> {
    const local = this.state.localStream;
    if (!local || this.state.cameraStarting) return;

    if (this.state.cameraOn) {
      for (const track of local.getVideoTracks()) {
        track.stop();
        local.removeTrack(track);
      }
      this.syncLocalMedia();
      return;
    }

    this.set({ cameraStarting: true });
    let track: MediaStreamTrack | undefined;
    try {
      const captured = await navigator.mediaDevices.getUserMedia({ video: CAMERA_CONSTRAINTS, audio: false });
      track = captured.getVideoTracks()[0];
      if (this.state.localStream !== local || !track) {
        captured.getTracks().forEach((item) => item.stop());
        if (this.state.localStream === local) this.set({ notice: 'Camera unavailable. Please try again.' });
        return;
      }
      for (const item of captured.getTracks()) if (item !== track) item.stop();
      // A new match may start while replacing the sender. Keep the new track in
      // the local stream so the next peer can attach it, muted until setup succeeds.
      track.enabled = false;
      local.addTrack(track);
      this.watchLocalTrack(local, track);
      const sender = this.cameraSender;
      if (sender) {
        try {
          await sender.replaceTrack(track);
        } catch (err) {
          if (this.cameraSender === sender) throw err;
        }
      }
      if (this.state.localStream !== local) {
        track.stop();
        local.removeTrack(track);
        return;
      }
      if (track.readyState !== 'live') throw new Error('Camera ended while starting.');
      track.enabled = true;
      this.syncLocalMedia();
    } catch {
      if (track) {
        track.stop();
        local.removeTrack(track);
      }
      if (this.state.localStream === local) {
        this.syncLocalMedia();
        this.set({ notice: 'Couldn’t turn on the camera. Check camera access and try again.' });
      }
    } finally {
      if (this.state.localStream === local) this.set({ cameraStarting: false });
    }
  }

  next(): void {
    this.closePeer();
    this.set({ status: 'waiting', lines: [], notice: null, reconnectOffer: null });
    this.send({ type: 'next' });
  }

  respondToReconnect(accept: boolean): void {
    const offer = this.state.reconnectOffer;
    if (!offer || this.state.status !== 'waiting') return;
    this.send({ type: 'reconnect', offerId: offer.id, accept });
  }

  report(reason: ReportReason): void {
    this.closePeer();
    this.set({ status: 'waiting', lines: [], notice: null });
    this.send({ type: 'report', reason });
  }

  stop(notice: string | null = null): void {
    this.send({ type: 'stop' });
    this.release();
    this.set({ ...initialState, notice });
  }

  private release(): void {
    this.pendingStart?.abort();
    this.pendingStart = null;
    this.closePeer();
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.state.localStream?.getTracks().forEach((t) => t.stop());
  }

  sendText(text: string): void {
    const trimmed = text.trim();
    if (!trimmed || this.state.status !== 'chatting') return;
    if (this.state.notice) this.set({ notice: null });
    this.send({ type: 'message', text: trimmed });
    this.addLine('me', trimmed);
  }

  private async handle(msg: ServerMessage): Promise<void> {
    switch (msg.type) {
      case 'ice_servers':
        this.iceServers = msg.iceServers;
        break;
      case 'pass':
        savePass(msg.pass, msg.expiresAt);
        break;
      case 'waiting':
        this.set({ status: 'waiting', reconnectOffer: null });
        break;
      case 'reconnect_offer':
        if (this.state.status === 'waiting') this.set({ reconnectOffer: msg.offer });
        break;
      case 'matched':
        this.closePeer();
        this.set({
          status: 'chatting',
          reconnectOffer: null,
          matchNumber: this.state.matchNumber + 1,
          peerTextOnly: msg.peerTextOnly,
          peerCameraOn: !msg.peerTextOnly,
          lines: [],
          notice: null,
        });
        this.send({ type: 'camera_state', enabled: this.state.cameraOn });
        await this.createPeer(msg.initiator);
        break;
      case 'camera_state':
        if (this.state.status === 'chatting') this.set({ peerCameraOn: msg.enabled });
        break;
      // Next can close the connection between these steps; stop quietly if it does.
      case 'offer': {
        const pc = this.pc;
        if (!pc) return;
        await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        if (this.pc !== pc) return;
        // An answer must use the offer's video section. A transceiver created
        // with addTransceiver before the offer can remain unassociated.
        const local = this.state.localStream;
        if (local && !this.cameraSender) {
          const video = pc.getTransceivers().find((t) => t.mid !== null && t.receiver.track.kind === 'video');
          if (video) {
            video.direction = 'sendrecv';
            video.sender.setStreams(local);
            this.cameraSender = video.sender;
            // The camera may have started while the offer was in flight.
            const track = local.getVideoTracks().find((t) => t.readyState === 'live');
            if (track) await video.sender.replaceTrack(track);
            if (this.pc !== pc) return;
          }
        }
        await this.flushCandidates();
        const answer = await pc.createAnswer();
        if (this.pc !== pc) return;
        await pc.setLocalDescription(answer);
        if (this.pc !== pc) return;
        this.send({ type: 'answer', sdp: answer.sdp ?? '' });
        break;
      }
      case 'answer': {
        const pc = this.pc;
        if (!pc) return;
        await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        if (this.pc === pc) await this.flushCandidates();
        break;
      }
      case 'ice':
        if (!this.pc) return;
        if (this.pc.remoteDescription) await this.pc.addIceCandidate(msg.candidate);
        else this.pendingCandidates.push(msg.candidate);
        break;
      case 'message':
        this.addLine('stranger', msg.text);
        break;
      case 'partner_left':
        if (this.state.status !== 'chatting') return;
        this.closePeer();
        this.set({ status: 'partner_left' });
        this.addLine('system', 'Stranger has left.');
        break;
      case 'banned':
        this.release();
        this.set({ ...initialState, status: 'banned', ban: { until: msg.until, underReview: msg.underReview } });
        break;
      case 'report_received':
        this.set({ notice: 'Thanks. Your report was sent and the chat has ended.' });
        break;
      case 'error':
        if (msg.code === 'verification_failed') {
          // A rejected pass (expired, new network, server restarted) means a fresh check on the home page.
          clearPass();
          this.stop(msg.message);
        }
        else this.set({ notice: msg.message });
        break;
    }
  }

  private async createPeer(initiator: boolean): Promise<void> {
    if (this.state.textOnly && this.state.peerTextOnly) return;

    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;

    const local = this.state.localStream;
    if (local) {
      for (const track of local.getAudioTracks()) {
        if (track.readyState === 'live') pc.addTrack(track, local);
      }
      const video = local.getVideoTracks().find((track) => track.readyState === 'live');
      if (video) this.cameraSender = pc.addTrack(video, local);
      else if (initiator) {
        // Only the offerer creates a video section while the camera is off.
        this.cameraSender = pc.addTransceiver('video', { direction: 'sendrecv', streams: [local] }).sender;
      }
    } else if (initiator) {
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      const c = event.candidate.toJSON();
      this.send({ type: 'ice', candidate: { ...c, candidate: c.candidate ?? '' } });
    };
    pc.ontrack = (event) => {
      if (this.pc !== pc) return;
      this.set({ remoteStream: event.streams[0] ?? new MediaStream([event.track]) });
    };
    pc.onconnectionstatechange = () => {
      if (this.pc === pc && pc.connectionState === 'failed') {
        this.set({ videoFailed: true });
      }
    };

    if (initiator) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.send({ type: 'offer', sdp: offer.sdp ?? '' });
    }
  }

  private async flushCandidates(): Promise<void> {
    const pending = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const candidate of pending) await this.pc?.addIceCandidate(candidate);
  }

  private closePeer(): void {
    this.pendingCandidates = [];
    this.cameraSender = null;
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    if (this.state.remoteStream || this.state.videoFailed) this.set({ remoteStream: null, videoFailed: false });
  }
}
