# notifier

Cloudflare Worker that posts Discord notifications when a subscribed Kick
channel goes live (via Kick webhooks), a subscribed YouTube channel uploads
a video (via WebSub/PubSubHubbub, with Data API polling as a backup), or a
subscribed Steam app posts official news (via `ISteamNews/GetNewsForApp/v2`
polling).

The Worker uses Stratal modules for HTTP controllers, queue consumers, and cron
jobs. Admin operations are exposed as authenticated HTTP routes and handled by
the local `notifier-admin` Codex skill.

## Setup

```sh
npm install
cp .dev.vars.example .dev.vars   # fill in DISCORD_TOKEN, ADMIN_TOKEN, YOUTUBE_TOKEN
```

Development requires Node.js 22 or newer.

Local YouTube WebSub needs a public callback. Funnel `wrangler dev` so the hub can reach you:

```sh
tailscale funnel --bg 8787
npm start
```

`npm start` passes `--var SERVICE_URL:https://laptop-mbp.corgi-spica.ts.net`, which overrides the workers.dev URL in `wrangler.jsonc`. Deploy still uses the production value. The hub callback is `SERVICE_URL/webhooks/youtube`.

Subscriptions live as individual keys in the `subs` KV namespace:

| Key | Value |
|-----|--------|
| `kick:{user_id}` | `{ id, slug, active, channel?, links?, mentions? }` |
| `youtube:{channelId}` | `{ id, name, url, active, icon?, channel?, lastSubscribedAt?, lastVerifiedAt?, polling?: boolean }` |
| `steam:{appId}` | `{ id, name, url, active, channel, headerImage?, summarize?: boolean, createdAt }` |
| `channel:{name}` | Discord channel ID or thread ID (named alias resolved at send time) |

`active: false` keeps the record but skips Discord notifies. `polling: true`
polls public uploads via Data API `playlistItems` (uploads playlist `UC…` →
`UU…`) as a WebSub backup; omitting `polling` disables it. Steam subscriptions
require a Discord `channel` (channel ID or thread ID), poll the latest 3
official `steam_community_announcements` items on the hourly daytime ET cron via
the `poll` queue, skip items published at or before `createdAt`, deduplicate
permanently via `steam_news_sent:{appId}:{gid}`, render short posts (≤ 1,000 chars)
verbatim as Discord Markdown, and summarize longer posts with Cloudflare Workers AI
(`AI` binding) by default (`summarize: false` opts out).

The daily cron enqueues a WebSub refresh for **active** YouTube channels that
have not been subscribed in the last 8 days. The queue consumer posts to the
hub and stores `lastSubscribedAt` on success. A failed subscribe immediately
enables `polling`; the poll cron then enqueues polling hourly at :30 from 8:30 AM
to 11:30 PM ET (9:30 AM to 12:30 AM during daylight saving time) while the flag remains
enabled. Polling shares WebSub's notify path (active + published in the
last 24h + `youtube_video_sent:{videoId}` unset). `polling` clears when
the hub sends a feed POST for an active subscription, not when the hub accepts
the subscribe POST. There are no delayed self-poll messages.

Queue jobs use the framework retry policy: three retries at a fixed 60-second
delay. Exhausted jobs are recorded by Stratal in the `queue` KV
namespace for inspection and retry through Quarry.
The hub's later GET to
`/webhooks/youtube` (RFC query: `hub.mode`, `hub.topic`, `hub.challenge`,
`hub.lease_seconds`) is accepted only for a stored channel and sets
`lastVerifiedAt`. YouTube callbacks are accepted only at `/webhooks/youtube`.

Queue producers dispatch through Stratal's injected senders, and the Worker
exports Stratal directly for HTTP, queue, and scheduled events.

Create the Queues once before the first deploy (account-level names):

```sh
npx wrangler queues create notifier-youtube-websub
npx wrangler queues create notifier-youtube-poll
```

## Admin API

Subscription admin logic runs on the Worker under `/admin/*`. The
`notifier-admin` Codex skill is a generic OpenAPI client for these routes and
sends `Authorization: Bearer` with `NOTIFIER_ADMIN_TOKEN` locally or
`NOTIFIER_REMOTE_ADMIN_TOKEN` remotely. The Worker secret is still
`ADMIN_TOKEN` (`.dev.vars` locally, `wrangler secret` in production).

Locally, run `npm start` so the Worker (and local KV/queue) are up. The skill
discovers the live OpenAPI document and supports all documented admin methods,
including listing, adding, activating, deactivating, resyncing, and polling.

If production is behind Cloudflare Access, the API client must be allowed
through (path bypass or Access service token). Worker auth is Bearer only.

## Deploy

```sh
wrangler secret put DISCORD_TOKEN
wrangler secret put ADMIN_TOKEN
wrangler secret put YOUTUBE_TOKEN
npm run deploy
```

After deploying, the daily cron enqueues WebSub refreshes for **active**
YouTube channels and the poll cron enqueues work for channels already
polling; Kick
webhooks must be pointed at `https://notifier.grenuttag.workers.dev/webhooks/kick`
from Kick's side. Legacy root and catch-all webhook URLs return 404.
