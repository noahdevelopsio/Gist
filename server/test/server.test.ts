import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { createServer } from '../src/server.ts';
import type { GistServer } from '../src/server.ts';
import type { AdminBan, AdminDeviceHistory, AdminReport, ClientMessage, IceServer, ServerMessage } from '../../shared/protocol.ts';
import type { ServerOptions } from '../src/server.ts';

const PASSWORD = 'test-password';
const ICE: IceServer[] = [{ urls: ['turn:turn.example:3478'], username: 'u', credential: 'c' }];

class TestClient {
  ws: WebSocket;
  deviceId: string;
  closed: Promise<number>;
  iceServers: IceServer[] | null = null;
  pass: string | null = null;
  private inbox: ServerMessage[] = [];
  private waiters: Array<(m: ServerMessage) => void> = [];

  constructor(url: string, deviceId: string, ip: string, country = 'XX') {
    this.deviceId = deviceId;
    this.ws = new WebSocket(url, { headers: { 'cf-connecting-ip': ip, 'cf-ipcountry': country } });
    this.closed = new Promise((resolve) => this.ws.once('close', (code) => resolve(code)));
    this.ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerMessage;
      if (msg.type === 'ice_servers') {
        this.iceServers = msg.iceServers;
        return;
      }
      if (msg.type === 'pass') {
        this.pass = msg.pass;
        return;
      }
      const waiter = this.waiters.shift();
      if (waiter) waiter(msg);
      else this.inbox.push(msg);
    });
  }

  open(): Promise<void> {
    return new Promise((resolve) => this.ws.once('open', () => resolve()));
  }

  send(msg: ClientMessage | Record<string, unknown>): void {
    this.ws.send(JSON.stringify(msg));
  }

  join(token = 'ok', textOnly = false): void {
    this.send({ type: 'join', textOnly, deviceId: this.deviceId, turnstileToken: token });
  }

  next(): Promise<ServerMessage> {
    const queued = this.inbox.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}

async function start(overrides: Partial<ServerOptions> = {}) {
  const server = await createServer({
    port: 0,
    dbPath: ':memory:',
    verifyTurnstile: async (token) => token === 'ok',
    iceServers: async () => ICE,
    adminPassword: PASSWORD,
    trustProxy: true,
    allowedOrigins: null,
    ...overrides,
  });
  const base = `127.0.0.1:${(server.http.address() as AddressInfo).port}`;
  let n = 0;
  const connect = async (deviceId = `device-${++n}`, ip = `198.51.100.${n}`, country = 'XX') => {
    const client = new TestClient(`ws://${base}/ws`, deviceId, ip, country);
    await client.open();
    return client;
  };
  const api = (path: string, init: RequestInit = {}, password = PASSWORD) =>
    fetch(`http://${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${password}`, 'Content-Type': 'application/json' },
    });
  return { server, connect, api, base };
}

async function pair(connect: () => Promise<TestClient>) {
  const a = await connect();
  const b = await connect();
  a.join();
  assert.deepEqual(await a.next(), { type: 'waiting' });
  b.join();
  assert.equal((await a.next()).type, 'matched');
  assert.equal((await b.next()).type, 'matched');
  return [a, b] as const;
}

async function withServer(
  fn: (ctx: Awaited<ReturnType<typeof start>>) => Promise<void>,
  overrides: Partial<ServerOptions> = {},
) {
  const ctx = await start(overrides);
  try {
    await fn(ctx);
  } finally {
    await (ctx.server as GistServer).close();
  }
}

