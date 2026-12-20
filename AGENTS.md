# Project instructions

Do not write or add tests, test scripts, test frameworks, or test commands.
This is a standing user instruction, including for refactors and bug fixes.
It overrides skill guidance recommending or requiring new tests. Use existing
typechecking and build commands for validation.

# Cloudflare Workers

STOP. Your knowledge of Cloudflare Workers APIs and limits may be outdated. Always retrieve current documentation before any Workers, KV, R2, D1, Durable Objects, Queues, Vectorize, AI, or Agents SDK task.

## Docs

- https://developers.cloudflare.com/workers/
- MCP: `https://docs.mcp.cloudflare.com/mcp`

For all limits and quotas, retrieve from the product's `/platform/limits/` page. eg. `/workers/platform/limits`

## Commands

| Command | Purpose |
|---------|---------|
| `npx wrangler dev` | Local development |
| `npx wrangler deploy` | Deploy to Cloudflare |
| `npx wrangler types` | Generate TypeScript types |

Run `wrangler types` after changing bindings in wrangler.jsonc.

## Node.js Compatibility

https://developers.cloudflare.com/workers/runtime-apis/nodejs/

## Errors

- **Error 1102** (CPU/Memory exceeded): Retrieve limits from `/workers/platform/limits/`
- **All errors**: https://developers.cloudflare.com/workers/observability/errors/

## Product Docs

Retrieve API references and limits from:
`/kv/` · `/r2/` · `/d1/` · `/durable-objects/` · `/queues/` · `/vectorize/` · `/workers-ai/` · `/agents/`

## Best Practices (conditional)

If the application uses Durable Objects or Workflows, refer to the relevant best practices:

- Durable Objects: https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
- Workflows: https://developers.cloudflare.com/workflows/build/rules-of-workflows/

# Stratal

Before modifying code that uses Stratal, retrieve and follow the applicable
Stratal guidance. Read the Stratal skill first:

- `/Users/grenuttag/.agents/skills/stratal/SKILL.md`

Then read the relevant reference before changing the associated area:

- DI, services, or providers: `references/modules-and-di.md`
- Controllers, routes, or OpenAPI metadata: `references/routing.md`
- Middleware or guards: `references/middleware-and-guards.md`
- Queues or cron jobs: `references/queues-and-cron.md`
- Logging or runtime infrastructure: `references/infrastructure.md`
- SSR or Inertia: `references/inertia.md`
- Errors or validation: `references/errors-and-i18n.md`

Do not rely on pre-trained Stratal knowledge when the installed package or
project reference disagrees. Use the installed Stratal version as the source
of truth, and validate changes with the existing typecheck/build commands.

# Commands

| Command | Purpose |
|---------|---------|
| `npm start` | Local dev server (wrangler dev) on http://localhost:8787 |
| `npm run deploy` | Deploy to Cloudflare |
| `npm run cf-typegen` | Regenerate `worker-configuration.d.ts` after binding/var/secret changes |
| `npm run lint` | ESLint (`eslint.config.mjs`); `npx eslint . --fix` applies the style rules |

No test scripts are configured. Run `npm run lint` and `npx tsc --noEmit` after code changes.

# Architecture

Cloudflare Worker (`src/index.ts`) posts Discord messages for Kick go-live webhooks, YouTube WebSub upload pings, and Steam News API polling.

Subscriptions are one KV key per channel/app in `subs`:

- Kick: `kick:{user_id}` → `{ id, slug, active, channel?, links?, mentions? }`
- YouTube: `youtube:{channelId}` → `{ id, name, url, active, icon?, channel?, lastSubscribedAt?, lastVerifiedAt?, polling?: boolean, pollingMembers?: boolean }`
- Steam: `steam:{appId}` → `{ id, name, url, active, channel, headerImage?, summarize?: boolean, createdAt }`
- Channel aliases: `channel:{name}` → Discord channel or thread ID (subscriptions store either a raw Discord ID or `channel:{name}`; values starting with `channel:` are resolved from KV at send time)
- Deduplication: `youtube_video_sent:{videoId}`, `steam_news_sent:{appId}:{gid}`

`active: false` skips Discord. `polling: true` enables the WebSub-outage backup through the YouTube Data API (`UU` playlist), and `pollingMembers: true` polls members-only long-form videos (`UUMF` playlist) independently of WebSub. On Steam subscriptions, `channel` accepts a Discord channel ID or thread ID, only official announcements (`steam_community_announcements`) published after `createdAt` are posted, short posts (≤ 1,000 chars) render verbatim as Discord Markdown, and longer posts are summarized with Cloudflare Workers AI (`AI` binding) by default (`summarize: false` opts out).

The daily cron refreshes active YouTube WebSub subscriptions whose lease is missing or older than 8 days (2-day margin before the 10-day lease expires). The poll cron runs hourly at :30 from 8:30 AM to 11:30 PM ET (one hour later during daylight saving time, since cron runs on UTC) and enqueues work on the `poll` queue for active YouTube channels with `polling === true` or `pollingMembers === true` (`youtube.poll`) and all active Steam apps (`steam.poll`). Failed WebSub requests enable `polling`. WebSub notifications for active subscriptions clear `polling` (leaving `pollingMembers` untouched).

WebSub verification is supported at `GET /webhooks/youtube`; the challenge is accepted only for known YouTube subscriptions. Feed uploads are handled at `POST /webhooks/youtube`.

Admin routes under `src/admin/` support listing, adding, activating, deactivating, resyncing, and polling subscriptions, plus managing named Discord channel aliases (`/admin/channels`), using Bearer `ADMIN_TOKEN` authentication.

# Important details

- Subscriptions live in KV, not source. Use the `kick:`, `youtube:`, and `steam:` prefixes; do not restore the old blob keys.
- Fallback channels come from `env.DISCORD_DEFAULT_CHANNEL` and `env.DISCORD_DEFAULT_YOUTUBE_CHANNEL`.
- `DISCORD_TOKEN`, `ADMIN_TOKEN`, and `YOUTUBE_TOKEN` are provided via `.dev.vars` locally and must be configured as secrets in deployment.
- Webhook signature verification remains an explicit TODO; payloads are currently trusted.
- `env` is imported from `cloudflare:workers` at module scope in addition to per-request bindings.
- `placement.mode: "smart"` and `nodejs_compat` are enabled in `wrangler.jsonc`.
- `worker-configuration.d.ts` is generated; do not edit it by hand.
- The admin CLI is dev-only and must not be imported from Worker code.
- In Stratal controllers, destructure values read repeatedly from `ctx` for readability (`let { provider, id } = ctx.param()`, `let { ... } = ctx.query<...>()`, `let { ... } = await ctx.body<...>()`, and `let { c } = ctx` for repeated Hono `ctx.c.*` access). Do not destructure prototype methods (`json`, `text`, `param`, `query`, `body`, `header`) off `ctx`, as they depend on `this.c`.
