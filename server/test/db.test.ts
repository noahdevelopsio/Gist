import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/db.ts';

const ban = (deviceId: string) => ({ deviceId, ip: '', expiresAt: null, reason: 'admin' as const, reportId: null });

test('IDs of deleted bans are never given to new bans', () => {
  const store = new Store(':memory:');
  store.addBan(ban('a'), 0);
  const newest = store.addBan(ban('b'), 0);
  store.liftBan(newest, 1);
  store.purge(2);
  assert.ok(store.addBan(ban('c'), 3).id > newest.id);
});

test('an existing database is migrated without losing rows or reusing IDs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gist-db-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'gist.sqlite');

  // The schema as it was before IDs were made permanent.
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE reports (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, reason TEXT NOT NULL,
      reporter_device TEXT NOT NULL, reporter_ip TEXT NOT NULL, reported_device TEXT NOT NULL,
      reported_ip TEXT NOT NULL, messages TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open');
    CREATE TABLE bans (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, device_id TEXT NOT NULL,
      ip TEXT NOT NULL, expires_at INTEGER, reason TEXT NOT NULL, report_id INTEGER, lifted_at INTEGER);
    INSERT INTO reports VALUES (7, 100, 'spam', 'r', 'r-ip', 'x', 'x-ip', '[]', 'open');
    INSERT INTO bans VALUES (5, 100, 'x', '203.0.113.1', NULL, 'admin', 7, NULL);
  `);
  old.close();

  const store = new Store(path);
  const reports = store.listOpenReports();
  assert.deepEqual(reports.map((r) => [r.id, r.reason, r.reportedDevice]), [[7, 'spam', 'x']]);
  const bans = store.listActiveBans(200);
  assert.deepEqual(bans.map((b) => [b.id, b.deviceId, b.ip, b.reportId]), [[5, 'x', '203.0.113.1', 7]]);
  assert.ok(store.findActiveBan('x', null, 200), 'migrated ban still enforced');

  store.liftBan({ id: 5, createdAt: 100 }, 300);
  store.purge(400);
  assert.equal(store.addBan(ban('y'), 500).id, 6, 'ID 5 is not reused after being purged');

  assert.ok(store.resolveReport({ id: 7, createdAt: 100 }, 'dismissed', 450), 'resolved_at column was added');
  assert.equal(store.listResolvedReports(10)[0].resolvedAt, 450);
  store.close();

  const again = new Store(path);
  assert.equal(again.addBan(ban('z'), 600).id, 7, 'reopening does not migrate twice');
  again.close();
});

test('a version 1 database gains the resolved_at column', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gist-db-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'gist.sqlite');

  const v1 = new DatabaseSync(path);
  v1.exec(`
    CREATE TABLE reports (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, reason TEXT NOT NULL,
      reporter_device TEXT NOT NULL, reporter_ip TEXT NOT NULL, reported_device TEXT NOT NULL,
      reported_ip TEXT NOT NULL, messages TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open');
    INSERT INTO reports VALUES (3, 100, 'spam', 'r', 'r-ip', 'x', 'x-ip', '[]', 'banned');
    PRAGMA user_version = 1;
  `);
  v1.close();

  const store = new Store(path);
  assert.deepEqual(store.listResolvedReports(10).map((r) => [r.id, r.status, r.resolvedAt]), [[3, 'banned', null]]);
  store.close();
});

test('device history lists every report against the device, newest first', () => {
  const store = new Store(':memory:');
  const report = (device: string, at: number) =>
    store.addReport({ reason: 'spam', reporterDevice: 'r', reporterIp: '', reportedDevice: device, reportedIp: '', messages: [] }, at);
  report('x', 1);
  report('other', 2);
  report('x', 3);
  assert.deepEqual(store.reportsAgainst('x').map((r) => r.createdAt), [3, 1]);
  store.addBan(ban('x'), 4);
  assert.equal(store.activeBansFor('x', 5).length, 1);
  assert.equal(store.activeBansFor('other', 5).length, 0);
});

test('an action naming a reused ID with an old creation time does nothing', () => {
  const store = new Store(':memory:');
  const reused = store.addBan(ban('new'), 500);
  assert.equal(store.liftBan({ id: reused.id, createdAt: 100 }, 600), false);
  assert.ok(store.findActiveBan('new', null, 600));
  assert.equal(store.liftBan(reused, 600), true);
});
