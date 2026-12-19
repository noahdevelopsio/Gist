# Gist

Random one-on-one video and text chat for adults.

Status: matching, video, text chat and the safety features (18+ gate, bot check, reports, bans, admin page, terms and rules) work. Ready to deploy behind Cloudflare with the TURN relay, using the scripts in `deploy/`.

## Run it

Needs Node.js 24 or later. The server runs TypeScript directly and uses Node's built-in SQLite, so there is no build step and no database to install.

```
npm install
cp server/.env.example server/.env   # then set ADMIN_PASSWORD
npm run dev
```

Open http://localhost:5173 in two browser windows and press Start in both. Use a private window for the second one: normal windows share the browser's device ID.

The admin page is at http://localhost:5173/#/admin and uses `ADMIN_PASSWORD`.

| Command | What it does |
| --- | --- |
| `npm run dev` | Server on port 8787 and the Vite dev server on port 5173 |
| `npm test` | Server tests: matching, moderation rules, WebSocket flow, admin API |
| `npm run typecheck` | Type-checks the server and the client |
| `npm run build` | Builds the client into `client/dist` for Cloudflare Pages |

Testing on a phone needs HTTPS, because browsers only allow the camera on secure pages. That comes with the Cloudflare deployment.

## Settings

Server (`server/.env`, see [server/.env.example](server/.env.example)):

| Setting | Development | Production |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Optional; admin page is off without it | Required |
| `TURNSTILE_SECRET` | Defaults to Cloudflare's always-pass test key | Required |
| `TRUST_PROXY` | Leave empty | Required: `1`, so visitor IPs come from Cloudflare's `CF-Connecting-IP` header |
| `ALLOWED_ORIGINS` | Leave empty (any origin) | Required: the website's address, e.g. `https://example.com` |
| `TURN_KEY_ID`, `TURN_KEY_SECRET` | Optional; STUN only without them | Recommended: Cloudflare TURN key |
| `NTFY_URL` | Optional; no alerts without it | Recommended: an [ntfy](https://ntfy.sh) topic such as `https://ntfy.sh/<long-random-name>`, for a phone alert on every "minor" report. At most 20 alerts an hour for suspensions awaiting review and, separately, 10 for other "minor" reports; past that, check the admin page |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Same |
| `DB_PATH` | `gist.sqlite` | `/var/lib/gist/gist.sqlite` |

The server refuses to start with `NODE_ENV=production` if a required setting is missing.

Client (build-time, `client/.env` or Pages environment variables):

| Setting | Default |
| --- | --- |
| `VITE_SERVER_URL` | Same origin as the page (development) |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare's always-pass test key |
| `VITE_CONTACT_EMAIL` | A placeholder: set the real appeals address before launch |
| `VITE_SITE_URL` | Unset: no link-preview image. Set to the site's address, e.g. `https://gisty.pages.dev` |
| `VITE_ADSENSE_HOME_SLOT` | Unset: no ads. Set to the numeric display ad-unit ID for the single homepage banner in production. Keep Auto Ads disabled. |

## Safety rules

- The 18+ confirmation and terms checkbox are shown before the camera is requested, and remembered for 30 days.
- The server only lets a connection join after a valid Turnstile token.
- A report ends the chat and stores the reason and the last 20 text messages. Reports are deleted after 30 days.
- Three reports from different people (different device and IP) within 24 hours ban the user for 24 hours.
- "Minor" reports from two different people suspend the reported user until an admin reviews them. A single minor report does not suspend, so one troll cannot lock anyone out, but minor reports are always listed first.
- Bans match the device ID or the IP address, and kick the user at once if they are online. Local (loopback) addresses are never banned, so local testing still works.
- Rate limits: 1 message a second, 30 joins a minute per connection, 10 reports an hour per device, 10 wrong admin passwords per 15 minutes per IP.

## Layout

```
shared/protocol.ts         The messages between browser and server, and the admin API types
server/src/server.ts       HTTP + WebSocket server: joins, signaling, text relay, reports, bans
server/src/matchmaker.ts   Queue, pairing, 10-minute no-repeat rule, chat transcript
server/src/moderation.ts   Report and ban rules
server/src/db.ts           SQLite storage for reports and bans
server/src/admin.ts        Admin API (/api/admin/*)
server/src/turnstile.ts    Cloudflare Turnstile token check
server/src/turn.ts         Cloudflare TURN credentials, sent only to users who passed the bot check
client/src/session.ts      Camera, WebSocket and WebRTC connection
client/src/App.tsx         Landing page with the 18+ gate, chat screen, banned screen
client/src/Admin.tsx       Admin page
client/src/pages.tsx       Terms and rules
deploy/                    VPS setup and update scripts, systemd unit, production settings template
```

## Protocol

Browser to server: `join`, `offer`, `answer`, `ice`, `message`, `next`, `stop`, `report`.
Server to browser: `ice_servers`, `waiting`, `matched`, `offer`, `answer`, `ice`, `message`, `partner_left`, `banned`, `error`.

Video never goes through the server. The server pairs people, passes WebRTC connection details (`offer`, `answer`, `ice`) between them, and relays text.
