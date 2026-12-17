import { REPAIR_COOLDOWN_MS, TRANSCRIPT_LENGTH } from '../../shared/protocol.ts';
import type { ServerMessage } from '../../shared/protocol.ts';

export interface ChatLine {
  deviceId: string;
  text: string;
  at: number;
}

/** Shared by both peers in a chat: the last few text messages, kept for reports. */
export interface Chat {
  lines: ChatLine[];
}

export interface Peer {
  id: string;
  deviceId: string;
  ip: string;
  textOnly: boolean;
  partner: Peer | null;
  chat: Chat | null;
  inQueue: boolean;
  lastMessageAt: number;
  send(msg: ServerMessage): void;
}

interface ReconnectOffer {
  id: number;
  peers: [Peer, Peer];
  accepted: Set<Peer>;
}

function pairKey(a: Peer, b: Peer): string {
  return a.deviceId < b.deviceId ? `${a.deviceId}|${b.deviceId}` : `${b.deviceId}|${a.deviceId}`;
}

export function recordLine(chat: Chat, line: ChatLine): void {
  chat.lines.push(line);
  if (chat.lines.length > TRANSCRIPT_LENGTH) chat.lines.shift();
}

// Pairs a joining peer with the longest-waiting peer it may meet. Two peers are kept
// apart for a cooldown after their chat ends (longer after a report).
export class Matchmaker {
  private queue: Peer[] = [];
  private separation = new Map<string, { until: number; allowReconnect: boolean }>();
  private reconnectOffer: ReconnectOffer | null = null;
  private nextOfferId = 0;
  private declinedReconnects = new Map<Peer, Set<Peer>>();
  private now: () => number;
  private cooldownMs: number;
  private onPair: () => void;

  constructor(options: { now?: () => number; cooldownMs?: number; onPair?: () => void } = {}) {
    this.now = options.now ?? Date.now;
    this.cooldownMs = options.cooldownMs ?? REPAIR_COOLDOWN_MS;
    this.onPair = options.onPair ?? (() => {});
  }

  get queueLength(): number {
    return this.queue.length;
  }

  join(peer: Peer): void {
    if (peer.partner) this.endChat(peer);
    if (peer.inQueue) return;

    this.pruneApart();
    const index = this.queue.findIndex((other) => other !== peer && this.mayMeet(peer, other));

    if (index === -1) {
      this.queue.push(peer);
      peer.inQueue = true;
      peer.send({ type: 'waiting' });
      this.refreshReconnectOffer();
      return;
    }

    const [other] = this.queue.splice(index, 1);
    other.inQueue = false;
    this.pair(other, peer);
    this.refreshReconnectOffer();
  }

  next(peer: Peer): void {
    this.endChat(peer);
    this.join(peer);
  }

  leave(peer: Peer): void {
    this.endChat(peer);
    if (peer.inQueue) {
      this.queue = this.queue.filter((p) => p !== peer);
      peer.inQueue = false;
      this.clearDeclines(peer);
      this.refreshReconnectOffer();
    }
  }

  /** Keeps two peers from being matched with each other for at least `ms`. */
  keepApart(a: Peer, b: Peer, ms: number): void {
    this.separate(a, b, ms, false);
    this.refreshReconnectOffer();
  }

  respondToReconnect(peer: Peer, offerId: number, accept: boolean): void {
    const offer = this.reconnectOffer;
    if (!offer || offer.id !== offerId || !offer.peers.includes(peer)) return;
    const [first, second] = offer.peers;
    if (!accept) {
      const other = peer === first ? second : first;
      const declined = this.declinedReconnects.get(peer) ?? new Set<Peer>();
      declined.add(other);
      this.declinedReconnects.set(peer, declined);
      this.refreshReconnectOffer();
      return;
    }
    if (offer.accepted.has(peer)) return;
    offer.accepted.add(peer);
    if (offer.accepted.size < 2) {
      peer.send({ type: 'reconnect_offer', offer: { id: offerId, accepted: true } });
      return;
    }
    this.queue = [];
    first.inQueue = second.inQueue = false;
    this.pair(first, second);
    this.refreshReconnectOffer();
  }

