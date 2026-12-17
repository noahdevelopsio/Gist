import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { BAN_DURATIONS } from '../../shared/protocol.ts';
import type { AdminBan, AdminReport, BanDuration } from '../../shared/protocol.ts';
import { SERVER_URL } from './config.ts';
import { REASON_LABELS } from './reasons.ts';
import { Icon } from './Shell.tsx';

const PASSWORD_KEY = 'gist.adminPassword';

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

export function Admin() {
  const [password, setPassword] = useState(() => sessionStorage.getItem(PASSWORD_KEY) ?? '');
  const [loggedIn, setLoggedIn] = useState(false);
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [bans, setBans] = useState<AdminBan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (pw: string) => {
    setLoading(true);
    try {
      const [r, b] = await Promise.all([
        api<AdminReport[]>(pw, '/reports'),
        api<AdminBan[]>(pw, '/bans'),
      ]);
      setReports(r);
      setBans(b);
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
  }, []);

  const [savedPassword] = useState(password);
  useEffect(() => {
    if (savedPassword) load(savedPassword);
  }, [load, savedPassword]);

  const act = async (path: string, body: { createdAt: number; duration?: BanDuration }) => {
    try {
      await api(password, path, body);
      await load(password);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!loggedIn) {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      load(password);
    };
    return (
      <main id="main-content" className="wrap page admin-login" tabIndex={-1}>
        <a href="#/" className="back"><Icon name="back" /> Back to Gist</a>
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
        <a href="#/" className="back"><Icon name="back" /> Back to Gist</a>
        <h1>Moderation</h1>
        <button onClick={() => load(password)} disabled={loading}><Icon name="refresh" /> {loading ? 'Refreshing…' : 'Refresh'}</button>
      </header>
      {error && <p className="notice" role="alert">{error}</p>}
      <section className="admin-section" aria-labelledby="reports-title">
        <h2 id="reports-title">Open reports <span className="count">{reports.length}</span></h2>
        {reports.length === 0 && <p className="muted admin-empty">No open reports.</p>}

        {reports.map((r) => (
          <article key={r.id} className={`report ${r.reason === 'minor' ? 'urgent' : ''}`}>
            <header>
              <span className="badge">{REASON_LABELS[r.reason]}</span>
              <span className="muted">{when(r.createdAt)}</span>
              <span className="muted">
                Reported device {short(r.reportedDevice)} · {r.reportsAgainstDevice} report
                {r.reportsAgainstDevice === 1 ? '' : 's'} in total
              </span>
            </header>
            {r.messages.length > 0 ? (
              <ol className="transcript">
                {r.messages.map((m, i) => (
                  <li key={i} className={m.from}>
                    <strong>{m.from === 'reported' ? 'Reported' : 'Reporter'}:</strong> {m.text}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted">No text messages in this chat.</p>
            )}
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
      </section>
      <section className="admin-section" aria-labelledby="bans-title">
        <h2 id="bans-title">Active bans <span className="count">{bans.length}</span></h2>
        {bans.length === 0 && <p className="muted admin-empty">No active bans.</p>}
        {bans.length > 0 && (
          <div className="table-scroll" role="region" aria-labelledby="bans-title" tabIndex={0}>
            <table className="bans" aria-labelledby="bans-title">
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
                    <td>{short(b.deviceId)}</td>
                    <td>{b.reason === 'minor_review' ? 'awaiting review' : b.reason.replace('_', ' ')}</td>
                    <td>{when(b.createdAt)}</td>
                    <td>{b.expiresAt ? when(b.expiresAt) : b.reason === 'minor_review' ? 'review' : 'permanent'}</td>
                    <td>
                      <button onClick={() => act(`/bans/${b.id}/lift`, { createdAt: b.createdAt })}>Lift</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
