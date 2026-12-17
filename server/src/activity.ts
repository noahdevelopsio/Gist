const HOUR = 60 * 60 * 1000;
const HOURS_KEPT = 24;

/** Peak online and chats started, per hour, for the last 24 hours. Kept in memory only. */
export class Activity {
  private hours = new Map<number, { peak: number; chats: number }>();
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  online(count: number): void {
    const hour = this.hour();
    hour.peak = Math.max(hour.peak, count);
  }

  chatStarted(): void {
    this.hour().chats++;
  }

  last24h(): { peak: number; chats: number } {
    const oldest = Math.floor(this.now() / HOUR) - HOURS_KEPT;
    let peak = 0;
    let chats = 0;
    for (const [key, hour] of this.hours) {
      if (key <= oldest) continue;
      peak = Math.max(peak, hour.peak);
      chats += hour.chats;
    }
    return { peak, chats };
  }

  private hour(): { peak: number; chats: number } {
    const key = Math.floor(this.now() / HOUR);
    let hour = this.hours.get(key);
    if (!hour) {
      hour = { peak: 0, chats: 0 };
      this.hours.set(key, hour);
      for (const old of this.hours.keys()) if (old <= key - HOURS_KEPT) this.hours.delete(old);
    }
    return hour;
  }
}
