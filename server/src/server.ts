import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { MESSAGE_INTERVAL_MS } from '../../shared/protocol.ts';
import type { ClientMessage } from '../../shared/protocol.ts';
import { Matchmaker } from './matchmaker.ts';
import type { Peer } from './matchmaker.ts';
import { parseClientMessage } from './validate.ts';

const HEARTBEAT_MS = 30_000;

export interface GistServer {
  wss: WebSocketServer;
  matchmaker: Matchmaker;
  close(): Promise<void>;
}

export function createServer(port: number): Promise<GistServer> {
  const matchmaker = new Matchmaker();
  const wss = new WebSocketServer({ port, path: '/ws', maxPayload: 64 * 1024 });
  const alive = new WeakSet<WebSocket>();

  function handle(peer: Peer, msg: ClientMessage): void {
    switch (msg.type) {
      case 'join':
        peer.textOnly = msg.textOnly;
        matchmaker.join(peer);
        break;
      case 'offer':
      case 'answer':
      case 'ice':
        matchmaker.relay(peer, msg);
        break;
      case 'message': {
        if (!peer.partner) {
          peer.send({ type: 'error', code: 'not_in_chat', message: 'You are not in a chat.' });
          return;
        }
        const now = Date.now();
        if (now - peer.lastMessageAt < MESSAGE_INTERVAL_MS) {
          peer.send({ type: 'error', code: 'rate_limited', message: 'Slow down: one message per second.' });
          return;
        }
        peer.lastMessageAt = now;
        matchmaker.relay(peer, msg);
        break;
      }
      case 'next':
        matchmaker.next(peer);
        break;
      case 'stop':
        matchmaker.leave(peer);
        break;
      case 'report':
        // TODO: store reports and apply bans.
        console.log(`[report] ${peer.id} reported ${peer.partner?.id ?? '(nobody)'} for ${msg.reason}`);
        matchmaker.next(peer);
        break;
    }
  }

  wss.on('connection', (ws) => {
    alive.add(ws);
    const peer: Peer = {
      id: randomUUID(),
      textOnly: false,
      partner: null,
      inQueue: false,
      lastMessageAt: 0,
      send(msg) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      },
    };

    ws.on('pong', () => alive.add(ws));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msg = parseClientMessage(data.toString());
      if (!msg) {
        peer.send({ type: 'error', code: 'bad_message', message: 'Invalid message.' });
        return;
      }
      handle(peer, msg);
    });
    ws.on('close', () => matchmaker.leave(peer));
    ws.on('error', () => ws.terminate());
  });

  // Drop connections that stop answering pings.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, HEARTBEAT_MS);

  const server: GistServer = {
    wss,
    matchmaker,
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      return new Promise((resolve) => wss.close(() => resolve()));
    },
  };

  return new Promise((resolve, reject) => {
    wss.once('listening', () => resolve(server));
    wss.once('error', reject);
  });
}
