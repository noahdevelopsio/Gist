// Cloudflare's published test secret: every token passes. For local development only.
const TEST_TURNSTILE_SECRET = '1x0000000000000000000000000000000AA';

export interface Config {
  port: number;
  dbPath: string;
  turnstileSecret: string;
  adminPassword: string | null;
  trustProxy: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const config: Config = {
    port: Number(env.PORT ?? 8787),
    dbPath: env.DB_PATH ?? 'gist.sqlite',
    turnstileSecret: env.TURNSTILE_SECRET ?? '',
    adminPassword: env.ADMIN_PASSWORD || null,
    trustProxy: env.TRUST_PROXY === '1',
  };

  if (production) {
    const missing = ['TURNSTILE_SECRET', 'ADMIN_PASSWORD', 'TRUST_PROXY'].filter((k) => !env[k]);
    if (missing.length) throw new Error(`Missing required settings in production: ${missing.join(', ')}`);
  } else if (!config.turnstileSecret) {
    config.turnstileSecret = TEST_TURNSTILE_SECRET;
  }
  return config;
}
