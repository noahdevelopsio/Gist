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

function pairKey(a: Peer, b: Peer): string {
  return a.deviceId < b.deviceId ? `${a.deviceId}|${b.deviceId}` : `${b.deviceId}|${a.deviceId}`;
}

export function recordLine(chat: Chat, line: ChatLine): void {
  chat.lines.push(line);
  if (chat.lines.length > TRANSCRIPT_LENGTH) chat.lines.shift();
}

// Pairs a joining peer with the longest-waiting peer it hasn't met within the cooldown.
export class Matchmaker {
  private queue: Peer[] = [];
  private recentPairs = new Map<string, number>();
  private now: () => number;
  private cooldownMs: number;

  constructor(options: { now?: () => number; cooldownMs?: number } = {}) {
    this.now = options.now ?? Date.now;
    this.cooldownMs = options.cooldownMs ?? REPAIR_COOLDOWN_MS;
  }

  get queueLength(): number {
    return this.queue.length;
  }

  join(peer: Peer): void {
    if (peer.partner) this.endChat(peer);
    if (peer.inQueue) return;

    this.pruneRecent();
    const index = this.queue.findIndex(
      (other) => other !== peer && !this.recentPairs.has(pairKey(peer, other)),
    );

    if (index === -1) {
      this.queue.push(peer);
      peer.inQueue = true;
      peer.send({ type: 'waiting' });
      return;
    }

    const [other] = this.queue.splice(index, 1);
    other.inQueue = false;
    this.pair(other, peer);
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
    }
  }

  relay(peer: Peer, msg: ServerMessage): boolean {
    if (!peer.partner) return false;
    peer.partner.send(msg);
    return true;
  }

  private pair(first: Peer, second: Peer): void {
    first.partner = second;
    second.partner = first;
    first.chat = second.chat = { lines: [] };
    this.recentPairs.set(pairKey(first, second), this.now());
    first.send({ type: 'matched', initiator: true, peerTextOnly: second.textOnly });
    second.send({ type: 'matched', initiator: false, peerTextOnly: first.textOnly });
  }

  private endChat(peer: Peer): void {
    const partner = peer.partner;
    if (!partner) return;
    peer.partner = null;
    partner.partner = null;
    peer.chat = partner.chat = null;
    partner.send({ type: 'partner_left' });
  }

  private pruneRecent(): void {
    const cutoff = this.now() - this.cooldownMs;
    for (const [key, at] of this.recentPairs) {
      if (at <= cutoff) this.recentPairs.delete(key);
    }
  }
}
