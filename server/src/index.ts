import { createServer } from './server.ts';

const port = Number(process.env.PORT ?? 8787);
const server = await createServer(port);
console.log(`Gist signaling server listening on ws://localhost:${port}/ws`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
