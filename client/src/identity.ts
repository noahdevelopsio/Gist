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
