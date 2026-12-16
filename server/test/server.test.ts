import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { createServer } from '../src/server.ts';
import type { ClientMessage, ServerMessage } from '../../shared/protocol.ts';

class TestClient {
  ws: WebSocket;
  private inbox: ServerMessage[] = [];
  private waiters: Array<(m: ServerMessage) => void> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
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

  next(): Promise<ServerMessage> {
    const queued = this.inbox.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}

test('two clients match, signal, chat, and handle next', async () => {
  const server = await createServer(0);
  const port = (server.wss.address() as AddressInfo).port;
  const url = `ws://localhost:${port}/ws`;

  const a = new TestClient(url);
  const b = new TestClient(url);
  await Promise.all([a.open(), b.open()]);

  try {
    a.send({ type: 'join', textOnly: false });
    assert.deepEqual(await a.next(), { type: 'waiting' });

    b.send({ type: 'join', textOnly: true });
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
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(server.matchmaker.queueLength, 1);
  } finally {
    a.ws.close();
    await server.close();
  }
});
