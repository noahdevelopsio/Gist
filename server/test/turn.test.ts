import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloudflareTurn } from '../src/turn.ts';

const HOUR = 60 * 60 * 1000;
const TURN = [{ urls: ['turn:turn.cloudflare.com:3478'], username: 'u', credential: 'c' }];

test('old TURN credentials are reused only while they are still valid', async (t) => {
  let now = 0;
  let up = true;
  t.mock.method(globalThis, 'fetch', async () => {
    if (!up) throw new Error('offline');
    return new Response(JSON.stringify({ iceServers: TURN }));
  });
  t.mock.method(console, 'error', () => {});
  const servers = cloudflareTurn('id', 'secret', () => now);

  assert.deepEqual(await servers(), TURN);
  up = false;
  now = 3 * HOUR;
  assert.deepEqual(await servers(), TURN, 'refresh failed, cached credentials still valid');
  now = 7.5 * HOUR;
  const fallback = await servers();
  const urls = fallback.flatMap((s) => s.urls);
  assert.ok(urls.every((u) => u.startsWith('stun:')), 'expired credentials are not served');
});
