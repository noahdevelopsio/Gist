import type { AdminBan, AdminReport, BanDuration, ReportReason } from '../../shared/protocol.ts';
import { REPORT_RETENTION_MS } from './db.ts';
import type { RecordRef, Store } from './db.ts';

const HOUR = 60 * 60 * 1000;
export const AUTO_BAN_REPORTERS = 3;
export const AUTO_BAN_WINDOW_MS = 24 * HOUR;
export const AUTO_BAN_DURATION_MS = 24 * HOUR;
// Two people, so one troll alone cannot suspend anyone. Counted over every stored report.
export const MINOR_SUSPEND_REPORTERS = 2;

const DURATIONS: Record<BanDuration, number | null> = {
  '24h': 24 * HOUR,
  '7d': 7 * 24 * HOUR,
  permanent: null,
};

export interface Identity {
  deviceId: string;
  ip: string;
}

export interface ReportInput {
  reason: ReportReason;
  reporter: Identity;
  reported: Identity;
  messages: AdminReport['messages'];
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Loopback addresses (local development) never identify a person, so they are ignored. */
export function identifyingIp(ip: string): string | null {
  return ip && !LOOPBACK.has(ip) ? ip : null;
}

export class Moderation {
  private store: Store;
  private now: () => number;

  constructor(store: Store, now: () => number = Date.now) {
    this.store = store;
    this.now = now;
  }

  activeBan(who: Identity): AdminBan | null {
    return this.store.findActiveBan(who.deviceId, identifyingIp(who.ip), this.now());
  }

  /** Stores the report and returns a new ban to enforce, if the report triggers one. */
  report(input: ReportInput): AdminBan | null {
    const now = this.now();
    const reportId = this.store.addReport(
      {
        reason: input.reason,
        reporterDevice: input.reporter.deviceId,
        reporterIp: identifyingIp(input.reporter.ip) ?? `device:${input.reporter.deviceId}`,
        reportedDevice: input.reported.deviceId,
        reportedIp: identifyingIp(input.reported.ip) ?? '',
        messages: input.messages,
      },
      now,
    );

    if (this.activeBan(input.reported)) return null;

    if (input.reason === 'minor') {
      const minorReporters = this.store.distinctReporters(input.reported.deviceId, now - REPORT_RETENTION_MS, 'minor');
      if (minorReporters >= MINOR_SUSPEND_REPORTERS) {
        return this.ban(input.reported, null, 'minor_review', reportId);
      }
    }

    const reporters = this.store.distinctReporters(input.reported.deviceId, now - AUTO_BAN_WINDOW_MS);
    if (reporters >= AUTO_BAN_REPORTERS) {
      return this.ban(input.reported, now + AUTO_BAN_DURATION_MS, 'auto_reports', reportId);
    }
    return null;
  }

  /** Null if the report is gone or already resolved, so a double click can't make a second ban. */
  banFromReport(report: RecordRef, duration: BanDuration): AdminBan | null {
    return this.store.transaction(() => {
      const now = this.now();
      const target = this.store.getReportTarget(report);
      if (!target || !this.store.resolveReport(report, 'banned', now)) return null;
      this.store.liftReviewBans(target.reportedDevice, now);
      const expiresAt = DURATIONS[duration] === null ? null : now + DURATIONS[duration];
      return this.ban({ deviceId: target.reportedDevice, ip: target.reportedIp }, expiresAt, 'admin', report.id);
    });
  }

  /** Dismissing a report also ends any review suspension of the same user. */
  dismissReport(report: RecordRef): boolean {
    return this.store.transaction(() => {
      const now = this.now();
      const target = this.store.getReportTarget(report);
      if (!target || !this.store.resolveReport(report, 'dismissed', now)) return false;
      this.store.liftReviewBans(target.reportedDevice, now);
      return true;
    });
  }

  liftBan(ban: RecordRef): boolean {
    return this.store.liftBan(ban, this.now());
  }

  private ban(who: Identity, expiresAt: number | null, reason: AdminBan['reason'], reportId: number): AdminBan {
    return this.store.addBan(
      { deviceId: who.deviceId, ip: identifyingIp(who.ip) ?? '', expiresAt, reason, reportId },
      this.now(),
    );
  }
}
