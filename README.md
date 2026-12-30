# Moza Party — watch together

A free watch-party web app: the host plays a film from their own device, and everyone in the
room watches the same picture at the same moment. No accounts, no video server.

- Live: **https://moza-party.pages.dev**
- Hosting: Cloudflare Pages, project `moza-party` (direct upload, no Git connection)
- Signalling: PeerJS public cloud (`0.peerjs.com`), free, no account
- Media: WebRTC peer to peer (browser to browser). Nothing is uploaded to a server.
- Clubs: Cloudflare Workers KV namespace `moza-party-clubs`, bound to the Pages project as `CLUBS`

## What it does

- **Rooms** — create a room, get a 5-letter code, send it. The host's code is the biggest thing
  on screen until a guest joins; the header keeps a copy control afterwards.
- **Sync** — the host's `<video>` is captured with `captureStream()` and sent as a live WebRTC
  stream. Play, pause and seek follow automatically; a stall watchdog snaps a lagging guest back
  to the live edge.
- **Several guests** — the host streams to every connected guest and relays chat, reactions and
  subtitles, so one room serves a whole club.
- **Chat, reactions, subtitles** — subtitles come from OpenSubtitles (via the Stremio addon
  endpoints), with a shared offset; a `.srt` file can be loaded too.
- **Talk** — a real voice channel over the same peer connection. The microphone is requested only
  when Talk is pressed. On air / muted states are shown in the room rail.
- **Clubs** — a club has a name, members and scheduled screenings. Each screening gets one room
  code for the whole club, so an event opens one room instead of one code per guest.

## Files

- `src/app.js` — the whole app (routing, rooms, WebRTC, sync, chat, voice, subtitles, clubs)
- `src/app.css` — warm dark theme, tokens only
- `src/index.template.html` — markup
- `src/api.js` — clubs API (runs in the Pages Function and in the local test server)
- `src/peerjs.min.js` — vendored PeerJS 1.5.4
- `build.mjs` — inlines everything into `dist/index.html` and builds `dist/_worker.js`
- `test/` — Playwright end-to-end checks (two and three real browser sessions)

## Build and deploy

```bash
node build.mjs          # writes dist/index.html and dist/_worker.js
# zip dist/ and upload it at Workers & Pages -> moza-party -> Create deployment
```

`dist/_worker.js` is a Pages Function in advanced mode: `/api/*` goes to the clubs API, everything
else is served as a static asset.

## API

| Method | Path | Body |
| --- | --- | --- |
| GET | `/api/health` | |
| POST | `/api/clubs` | `{name, me}` |
| GET | `/api/clubs/:code` | |
| POST | `/api/clubs/:code/join` | `{me}` |
| POST | `/api/clubs/:code/events` | `{title, at, me}` |
| DELETE | `/api/clubs/:code/events/:id` | |

Records are JSON under `club:<CODE>` in KV. KV is eventually consistent, so a brand-new club can
take up to a minute to appear from another region; the club page retries and says so.

## How to test with two devices

1. Open https://moza-party.pages.dev on the first device and press "Create a room".
2. The code is the big number at the top; press "Copy link" and send it over.
3. On the host, pick a film from the device.
4. On the guest, tap the video once if the browser blocks autoplay.
5. Play, pause and seek on the host — the guest follows. Chat, subtitles, reactions and Talk work
   both ways.

## Known limits

- The host's tab must stay open; closing it ends the stream.
- iOS hosts: `captureStream()` on a local file may be unavailable — use "Share a tab" instead.
- No TURN server is configured yet, so two networks with strict NAT can fail to connect.
  `TURN_FALLBACK` in `src/app.js` is where free TURN credentials go; direct/STUN stays the first
  path ICE tries, and the room's Info tab reports which path a connection used.
- Cloud browser tabs and the host keeping the tab open need a paid server; both are out of scope.
