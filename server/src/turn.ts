import type { IceServer } from '../../shared/protocol.ts';

export type IceServerSource = () => Promise<IceServer[]>;

const STUN_ONLY: IceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] }];

export const stunOnly: IceServerSource = async () => STUN_ONLY;

const TTL_S = 8 * 60 * 60;
const REFRESH_MS = 2 * 60 * 60 * 1000;

/**
 * Short-lived Cloudflare TURN credentials, shared by all verified users and
 * refreshed every 2 hours. Falls back to STUN only if Cloudflare is unreachable.
 */
export function cloudflareTurn(keyId: string, keySecret: string, now: () => number = Date.now): IceServerSource {
  const url = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`;
  let cached: { servers: IceServer[]; at: number } | null = null;
  let pending: Promise<IceServer[]> | null = null;

  async function fetchServers(): Promise<IceServer[]> {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${keySecret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: TTL_S }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { iceServers?: IceServer[] };
      if (!Array.isArray(data.iceServers)) throw new Error('No iceServers in response');
      cached = { servers: data.iceServers, at: now() };
      return data.iceServers;
    } catch (err) {
      console.error('[turn] could not get credentials:', (err as Error).message);
      return cached?.servers ?? STUN_ONLY;
    } finally {
      pending = null;
    }
  }

  return async () => {
    if (cached && now() - cached.at < REFRESH_MS) return cached.servers;
    pending ??= fetchServers();
    return pending;
  };
}
