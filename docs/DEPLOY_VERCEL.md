# Deploying on Vercel with MongoDB Atlas

One Vercel project serves **both** the website and the API, on one domain. The database is MongoDB Atlas.
There is no Redis, no separate worker and no separate bot process to run.

## How it is arranged

| Part             | On Vercel                                                                                                                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Website          | Built once (`client/dist`) and served from Vercel's CDN. Deep links fall back to `index.html`.                                                                                                  |
| API              | One serverless function (`api/index.js`) that runs the whole Express app. `/api/*` goes to it.                                                                                                  |
| Database         | MongoDB Atlas, through one `MONGODB_URI`. Connections are reused while an instance is warm and kept small.                                                                                      |
| Background jobs  | Vercel Cron calls `/api/cron/tick` **every minute**. It runs whatever is due (billing, fees, trade sync, prediction grading, bot health). A database lock stops two calls running the same job. |
| The trading bot  | Runs **inside the API** on every tick, using the same engine code as the stand-alone bot. Paper bots touch no broker; demo and live bots connect to the master account for that minute only.    |
| Live updates     | No live sockets on Vercel. Screens re-read their data every 20 seconds, and the "Live" badge is not shown.                                                                                      |
| Rate limits      | Kept in MongoDB, so all instances share one allowance per caller.                                                                                                                               |
| Linking a broker | Keeps running after the answer is sent (Vercel `waitUntil`), up to 5 minutes.                                                                                                                   |
| Database indexes | Created automatically once per deployment by the first instance that starts. `npm run db:indexes` does the same by hand.                                                                        |

## What you need

- **Vercel Pro.** Two reasons: the per-minute cron below is not available on Hobby (the deploy fails), and Hobby is for
  non-commercial use. On Hobby you would have to delete the `crons` block from `vercel.json` and have an outside
  scheduler (for example cron-job.org) call `https://YOUR-DOMAIN/api/cron/tick` every minute with the header
  `Authorization: Bearer <CRON_SECRET>`.
- **MongoDB Atlas.** The free M0 tier is fine to start; use M10 or larger for real customers.
- A domain, if you do not want the `*.vercel.app` address.

## Step 1: MongoDB Atlas

1. Create a cluster (any region close to your Vercel functions; Vercel defaults to Washington DC, `iad1`).
2. **Database Access:** create a user with a long random password and the `readWriteAnyDatabase` role (or read/write on one database).
3. **Network Access:** add `0.0.0.0/0`. Vercel's addresses are not fixed, so a narrower allowlist would break it. The database is
   protected by the user and password, so make the password strong. (Static IPs exist as a paid Vercel feature.)
4. **Connect, Drivers:** copy the connection string. It looks like
   `mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/nouveau?retryWrites=true&w=majority`.
   Put the database name (`nouveau`) before the `?`. If the password has symbols such as `@` or `/`, replace each with its
   percent-code (`@` becomes `%40`).

## Step 2: create the first admin (on your computer, once)

