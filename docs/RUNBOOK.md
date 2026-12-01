# Runbook

## Local development

1. `npm install`
2. `docker compose up -d` (MongoDB replica set + Redis). Without Docker, install both locally or
   run the app anyway: the API starts and `/api/health` reports them as `down`.
3. `npm run dev` starts the API (`:4000`) and the client (`:5173`).

## Trying the product locally (mock mode, no keys)

1. Start MongoDB (`docker compose up -d`, or any local `mongod`), then `npm run dev`.
2. `npm run seed:demo -w server` loads the four sample strategies with mock master accounts and a
   verified demo user: `demo@nouveau.local` / `demo-password-1`. It refuses to run in production or
   with `METAAPI_MODE=live`.
3. Open http://localhost:5173, sign in, go to **Accounts**, link a mock account (any server name, a
   numeric account number, any password), then subscribe to a strategy. Simulated trades arrive
   every few seconds. `docs/METAAPI.md` lists inputs that trigger each error path.
   Subscribing takes you to checkout. Performance-fee statements appear under Billing once a month has ended (`docs/FEES.md`). In mock mode the "provider" page lets you pay, decline, pay a
   card that fails on renewal, or pay crypto too little, too much or not at all. See
   `docs/PAYMENTS.md`.
4. For admin routes: set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`, run `npm run seed -w server`,
   sign in, enable 2FA, then sign in again with a code.

## Trying both experiences

Sign up twice (the first screen asks "I trade myself" or "I want Nouveau to trade for me"). The
non-trader gets Autopilot: a guided setup, a suggested strategy with what to expect in naira, plain
words and tap-to-explain terms. The trader gets Pro: a short setup, comparison tables, analytics.
Switch any time under Me, then Settings. Both need the demo seed (`npm run seed:demo -w server`)
for strategies to appear.

## Kill switch

Per strategy: **Admin > Bots and kill switches**, choose the mode, type the strategy's name and a reason.

- _Close only_: the bot opens nothing new. Subscribers keep copying.
- _Halt_: the bot is told to stop and **every subscriber is paused** (`kill_switch`) and notified. Open
  positions follow the strategy's `onPause` policy.
- _Back to normal_ restarts exactly the subscriptions the switch paused.

Everything at once: the **Global kill switch** (super admin, type `ALL STRATEGIES`). It overrides every
bot, and a strategy switch cannot lift it. If the admin app itself is unreachable, the same call is
`POST /api/admin/kill-switch`.

A bot that goes quiet is marked offline after 90 seconds and the admins are notified. That does not
pause subscribers by itself: the bot's positions are on the master account and keep copying.

## Trying bots and predictions locally

`npm run demo` already does all of this: it seeds, starts the API on simulated services, starts the demo
bot (paper mode, mock AI, simulated prices) and the site. Sign in to the admin app, open **Strategy Studio**
and **Bots** to watch it. The manual steps below are for running a bot against a database you set up yourself.

1. Seed (`npm run seed:demo -w server`), sign in as an admin with 2FA, open **Bots**, create a bot for a
   strategy and copy the id, key and secret.
2. `BOT_ID=... BOT_API_KEY=... BOT_SIGNING_SECRET=... node scripts/fake-bot.js` sends heartbeats and
   publishes a demo prediction every two minutes. The mock price feed grades them.
3. In Pro mode open **Predictions**. Without a paid plan you see a delayed preview; in Admin > Predictions
   you can switch "included with a subscription" or set the preview delay to 0 to see live cards.

## Identity review

Admin > Identity review. Opening a submission shows personal documents and is audited. Set
`kycRequired` in Settings to make verification a condition for subscribing.

## Performance fees

- Before the first fee run, set real `fxToUsd` rates (Settings) for every account currency your
  customers use. A statement for a currency with no rate stays unpaid with `collectionNote: no_rate`
  and an error in the log; add the rate and the next sweep collects it.
- `POST /api/admin/fees/run` (super admin) runs the fee sweep immediately.
- In tests, `runFeeSweep(now)` takes a date, which is how a month is simulated
  (`server/test/fees.test.js`).
- Statements stuck `due` with a `collectionNote` need a person: `no_rate`, `card_failing`.

## Incidents

| Situation                                              | Do this                                                                                                                     |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| A bot is misbehaving or the master account looks wrong | Admin, Bots, that strategy, **Halt** (type the name). Subscribers are paused and told. Restart with **Back to normal**      |
| Anything platform-wide (provider outage, bad data)     | **Global kill switch** (super admin). It overrides every strategy switch                                                    |
| Credentials leaked (bot)                               | Rotate in Admin, Bots. (Everyone) change `JWT_ACCESS_SECRET` to sign all users out                                          |
| Encryption key exposed                                 | Add a new key, deploy, `npm run rotate-keys -w server`, remove the old key                                                  |
| A payment is stuck                                     | Admin, Payments, "Check again" (safe to repeat). If it succeeded but copying did not start, the billing sweep retries it    |
| A customer says a fee is wrong                         | Admin, Fee statements: the statement lists every trade; waive or adjust with a reason                                       |
| Sign-ins fail for a customer                           | They may be locked (15 minutes, or the emailed unlock link), outside the allowed countries (Settings), or suspended (Users) |
| Planned downtime                                       | Admin, Settings, **Maintenance mode**. Customers see a notice; sign-in, admin, webhooks and bots keep working               |

## Checks

- `npm test`, `npm run lint`, `npm run format:check`, `npm run check:phrases`, `npm run audit:deps`
- `npm run e2e`: builds the website and drives it in a browser (phone and desktop) against the real API with everything mocked. Needs `npx playwright install chromium` once. Screenshots land in `e2e/screenshots/`
- `npm run preflight -w server`: launch checks for a production environment (see `docs/DEPLOY.md`)
- Performance: `npm run build -w client`, then `npm run preview -w client -- --port 4173`, then
  `npx lighthouse http://localhost:4173/ --preset=perf --form-factor=mobile`. Lighthouse is noisy on
  a busy machine, so judge by the median of five runs.

## Brand assets

- `npm run brand:palette` re-samples the gold from the logo.
- `node scripts/make-icons.mjs` regenerates favicon and PWA icons into `client/public`.

Deploy, key rotation and kill-switch procedures are added in later phases.
