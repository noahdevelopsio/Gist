import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const PASS_TTL_MS = 30 * 60 * 1000;

export interface Passes {
  issue(deviceId: string, ip: string): { pass: string; expiresAt: number };
  check(pass: string, deviceId: string, ip: string): boolean;
}

/**
 * Signed proof that a device passed the bot check, so leaving and starting again
 * (or reloading) within 30 minutes needs no new check. Tied to the device and IP,
 * so one solved check cannot be shared across many connections. The key lives only
 * in memory: after a server restart everyone simply verifies again.
 */
export function createPasses(now: () => number = Date.now, key: Buffer = randomBytes(32)): Passes {
  const sign = (body: string) => createHmac('sha256', key).update(body).digest('base64url');

  return {
    issue(deviceId, ip) {
      const expiresAt = now() + PASS_TTL_MS;
      const body = Buffer.from(JSON.stringify({ d: deviceId, i: ip, e: expiresAt })).toString('base64url');
      return { pass: `${body}.${sign(body)}`, expiresAt };
    },
    check(pass, deviceId, ip) {
      const [body, sig, extra] = pass.split('.');
      if (!body || !sig || extra !== undefined) return false;
      const expected = Buffer.from(sign(body));
      const given = Buffer.from(sig);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
      try {
        const { d, i, e } = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
        return d === deviceId && i === ip && typeof e === 'number' && e > now();
      } catch {
        return false;
      }
    },
  };
}