test('two clients match, signal, chat, and handle next', () =>
  withServer(async ({ server, connect }) => {
    const a = await connect();
    const b = await connect();

    a.join();
    assert.deepEqual(await a.next(), { type: 'waiting' });
    b.join('ok', true);
    assert.deepEqual(await a.next(), { type: 'matched', initiator: true, peerTextOnly: true });
    assert.deepEqual(await b.next(), { type: 'matched', initiator: false, peerTextOnly: false });

    a.send({ type: 'camera_state', enabled: false });
    assert.deepEqual(await b.next(), { type: 'camera_state', enabled: false });
    a.send({ type: 'camera_state', enabled: true });
    assert.deepEqual(await b.next(), { type: 'camera_state', enabled: true });

    a.send({ type: 'offer', sdp: 'v=0 fake-offer' });
    assert.deepEqual(await b.next(), { type: 'offer', sdp: 'v=0 fake-offer' });

    b.send({ type: 'ice', candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 } });
    assert.deepEqual(await a.next(), {
      type: 'ice',
      candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 },
    });

    a.send({ type: 'message', text: '  hello  ' });
    assert.deepEqual(await b.next(), { type: 'message', text: 'hello' });

    a.send({ type: 'message', text: 'too fast' });
    assert.equal((await a.next()).type, 'error');

    a.send({ type: 'message', text: 'x'.repeat(501) });
    assert.deepEqual(await a.next(), { type: 'error', code: 'bad_message', message: 'Invalid message.' });

    a.send({ type: 'next' });
    assert.deepEqual(await b.next(), { type: 'partner_left' });
    assert.deepEqual(await a.next(), { type: 'waiting' });

    b.ws.close();
    await b.closed;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(server.matchmaker.queueLength, 1);
  }));

