import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { Reader } from 'maxmind';
import type { CountryResponse } from 'maxmind';

/** Load the local country database once. Missing data must never stop chats. */
export function loadCountryLookup(path: string): (ip: string) => string | null {
  let reader: Reader<CountryResponse>;
  try {
    reader = new Reader<CountryResponse>(readFileSync(path));
  } catch (err) {
    console.warn('Country database unavailable:', err);
    return () => null;
  }
  return (ip) => {
    if (!isIP(ip)) return null;
    const code = reader.get(ip)?.country?.iso_code;
    return code && code !== 'ZZ' ? code : null;
  };
}
