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

test('the cooldown starts when the chat ends, not when it starts', () => {
  let now = 0;
  const mm = new Matchmaker({ now: () => now, cooldownMs: 1000 });
  const a = makePeer('a');
  const b = makePeer('b');
  mm.join(a);
  mm.join(b);

  now = 5000; // a long chat
  mm.next(a);
  mm.join(b);
  assert.equal(a.partner, null, 'skipped stranger does not come straight back');
  assert.equal(mm.queueLength, 2);
});

test('two waiting peers who already met are paired once their cooldown ends', () => {
  let now = 0;
  const mm = new Matchmaker({ now: () => now, cooldownMs: 1000 });
  const a = makePeer('a');
  const b = makePeer('b');
  mm.join(a);
  mm.join(b);
  mm.next(a);
  mm.join(b);

  mm.sweep();
  assert.equal(a.partner, null, 'still in cooldown');
  now = 1000;
  mm.sweep();
  assert.equal(a.partner, b);
  assert.equal(mm.queueLength, 0);
});

test('sweep pairs the longest-waiting peers first and skips pairs kept apart', () => {
  let now = 0;
  const mm = new Matchmaker({ now: () => now, cooldownMs: 1000 });
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(makePeer);
  mm.join(a);
  mm.join(b);
  mm.next(a); // a waits; a and b kept apart
  mm.join(b);
  mm.keepApart(a, b, 10_000);
  mm.join(c); // c pairs with a straight away
  assert.equal(c.partner, a);
  mm.join(d); // d pairs with b
  assert.equal(d.partner, b);

  mm.next(a); // a and c apart now; a waits
  mm.next(b); // b and d apart; b waits, a-b still kept apart
  now = 2000;
  mm.sweep();
  assert.equal(a.partner, null, 'a and b are still kept apart after a report');
  assert.equal(b.partner, null);
});

test('leave removes a waiting peer from the queue', () => {
  const mm = new Matchmaker();
  const a = makePeer('a');
  mm.join(a);
  mm.leave(a);
  assert.equal(mm.queueLength, 0);
  assert.equal(a.inQueue, false);
});

test('choosing Keep looking cancels the offer and prevents an automatic rematch while both remain queued', () => {
  let now = 0;
  const mm = new Matchmaker({ now: () => now, cooldownMs: 1000 });
  const [a, b, c] = ['a', 'b', 'c'].map(makePeer);
  mm.join(a);
  mm.join(b);
  mm.next(a);
  mm.next(b);
  const message = a.inbox.at(-1);
  assert.ok(message?.type === 'reconnect_offer' && message.offer);
  const id = message.offer.id;
  mm.respondToReconnect(a, id, true);
  mm.respondToReconnect(b, id, false);
  assert.deepEqual(a.inbox.at(-1), { type: 'reconnect_offer', offer: null });
  assert.deepEqual(b.inbox.at(-1), { type: 'reconnect_offer', offer: null });

  now = 1000;
  mm.sweep();
  assert.equal(mm.queueLength, 2);
  mm.join(c);
  assert.equal(c.partner, a);
});

test('a new match or a departed peer invalidates an outstanding reconnect offer', () => {
  const mm = new Matchmaker();
  const [a, b, c] = ['a', 'b', 'c'].map(makePeer);
  mm.join(a);
  mm.join(b);
  mm.next(a);
  mm.next(b);
  const message = a.inbox.at(-1);
  assert.ok(message?.type === 'reconnect_offer' && message.offer);
  mm.respondToReconnect(a, message.offer.id, true);
  mm.leave(b);
  assert.deepEqual(a.inbox.at(-1), { type: 'reconnect_offer', offer: null });
  mm.join(b);
  const replacement = a.inbox.at(-1);
  assert.ok(replacement?.type === 'reconnect_offer' && replacement.offer);
  assert.notEqual(replacement.offer.id, message.offer.id);
  mm.respondToReconnect(b, message.offer.id, true);
  assert.equal(b.partner, null);
  mm.join(c);
  assert.equal(c.partner, a);
  assert.deepEqual(b.inbox.at(-1), { type: 'reconnect_offer', offer: null });
});

test('a pair kept apart after a report receives no reconnect offer', () => {
  const mm = new Matchmaker();
  const a = makePeer('a');
  const b = makePeer('b');
  mm.join(a);
  mm.join(b);
  mm.keepApart(a, b, 24 * 60 * 60 * 1000);
  mm.next(a);
  mm.join(b);
  assert.deepEqual(a.inbox.at(-1), { type: 'waiting' });
  assert.deepEqual(b.inbox.at(-1), { type: 'waiting' });
});

test('joining twice does not queue a peer twice', () => {
  const mm = new Matchmaker();
  const a = makePeer('a');
  mm.join(a);
  mm.join(a);
  assert.equal(mm.queueLength, 1);
});
