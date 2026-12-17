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

// Pairs a joining peer with the longest-waiting peer it may meet. Two peers are kept
// apart for a cooldown after their chat ends (longer after a report).
export class Matchmaker {
  private queue: Peer[] = [];
  /** Pair key -> time until which the two may not be matched again. */
  private apartUntil = new Map<string, number>();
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

  /** Keeps two peers from being matched with each other for at least `ms`. */
  keepApart(a: Peer, b: Peer, ms: number): void {
    const key = pairKey(a, b);
    this.apartUntil.set(key, Math.max(this.apartUntil.get(key) ?? 0, this.now() + ms));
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
    this.keepApart(peer, partner, this.cooldownMs);
    partner.send({ type: 'partner_left' });
  }

  private mayMeet(a: Peer, b: Peer): boolean {
    return (this.apartUntil.get(pairKey(a, b)) ?? 0) <= this.now();
  }

  private pruneApart(): void {
    const now = this.now();
    for (const [key, until] of this.apartUntil) {
      if (until <= now) this.apartUntil.delete(key);
    }
  }
}
