import { RateLimiter } from './rateLimit.ts';

/** Tells the moderator about something urgent. Never throws and never waits. */
export type Alert = (title: string, message: string) => void;

export const noAlert: Alert = () => {};

const TIMEOUT_MS = 10_000;
// A flood of reports should not become a flood of notifications.
const MAX_PER_HOUR = 10;

/**
 * Sends a push notification through ntfy (https://ntfy.sh). Anyone who knows the topic
 * can read it, so messages say only that something needs review: no IDs or chat text.
 */
export function ntfyAlert(topicUrl: string, clickUrl: string | null, now: () => number = Date.now): Alert {
  const limiter = new RateLimiter(MAX_PER_HOUR, 60 * 60 * 1000, now);
  return (title, message) => {
    if (!limiter.hit('alerts')) return;
    const headers: Record<string, string> = { Title: title, Priority: 'high', Tags: 'warning' };
    if (clickUrl) headers.Click = clickUrl;
    fetch(topicUrl, { method: 'POST', headers, body: message, signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then((res) => {
        if (!res.ok) console.error(`Push alert failed: HTTP ${res.status}`);
      })
      .catch((err: Error) => console.error(`Push alert failed: ${err.message}`));
  };
}
