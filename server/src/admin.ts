import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { BAN_DURATIONS } from '../../shared/protocol.ts';
import type { AdminBan, AdminDeviceHistory, AdminStats, BanDuration } from '../../shared/protocol.ts';
import type { Store } from './db.ts';
import type { Moderation } from './moderation.ts';
import { RateLimiter } from './rateLimit.ts';

const MAX_BODY = 10 * 1024;
const RESOLVED_SHOWN = 50;

export interface AdminDeps {
  store: Store;
  moderation: Moderation;
  password: string | null;
  clientIp(req: IncomingMessage): string;
  onBan(ban: AdminBan): void;
  stats(): AdminStats;
  now: () => number;
}

function digest(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk as Buffer);
  }
  try {
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Handles /api/admin/*. Returns false for any other path. */
export function createAdminHandler(deps: AdminDeps) {
  const failures = new RateLimiter(10, 15 * 60 * 1000, deps.now);
  const expected = deps.password ? digest(deps.password) : null;

  function authorized(req: IncomingMessage): boolean {
    const header = req.headers.authorization ?? '';
    const given = header.startsWith('Bearer ') ? header.slice(7) : '';
    return expected !== null && timingSafeEqual(digest(given), expected);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/admin/')) return false;

    if (!expected) {
      send(res, 503, { error: 'Admin is disabled: set ADMIN_PASSWORD.' });
      return true;
    }
    // Locked out means locked out: even the right password is refused, so guessing gives nothing away.
    const ip = deps.clientIp(req);
    if (failures.blocked(ip)) {
      send(res, 429, { error: 'Too many attempts. Try later.' });
      return true;
    }
    if (!authorized(req)) {
      failures.hit(ip);
      send(res, 401, { error: 'Wrong password.' });
      return true;
    }

    const route = `${req.method} ${url.pathname.replace(/\/\d+(?=\/|$)/, '/:id')}`;
    const id = Number(url.pathname.match(/\/(\d+)(?=\/|$)/)?.[1]);

    if (req.method === 'GET') {
      if (route === 'GET /api/admin/reports') send(res, 200, deps.store.listOpenReports());
      else if (route === 'GET /api/admin/bans') send(res, 200, deps.store.listActiveBans(deps.now()));
      else if (route === 'GET /api/admin/stats') send(res, 200, deps.stats());
      else if (route === 'GET /api/admin/reports/resolved') send(res, 200, deps.store.listResolvedReports(RESOLVED_SHOWN));
      else if (route === 'GET /api/admin/device') {
        const deviceId = url.searchParams.get('id') ?? '';
        if (!deviceId || deviceId.length > 200) send(res, 400, { error: 'Give a device ID.' });
        else {
          const history: AdminDeviceHistory = {
            deviceId,
            reports: deps.store.reportsAgainst(deviceId),
            bans: deps.store.activeBansFor(deviceId, deps.now()),
          };
          send(res, 200, history);
        }
      } else send(res, 404, { error: 'Not found.' });
      return true;
    }

    const body = await readJson(req);
    if (!body) {
      send(res, 400, { error: 'Invalid request body.' });
      return true;
    }
    // Pages from before createdAt was sent can't prove which record they mean.
    const createdAt = body.createdAt;
    if (typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt)) {
      send(res, 409, { error: 'This page is out of date. Refresh it and try again.' });
      return true;
    }
    const ref = { id, createdAt };
    const gone = (what: string) =>
      send(res, 404, { error: `${what} was already handled or no longer exists. Refresh the page.` });

    switch (route) {
      case 'POST /api/admin/reports/:id/ban': {
        const duration = body.duration as BanDuration;
        if (!BAN_DURATIONS.includes(duration)) {
          send(res, 400, { error: 'duration must be 24h, 7d or permanent.' });
          return true;
        }
        const ban = deps.moderation.banFromReport(ref, duration);
        if (!ban) {
          gone('This report');
          return true;
        }
        deps.onBan(ban);
        send(res, 200, ban);
        return true;
      }
      case 'POST /api/admin/reports/:id/dismiss':
        if (deps.moderation.dismissReport(ref)) send(res, 200, {});
        else gone('This report');
        return true;
      case 'POST /api/admin/bans/:id/lift':
        if (deps.moderation.liftBan(ref)) send(res, 200, {});
        else gone('This ban');
        return true;
      default:
        send(res, 404, { error: 'Not found.' });
        return true;
    }
  }

  return Object.assign(handle, { prune: () => failures.prune() });
}
