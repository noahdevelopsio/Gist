import { DatabaseSync } from 'node:sqlite';
import type { AdminBan, AdminReport, CountryActivity, ReportReason } from '../../shared/protocol.ts';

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

/**
 * How moderators name a report or ban. IDs from before the AUTOINCREMENT migration may be
 * reused, so an action also has to match the creation time the admin page was shown.
 */
export interface RecordRef {
  id: number;
  createdAt: number;
}

export interface ReportTarget {
  reportedDevice: string;
  reportedIp: string;
}

// AUTOINCREMENT so IDs are never reused after rows are purged: an admin page left
// open must never act on a newer report or ban that inherited an old ID.
const TABLES = {
  reports: `(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    reason TEXT NOT NULL,
    reporter_device TEXT NOT NULL,
    reporter_ip TEXT NOT NULL,
    reported_device TEXT NOT NULL,
    reported_ip TEXT NOT NULL,
    messages TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    resolved_at INTEGER
  )`,
  bans: `(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    ip TEXT NOT NULL,
    expires_at INTEGER,
    reason TEXT NOT NULL,
    report_id INTEGER,
    lifted_at INTEGER
  )`,
};

const INDEXES = `
  CREATE INDEX IF NOT EXISTS reports_reported ON reports (reported_device, created_at);
  CREATE INDEX IF NOT EXISTS bans_device ON bans (device_id);
  CREATE INDEX IF NOT EXISTS bans_ip ON bans (ip);
`;

const SCHEMA_VERSION = 2;

const ACTIVE_BAN = 'lifted_at IS NULL AND (expires_at IS NULL OR expires_at > :now)';

const REPORT_COLUMNS = `r.*, (SELECT COUNT(*) FROM reports x WHERE x.reported_device = r.reported_device) AS against`;

