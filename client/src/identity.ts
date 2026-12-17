const DEVICE_KEY = 'gist.deviceId';
const AGE_KEY = 'gist.ageConfirmedAt';
const AGE_VALID_MS = 30 * 24 * 60 * 60 * 1000;

/** A random ID kept in this browser, used for bans and the no-repeat rule. */
export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export function ageConfirmed(): boolean {
  const at = Number(localStorage.getItem(AGE_KEY));
  return at > 0 && Date.now() - at < AGE_VALID_MS;
}

export function confirmAge(): void {
  localStorage.setItem(AGE_KEY, String(Date.now()));
}

const PASS_KEY = 'gist.verifiedPass';
// Treat the pass as gone a minute early, so it doesn't expire between showing Start and pressing it.
const PASS_MARGIN_MS = 60_000;

/** The server's "already passed the bot check" pass, kept for this tab only. */
export function verifiedPass(): string | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PASS_KEY) ?? 'null') as { pass: string; expiresAt: number } | null;
    return saved && saved.expiresAt - PASS_MARGIN_MS > Date.now() ? saved.pass : null;
  } catch {
    return null;
  }
}

export function savePass(pass: string, expiresAt: number): void {
  sessionStorage.setItem(PASS_KEY, JSON.stringify({ pass, expiresAt }));
}

export function clearPass(): void {
  sessionStorage.removeItem(PASS_KEY);
}
