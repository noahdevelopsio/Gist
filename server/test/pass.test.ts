import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PASS_TTL_MS, createPasses } from '../src/pass.ts';

test('a pass works for its device and IP until it expires', () => {
  let now = 0;
  const passes = createPasses(() => now);
  const { pass, expiresAt } = passes.issue('device-1', '198.51.100.1');
  assert.equal(expiresAt, PASS_TTL_MS);

  assert.equal(passes.check(pass, 'device-1', '198.51.100.1'), true);
  assert.equal(passes.check(pass, 'device-2', '198.51.100.1'), false, 'other device');
  assert.equal(passes.check(pass, 'device-1', '198.51.100.2'), false, 'other IP');

  now = PASS_TTL_MS;
  assert.equal(passes.check(pass, 'device-1', '198.51.100.1'), false, 'expired');
});

test('tampered, foreign or malformed passes are refused', () => {
  const passes = createPasses();
  const { pass } = passes.issue('device-1', '');
  const [body, sig] = pass.split('.');
  const forged = Buffer.from(JSON.stringify({ d: 'device-1', i: '', e: Date.now() + 10 ** 9 })).toString('base64url');

  assert.equal(passes.check(`${forged}.${sig}`, 'device-1', ''), false, 'changed body');
  assert.equal(createPasses().check(pass, 'device-1', ''), false, 'signed by another server key');
  for (const bad of ['', 'abc', `${body}.`, `${body}.${sig}.x`]) assert.equal(passes.check(bad, 'device-1', ''), false);
});
