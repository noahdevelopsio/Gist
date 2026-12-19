// Cloudflare's published test secret: every token passes. For local development only.
const TEST_TURNSTILE_SECRET = '1x0000000000000000000000000000000AA';
// Cloudflare's always-pass, always-fail and already-spent test secrets.
const TEST_SECRET = /^[123]x0+AA$/;

function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
}

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  countryDbPath: string;
  turnstileSecret: string;
  adminPassword: string | null;
  trustProxy: boolean;
  allowedOrigins: string[] | null;
  turn: { keyId: string; keySecret: string } | null;
  /** ntfy topic URL for push alerts about "minor" reports. */
  ntfyUrl: string | null;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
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
    countryDbPath: env.COUNTRY_DB_PATH ?? (production ? '/var/lib/gist/country.mmdb' : 'country.mmdb'),
    turnstileSecret: env.TURNSTILE_SECRET ?? '',
    adminPassword: env.ADMIN_PASSWORD || null,
    trustProxy: env.TRUST_PROXY === '1',
    allowedOrigins: origins.length ? origins : null,
    turn: env.TURN_KEY_ID && env.TURN_KEY_SECRET ? { keyId: env.TURN_KEY_ID, keySecret: env.TURN_KEY_SECRET } : null,
    ntfyUrl: env.NTFY_URL?.trim() || null,
  };

  if (config.ntfyUrl && !isHttpsUrl(config.ntfyUrl)) {
    throw new Error(`NTFY_URL must be an https address like https://ntfy.sh/your-topic (got: ${config.ntfyUrl})`);
  }

  if (production) {
    const required = ['TURNSTILE_SECRET', 'ADMIN_PASSWORD', 'TRUST_PROXY', 'ALLOWED_ORIGINS'];
    const missing = required.filter((k) => !env[k]);
    if (missing.length) throw new Error(`Missing required settings in production: ${missing.join(', ')}`);

    const problems: string[] = [];
    if (TEST_SECRET.test(config.turnstileSecret)) {
      problems.push('TURNSTILE_SECRET is a Cloudflare test key, so the bot check would do nothing');
    }
    if (!config.trustProxy) problems.push('TRUST_PROXY must be 1 behind Caddy, or IP bans will not work');
    const badOrigins = origins.filter((o) => !isOrigin(o));
    if (!origins.length || badOrigins.length) {
      problems.push(`ALLOWED_ORIGINS must list site addresses like https://gisty.pages.dev (got: ${env.ALLOWED_ORIGINS})`);
    }
    if (problems.length) throw new Error(`Unsafe settings in production:\n- ${problems.join('\n- ')}`);
  } else if (!config.turnstileSecret) {
    config.turnstileSecret = TEST_TURNSTILE_SECRET;
  }
  return config;
}
