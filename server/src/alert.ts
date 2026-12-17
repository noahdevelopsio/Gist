import { RateLimiter } from './rateLimit.ts';

/**
 * "suspension": someone is suspended until a moderator reviews them, so it must not be missed.
 * "report": a single report that needs review but blocks no one yet.
 */
export type AlertKind = 'suspension' | 'report';

/** Tells the moderator about something urgent. Never throws and never waits. */
export type Alert = (kind: AlertKind, title: string, message: string) => void;

export const noAlert: Alert = () => {};

const TIMEOUT_MS = 10_000;
const HOUR = 60 * 60 * 1000;
/**
 * Alerts allowed per hour, for each kind. Each kind has its own budget, so a burst of
 * single reports can never use up the alerts for suspensions.
 */
export const ALERTS_PER_HOUR: Record<AlertKind, number> = { suspension: 20, report: 10 };

/**
 * Sends a push notification through ntfy (https://ntfy.sh). Anyone who knows the topic
 * can read it, so messages say only that something needs review: no IDs or chat text.
 */
export function ntfyAlert(
  topicUrl: string,
  clickUrl: string | null,
  now: () => number = Date.now,
  send: typeof fetch = fetch,
): Alert {
  const limiters = {
    suspension: new RateLimiter(ALERTS_PER_HOUR.suspension, HOUR, now),
    report: new RateLimiter(ALERTS_PER_HOUR.report, HOUR, now),
  };
  return (kind, title, message) => {
    if (!limiters[kind].hit(kind)) return;
    const headers: Record<string, string> = {
      Title: title,
      Priority: kind === 'suspension' ? 'urgent' : 'high',
      Tags: 'warning',
    };
    if (clickUrl) headers.Click = clickUrl;
    send(topicUrl, { method: 'POST', headers, body: message, signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then((res) => {
        if (!res.ok) console.error(`Push alert failed: HTTP ${res.status}`);
      })
      .catch((err: Error) => console.error(`Push alert failed: ${err.message}`));
  };
}