function toReport(row: Row): AdminReport {
  return {
    id: row.id as number,
    createdAt: row.created_at as number,
    reason: row.reason as ReportReason,
    status: row.status as AdminReport['status'],
    resolvedAt: (row.resolved_at as number | null) ?? null,
    reporterDevice: row.reporter_device as string,
    reportedDevice: row.reported_device as string,
    messages: JSON.parse(row.messages as string) as TranscriptLine[],
    reportsAgainstDevice: row.against as number,
  };
}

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
    for (const [name, columns] of Object.entries(TABLES)) {
      this.db.exec(`CREATE TABLE IF NOT EXISTS ${name} ${columns}`);
    }
    this.migrate();
    this.db.exec(INDEXES);
    // Hourly aggregate counters, independent of the moderation schema.
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS activity_hours (
      hour INTEGER PRIMARY KEY,
      peak INTEGER NOT NULL DEFAULT 0,
      chats INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS activity_devices (
      country TEXT NOT NULL,
      device_hash TEXT NOT NULL,
      last_seen INTEGER NOT NULL,
      ip_lookup INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (country, device_hash)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS activity_devices_seen ON activity_devices (last_seen);`);
      // Older country rows came from an untrusted request header. Preserve
      // them until normal expiry, but exclude them from country totals.
      if (!this.columns('activity_devices').includes('ip_lookup')) {
        this.db.exec('ALTER TABLE activity_devices ADD COLUMN ip_lookup INTEGER NOT NULL DEFAULT 0');
      }
    } catch (err) {
      console.error('Activity schema initialization failed:', err);
    }
  }

  private columns(table: string): string[] {
    return (this.db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((c) => c.name as string);
  }

  /**
   * Version 1: rebuild tables made before AUTOINCREMENT, keeping every row and ID.
   * Version 2: record when a report was resolved.
   */
  private migrate(): void {
    const version = (this.db.prepare('PRAGMA user_version').get() as Row).user_version as number;
    if (version >= SCHEMA_VERSION) return;

    this.db.exec('BEGIN');
    try {
      for (const [name, columns] of Object.entries(TABLES)) {
        const row = this.db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) as Row;
        if (/AUTOINCREMENT/i.test(row.sql as string)) continue;
        const names = this.columns(name).join(', ');
        this.db.exec(`
          CREATE TABLE ${name}_new ${columns};
          INSERT INTO ${name}_new (${names}) SELECT ${names} FROM ${name};
          DROP TABLE ${name};
          ALTER TABLE ${name}_new RENAME TO ${name};
        `);
      }
      if (!this.columns('reports').includes('resolved_at')) {
        this.db.exec('ALTER TABLE reports ADD COLUMN resolved_at INTEGER');
      }
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }

  recordOnline(hour: number, count: number): void {
    if (count === 0) return;
    this.db.prepare(`
      INSERT INTO activity_hours (hour, peak) VALUES (?, ?)
      ON CONFLICT(hour) DO UPDATE SET peak = excluded.peak
      WHERE excluded.peak > activity_hours.peak
    `).run(hour, count);
  }

  recordChat(hour: number): void {
    this.db.prepare(`
      INSERT INTO activity_hours (hour, chats) VALUES (?, 1)
      ON CONFLICT(hour) DO UPDATE SET chats = activity_hours.chats + 1
    `).run(hour);
  }

  activitySince(hour: number): { peak: number; chats: number } {
    const row = this.db.prepare(`
      SELECT COALESCE(MAX(peak), 0) AS peak, COALESCE(SUM(chats), 0) AS chats
      FROM activity_hours WHERE hour >= ?
    `).get(hour) as { peak: number; chats: number };
    return { peak: row.peak, chats: row.chats };
  }

  purgeActivity(beforeHour: number): void {
    this.db.prepare('DELETE FROM activity_hours WHERE hour < ?').run(beforeHour);
    this.db.prepare('DELETE FROM activity_devices WHERE last_seen < ?').run(beforeHour);
  }

  recordVisitor(country: string, deviceHash: string, hour: number): void {
    this.db.prepare(`
      INSERT INTO activity_devices (country, device_hash, last_seen, ip_lookup) VALUES (?, ?, ?, 1)
      ON CONFLICT(country, device_hash) DO UPDATE SET last_seen = excluded.last_seen, ip_lookup = 1
      WHERE activity_devices.ip_lookup = 0 OR excluded.last_seen > activity_devices.last_seen
    `).run(country, deviceHash, hour);
  }

  countriesSince(hour: number): CountryActivity[] {
    return this.db.prepare(`
      SELECT country, COUNT(*) AS devices
      FROM activity_devices WHERE last_seen >= ? AND ip_lookup = 1
      GROUP BY country ORDER BY devices DESC, country ASC
    `).all(hour) as unknown as CountryActivity[];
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

  liftBan(ref: RecordRef, now: number): boolean {
    return (
      this.db
        .prepare('UPDATE bans SET lifted_at = ? WHERE id = ? AND created_at = ? AND lifted_at IS NULL')
        .run(now, ref.id, ref.createdAt).changes > 0
    );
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

  getReportTarget(ref: RecordRef): ReportTarget | null {
    const row = this.db
      .prepare('SELECT reported_device, reported_ip FROM reports WHERE id = ? AND created_at = ?')
      .get(ref.id, ref.createdAt) as Row | undefined;
    return row ? { reportedDevice: row.reported_device as string, reportedIp: row.reported_ip as string } : null;
  }

  /** Closes an open report. False if it is gone or already resolved. */
  resolveReport(ref: RecordRef, status: Exclude<AdminReport['status'], 'open'>, now: number): boolean {
    return (
      this.db
        .prepare(`UPDATE reports SET status = ?, resolved_at = ? WHERE id = ? AND created_at = ? AND status = 'open'`)
        .run(status, now, ref.id, ref.createdAt).changes > 0
    );
  }

  /** Runs fn atomically: if it throws, none of its writes are kept. */
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Open reports, "minor" first, then newest first. */
  listOpenReports(): AdminReport[] {
    const rows = this.db
      .prepare(
        `SELECT ${REPORT_COLUMNS} FROM reports r WHERE status = 'open'
         ORDER BY reason = 'minor' DESC, created_at DESC`,
      )
      .all() as Row[];
    return rows.map(toReport);
  }

  /** Banned or dismissed reports, most recently resolved first. */
  listResolvedReports(limit: number): AdminReport[] {
    const rows = this.db
      .prepare(
        `SELECT ${REPORT_COLUMNS} FROM reports r WHERE status != 'open'
         ORDER BY resolved_at IS NULL, resolved_at DESC, created_at DESC LIMIT ?`,
      )
      .all(limit) as Row[];
    return rows.map(toReport);
  }

  /** Every stored report against a device, newest first. */
  reportsAgainst(deviceId: string): AdminReport[] {
    const rows = this.db
      .prepare(`SELECT ${REPORT_COLUMNS} FROM reports r WHERE reported_device = ? ORDER BY created_at DESC`)
      .all(deviceId) as Row[];
    return rows.map(toReport);
  }

  activeBansFor(deviceId: string, now: number): AdminBan[] {
    const rows = this.db
      .prepare(`SELECT * FROM bans WHERE ${ACTIVE_BAN} AND device_id = :device ORDER BY created_at DESC`)
      .all({ now, device: deviceId });
    return (rows as Row[]).map(toBan);
  }

  /** Deletes reports past their retention period and bans that have ended or been lifted. */
  purge(now: number): void {
    this.db.prepare('DELETE FROM reports WHERE created_at < ?').run(now - REPORT_RETENTION_MS);
    this.db.prepare('DELETE FROM bans WHERE lifted_at IS NOT NULL OR expires_at <= ?').run(now);
  }
}
