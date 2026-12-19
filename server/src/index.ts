import { noAlert, ntfyAlert } from './alert.ts';
import { loadConfig } from './config.ts';
import { loadCountryLookup } from './country.ts';
import { createServer } from './server.ts';
import { cloudflareTurn, stunOnly } from './turn.ts';
import { cloudflareVerifier } from './turnstile.ts';

const config = loadConfig();
const adminPage = config.allowedOrigins ? `${config.allowedOrigins[0]}/#/admin` : null;
const server = await createServer({
  alert: config.ntfyUrl ? ntfyAlert(config.ntfyUrl, adminPage) : noAlert,
  port: config.port,
  host: config.host,
  dbPath: config.dbPath,
  countryLookup: loadCountryLookup(config.countryDbPath),
  verifyTurnstile: cloudflareVerifier(config.turnstileSecret),
  iceServers: config.turn ? cloudflareTurn(config.turn.keyId, config.turn.keySecret) : stunOnly,
  adminPassword: config.adminPassword,
  trustProxy: config.trustProxy,
  allowedOrigins: config.allowedOrigins,
});

console.log(`Gisty server listening on http://${config.host}:${config.port} (WebSocket at /ws)`);
if (!config.adminPassword) console.log('Admin page disabled: set ADMIN_PASSWORD in server/.env to enable it.');
if (!config.ntfyUrl) console.log('Push alerts off: set NTFY_URL to get urgent reports on your phone.');
if (!config.turn) console.log('TURN relay off: set TURN_KEY_ID and TURN_KEY_SECRET to enable it.');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
