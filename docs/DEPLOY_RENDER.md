# Deploying on Render's free plan (one service, MongoDB Atlas)

One free Render web service runs **everything**: the website, the API, the background jobs and the trading bot.
No Redis, no separate worker. The database is MongoDB Atlas.

## What the free plan means

- **It sleeps after 15 minutes without a request** and takes about a minute to wake. The server therefore asks its own
  `/api/health` address every 4 minutes while it is awake (`KEEP_AWAKE`, on by default), which counts as traffic.
- That ping **cannot wake a sleeping service** (nothing is running to send it). After a deploy, a crash or a restart the
  service may sleep, so also add a free outside monitor (below). Do both.
- Free services get 750 instance hours a month: one always-on service fits (about 744 hours).
- 512 MB of memory. Fine for a few users; if the log shows "out of memory" with many bots or accounts, move to the
  paid Starter plan.
- Background jobs and bots run only while the service is awake, which is why staying awake matters.
- Do not run two copies of the service (jobs would run twice). One instance only.

## Step 1: MongoDB Atlas

Same as `docs/DEPLOY_VERCEL.md` step 1: a cluster, a database user with a long random password, Network Access
`0.0.0.0/0`, and the connection string with the database name before the `?`.
Create the first admin once from your computer: set `MONGODB_URI`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` in
`server/.env`, then `npm run db:indexes` and `npm run seed -w server`.

## Step 2: the Render service

1. In Render: **New, Blueprint**, pick this repository. It reads `render.yaml` (a free Node web service).
   Or **New, Web Service** with: build command `npm install --no-audit --no-fund && npm run build`,
   start command `npm start -w server`, plan Free, health check path `/api/health`.
2. Fill in the values marked "sync: false" (table below). Render gives the service an address such as
   `https://nouveau.onrender.com`: put it in `CLIENT_ORIGINS` and `API_PUBLIC_URL` (save, then redeploy once).
3. Deploy.

| Name                                   | Value                                                                         |
| -------------------------------------- | ----------------------------------------------------------------------------- |
| `NODE_ENV`                             | `production` (in the blueprint)                                               |
| `SERVE_CLIENT`                         | `true`: the API also serves the website                                       |
| `RUN_BOTS_IN_API`                      | `true`: bots run inside the API once a minute                                 |
| `QUEUE_MODE`                           | `inline`: no Redis                                                            |
| `KEEP_AWAKE`                           | `on` (default). The address comes from Render's `RENDER_EXTERNAL_URL` itself. |
| `MONGODB_URI`                          | the Atlas string                                                              |
| `JWT_ACCESS_SECRET`, `ENCRYPTION_KEYS` | the same values as `server/.env` (back up `ENCRYPTION_KEYS`)                  |
| `CLIENT_ORIGINS`, `API_PUBLIC_URL`     | `https://YOUR-SERVICE.onrender.com` (or your own domain)                      |
| `METAAPI_MODE`, `METAAPI_TOKEN`        | `live` and your token                                                         |
| `AI_MODE`, `GEMINI_API_KEY`            | `live` and your key                                                           |
| `MAIL_MODE`                            | `off` until email is set up                                                   |
| Payments                               | `PAYSTACK_MODE=live` + `PAYSTACK_SECRET_KEY`, `NOWPAYMENTS_MODE=live` + keys  |

Leave `PORT` alone: Render provides it.

## Step 3: stop it sleeping for good (free outside monitor)

Make a free account at **UptimeRobot** (or cron-job.org) and add an HTTP monitor on
`https://YOUR-SERVICE.onrender.com/api/health` every **5 minutes**. If the service ever does sleep, this wakes it within
minutes, and as a bonus it emails you if the site goes down.

## Step 4: check it

1. `https://YOUR-SERVICE.onrender.com/api/health` shows `"status":"ok"` and `"target":"server"`.
   (`"redis":"down"` is normal: Redis is not used here.)
2. The home page loads, and a deep link such as `/admin` loads instead of a 404.
3. In the Render logs: "Background jobs scheduled", "Bots run inside the API, once a minute", "Keep-awake ping started".
4. Sign in at `/admin`, set up two-step sign-in, then follow `docs/GO_LIVE.md`.
5. Payment webhooks: Paystack `https://YOUR-SERVICE.onrender.com/api/webhooks/paystack`, NOWPayments
   `https://YOUR-SERVICE.onrender.com/api/webhooks/nowpayments`.

## Limits to know

- A deploy restarts the service; queued jobs in memory are dropped and the next scheduled run picks the work up again.
- Live updates (sockets) work here, unlike on Vercel.
- To scale up later: Starter plan, a managed Redis, `QUEUE_MODE=bullmq` and the separate bot worker in `docs/DEPLOY.md`.
