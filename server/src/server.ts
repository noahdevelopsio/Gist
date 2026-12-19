import { randomUUID } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { MESSAGE_INTERVAL_MS } from '../../shared/protocol.ts';
import type { AdminBan, AdminStats, ClientMessage, ErrorCode } from '../../shared/protocol.ts';
import { Activity } from './activity.ts';
import { createAdminHandler } from './admin.ts';
import { noAlert } from './alert.ts';
import type { Alert } from './alert.ts';
import { Store } from './db.ts';
import { Matchmaker, recordLine } from './matchmaker.ts';
import type { Peer } from './matchmaker.ts';
import { Moderation, identifyingIp } from './moderation.ts';
import { createPasses } from './pass.ts';
import { RateLimiter } from './rateLimit.ts';
import type { IceServerSource } from './turn.ts';
import type { TurnstileVerifier } from './turnstile.ts';
import { parseClientMessage } from './validate.ts';

const HEARTBEAT_MS = 30_000;
const CLEANUP_MS = 60 * 60 * 1000;
const SWEEP_MS = 5_000;
const REPORTED_APART_MS = 24 * 60 * 60 * 1000;

export interface ServerOptions {
  port: number;
  host?: string;
  dbPath: string;
  verifyTurnstile: TurnstileVerifier;
  iceServers: IceServerSource;
  adminPassword: string | null;
  trustProxy: boolean;
  /** Browser origins allowed to connect. null allows any (development). */
  allowedOrigins: string[] | null;
  alert?: Alert;
  now?: () => number;
  countryLookup?: (ip: string) => string | null;
}

export interface GistServer {
  http: Server;
  matchmaker: Matchmaker;
  store: Store;
  close(): Promise<void>;
}

interface Client extends Peer {
  verified: boolean;
  closed: boolean;
  kick(ban: AdminBan): void;
}

