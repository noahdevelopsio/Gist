import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { BAN_DURATIONS } from '../../shared/protocol.ts';
import type { AdminBan, AdminDeviceHistory, AdminReport, AdminStats, BanDuration } from '../../shared/protocol.ts';
import { SERVER_URL } from './config.ts';
import { REASON_LABELS } from './reasons.ts';
import { Icon } from './Shell.tsx';

const PASSWORD_KEY = 'gist.adminPassword';
const STATS_REFRESH_MS = 10_000;
const CLOCK_TICK_MS = 30_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (code: string) => code === 'XX' ? 'Unknown location'
  : code === 'T1' ? 'Tor network' : countryNames.of(code) ?? code;

class AuthError extends Error {}

async function api<T>(password: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${SERVER_URL}/api/admin${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${password}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401) throw new AuthError(data.error ?? 'Wrong password.');
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status}).`);
  return data;
}

const short = (id: string) => id.slice(0, 8);
const when = (t: number) => new Date(t).toLocaleString();

function timeLeft(until: number, now: number): string {
  const ms = until - now;
  if (ms < MINUTE) return 'ends in under a minute';
  if (ms < HOUR) return `ends in ${Math.floor(ms / MINUTE)} min`;
  if (ms < 48 * HOUR) return `ends in ${Math.floor(ms / HOUR)}h`;
  return `ends in ${Math.floor(ms / (24 * HOUR))} days`;
}

const banReason = (b: AdminBan) => (b.reason === 'minor_review' ? 'awaiting review' : b.reason.replace('_', ' '));
const outcome = (r: AdminReport) => (r.status === 'banned' ? 'Banned' : r.status === 'dismissed' ? 'Dismissed' : 'Open');

function DeviceButton({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  return (
    <button type="button" className="link-button" title="Show this device's history"
      onClick={(e) => {
        // Inside a <summary>, a click would also open or close the report.
        e.preventDefault();
        onOpen(id);
      }}>
      {short(id)}
    </button>
  );
}

function Transcript({ report }: { report: AdminReport }) {
  if (report.messages.length === 0) return <p className="muted">No text messages in this chat.</p>;
  return (
    <ol className="transcript">
      {report.messages.map((m, i) => (
        <li key={i} className={m.from}>
          <strong>{m.from === 'reported' ? 'Reported' : 'Reporter'}:</strong> {m.text}
        </li>
      ))}
    </ol>
  );
}

/** A resolved or historical report: one line, with the chat behind a toggle. */
function ReportSummary({ report, onDevice }: { report: AdminReport; onDevice?: (id: string) => void }) {
  return (
    <details className="report-summary">
      <summary>
        <span className="badge">{REASON_LABELS[report.reason]}</span>
        <span className={`outcome ${report.status}`}>{outcome(report)}</span>
        <span className="muted">
          reported {when(report.createdAt)}
          {report.resolvedAt && ` · resolved ${when(report.resolvedAt)}`}
        </span>
        {onDevice && (
          <span className="muted">
            device <DeviceButton id={report.reportedDevice} onOpen={onDevice} />
          </span>
        )}
      </summary>
      <Transcript report={report} />
    </details>
  );
}

function BansTable({ bans, now, title, onDevice, onLift }: {
  bans: AdminBan[];
  now: number;
  title: string;
  onDevice?: (id: string) => void;
  onLift: (ban: AdminBan) => void;
}) {
  return (
    <div className="table-scroll" role="region" aria-labelledby={title} tabIndex={0}>
      <table className="bans" aria-labelledby={title}>
        <thead>
          <tr>
            <th scope="col">Device</th>
            <th scope="col">Reason</th>
            <th scope="col">Since</th>
            <th scope="col">Until</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {bans.map((b) => (
            <tr key={b.id}>
              <td>{onDevice ? <DeviceButton id={b.deviceId} onOpen={onDevice} /> : short(b.deviceId)}</td>
              <td>{banReason(b)}</td>
              <td>{when(b.createdAt)}</td>
              <td>
                {b.expiresAt ? (
                  <>
                    <strong>{timeLeft(b.expiresAt, now)}</strong>
                    <span className="muted until">{when(b.expiresAt)}</span>
                  </>
                ) : b.reason === 'minor_review' ? 'until reviewed' : 'permanent'}
              </td>
              <td>
                <button onClick={() => onLift(b)}>Lift</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({ id, title, count, children }: { id: string; title: string; count?: number; children: ReactNode }) {
  return (
    <section className="admin-section" aria-labelledby={id}>
      <h2 id={id}>
        {title} {count !== undefined && <span className="count">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

export function Admin() {
  const [password, setPassword] = useState(() => sessionStorage.getItem(PASSWORD_KEY) ?? '');
  const [loggedIn, setLoggedIn] = useState(false);
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [resolved, setResolved] = useState<AdminReport[]>([]);
  const [bans, setBans] = useState<AdminBan[]>([]);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [device, setDevice] = useState<AdminDeviceHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(Date.now);
  const deviceRef = useRef<HTMLElement>(null);

  // Each open, refresh or close starts a new request number; only the latest one's answer is shown,
  // so a slow response can't replace a newer choice or reopen a closed panel.
  const deviceRequest = useRef(0);
  // The device the moderator chose last, read when a refresh starts rather than when an action
  // was clicked, so a refresh after Lift can't bring back a panel that was closed or switched since.
  const selectedDevice = useRef<string | null>(null);

  /** False if a newer request or a close made this one stale. */
  const loadDevice = useCallback(async (pw: string, id: string): Promise<boolean> => {
    const request = ++deviceRequest.current;
    try {
      const history = await api<AdminDeviceHistory>(pw, `/device?id=${encodeURIComponent(id)}`);
      if (request !== deviceRequest.current) return false;
      setDevice(history);
      return true;
    } catch (err) {
      if (request !== deviceRequest.current) return false;
      throw err;
    }
  }, []);

  const closeDevice = () => {
    selectedDevice.current = null;
    deviceRequest.current++;
    setDevice(null);
  };

  const load = useCallback(async (pw: string) => {
    setLoading(true);
    const deviceId = selectedDevice.current;
    try {
      const [r, done, b, s] = await Promise.all([
        api<AdminReport[]>(pw, '/reports'),
        api<AdminReport[]>(pw, '/reports/resolved'),
        api<AdminBan[]>(pw, '/bans'),
        api<AdminStats>(pw, '/stats'),
        deviceId ? loadDevice(pw, deviceId) : null,
      ]);
      setReports(r);
      setResolved(done);
      setBans(b);
      setStats(s);
      setNow(Date.now());
      setLoggedIn(true);
      setError(null);
      sessionStorage.setItem(PASSWORD_KEY, pw);
    } catch (err) {
      if (err instanceof AuthError) {
        setLoggedIn(false);
        sessionStorage.removeItem(PASSWORD_KEY);
      }
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [loadDevice]);

  const [savedPassword] = useState(password);
  useEffect(() => {
    if (savedPassword) load(savedPassword);
  }, [load, savedPassword]);

  // Only the counts and clock update on their own, so a list never changes under the moderator's cursor.
  useEffect(() => {
    if (!loggedIn) return;
    const stats = setInterval(() => {
      if (!document.hidden) api<AdminStats>(password, '/stats').then(setStats, () => {});
    }, STATS_REFRESH_MS);
    const clock = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => {
      clearInterval(stats);
      clearInterval(clock);
    };
  }, [loggedIn, password]);

  const openDevice = async (id: string) => {
    selectedDevice.current = id;
    try {
      if (!(await loadDevice(password, id))) return;
      setError(null);
      requestAnimationFrame(() => deviceRef.current?.focus());
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const act = async (path: string, body: { createdAt: number; duration?: BanDuration }) => {
    try {
      await api(password, path, body);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    await load(password);
  };
  const lift = (b: AdminBan) => act(`/bans/${b.id}/lift`, { createdAt: b.createdAt });

  if (!loggedIn) {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      load(password);
    };
    return (
      <main id="main-content" className="wrap page admin-login" tabIndex={-1}>
        <a href="#/" className="back"><Icon name="back" /> Back to Gisty</a>
        <h1>Moderation</h1>
        <p className="muted">Log in to review reports and manage bans.</p>
        {error && <p className="notice" role="alert">{error}</p>}
        <form className="login" onSubmit={submit}>
          <label htmlFor="admin-password">Admin password</label>
          <input
            id="admin-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          <button className="primary" type="submit" disabled={loading || !password}>
            {loading ? 'Logging in…' : 'Log in'} <Icon name="arrow" />
          </button>
        </form>
      </main>
    );
  }

  return (
    <main id="main-content" className="wrap page admin" tabIndex={-1}>
      <header className="admin-header">
        <a href="#/" className="back"><Icon name="back" /> Back to Gisty</a>
        <h1>Moderation</h1>
        <button onClick={() => load(password)} disabled={loading}>
          <Icon name="refresh" /> {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>
      {error && <p className="notice" role="alert">{error}</p>}
      {stats && (
        <section className="admin-section" aria-labelledby="activity-title">
          <h2 id="activity-title">Activity</h2>
          <dl className="stats" aria-label="Live activity">
            <div><dt>Online</dt><dd>{stats.online.toLocaleString()}</dd></div>
            <div><dt>Waiting</dt><dd>{stats.waiting.toLocaleString()}</dd></div>
            <div><dt>In a chat</dt><dd>{stats.inChat.toLocaleString()}</dd></div>
          </dl>
          <table className="activity-table" aria-label="Activity by period">
            <thead><tr><th scope="col">Period</th><th scope="col">Peak online</th><th scope="col">Chats</th></tr></thead>
            <tbody>
              {[
                ['Last 24 hours', stats.peak24h, stats.chats24h],
                ['Last 7 days', stats.peak7d, stats.chats7d],
                ['Last 30 days', stats.peak30d, stats.chats30d],
              ].map(([period, peak, chats]) => (
                <tr key={period}><th scope="row">{period}</th><td>{peak?.toLocaleString() ?? '—'}</td><td>{chats?.toLocaleString() ?? '—'}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="muted stats-note">{stats.peak24h === null ? 'Activity totals are temporarily unavailable.' : 'Hourly totals are saved across server restarts.'}</p>
          <details className="country-details">
            <summary>Countries <span className="muted">Last 30 days</span></summary>
            <p className="muted stats-note">Distinct verified devices that joined, by approximate IP location.</p>
            {stats.countries?.length ? (
              <table className="activity-table" aria-label="Verified devices by country">
                <thead><tr><th scope="col">Country</th><th scope="col">Devices</th></tr></thead>
                <tbody>{stats.countries.map(({ country, devices }) => (
                  <tr key={country}><th scope="row">{countryName(country)}</th><td>{devices.toLocaleString()}</td></tr>
                ))}</tbody>
              </table>
            ) : <p className="muted admin-empty">{stats.countries === null ? 'Country activity is temporarily unavailable.' : 'No country activity recorded yet.'}</p>}
            <p className="muted stats-note"><a href="https://db-ip.com/" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a></p>
          </details>
        </section>
      )}

      {device && (
        <section className="admin-section device-history" aria-labelledby="device-title" ref={deviceRef} tabIndex={-1}>
          <header className="device-header">
            <h2 id="device-title">Device {short(device.deviceId)}</h2>
            <button type="button" className="icon-button" onClick={closeDevice} aria-label="Close device history">
              <Icon name="close" />
            </button>
          </header>
          <p className="muted">
            {device.reports.length} report{device.reports.length === 1 ? '' : 's'} in the last 30 days. Ended bans
            are deleted, so only active ones are shown.
          </p>
          {device.bans.length > 0 && (
            <BansTable bans={device.bans} now={now} title="device-title" onLift={lift} />
          )}
          {device.reports.map((r) => <ReportSummary key={r.id} report={r} />)}
        </section>
      )}

      <Section id="reports-title" title="Open reports" count={reports.length}>
        {reports.length === 0 && <p className="muted admin-empty">No open reports.</p>}
        {reports.map((r) => (
          <article key={r.id} className={`report ${r.reason === 'minor' ? 'urgent' : ''}`}>
            <header>
              <span className="badge">{REASON_LABELS[r.reason]}</span>
              <span className="muted">{when(r.createdAt)}</span>
              <span className="muted">
                Reported device <DeviceButton id={r.reportedDevice} onOpen={openDevice} /> ·{' '}
                {r.reportsAgainstDevice} report{r.reportsAgainstDevice === 1 ? '' : 's'} in total
              </span>
            </header>
            <Transcript report={r} />
            <div className="actions">
              {BAN_DURATIONS.map((d: BanDuration) => (
                <button key={d} className="danger"
                  onClick={() => act(`/reports/${r.id}/ban`, { createdAt: r.createdAt, duration: d })}>
                  Ban {d}
                </button>
              ))}
              <button onClick={() => act(`/reports/${r.id}/dismiss`, { createdAt: r.createdAt })}>Dismiss</button>
            </div>
          </article>
        ))}
      </Section>

      <Section id="bans-title" title="Active bans" count={bans.length}>
        {bans.length === 0 && <p className="muted admin-empty">No active bans.</p>}
        {bans.length > 0 && <BansTable bans={bans} now={now} title="bans-title" onDevice={openDevice} onLift={lift} />}
      </Section>

      <Section id="resolved-title" title="Recently resolved">
        {resolved.length === 0 && <p className="muted admin-empty">No resolved reports yet.</p>}
        {resolved.map((r) => <ReportSummary key={r.id} report={r} onDevice={openDevice} />)}
      </Section>
    </main>
  );
}
