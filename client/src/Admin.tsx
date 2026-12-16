import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { BAN_DURATIONS } from '../../shared/protocol.ts';
import type { AdminBan, AdminReport, BanDuration } from '../../shared/protocol.ts';
import { SERVER_URL } from './config.ts';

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

  const load = useCallback(async (pw: string) => {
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
    }
  }, []);

  const [savedPassword] = useState(password);
  useEffect(() => {
    if (savedPassword) load(savedPassword);
  }, [load, savedPassword]);

  const act = async (path: string, body: unknown = {}) => {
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
      <main className="page admin">
        <h1>Admin</h1>
        <form className="login" onSubmit={submit}>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Admin password"
            aria-label="Admin password"
            autoFocus
          />
          <button className="primary" type="submit">
            Log in
          </button>
        </form>
        {error && <p className="notice">{error}</p>}
      </main>
    );
  }

  return (
    <main className="page admin">
      <div className="admin-header">
        <h1>Reports ({reports.length})</h1>
        <button onClick={() => load(password)}>Refresh</button>
      </div>
      {error && <p className="notice">{error}</p>}
      {reports.length === 0 && <p className="muted">No open reports.</p>}

      {reports.map((r) => (
        <article key={r.id} className={`report ${r.reason === 'minor' ? 'urgent' : ''}`}>
          <header>
            <span className="badge">{r.reason}</span>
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
              <button key={d} className="danger" onClick={() => act(`/reports/${r.id}/ban`, { duration: d })}>
                Ban {d}
              </button>
            ))}
            <button onClick={() => act(`/reports/${r.id}/dismiss`)}>Dismiss</button>
          </div>
        </article>
      ))}

      <h2>Active bans ({bans.length})</h2>
      {bans.length === 0 && <p className="muted">No active bans.</p>}
      {bans.length > 0 && (
        <table className="bans">
          <thead>
            <tr>
              <th>Device</th>
              <th>Reason</th>
              <th>Since</th>
              <th>Until</th>
              <th />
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
                  <button onClick={() => act(`/bans/${b.id}/lift`)}>Lift</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