  private separate(a: Peer, b: Peer, ms: number, allowReconnect: boolean): void {
    const key = pairKey(a, b);
    const current = this.separation.get(key);
    this.separation.set(key, {
      until: Math.max(current?.until ?? 0, this.now() + ms),
      allowReconnect: allowReconnect && (current?.allowReconnect !== false || current.until <= this.now()),
    });
  }

  /**
   * Pairs waiting peers whose separation has ended. Without this, two people who
   * already met could both wait forever, since matching otherwise only runs on join.
   */
  sweep(): void {
    this.pruneApart();
    for (let i = 0; i < this.queue.length; i++) {
      const first = this.queue[i];
      const j = this.queue.findIndex((other, k) => k > i && this.mayMeet(first, other));
      if (j === -1) continue;
      const second = this.queue[j];
      this.queue.splice(j, 1);
      this.queue.splice(i, 1);
      first.inQueue = second.inQueue = false;
      this.pair(first, second);
      i--;
    }
    this.refreshReconnectOffer();
  }

  relay(peer: Peer, msg: ServerMessage): boolean {
    if (!peer.partner) return false;
    peer.partner.send(msg);
    return true;
  }

  private pair(first: Peer, second: Peer): void {
    this.clearDeclines(first);
    this.clearDeclines(second);
    first.partner = second;
    second.partner = first;
    first.chat = second.chat = { lines: [] };
    first.send({ type: 'matched', initiator: true, peerTextOnly: second.textOnly });
    second.send({ type: 'matched', initiator: false, peerTextOnly: first.textOnly });
    this.onPair();
  }

  private endChat(peer: Peer): void {
    const partner = peer.partner;
    if (!partner) return;
    peer.partner = null;
    partner.partner = null;
    peer.chat = partner.chat = null;
    this.separate(peer, partner, this.cooldownMs, true);
    partner.send({ type: 'partner_left' });
  }

  private mayMeet(a: Peer, b: Peer): boolean {
    return !this.reconnectDeclined(a, b) && (this.separation.get(pairKey(a, b))?.until ?? 0) <= this.now();
  }

  private reconnectDeclined(a: Peer, b: Peer): boolean {
    return this.declinedReconnects.get(a)?.has(b) === true || this.declinedReconnects.get(b)?.has(a) === true;
  }

  private clearDeclines(peer: Peer): void {
    this.declinedReconnects.delete(peer);
    for (const [other, declined] of this.declinedReconnects) {
      declined.delete(peer);
      if (declined.size === 0) this.declinedReconnects.delete(other);
    }
  }

  private refreshReconnectOffer(): void {
    const [first, second] = this.queue;
    const separation = this.queue.length === 2 && first.deviceId !== second.deviceId
      ? this.separation.get(pairKey(first, second))
      : undefined;
    const eligible = separation?.allowReconnect && separation.until > this.now() && !this.reconnectDeclined(first, second);
    const current = this.reconnectOffer;
    if (eligible && current?.peers[0] === first && current.peers[1] === second) return;
    this.reconnectOffer = null;
    if (current) {
      for (const peer of current.peers) {
        if (peer.inQueue) peer.send({ type: 'reconnect_offer', offer: null });
      }
    }
    if (eligible) {
      const id = ++this.nextOfferId;
      this.reconnectOffer = { id, peers: [first, second], accepted: new Set() };
      for (const peer of this.reconnectOffer.peers) peer.send({ type: 'reconnect_offer', offer: { id, accepted: false } });
    }
  }

  private pruneApart(): void {
    const now = this.now();
    for (const [key, separation] of this.separation) {
      if (separation.until <= now) this.separation.delete(key);
    }
  }
}
