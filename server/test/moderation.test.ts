import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { AUTO_BAN_DURATION_MS, Moderation } from '../src/moderation.ts';
import type { ReportReason } from '../../shared/protocol.ts';

function setup() {
  let now = 1_000_000;
  const store = new Store(':memory:');
  const moderation = new Moderation(store, () => now);
  const target = { deviceId: 'target-device', ip: '203.0.113.9' };
  const report = (n: number, reason: ReportReason = 'harassment') =>
    moderation.report({
      reason,
      reporter: { deviceId: `reporter-${n}`, ip: `198.51.100.${n}` },
      reported: target,
      messages: [{ from: 'reported', text: 'hi', at: now }],
    });
  return { store, moderation, target, report, advance: (ms: number) => (now += ms) };
}

test('three reports from different people trigger a 24-hour ban', () => {
  const { moderation, target, report, advance } = setup();
  assert.equal(report(1), null);
  assert.equal(report(2), null);
  const ban = report(3);
  assert.ok(ban);
  assert.equal(ban.reason, 'auto_reports');
  assert.ok(moderation.activeBan(target));
  assert.ok(moderation.activeBan({ deviceId: 'new-device', ip: target.ip }), 'IP is banned too');

  advance(AUTO_BAN_DURATION_MS);
  assert.equal(moderation.activeBan(target), null, 'ban expires');
});

test('dismissed reports do not count toward an automatic ban', () => {
  const { store, moderation, report } = setup();
  report(1);
  report(2);
  moderation.dismissReport(store.listOpenReports()[0]);
  assert.equal(report(3), null);
});

test('purge deletes ended and lifted bans but keeps active ones', () => {
  const { store, moderation, report, advance } = setup();
  report(1);
  report(2);
  const expiring = report(3);
  assert.ok(expiring);
  const permanent = moderation.banFromReport(store.listOpenReports()[0], 'permanent');
  assert.ok(permanent);
  const lifted = store.addBan({ deviceId: 'other', ip: '', expiresAt: null, reason: 'admin', reportId: null }, 0);
  moderation.liftBan(lifted);

  store.purge(1_000_000);
  assert.deepEqual(store.listActiveBans(1_000_000).map((b) => b.id).sort(), [expiring.id, permanent.id].sort());

  advance(AUTO_BAN_DURATION_MS);
  store.purge(1_000_000 + AUTO_BAN_DURATION_MS);
  assert.deepEqual(store.listActiveBans(0).map((b) => b.id), [permanent.id], 'only the permanent ban is left');
});

test('repeated reports from the same person do not trigger a ban', () => {
  const { report } = setup();
  assert.equal(report(1), null);
  assert.equal(report(1), null);
  assert.equal(report(1), null);
});

test('reports older than 24 hours do not count', () => {
  const { report, advance } = setup();
  report(1);
  report(2);
  advance(24 * 60 * 60 * 1000 + 1);
  assert.equal(report(3), null);
});

test('"minor" reports from two different people suspend the user until reviewed', () => {
  const { store, moderation, target, report } = setup();
  assert.equal(report(1, 'minor'), null, 'one report is not enough');
  const ban = report(2, 'minor');
  assert.ok(ban);
  assert.equal(ban.reason, 'minor_review');
  assert.equal(ban.expiresAt, null);

  const [first] = store.listOpenReports();
  moderation.dismissReport(first);
  assert.equal(moderation.activeBan(target), null, 'dismissing either report lifts the suspension');
});

test('two "minor" reports from the same person do not suspend', () => {
  const { report } = setup();
  assert.equal(report(1, 'minor'), null);
  assert.equal(report(1, 'minor'), null);
});

test('one "minor" report still counts toward the 3-report auto-ban', () => {
  const { report } = setup();
  report(1, 'minor');
  report(2, 'spam');
  assert.equal(report(3, 'harassment')?.reason, 'auto_reports');
});

test('minor reports are listed before newer reports', () => {
  const { store, report, advance } = setup();
  report(1, 'minor');
  advance(1000);
  report(2, 'spam');
  assert.deepEqual(
    store.listOpenReports().map((r) => r.reason),
    ['minor', 'spam'],
  );
});

test('admin ban from a report replaces the review suspension', () => {
  const { store, moderation, target, report, advance } = setup();
  report(1, 'minor');
  report(2, 'minor');
  const [open] = store.listOpenReports();
  const ban = moderation.banFromReport(open, '7d');
  assert.ok(ban);
  assert.equal(ban.reason, 'admin');
  assert.equal(store.listActiveBans(Date.now()).filter((b) => b.reason === 'minor_review').length, 0);

  advance(6 * 24 * 60 * 60 * 1000);
  assert.ok(moderation.activeBan(target));
  moderation.liftBan(ban);
  assert.equal(moderation.activeBan(target), null);
});

test('a report can only be resolved once', () => {
  const { store, moderation, report } = setup();
  report(1);
  const [open] = store.listOpenReports();
  assert.ok(moderation.banFromReport(open, '24h'));
  assert.equal(moderation.banFromReport(open, 'permanent'), null, 'second ban is refused');
  assert.equal(moderation.dismissReport(open), false, 'dismissing after a ban is refused');
  assert.equal(store.listActiveBans(0).length, 1);
});

test('loopback addresses are never banned', () => {
  const { moderation } = setup();
  for (const reporter of ['a-device', 'c-device']) {
    moderation.report({
      reason: 'minor',
      reporter: { deviceId: reporter, ip: '127.0.0.1' },
      reported: { deviceId: 'b-device', ip: '127.0.0.1' },
      messages: [],
    });
  }
  assert.ok(moderation.activeBan({ deviceId: 'b-device', ip: '127.0.0.1' }));
  assert.equal(moderation.activeBan({ deviceId: 'c-device', ip: '127.0.0.1' }), null);
});
