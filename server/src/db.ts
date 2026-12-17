import { DatabaseSync } from 'node:sqlite';
import type { AdminBan, AdminReport, ReportReason } from '../../shared/protocol.ts';

export const REPORT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

type Row = Record<string, unknown>;
type TranscriptLine = AdminReport['messages'][number];

export interface NewReport {
  reason: ReportReason;
  reporterDevice: string;
  reporterIp: string;
  reportedDevice: string;
  reportedIp: string;
  messages: TranscriptLine[];
}

export interface NewBan {
  deviceId: string;
  ip: string;
  expiresAt: number | null;
  reason: AdminBan['reason'];
  reportId: number | null;
}

export interface ReportTarget {
  reportedDevice: string;
  reportedIp: string;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY,
    created_at INTEGER NOT NULL,
    reason TEXT NOT NULL,
    reporter_device TEXT NOT NULL,
    reporter_ip TEXT NOT NULL,
    reported_device TEXT NOT NULL,
    reported_ip TEXT NOT NULL,
    messages TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open'
  );
  CREATE INDEX IF NOT EXISTS reports_reported ON reports (reported_device, created_at);

  CREATE TABLE IF NOT EXISTS bans (
    id INTEGER PRIMARY KEY,
    created_at INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    ip TEXT NOT NULL,
    expires_at INTEGER,
    reason TEXT NOT NULL,
    report_id INTEGER,
    lifted_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS bans_device ON bans (device_id);
  CREATE INDEX IF NOT EXISTS bans_ip ON bans (ip);
`;

const ACTIVE_BAN = 'lifted_at IS NULL AND (expires_at IS NULL OR expires_at > :now)';

function toBan(row: Row): AdminBan {
  return {
    id: row.id as number,
    createdAt: row.created_at as number,
    deviceId: row.device_id as string,
    ip: row.ip as string,
    expiresAt: (row.expires_at as number | null) ?? null,
    reason: row.reason as AdminBan['reason'],
    reportId: (row.report_id as number | null) ?? null,
  };
}

export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  addReport(r: NewReport, now: number): number {
    const result = this.db
      .prepare(
        `INSERT INTO reports (created_at, reason, reporter_device, reporter_ip, reported_device, reported_ip, messages)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(now, r.reason, r.reporterDevice, r.reporterIp, r.reportedDevice, r.reportedIp, JSON.stringify(r.messages));
    return Number(result.lastInsertRowid);
  }

  /** Reporters are counted as different people only if both device and IP differ. Dismissed reports don't count. */
  distinctReporters(reportedDevice: string, since: number, reason?: ReportReason): number {
    const row = this.db
      .prepare(
        `SELECT MIN(COUNT(DISTINCT reporter_device), COUNT(DISTINCT reporter_ip)) AS n
         FROM reports WHERE reported_device = :device AND created_at >= :since AND status != 'dismissed'
         AND (:reason IS NULL OR reason = :reason)`,
      )
      .get({ device: reportedDevice, since, reason: reason ?? null }) as Row;
    return row.n as number;
  }

  addBan(b: NewBan, now: number): AdminBan {
    const result = this.db
      .prepare(
        `INSERT INTO bans (created_at, device_id, ip, expires_at, reason, report_id) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(now, b.deviceId, b.ip, b.expiresAt, b.reason, b.reportId);
    return { id: Number(result.lastInsertRowid), createdAt: now, ...b };
  }

  /** The active ban that ends last (permanent first), matching the device or the IP. */
  findActiveBan(deviceId: string, ip: string | null, now: number): AdminBan | null {
    const row = this.db
      .prepare(
        `SELECT * FROM bans WHERE ${ACTIVE_BAN} AND (device_id = :device OR (:ip IS NOT NULL AND ip = :ip))
         ORDER BY expires_at IS NULL DESC, expires_at DESC LIMIT 1`,
      )
      .get({ now, device: deviceId, ip }) as Row | undefined;
    return row ? toBan(row) : null;
  }

  liftBan(id: number, now: number): boolean {
    return this.db.prepare('UPDATE bans SET lifted_at = ? WHERE id = ? AND lifted_at IS NULL').run(now, id).changes > 0;
  }

  liftReviewBans(deviceId: string, now: number): void {
    this.db
      .prepare(`UPDATE bans SET lifted_at = ? WHERE device_id = ? AND reason = 'minor_review' AND lifted_at IS NULL`)
      .run(now, deviceId);
  }

  listActiveBans(now: number): AdminBan[] {
    const rows = this.db.prepare(`SELECT * FROM bans WHERE ${ACTIVE_BAN} ORDER BY created_at DESC`).all({ now });
    return (rows as Row[]).map(toBan);
  }

  getReportTarget(id: number): ReportTarget | null {
    const row = this.db.prepare('SELECT reported_device, reported_ip FROM reports WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row ? { reportedDevice: row.reported_device as string, reportedIp: row.reported_ip as string } : null;
  }

  setReportStatus(id: number, status: AdminReport['status']): boolean {
    return this.db.prepare('UPDATE reports SET status = ? WHERE id = ?').run(status, id).changes > 0;
  }

  /** Open reports, "minor" first, then newest first. */
  listOpenReports(): AdminReport[] {
    const rows = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM reports x WHERE x.reported_device = r.reported_device) AS against
         FROM reports r WHERE status = 'open'
         ORDER BY reason = 'minor' DESC, created_at DESC`,
      )
      .all() as Row[];
    return rows.map((row) => ({
      id: row.id as number,
      createdAt: row.created_at as number,
      reason: row.reason as ReportReason,
      status: row.status as AdminReport['status'],
      reporterDevice: row.reporter_device as string,
      reportedDevice: row.reported_device as string,
      messages: JSON.parse(row.messages as string) as TranscriptLine[],
      reportsAgainstDevice: row.against as number,
    }));
  }

  /** Deletes reports past their retention period and bans that have ended or been lifted. */
  purge(now: number): void {
    this.db.prepare('DELETE FROM reports WHERE created_at < ?').run(now - REPORT_RETENTION_MS);
    this.db.prepare('DELETE FROM bans WHERE lifted_at IS NOT NULL OR expires_at <= ?').run(now);
  }
}
