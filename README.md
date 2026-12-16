# Gist

Random one-on-one video and text chat for adults.

Status: matching, video and text chat work between browsers on your own machine. Not built yet: the 18+ gate, bot check, stored reports, bans and the admin page.

## Run it

Needs Node.js 24 or later (the server runs TypeScript directly, with no build step).

```
npm install
npm run dev
```

Open http://localhost:5173 in two browser windows (or two browsers) and press Start in both. Use a private window for the second one if your camera is busy.

| Command | What it does |
| --- | --- |
| `npm run dev` | Signaling server on port 8787 and the Vite dev server on port 5173 |
| `npm test` | Server tests (matching rules and a WebSocket round trip) |
| `npm run typecheck` | Type-checks the server and the client |
| `npm run build` | Builds the client into `client/dist` for Cloudflare Pages |

Testing on a phone needs HTTPS, because browsers only allow the camera on secure pages. That comes with the Cloudflare deployment.

## Layout

```
shared/protocol.ts       The JSON messages between browser and server: the only contract between them
server/src/matchmaker.ts Queue, pairing, 10-minute no-repeat rule
server/src/validate.ts   Checks every incoming message
server/src/server.ts     WebSocket server: relays signaling and text, rate-limits messages
client/src/session.ts    Camera, WebSocket and WebRTC connection
client/src/App.tsx       Landing page and chat screen
```

## Protocol

Browser to server: `join`, `offer`, `answer`, `ice`, `message`, `next`, `stop`, `report`.
Server to browser: `waiting`, `matched`, `offer`, `answer`, `ice`, `message`, `partner_left`, `error`.

Video never goes through the server. The server pairs people, passes WebRTC connection details (`offer`, `answer`, `ice`) between them, and relays text.