In `server/.env` set `MONGODB_URI` to the Atlas string, plus `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (10+ characters), then:

```
npm run db:indexes
npm run seed -w server
```

Take the Atlas string and the admin lines back out of `server/.env` afterwards if that file is shared.

## Step 3: the Vercel project

1. In Vercel, **Add New, Project**, import this repository. Leave the root directory as the repository root.
   `vercel.json` already sets the install command, the build command (`npm run build`), the output folder (`client/dist`),
   the API rewrite, the cron and the security headers. No framework preset is needed.
2. Add the **environment variables** below (Production). Then deploy.

### Environment variables

| Name                                                                | Value                                                                                                           |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `MONGODB_URI`                                                       | The Atlas string from step 1                                                                                    |
| `JWT_ACCESS_SECRET`                                                 | 48+ random characters. Copy the value from `server/.env` if you already have one.                               |
| `ENCRYPTION_KEYS`                                                   | `1:` followed by a base64 32-byte key. **Back it up.** Use the same one as `server/.env` if you reuse any data. |
| `CRON_SECRET`                                                       | 16+ random characters. Vercel sends it to the cron route by itself.                                             |
| `CLIENT_ORIGINS`                                                    | `https://YOUR-DOMAIN`                                                                                           |
| `API_PUBLIC_URL`                                                    | `https://YOUR-DOMAIN` (the same address: the site and the API share it)                                         |
| `COOKIE_SAMESITE`                                                   | `lax`                                                                                                           |
| `METAAPI_MODE`                                                      | `live`                                                                                                          |
| `METAAPI_TOKEN`                                                     | Your MetaApi token (and `METAAPI_REGION` if MetaApi gave you one)                                               |
| `AI_MODE`                                                           | `live`                                                                                                          |
| `GEMINI_API_KEY`, `GEMINI_MODEL`                                    | Your key; `gemini-2.5-flash` unless you chose another                                                           |
| `MAIL_MODE`                                                         | `off` for now (or `resend` with `RESEND_API_KEY` and `MAIL_FROM` once ready)                                    |
| `PAYSTACK_MODE`, `PAYSTACK_SECRET_KEY`                              | `live` and your key, when you have it                                                                           |
| `NOWPAYMENTS_MODE`, `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET` | `live` and your keys, when you have them                                                                        |
| `VERCEL_SUPPORT_LARGE_REQUEST_BODY`                                 | `1`. Lets identity-document uploads exceed Vercel's default 4.5 MB request limit (a Vercel beta feature).       |
| `LOG_LEVEL`                                                         | `info`                                                                                                          |

Do not set `VERCEL`, `NODE_ENV` or `PORT`: Vercel provides them. `VITE_REALTIME=off` for the website is already set in `vercel.json`.

## Step 4: check it

1. Open `https://YOUR-DOMAIN/api/health`. It should say `"status": "ok"` and `"target": "serverless"`.
2. In Vercel, **Settings, Cron Jobs**, confirm `/api/cron/tick` is listed. After a minute, **Logs** shows it running.
3. Run the launch check against the same settings: `npm run preflight -w server` (set the same variables first). It lists anything unsafe or missing.
4. Sign in as the admin, set up two-step sign-in, and follow `docs/GO_LIVE.md` from "First start".
5. In each payment provider's dashboard, set the webhook:
   Paystack `https://YOUR-DOMAIN/api/webhooks/paystack`, NOWPayments `https://YOUR-DOMAIN/api/webhooks/nowpayments`.
   This is a normal public address, so no tunnel is needed.

## The trading bot on Vercel

Create the bot in Admin, Bots as usual and give it approved rules in the Strategy Studio. You do **not** copy its key or secret anywhere or run
anything else: the API runs every enabled bot that has rules each minute. A bot in `paper` mode only publishes predictions. A bot in
`demo` or `live` mode also needs its strategy's master account to be connected, and places orders through MetaApi.
The bot looks for a signal once a minute, and only acts shortly after a bar closes, so it cannot be late by more than a minute.
It is marked offline after four minutes without a report.

## What to know

- **Cold starts.** The first request to an idle instance takes a second or two longer (it connects to Atlas). Warm requests are fast.
- **Function time.** One call may run up to 5 minutes. Linking a broker account (up to a minute or so) fits well within that.
- **A cron tick that overlaps** the next one is safe: each job has a lock that expires on its own after 5 minutes.
- **Costs.** Vercel bills function time. A per-minute tick that runs a few quick jobs is small; a demo or live bot adds a broker connection each minute.
- **Not available:** live push updates (replaced by 20-second refresh) and anything that needs a permanent process. If you later want instant updates,
  add a hosted realtime service (Pusher or Ably); nothing else needs to change.
- **Upgrade of the website's router.** The site keeps React Router 6 on purpose; see the dependency audit notes.
