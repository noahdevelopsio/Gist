import { createHash } from 'node:crypto';
import type { Store } from './db.ts';

const HOUR = 60 * 60 * 1000;
const HOURS_KEPT = 30 * 24;

/** Peak online and chats started, stored as hourly aggregates in SQLite. */
export class Activity {
  private store: Store;
  private now: () => number;
  private lastError = new Map<string, number>();

  constructor(store: Store, now: () => number = Date.now) {
    this.store = store;
    this.now = now;
  }

  online(count: number): void {
    this.attempt('online', () => this.store.recordOnline(this.hour(), count), undefined);
  }

  chatStarted(): void {
    this.attempt('chat', () => this.store.recordChat(this.hour()), undefined);
  }

  last24h(): { peak: number | null; chats: number | null } {
    return this.lastDays(1);
  }

  lastDays(days: 1 | 7 | 30): { peak: number | null; chats: number | null } {
    return this.attempt<{ peak: number | null; chats: number | null }>(
      'totals', () => this.store.activitySince(this.hour() - days * 24 + 1), { peak: null, chats: null });
  }

  visitor(country: string, deviceId: string): void {
    this.attempt('visitor', () => {
      const hash = createHash('sha256').update('activity:' + deviceId).digest('hex');
      this.store.recordVisitor(country, hash, this.hour());
    }, undefined);
  }

  countries() {
    return this.attempt('countries', () => this.store.countriesSince(this.hour() - HOURS_KEPT + 1), null);
  }

  purge(): void {
    this.attempt('cleanup', () => this.store.purgeActivity(this.hour() - HOURS_KEPT + 1), undefined);
  }

  // Analytics must never interfere with matching or signaling. Limit repeated
  // log messages during a database outage.
  private attempt<T>(operation: string, work: () => T, fallback: T): T {
    try {
      return work();
    } catch (err) {
      const now = Date.now();
      if (now - (this.lastError.get(operation) ?? -Infinity) >= 60_000) {
        this.lastError.set(operation, now);
        console.error(`Activity ${operation} failed:`, err);
      }
      return fallback;
    }
  }

  private hour(): number {
    return Math.floor(this.now() / HOUR);
  }
}
