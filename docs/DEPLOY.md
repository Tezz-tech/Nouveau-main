# Deploying Nouveau

> Hosting on Render's free plan (one service)? Use **`docs/DEPLOY_RENDER.md`**.
>
> Hosting everything on Vercel with MongoDB Atlas? Use **`docs/DEPLOY_VERCEL.md`** instead: it replaces the Render steps below (no Redis, no separate worker or bot process).

The website goes on **Vercel**, the API on **Render** (or Railway, Fly, or any VPS that runs Docker),
the database on **MongoDB Atlas**, and queues and rate limits on a **managed Redis**. Nothing here
needs a paid service beyond hosting you choose; the third-party accounts (MetaApi, Paystack,
NOWPayments, an email provider) are the ones the specification already lists.

```
 browser ──► app.your-domain.com (Vercel: the website)
                │  /api/*  rewritten to ─────────────► api.your-domain.com (Render: the API)
                │                                         │   │   │
                └─ live updates: wss://api.your-domain.com ┘   │   └─ Redis (queues, rate limits, sockets)
                                                               └─ MongoDB Atlas
 Paystack, NOWPayments ──► https://api.your-domain.com/api/webhooks/...
 Bots ──────────────────► https://api.your-domain.com/api/bot/v1/...
```

Rewriting `/api` through the website keeps the sign-in cookie first-party (`SameSite=Lax`), which is
the safer setup. Live updates connect straight to the API host, because Vercel rewrites do not carry
WebSockets; the socket uses the access token, not the cookie.

## Order of work

1. **Accounts and keys.** MongoDB Atlas, a managed Redis, Vercel, Render, an SMTP provider (Resend's
   SMTP relay works), MetaApi, Paystack, NOWPayments. Start with Paystack **test** keys and the
   NOWPayments **sandbox**.
2. **Domains.** `app.your-domain.com` for the website, `api.your-domain.com` for the API.
3. **Database.** Atlas cluster (M0 is fine for staging, use M10 or larger with backups for production).
   Create a database user, allow the API host's IPs (or use private networking), copy the
   `mongodb+srv://` string. It must be a replica set; Atlas always is.
4. **Redis.** Any managed Redis that allows `maxmemory-policy noeviction`. BullMQ loses queued jobs
   under any other eviction policy. Use the `rediss://` (TLS) URL.
5. **Secrets.** Generate them once and keep them in your password manager:
   ```
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # JWT_ACCESS_SECRET
   node -e "console.log('1:'+require('crypto').randomBytes(32).toString('base64'))"  # ENCRYPTION_KEYS
   ```
   **Back up `ENCRYPTION_KEYS` separately from the server.** Lose it and saved cards, 2FA secrets and
   bot secrets become unreadable.
6. **API on Render.** Create a web service from the repository using `render.yaml` (a Docker service,
   built from `server/Dockerfile`). Fill in every value marked `sync: false`. Leave **auto-deploy off**.
7. **Preflight.** Before the first start, and before every release that changes configuration:
   ```
   NODE_ENV=production <your env> npm run preflight -w server
   ```
   Fix every FAIL. Read every WARN and decide. It also pings MongoDB and Redis.
8. **Website on Vercel.** Import the repository, set the **root directory to `client`**. Edit
   `client/vercel.json`: replace `REPLACE-WITH-YOUR-API-HOST` (three places) with `api.your-domain.com`.
   Set the build variables below. Add `app.your-domain.com` as the domain.
9. **First admin.** On the API host set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`, run
   `npm run seed -w server`, then **remove both variables**. Sign in, turn on two-step sign-in
   (Settings), sign out, and sign in again with your code. Admin screens need that.
10. **Configure the product** in the admin app: Settings (naira rate, other currency rates, grace
    days, footer registration text, allowed countries), Legal pages, then master accounts,
    strategies (as drafts, then publish) and bots. Set `METAAPI_COST_PER_ACCOUNT_USD` so the cost
    figure works.
11. **Register webhooks** (below), then make a real payment in test mode end to end: subscribe,
    pay, see copying start, wait for a renewal or fee.
12. **Go live**: swap in live Paystack and NOWPayments keys, turn the sandbox off, run preflight
    again, and take one small real payment yourself.

## Production environment

API (`render.yaml` lists them). **Required** unless marked optional:

| Variable                                                            | Value                                                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                          | `production`                                                                                |
| `CLIENT_ORIGINS`                                                    | `https://app.your-domain.com` (also the CORS allowlist; first one is used in emailed links) |
| `API_PUBLIC_URL`                                                    | `https://api.your-domain.com` (used in webhook URLs)                                        |
| `MONGODB_URI`                                                       | Atlas `mongodb+srv://...`                                                                   |
| `REDIS_URL`                                                         | `rediss://...`                                                                              |
| `QUEUE_MODE`                                                        | `bullmq`                                                                                    |
| `JWT_ACCESS_SECRET`                                                 | 48+ random bytes                                                                            |
| `ENCRYPTION_KEYS`                                                   | `1:<base64 of 32 random bytes>`                                                             |
| `METAAPI_MODE`, `METAAPI_TOKEN`, `METAAPI_REGION`                   | `live`, your token, your region                                                             |
| `PAYSTACK_MODE`, `PAYSTACK_SECRET_KEY`                              | `live`, `sk_live_...` (`sk_test_...` in staging)                                            |
| `NOWPAYMENTS_MODE`, `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET` | `live` and your keys                                                                        |
| `NOWPAYMENTS_SANDBOX`                                               | `false` in production                                                                       |
| `NOWPAYMENTS_PAY_CURRENCIES`                                        | Confirm the coin codes against NOWPayments before launch                                    |
| `MAIL_MODE`, `SMTP_URL`, `MAIL_FROM`                                | `smtp`, your relay, an address on your own domain                                           |
| `COOKIE_SAMESITE`                                                   | `lax`                                                                                       |
| `ADMIN_MFA_MAX_AGE_HOURS`                                           | optional, default 12                                                                        |
| `METAAPI_COST_PER_ACCOUNT_USD`                                      | optional, for the admin cost estimate                                                       |
| `LOG_LEVEL`                                                         | optional, `info`                                                                            |