test('previous partners can reconnect after one returns, once both consent', { timeout: 5000 }, () =>
  withServer(async ({ server, connect }) => {
    const [a, b] = await pair(connect);
    a.send({ type: 'next' });
    assert.equal((await a.next()).type, 'waiting');
    assert.equal((await b.next()).type, 'partner_left');
    a.ws.close();
    await a.closed;
    // The browser can see its close event before the server removes it from the queue.
    for (let attempt = 0; attempt < 50 && server.matchmaker.queueLength > 0; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(server.matchmaker.queueLength, 0);

    b.send({ type: 'next' });
    assert.equal((await b.next()).type, 'waiting');
    const back = await connect(a.deviceId);
    back.join();
    assert.equal((await back.next()).type, 'waiting');
    const offer = await back.next();
    assert.ok(offer.type === 'reconnect_offer' && offer.offer);
    assert.deepEqual(await b.next(), offer);

    back.send({ type: 'reconnect', offerId: offer.offer.id, accept: true });
    assert.deepEqual(await back.next(), { type: 'reconnect_offer', offer: { id: offer.offer.id, accepted: true } });
    assert.equal(server.matchmaker.queueLength, 2);
    b.send({ type: 'reconnect', offerId: offer.offer.id, accept: true });
    assert.equal((await b.next()).type, 'matched');
    assert.equal((await back.next()).type, 'matched');
    assert.equal(server.matchmaker.queueLength, 0);
  }));

test('joining needs a valid bot-check token', () =>
  withServer(async ({ connect }) => {
    const a = await connect();
    a.send({ type: 'next' });
    assert.equal((await a.next()).type, 'error');

    a.join('bad');
    assert.equal(((await a.next()) as { code: string }).code, 'verification_failed');
    assert.equal(a.iceServers, null, 'no TURN credentials before the bot check');

    a.join('ok');
    assert.deepEqual(await a.next(), { type: 'waiting' });
    assert.deepEqual(a.iceServers, ICE);
  }));

test('a verified pass lets the same device skip the bot check on a new connection', () =>
  withServer(async ({ connect }) => {
    const first = await connect('device-pass', '198.51.100.77');
    first.join();
    assert.deepEqual(await first.next(), { type: 'waiting' });
    assert.ok(first.pass, 'a pass is issued after the bot check');
    first.ws.close();
    await first.closed;

    const back = await connect('device-pass', '198.51.100.77');
    back.send({ type: 'join', textOnly: false, deviceId: back.deviceId, turnstileToken: '', pass: first.pass });
    assert.deepEqual(await back.next(), { type: 'waiting' });
    assert.deepEqual(back.iceServers, ICE, 'TURN details still sent');

    const otherDevice = await connect('device-thief', '198.51.100.77');
    otherDevice.send({ type: 'join', textOnly: false, deviceId: otherDevice.deviceId, turnstileToken: '', pass: first.pass });
    const refused = (await otherDevice.next()) as { code: string; message: string };
    assert.equal(refused.code, 'verification_failed');
    assert.match(refused.message, /expired/);

    const otherIp = await connect('device-pass', '203.0.113.5');
    otherIp.send({ type: 'join', textOnly: false, deviceId: otherIp.deviceId, turnstileToken: '', pass: first.pass });
    assert.equal(((await otherIp.next()) as { code: string }).code, 'verification_failed');
  }));

test('only allowed origins can connect, and the admin API sends CORS headers for them', () =>
  withServer(
    async ({ base }) => {
      const tryOrigin = (origin: string) =>
        new Promise<boolean>((resolve) => {
          const ws = new WebSocket(`ws://${base}/ws`, { origin });
          ws.once('open', () => {
            ws.close();
            resolve(true);
          });
          ws.once('error', () => resolve(false));
        });
      assert.equal(await tryOrigin('https://gist.example'), true);
      assert.equal(await tryOrigin('https://evil.example'), false);

      const preflight = await fetch(`http://${base}/api/admin/reports`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://gist.example' },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://gist.example');

      const health = await fetch(`http://${base}/health`);
      assert.equal(await health.text(), 'ok');
    },
    { allowedOrigins: ['https://gist.example'] },
  ));

test('"minor" reports from two people kick the reported user, who cannot rejoin', () =>
  withServer(async ({ connect }) => {
    const [a, b] = await pair(connect);
    a.send({ type: 'report', reason: 'minor' });
    assert.deepEqual(await b.next(), { type: 'partner_left' });
    assert.deepEqual(await a.next(), { type: 'waiting' });
    a.send({ type: 'stop' });

    const c = await connect();
    c.join();
    assert.deepEqual(await c.next(), { type: 'waiting' });
    b.send({ type: 'next' });
    assert.equal((await b.next()).type, 'matched');
    assert.equal((await c.next()).type, 'matched');

    c.send({ type: 'report', reason: 'minor' });
    assert.deepEqual(await b.next(), { type: 'partner_left' });
    assert.deepEqual(await b.next(), { type: 'banned', until: null, underReview: true });
    assert.equal(await b.closed, 4003);
    assert.deepEqual(await c.next(), { type: 'waiting' });

    const again = await connect(b.deviceId, '192.0.2.50');
    again.join();
    assert.equal((await again.next()).type, 'banned');
  }));

test('reporters are told whether their report was sent', () =>
  withServer(async ({ connect }) => {
    const [a] = await pair(connect);
    a.send({ type: 'report', reason: 'spam' });
    assert.deepEqual(await a.next(), { type: 'waiting' });
    assert.deepEqual(await a.next(), { type: 'report_received' });

    a.send({ type: 'report', reason: 'spam' });
    assert.equal(((await a.next()) as { code: string }).code, 'not_in_chat');
  }));

test('admin stats count who is online, waiting and in a chat', () =>
  withServer(async ({ connect, api }) => {
    await pair(connect);
    const waiting = await connect('waiting-with-fake-country', '198.51.100.9', 'NG');
    waiting.join();
    assert.deepEqual(await waiting.next(), { type: 'waiting' });
    assert.deepEqual(await (await api('/api/admin/stats')).json(), {
      online: 3, waiting: 1, inChat: 2, peak24h: 3, chats24h: 1,
      peak7d: 3, chats7d: 1, peak30d: 3, chats30d: 1,
      countries: [{ country: 'XX', devices: 3 }],
    });
  }));

test('country statistics count verified devices once per country', () =>
  withServer(async ({ connect, api }) => {
    const a = await connect('country-a', '198.51.100.1', 'GB');
    a.join();
    await a.next();
    a.ws.close();
    await a.closed;
    const again = await connect('country-a', '198.51.100.1', 'US');
    again.join();
    await again.next();
    const b = await connect('country-b', '198.51.100.2', 'NG');
    b.join();
    await b.next();
    const bot = await connect('country-bot', '198.51.100.3', 'GB');
    bot.join('bad');
    await bot.next();
    const stats = await (await api('/api/admin/stats')).json();
    assert.deepEqual(stats.countries, [{ country: 'NG', devices: 1 }, { country: 'US', devices: 1 }]);
  }, { countryLookup: (ip) => ({
    '198.51.100.1': 'NG', '198.51.100.2': 'US', '198.51.100.3': 'GB',
  } as Record<string, string>)[ip] ?? null }));

test('analytics database failures do not prevent clients from matching or chatting', () =>
  withServer(async ({ server, connect, api }) => {
    const fail = () => { throw new Error('simulated SQLite failure'); };
    server.store.recordOnline = fail;
    server.store.recordChat = fail;
    server.store.recordVisitor = fail;
    server.store.activitySince = fail;
    server.store.countriesSince = fail;
    const [a, b] = await pair(connect);
    a.send({ type: 'message', text: 'hello' });
    assert.deepEqual(await b.next(), { type: 'message', text: 'hello' });
    const stats = await (await api('/api/admin/stats')).json();
    assert.equal(stats.inChat, 2);
    assert.equal(stats.peak24h, null);
    assert.equal(stats.countries, null);
  }));

test('"minor" reports send a push alert without personal details', () => {
  const alerts: string[] = [];
  return withServer(
    async ({ connect }) => {
      const [a, b] = await pair(connect);
      a.send({ type: 'report', reason: 'spam' });
      assert.deepEqual(await a.next(), { type: 'waiting' });
      assert.deepEqual(await a.next(), { type: 'report_received' });
      assert.equal(alerts.length, 0, 'other reasons do not alert');
      a.ws.close();
      await a.closed;

      const [c] = await pair(connect);
      c.send({ type: 'report', reason: 'minor' });
      assert.deepEqual(await c.next(), { type: 'waiting' });
      assert.deepEqual(await c.next(), { type: 'report_received' });
      assert.equal(alerts.length, 1);
      assert.ok(!alerts[0].includes(b.deviceId) && !alerts[0].includes(c.deviceId));
    },
    { alert: (kind, title, message) => alerts.push(`${kind} ${title} ${message}`) },
  );
});

test('after 10 wrong admin passwords even the right one is refused', () =>
  withServer(async ({ api }) => {
    for (let i = 0; i < 10; i++) assert.equal((await api('/api/admin/reports', {}, 'wrong')).status, 401);
    assert.equal((await api('/api/admin/reports', {}, 'wrong')).status, 429);
    assert.equal((await api('/api/admin/reports')).status, 429);
  }));

test('admin API: auth, report list with transcript, ban, lift', () =>
  withServer(async ({ connect, api }) => {
    assert.equal((await api('/api/admin/reports', {}, 'wrong')).status, 401);

    const [a, b] = await pair(connect);
    b.send({ type: 'message', text: 'rude message' });
    assert.deepEqual(await a.next(), { type: 'message', text: 'rude message' });
    a.send({ type: 'report', reason: 'harassment' });
    assert.deepEqual(await b.next(), { type: 'partner_left' });

    const reports = (await (await api('/api/admin/reports')).json()) as AdminReport[];
    assert.equal(reports.length, 1);
    assert.equal(reports[0].reportedDevice, b.deviceId);
    assert.deepEqual(
      reports[0].messages.map((m) => [m.from, m.text]),
      [['reported', 'rude message']],
    );

    const banPath = `/api/admin/reports/${reports[0].id}/ban`;
    const outdated = await api(banPath, { method: 'POST', body: JSON.stringify({ duration: '7d' }) });
    assert.equal(outdated.status, 409, 'a page that does not send createdAt is refused');
    const wrongTime = await api(banPath, {
      method: 'POST',
      body: JSON.stringify({ createdAt: reports[0].createdAt - 1, duration: '7d' }),
    });
    assert.equal(wrongTime.status, 404);

    const banRes = await api(banPath, {
      method: 'POST',
      body: JSON.stringify({ createdAt: reports[0].createdAt, duration: '7d' }),
    });
    assert.equal(banRes.status, 200);
    const ban = (await banRes.json()) as AdminBan;
    assert.equal((await b.next()).type, 'banned');
    await b.closed;

    assert.equal((await (await api('/api/admin/reports')).json()).length, 0);
    const resolved = (await (await api('/api/admin/reports/resolved')).json()) as AdminReport[];
    assert.deepEqual(resolved.map((r) => [r.id, r.status]), [[reports[0].id, 'banned']]);
    assert.equal(typeof resolved[0].resolvedAt, 'number');

    const history = (await (await api(`/api/admin/device?id=${b.deviceId}`)).json()) as AdminDeviceHistory;
    assert.deepEqual(history.reports.map((r) => r.id), [reports[0].id]);
    assert.deepEqual(history.bans.map((x) => x.id), [ban.id]);

    const lift = { method: 'POST', body: JSON.stringify({ createdAt: ban.createdAt }) };
    assert.equal((await api(`/api/admin/bans/${ban.id}/lift`, lift)).status, 200);

    const back = await connect(b.deviceId);
    back.join();
    assert.deepEqual(await back.next(), { type: 'waiting' });
  }));
