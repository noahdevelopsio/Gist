import { loadConfig } from './config.ts';
import { createServer } from './server.ts';
import { cloudflareVerifier } from './turnstile.ts';

const config = loadConfig();
const server = await createServer({
  port: config.port,
  dbPath: config.dbPath,
  verifyTurnstile: cloudflareVerifier(config.turnstileSecret),
  adminPassword: config.adminPassword,
  trustProxy: config.trustProxy,
});

console.log(`Gist server listening on http://localhost:${config.port} (WebSocket at /ws)`);
if (!config.adminPassword) console.log('Admin page disabled: set ADMIN_PASSWORD in server/.env to enable it.');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