export function createServer(options: ServerOptions): Promise<GistServer> {
  const now = options.now ?? Date.now;
  const store = new Store(options.dbPath);
  const moderation = new Moderation(store, now);
  const activity = new Activity(store, now);
  const alert = options.alert ?? noAlert;
  const matchmaker = new Matchmaker({ now, onPair: () => activity.chatStarted() });
  const passes = createPasses(now);
  const clients = new Set<Client>();
  const joinLimiter = new RateLimiter(30, 60_000, now);
  const reportLimiter = new RateLimiter(10, 60 * 60_000, now);

  function clientIp(req: IncomingMessage): string {
    const header = req.headers['cf-connecting-ip'];
    if (options.trustProxy && typeof header === 'string') return header;
    return req.socket.remoteAddress ?? '';
  }

  function enforce(ban: AdminBan): void {
    for (const client of clients) {
      if (client.deviceId === ban.deviceId || (ban.ip && identifyingIp(client.ip) === ban.ip)) client.kick(ban);
    }
  }

  function stats(): AdminStats {
    activity.online(clients.size);
    const { peak, chats } = activity.last24h();
    const week = activity.lastDays(7);
    const month = activity.lastDays(30);
    const counts = {
      online: clients.size, waiting: 0, inChat: 0, peak24h: peak, chats24h: chats,
      peak7d: week.peak, chats7d: week.chats, peak30d: month.peak, chats30d: month.chats,
      countries: activity.countries(),
    };
    for (const client of clients) {
      if (client.inQueue) counts.waiting++;
      else if (client.partner) counts.inChat++;
    }
    return counts;
  }

  const admin = createAdminHandler({
    store, moderation, password: options.adminPassword, clientIp, onBan: enforce, stats, now,
  });

  function originAllowed(origin: string | undefined): boolean {
    return options.allowedOrigins === null || (!!origin && options.allowedOrigins.includes(origin));
  }

  const http = createHttpServer((req, res) => {
    const origin = req.headers.origin;
    if (origin && options.allowedOrigins?.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
      return;
    }
    admin(req, res)
      .then((handled) => {
        if (!handled) {
          res.writeHead(404).end();
        }
      })
      .catch((err) => {
        console.error(err);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
  });
  const wss = new WebSocketServer({
    server: http,
    path: '/ws',
    maxPayload: 64 * 1024,
    verifyClient: (info: { origin: string }) => originAllowed(info.origin),
  });
  const alive = new WeakSet<WebSocket>();

  function fail(client: Client, code: ErrorCode, message: string): void {
    client.send({ type: 'error', code, message });
  }

  async function join(client: Client, msg: Extract<ClientMessage, { type: 'join' }>): Promise<void> {
    if (client.deviceId && client.deviceId !== msg.deviceId) return fail(client, 'bad_message', 'Invalid message.');
    client.deviceId = msg.deviceId;
    client.textOnly = msg.textOnly;

    const ban = moderation.activeBan(client);
    if (ban) return client.kick(ban);

    if (!client.verified) {
      const ip = identifyingIp(client.ip) ?? '';
      const hasPass = !!msg.pass && passes.check(msg.pass, msg.deviceId, ip);
      const ok = hasPass || (await options.verifyTurnstile(msg.turnstileToken, ip));
      if (client.closed) return;
      if (!ok) {
        const expired = !!msg.pass && !msg.turnstileToken;
        return fail(client, 'verification_failed', expired
          ? 'Your verification expired. Please confirm you’re human again.'
          : 'Bot check failed. Please try again.');
      }
      client.verified = true;
      if (!hasPass) client.send({ type: 'pass', ...passes.issue(msg.deviceId, ip) });
      // TURN credentials go only to verified users, so bots cannot spend the relay quota.
      const iceServers = await options.iceServers();
      if (client.closed) return;
      client.send({ type: 'ice_servers', iceServers });
    }
    // The IP is supplied by the trusted reverse proxy. Country headers are
    // deliberately ignored because Caddy can receive them from the visitor.
    let country = 'XX';
    try {
      const result = options.countryLookup?.(client.ip);
      if (result && /^[A-Z]{2}$/.test(result) && result !== 'ZZ') country = result;
    } catch (err) {
      console.error('Country lookup failed:', err);
    }
    activity.visitor(country, client.deviceId);
    matchmaker.join(client);
  }

  function report(client: Client, reason: Extract<ClientMessage, { type: 'report' }>['reason']): void {
    const partner = client.partner;
    const lines = client.chat?.lines ?? [];
    if (partner) matchmaker.keepApart(client, partner, REPORTED_APART_MS);
    matchmaker.next(client);
    if (!partner) return fail(client, 'not_in_chat', 'The chat had already ended, so your report was not sent.');
    if (!reportLimiter.hit(client.deviceId)) {
      return fail(client, 'rate_limited', 'You have sent too many reports in the last hour, so this one was not sent.');
    }

    const ban = moderation.report({
      reason,
      reporter: client,
      reported: partner,
      messages: lines.map((l) => ({
        from: l.deviceId === client.deviceId ? 'reporter' : 'reported',
        text: l.text,
        at: l.at,
      })),
    });
    client.send({ type: 'report_received' });
    if (ban) enforce(ban);
    if (reason === 'minor') {
      if (ban?.reason === 'minor_review') {
        alert('suspension', 'Gisty: suspension needs review',
          'Someone reported as possibly under 18 is suspended until you review it.');
      } else {
        alert('report', 'Gisty: urgent report', 'Someone was reported as possibly under 18. Please review it.');
      }
    }
  }

  async function handle(client: Client, msg: ClientMessage): Promise<void> {
    if (msg.type === 'join' || msg.type === 'next') {
      if (!joinLimiter.hit(client.id)) return fail(client, 'rate_limited', 'Slow down.');
    }
    if (msg.type !== 'join' && !client.verified) return fail(client, 'bad_message', 'Join first.');

    switch (msg.type) {
      case 'join':
        return join(client, msg);
      case 'offer':
      case 'answer':
      case 'ice':
      case 'camera_state':
        matchmaker.relay(client, msg);
        return;
      case 'message': {
        if (!client.partner || !client.chat) return fail(client, 'not_in_chat', 'You are not in a chat.');
        const t = now();
        if (t - client.lastMessageAt < MESSAGE_INTERVAL_MS) {
          return fail(client, 'rate_limited', 'Slow down: one message per second.');
        }
        client.lastMessageAt = t;
        recordLine(client.chat, { deviceId: client.deviceId, text: msg.text, at: t });
        matchmaker.relay(client, msg);
        return;
      }
      case 'next':
        matchmaker.next(client);
        return;
      case 'reconnect':
        matchmaker.respondToReconnect(client, msg.offerId, msg.accept);
        return;
      case 'stop':
        matchmaker.leave(client);
        return;
      case 'report':
        report(client, msg.reason);
        return;
    }
  }

  wss.on('connection', (ws, req) => {
    alive.add(ws);
    const client: Client = {
      id: randomUUID(),
      deviceId: '',
      ip: clientIp(req),
      textOnly: false,
      partner: null,
      chat: null,
      inQueue: false,
      lastMessageAt: 0,
      verified: false,
      closed: false,
      send(msg) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      },
      kick(ban) {
        client.send({ type: 'banned', until: ban.expiresAt, underReview: ban.reason === 'minor_review' });
        matchmaker.leave(client);
        ws.close(4003, 'banned');
      },
    };
    clients.add(client);
    activity.online(clients.size);

    ws.on('pong', () => alive.add(ws));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msg = parseClientMessage(data.toString());
      if (!msg) return fail(client, 'bad_message', 'Invalid message.');
      handle(client, msg).catch((err) => console.error(err));
    });
    ws.on('close', () => {
      client.closed = true;
      clients.delete(client);
      matchmaker.leave(client);
    });
    ws.on('error', () => ws.terminate());
  });

  // Drop connections that stop answering pings.
  const heartbeat = setInterval(() => {
    activity.online(clients.size);
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, HEARTBEAT_MS);

  const sweep = setInterval(() => matchmaker.sweep(), SWEEP_MS);

  function purgeModeration(): void {
    try {
      store.purge(now());
    } catch (err) {
      console.error('Moderation cleanup failed:', err);
    }
  }
  const cleanup = setInterval(() => {
    purgeModeration();
    activity.purge();
    joinLimiter.prune();
    reportLimiter.prune();
    admin.prune();
  }, CLEANUP_MS);
  purgeModeration();
  activity.purge();

  const server: GistServer = {
    http,
    matchmaker,
    store,
    async close() {
      clearInterval(heartbeat);
      clearInterval(sweep);
      clearInterval(cleanup);
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => http.close(() => resolve()));
      store.close();
    },
  };

  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port, options.host ?? '127.0.0.1', () => resolve(server));
  });
}
