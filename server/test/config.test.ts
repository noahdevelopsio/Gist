import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';

const good = {
  NODE_ENV: 'production',
  TURNSTILE_SECRET: '0x4AAAAAAAreal-secret',
  ADMIN_PASSWORD: 'a-long-password',
  TRUST_PROXY: '1',
  ALLOWED_ORIGINS: 'https://gisty.pages.dev',
};

test('production starts with safe settings', () => {
  const config = loadConfig(good);
  assert.deepEqual(config.allowedOrigins, ['https://gisty.pages.dev']);
  assert.equal(config.trustProxy, true);
});

test('production refuses Cloudflare test secrets', () => {
  for (const secret of ['1x0000000000000000000000000000000AA', '2x0000000000000000000000000000000AA']) {
    assert.throws(() => loadConfig({ ...good, TURNSTILE_SECRET: secret }), /test key/);
  }
});

test('production refuses origins that would allow any site', () => {
  for (const origins of [',', ' , ', 'gisty.pages.dev', 'https://gisty.pages.dev/app']) {
    assert.throws(() => loadConfig({ ...good, ALLOWED_ORIGINS: origins }), /ALLOWED_ORIGINS/);
  }
});

test('production refuses TRUST_PROXY other than 1', () => {
  assert.throws(() => loadConfig({ ...good, TRUST_PROXY: '0' }), /TRUST_PROXY/);
});

test('NTFY_URL must be an https address', () => {
  assert.equal(loadConfig({ ...good, NTFY_URL: 'https://ntfy.sh/topic' }).ntfyUrl, 'https://ntfy.sh/topic');
  assert.equal(loadConfig(good).ntfyUrl, null);
  for (const url of ['ntfy.sh/topic', 'http://ntfy.sh/topic']) {
    assert.throws(() => loadConfig({ ...good, NTFY_URL: url }), /NTFY_URL/);
  }
});

test('development falls back to the test secret', () => {
  assert.equal(loadConfig({}).turnstileSecret, '1x0000000000000000000000000000000AA');
});
