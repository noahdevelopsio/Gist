import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { createServer } from '../src/server.ts';
import type { GistServer } from '../src/server.ts';
import type { AdminReport, ClientMessage, ServerMessage } from '../../shared/protocol.ts';

const PASSWORD = 'test-password';

class TestClient {
  ws: WebSocket;
  deviceId: string;
  closed: Promise<number>;
  private inbox: ServerMessage[] = [];
  private waiters: Array<(m: ServerMessage) => void> = [];

  constructor(url: string, deviceId: string, ip: string) {
    this.deviceId = deviceId;
    this.ws = new WebSocket(url, { headers: { 'cf-connecting-ip': ip } });
    this.closed = new Promise((resolve) => this.ws.once('close', (code) => resolve(code)));
    this.ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerMessage;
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

async function start() {
  const server = await createServer({
    port: 0,
    dbPath: ':memory:',
    verifyTurnstile: async (token) => token === 'ok',
    adminPassword: PASSWORD,
    trustProxy: true,
  });
  const port = (server.http.address() as AddressInfo).port;
  let n = 0;
  const connect = async (deviceId = `device-${++n}`, ip = `198.51.100.${n}`) => {
    const client = new TestClient(`ws://localhost:${port}/ws`, deviceId, ip);
    await client.open();
    return client;
  };
  const api = (path: string, init: RequestInit = {}, password = PASSWORD) =>
    fetch(`http://localhost:${port}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${password}`, 'Content-Type': 'application/json' },
    });
  return { server, connect, api };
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

async function withServer(fn: (ctx: Awaited<ReturnType<typeof start>>) => Promise<void>) {
  const ctx = await start();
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

test('joining needs a valid bot-check token', () =>
  withServer(async ({ connect }) => {
    const a = await connect();
    a.send({ type: 'next' });
    assert.equal((await a.next()).type, 'error');

    a.join('bad');
    assert.equal(((await a.next()) as { code: string }).code, 'verification_failed');

    a.join('ok');
    assert.deepEqual(await a.next(), { type: 'waiting' });
  }));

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

    const banRes = await api(`/api/admin/reports/${reports[0].id}/ban`, {
      method: 'POST',
      body: JSON.stringify({ duration: '7d' }),
    });
    assert.equal(banRes.status, 200);
    const ban = (await banRes.json()) as { id: number };
    assert.equal((await b.next()).type, 'banned');
    await b.closed;

    assert.equal((await (await api('/api/admin/reports')).json()).length, 0);
    assert.equal((await api(`/api/admin/bans/${ban.id}/lift`, { method: 'POST' })).status, 200);

    const back = await connect(b.deviceId);
    back.join();
    assert.deepEqual(await back.next(), { type: 'waiting' });
  }));
