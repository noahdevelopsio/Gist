// Cloudflare's published test secret: every token passes. For local development only.
const TEST_TURNSTILE_SECRET = '1x0000000000000000000000000000000AA';

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  turnstileSecret: string;
  adminPassword: string | null;
  trustProxy: boolean;
  allowedOrigins: string[] | null;
  turn: { keyId: string; keySecret: string } | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const origins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

  const config: Config = {
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? '127.0.0.1',
    dbPath: env.DB_PATH ?? 'gist.sqlite',
    turnstileSecret: env.TURNSTILE_SECRET ?? '',
    adminPassword: env.ADMIN_PASSWORD || null,
    trustProxy: env.TRUST_PROXY === '1',
    allowedOrigins: origins.length ? origins : null,
    turn: env.TURN_KEY_ID && env.TURN_KEY_SECRET ? { keyId: env.TURN_KEY_ID, keySecret: env.TURN_KEY_SECRET } : null,
  };

  if (production) {
    const required = ['TURNSTILE_SECRET', 'ADMIN_PASSWORD', 'TRUST_PROXY', 'ALLOWED_ORIGINS'];
    const missing = required.filter((k) => !env[k]);
    if (missing.length) throw new Error(`Missing required settings in production: ${missing.join(', ')}`);
  } else if (!config.turnstileSecret) {
    config.turnstileSecret = TEST_TURNSTILE_SECRET;
  }
  return config;
}
