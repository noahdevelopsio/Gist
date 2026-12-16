import { loadConfig } from './config.ts';
import { createServer } from './server.ts';
import { cloudflareTurn, stunOnly } from './turn.ts';
import { cloudflareVerifier } from './turnstile.ts';

const config = loadConfig();
const server = await createServer({
  port: config.port,
  host: config.host,
  dbPath: config.dbPath,
  verifyTurnstile: cloudflareVerifier(config.turnstileSecret),
  iceServers: config.turn ? cloudflareTurn(config.turn.keyId, config.turn.keySecret) : stunOnly,
  adminPassword: config.adminPassword,
  trustProxy: config.trustProxy,
  allowedOrigins: config.allowedOrigins,
});

console.log(`Gist server listening on http://${config.host}:${config.port} (WebSocket at /ws)`);
if (!config.adminPassword) console.log('Admin page disabled: set ADMIN_PASSWORD in server/.env to enable it.');
if (!config.turn) console.log('TURN relay off: set TURN_KEY_ID and TURN_KEY_SECRET to enable it.');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
