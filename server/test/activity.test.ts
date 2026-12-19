import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Activity } from '../src/activity.ts';
import { Store } from '../src/db.ts';

const HOUR = 60 * 60 * 1000;

test('activity keeps the peak and chat count for the last 24 hours only', (t) => {
  let now = 0;
  const store = new Store(':memory:');
  t.after(() => store.close());
  const activity = new Activity(store, () => now);
  activity.online(5);
  activity.chatStarted();
  activity.chatStarted();
  now = 3 * HOUR;
  activity.online(2);
  activity.chatStarted();
  assert.deepEqual(activity.last24h(), { peak: 5, chats: 3 });

  now = 25 * HOUR;
  assert.deepEqual(activity.last24h(), { peak: 2, chats: 1 }, 'the first hour has dropped out');
  activity.purge();
  assert.deepEqual(activity.lastDays(7), { peak: 5, chats: 3 });
  now = 8 * 24 * HOUR;
  assert.deepEqual(activity.lastDays(7), { peak: 0, chats: 0 });
  assert.deepEqual(activity.lastDays(30), { peak: 5, chats: 3 });
  now = 30 * 24 * HOUR;
  activity.purge();
  assert.deepEqual(store.activitySince(0), { peak: 2, chats: 1 });
});

test('activity survives reopening the database and continues counting', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gist-activity-'));
  const path = join(dir, 'gist.sqlite');
  let now = 3 * HOUR;
  const first = new Store(path);
  const activity = new Activity(first, () => now);
  activity.online(10);
  activity.chatStarted();
  activity.chatStarted();
  activity.visitor('NG', 'device-one');
  activity.visitor('US', 'device-two');
  first.close();

  const reopened = new Store(path);
  t.after(() => {
    reopened.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const later = new Activity(reopened, () => now);
  later.online(3);
  later.chatStarted();
  later.visitor('NG', 'device-one');
  later.visitor('NG', 'device-three');
  assert.deepEqual(later.countries()?.map(({ country, devices }) => [country, devices]), [['NG', 2], ['US', 1]]);
  assert.deepEqual(later.last24h(), { peak: 10, chats: 3 });
  now += HOUR;
  later.online(12);
  later.chatStarted();
  assert.deepEqual(later.last24h(), { peak: 12, chats: 4 });
  now += 24 * HOUR;
  later.purge();
  assert.deepEqual(later.last24h(), { peak: 0, chats: 0 });
  assert.deepEqual(later.lastDays(30), { peak: 12, chats: 4 });
  now += 30 * 24 * HOUR;
  later.purge();
  assert.deepEqual(later.countries(), []);
  assert.deepEqual(later.lastDays(30), { peak: 0, chats: 0 });
});

test('activity failures are isolated from callers and unavailable totals are explicit', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const fail = () => { throw new Error('simulated SQLite failure'); };
  store.recordOnline = fail;
  store.recordChat = fail;
  store.recordVisitor = fail;
  store.purgeActivity = fail;
  store.activitySince = fail;
  store.countriesSince = fail;
  const activity = new Activity(store);
  assert.doesNotThrow(() => activity.online(3));
  assert.doesNotThrow(() => activity.chatStarted());
  assert.doesNotThrow(() => activity.visitor('NG', 'test-device'));
  assert.doesNotThrow(() => activity.purge());
  assert.deepEqual(activity.last24h(), { peak: null, chats: null });
  assert.equal(activity.countries(), null);
});

test('previous header-based country counts are excluded after migration', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gist-country-migration-'));
  const path = join(dir, 'gist.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE activity_devices (
    country TEXT NOT NULL, device_hash TEXT NOT NULL, last_seen INTEGER NOT NULL,
    PRIMARY KEY(country, device_hash)
  ) WITHOUT ROWID;
  INSERT INTO activity_devices VALUES ('US', 'old-hash', 100);`);
  old.close();
  const store = new Store(path);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.deepEqual(store.countriesSince(100), []);
  store.recordVisitor('NG', 'new-hash', 100);
  assert.deepEqual(store.countriesSince(100).map(({ country, devices }) => [country, devices]), [['NG', 1]]);
});
