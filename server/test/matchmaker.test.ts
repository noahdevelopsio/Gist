import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Matchmaker } from '../src/matchmaker.ts';
import type { Peer } from '../src/matchmaker.ts';
import type { ServerMessage } from '../../shared/protocol.ts';

function makePeer(id: string): Peer & { inbox: ServerMessage[] } {
  const inbox: ServerMessage[] = [];
  return {
    id,
    deviceId: id,
    ip: '',
    textOnly: false,
    partner: null,
    chat: null,
    inQueue: false,
    lastMessageAt: 0,
    inbox,
    send: (msg) => inbox.push(msg),
  };
}

test('first peer waits, second peer is matched with it', () => {
  const mm = new Matchmaker();
  const a = makePeer('a');
  const b = makePeer('b');

  mm.join(a);
  assert.deepEqual(a.inbox, [{ type: 'waiting' }]);

  mm.join(b);
  assert.equal(a.partner, b);
  assert.equal(b.partner, a);
  assert.deepEqual(a.inbox.at(-1), { type: 'matched', initiator: true, peerTextOnly: false });
  assert.deepEqual(b.inbox.at(-1), { type: 'matched', initiator: false, peerTextOnly: false });
  assert.equal(mm.queueLength, 0);
});

test('next tells the partner, and the same pair is not re-matched within the cooldown', () => {
  let now = 0;
  const mm = new Matchmaker({ now: () => now, cooldownMs: 1000 });
  const a = makePeer('a');
  const b = makePeer('b');
  mm.join(a);
  mm.join(b);

  mm.next(a);
  assert.deepEqual(b.inbox.at(-1), { type: 'partner_left' });
  assert.equal(a.partner, null);
  assert.equal(b.partner, null);

  mm.join(b);
  assert.equal(a.partner, null, 'should not re-pair within cooldown');
  assert.equal(mm.queueLength, 2);

  const c = makePeer('c');
  mm.join(c);
  assert.equal(c.partner, a, 'c pairs with the longest-waiting eligible peer');

  now = 2000;
  mm.next(c); // c leaves a; c cannot rejoin a, so c pairs with b
  assert.equal(c.partner, b);
});

test('pairs can match again after the cooldown', () => {
  let now = 0;
  const mm = new Matchmaker({ now: () => now, cooldownMs: 1000 });
  const a = makePeer('a');
  const b = makePeer('b');
  mm.join(a);
  mm.join(b);
  mm.leave(a);
  mm.leave(b);

  now = 1000;
  mm.join(a);
  mm.join(b);
  assert.equal(a.partner, b);
});

test('leave removes a waiting peer from the queue', () => {
  const mm = new Matchmaker();
  const a = makePeer('a');
  mm.join(a);
  mm.leave(a);
  assert.equal(mm.queueLength, 0);
  assert.equal(a.inQueue, false);
});

test('joining twice does not queue a peer twice', () => {
  const mm = new Matchmaker();
  const a = makePeer('a');
  mm.join(a);
  mm.join(a);
  assert.equal(mm.queueLength, 1);
});