Website (Vercel build variables):

| Variable                                      | Value                                                   |
| --------------------------------------------- | ------------------------------------------------------- |
| `VITE_SOCKET_URL`                             | `https://api.your-domain.com`, for live updates         |
| `VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_WHATSAPP` | optional, for the contact page and help links           |
| `VITE_API_URL`                                | leave **unset**: `/api` goes through the Vercel rewrite |

## Webhook URLs to register

| Provider    | Where                                                                                       | URL                                                    |
| ----------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Paystack    | Dashboard, Settings, API Keys & Webhooks, Live (and Test) webhook URL                       | `https://api.your-domain.com/api/webhooks/paystack`    |
| NOWPayments | Sent with each payment; set the IPN secret in the dashboard and in `NOWPAYMENTS_IPN_SECRET` | `https://api.your-domain.com/api/webhooks/nowpayments` |

The API must be reachable over HTTPS from the providers. If you put Cloudflare or another firewall in
front, let provider requests through. Webhooks are verified by signature, so no IP allowlist is
needed, but NOWPayments can supply theirs if you want one.

## Bots

Each bot needs `https://api.your-domain.com/api/bot/v1` and its three credentials (create it under
Admin, Bots). The contract is in `docs/BOT_CONTRACT.md`. Test with `scripts/fake-bot.js` first.

The real trading bot is the `bots/` worker (`render.yaml`, service `nouveau-bot-gold`; image `bots/Dockerfile`).
On the API set `AI_MODE=live` and `GEMINI_API_KEY`; on the worker set `API_URL`, `BOT_ID`, `BOT_API_KEY` and
`BOT_SIGNING_SECRET`. It starts in paper mode (`EXECUTOR=paper`). Follow the staged path in
`docs/BOT_ENGINE.md` before changing it, and enter the current Gemini prices in Admin > Settings.

## Running more than one API instance

The API is stateless: sessions are in MongoDB, rate limits and sockets use Redis (the Socket.io Redis
adapter turns on by itself in production). Recurring jobs are registered through BullMQ, which
de-duplicates them, so every instance may run them. Start with one instance and scale on measured
load. The predictions live push loops over entitled users and should move to socket rooms per tier
before many thousands of Pro users are connected.

## Backups, restore and recovery

- **Atlas**: turn on continuous backup (M10+) and set the retention you need. **Rehearse a restore
  into a scratch cluster before launch**, and write down how long it took.
- **Secrets**: keep `ENCRYPTION_KEYS` and `JWT_ACCESS_SECRET` in a password manager. Changing
  `JWT_ACCESS_SECRET` signs everyone out, which is the right response to a leak.
- **Rotating encryption keys**: set `ENCRYPTION_KEYS="1:<old>,2:<new>"`, deploy, run
  `npm run rotate-keys -w server`, confirm it reports nothing left, then remove key 1 and deploy.
- **Rotating a bot's credentials**: Admin, Bots, "Rotate credentials"; the old ones stop at once.
- **Emergency stop**: the global kill switch (Admin, Bots, or `POST /api/admin/kill-switch`) halts every
  bot and pauses every subscriber. See `docs/RUNBOOK.md`.

## Release checklist

- [ ] `npm run lint`, `npm run format:check`, `npm run check:phrases`, `npm test`, `npm run audit:deps`
- [ ] `npm run e2e` (builds the website and runs the journeys on a phone and a desktop layout)
- [ ] `npm run preflight -w server` against the production environment: no FAIL
- [ ] `docs/SECURITY.md` re-read; anything unticked is a decision, not an oversight
- [ ] Legal text reviewed by a lawyer; footer registration text set
- [ ] Pricing, fee percentage, exchange rates and grace days confirmed in Settings
- [ ] One real test-mode payment end to end (card and crypto), including a renewal
- [ ] A restore from backup rehearsed
- [ ] Uptime monitor on `https://api.your-domain.com/api/health` and a place for logs
- [ ] Someone other than you knows where the keys are and how to press the kill switch
