# API

All endpoints are under `/api`. Errors share one shape:
`{ "error": { "code", "message", "details?", "requestId" } }`. Validation failures are `422`
with Zod issues in `details`.

**Auth model:** `accessToken` (JWT, 15 min) is returned in JSON and sent as `Authorization: Bearer`.
The refresh token lives in an httpOnly cookie `nv_rt` scoped to `/api/auth`, rotated on every use.
Clients must serialise refresh calls (single-flight): presenting an already-rotated token is treated
as theft and revokes the whole session.

Rate limits (per IP, 15 min window): 300 general, 20 on auth endpoints.

## Health

| Method | Path          | Auth | Description                                         |
| ------ | ------------- | ---- | --------------------------------------------------- |
| GET    | `/api/health` | none | Service states (mongo, redis) and integration modes |

## Auth (`/api/auth`)

| Method | Path                      | Auth   | Body / notes                                                                                                                                                                                   |
| ------ | ------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/register`               | none   | `email, password, referralCode?`. Creates a Pro account; optional profile fields remain accepted for older clients. Returns 201 `{user, accessToken}` plus cookie. Sends a verification email. |
| POST   | `/login`                  | none   | `email, password, totp?`. `401 two_factor_required` when 2FA is on and `totp` is missing. `423 account_locked` after repeated failures.                                                        |
| POST   | `/refresh`                | cookie | Rotates the refresh token. `401 invalid_refresh` if invalid or reused.                                                                                                                         |
| POST   | `/logout`                 | cookie | Revokes the session. 204.                                                                                                                                                                      |
| POST   | `/verify-email`           | none   | `token`                                                                                                                                                                                        |
| POST   | `/resend-verification`    | user   |                                                                                                                                                                                                |
| POST   | `/forgot-password`        | none   | `email`. Always 200.                                                                                                                                                                           |
| POST   | `/reset-password`         | none   | `token, password`. Signs out all devices.                                                                                                                                                      |
| POST   | `/unlock`                 | none   | `token` from the lockout email                                                                                                                                                                 |
| GET    | `/me`                     | user   |                                                                                                                                                                                                |
| POST   | `/change-password`        | user   | `currentPassword, newPassword`. Signs out other devices.                                                                                                                                       |
| POST   | `/2fa/setup`              | user   | Returns `secret, otpauthUrl, qrDataUrl`                                                                                                                                                        |
| POST   | `/2fa/enable`             | user   | `code`. Returns a new `accessToken` marked as 2FA-verified, plus 8 single-use `recoveryCodes` (shown once, stored hashed). Login accepts `recoveryCode` in place of `totp`.                    |
| POST   | `/2fa/disable`            | user   | `password, code`                                                                                                                                                                               |
| GET    | `/2fa/recovery-codes`     | user   | `{ remaining }` unused recovery codes                                                                                                                                                          |
| POST   | `/2fa/recovery-codes`     | user   | `password, code` (current TOTP). Replaces all codes and returns 8 new ones, shown once.                                                                                                        |
| GET    | `/sessions`               | user   | Active sessions, `current` flagged                                                                                                                                                             |
| DELETE | `/sessions/:id`           | user   | Revoke one session                                                                                                                                                                             |
| POST   | `/sessions/revoke-others` | user   |                                                                                                                                                                                                |

## Admin (`/api/admin`)

Every route requires role `admin` or `super_admin`, 2FA enabled on the account, and a session
verified with a TOTP code (otherwise `403 two_factor_required`).

| Method | Path                | Role        | Description         |
| ------ | ------------------- | ----------- | ------------------- |
| GET    | `/admin/ping`       | admin+      | RBAC smoke endpoint |
| GET    | `/admin/super-ping` | super_admin | RBAC smoke endpoint |

### MetaApi and strategy management

| Method    | Path                                                | Notes                                                                                                                                                                                           |
| --------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET       | `/admin/metaapi/stats`                              | Deployed MetaApi accounts, estimated monthly cost, idle candidates                                                                                                                              |
| GET/PATCH | `/admin/settings`                                   | Billing settings; PATCH is super admin only and audited: `usdNgnRate, graceDays, renewDaysBefore, retryDays, expireAfterPausedDays, paymentWindowMinutes, feeDueDays, feePeriodMonths, fxToUsd` |
| GET       | `/admin/payments`                                   | Filter by `status`, `provider`, `kind`; `limit`                                                                                                                                                 |
| POST      | `/admin/payments/:id/recheck`                       | Ask the provider again about a stuck payment                                                                                                                                                    |
| PUT       | `/admin/disclosures/:doc`                           | Super admin. `{version, markdown, reason}` for `risk` or `predictions`. A new version name forces re-acceptance                                                                                 |
| GET       | `/admin/overview`                                   | MRR, active subscriptions, equity under copy, fees issued and collected, churn, MetaApi cost, Autopilot vs Pro split                                                                            |
| GET       | `/admin/users`, `/admin/users/:id`                  | Search (`q`, `mode`, `status`, `kyc`, `page`); detail with accounts, subscriptions, payments, fees                                                                                              |
| GET       | `/admin/users/:id/trades`                           | Customer's closed copied trades, newest first. `limit` (1-100); pass `next.openTime` as `before` and `next.id` as `beforeId` for the next page                                                  |
| POST      | `/admin/users/:id/suspend`                          | `{suspend, reason}`. Signs the user out everywhere. Not for staff or yourself                                                                                                                   |
| POST      | `/admin/users/:id/impersonate`                      | A 15-minute **read-only** token on your own session. Every write is refused (`403 read_only`). Audited                                                                                          |
| GET       | `/admin/accounts`, `/admin/subscriptions`           | Lists, filter by `state` or `status`                                                                                                                                                            |
| GET       | `/admin/kyc`, `/admin/kyc/:id`                      | Queue; opening a submission decrypts its files and is audited                                                                                                                                   |
| POST      | `/admin/kyc/:id/review`                             | `{approve, reason?}` (reason required to reject)                                                                                                                                                |
| GET       | `/admin/audit`                                      | Super admin. Filters: `actor, action (prefix), targetKind, targetId, from, to, before, limit`                                                                                                   |
| POST      | `/admin/broadcast`                                  | Super admin. `{title, body, audience: all\|autopilot\|pro, email}`                                                                                                                              |
| PUT       | `/admin/content/:doc`                               | Super admin. `{markdown, reason}`                                                                                                                                                               |
| GET/POST  | `/admin/bots`, `/admin/bots/:id/rotate              | enabled                                                                                                                                                                                         | events` | Create (key and secret shown once), rotate, disable, recent events |
| POST      | `/admin/strategies/:id/kill-switch`                 | `{mode: normal\|close_only\|halt, confirm: <strategy name>, reason}`. Halt pauses every subscriber (`kill_switch`)                                                                              |
| POST      | `/admin/kill-switch`                                | Super admin. Same, for everything. `confirm` is `ALL STRATEGIES`                                                                                                                                |
| GET       | `/admin/predictions`, `/admin/predictions/accuracy` | Feed and accuracy per bot                                                                                                                                                                       |
| POST      | `/admin/predictions/:id/override`                   | Super admin. `{status, reason}`. The platform's grade is kept and the call is marked corrected                                                                                                  |
| GET       | `/admin/fees`, `/admin/fees/:id`                    | Performance-fee statements (filter `status`); the detail includes trade lines                                                                                                                   |
| POST      | `/admin/fees/:id/waive`                             | `{reason}`. Due statements only; audited; customer notified                                                                                                                                     |
| POST      | `/admin/fees/:id/adjust`                            | `{amount, reason}` in the statement currency's minor units. 0 waives                                                                                                                            |
| POST      | `/admin/fees/run`                                   | Super admin: run the fee sweep now                                                                                                                                                              |
| GET/POST  | `/admin/master-accounts`                            | Provision a master (PROVIDER) account. The password is not stored                                                                                                                               |
| GET/POST  | `/admin/strategies`                                 | List all, or create a strategy bound to a master and to a CopyFactory strategy                                                                                                                  |
| PATCH     | `/admin/strategies/:id`                             | Edit (renaming updates CopyFactory). The slug is immutable                                                                                                                                      |
| POST      | `/admin/strategies/:id/status`                      | `draft`, `live`, `paused`, `retired`. Pausing or retiring pauses every active subscriber (reason `admin`)                                                                                       |
| POST      | `/admin/strategies/:id/recalc-stats`                | Recompute stats from the master's history now                                                                                                                                                   |

## Strategies (public) `/api/strategies`

| Method | Path        | Notes                                                                                                                                                                                                                                               |
| ------ | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`         | Live strategies with cached stats. Never exposes the master account, CopyFactory id or bot                                                                                                                                                          |
| GET    | `/:slug`    | One strategy (live or paused)                                                                                                                                                                                                                       |
| GET    | `/showcase` | What the marketing pages show: each strategy's real cached track record (equity, drawdown, monthly, distribution, closed trades older than the delay setting). `sample: true` only for demo-seeded data. Strategies with no record yet are left out |

## Accounts `/api/accounts` (signed in)

| Method | Path             | Notes                                                                                                                                                                                                                                     |
| ------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`              | The user's linked accounts                                                                                                                                                                                                                |
| POST   | `/`              | Link an account: `platform, server, login, password, strategySlug?`. Needs a verified email. Returns **202** `{account, jobId}`; progress arrives over the socket. The password is used once and never stored. Errors carry `details.fix` |
| GET    | `/:id`           | One account (`lastError` includes a `fix`)                                                                                                                                                                                                |
| POST   | `/:id/reconnect` | Re-enter the password after a failure or disconnect                                                                                                                                                                                       |
| DELETE | `/:id`           | Disconnect: cancels subscriptions, removes the MetaApi account, soft-deletes the record                                                                                                                                                   |
| GET    | `/:id/trades`    | Copied trades, newest first. `limit` (1-100); pass `next.openTime` as `before` and `next.id` as `beforeId` for the next page                                                                                                              |
| GET    | `/:id/equity`    | Balance and equity points. `range`: `7d` (hourly), `30d`, `90d`, `all` (daily)                                                                                                                                                            |

## Subscriptions `/api/subscriptions` (signed in)

| Method | Path              | Notes                                                                                              |
| ------ | ----------------- | -------------------------------------------------------------------------------------------------- |
| GET    | `/`               | The user's subscriptions                                                                           |
| POST   | `/`               | `strategyId, tradingAccountId, plan, risk?`. Created as `pending_payment`; nothing is copied yet   |
| PATCH  | `/:id/risk`       | `multiplier, maxDrawdownPct, maxRiskPerTradePct, symbolFilter`. Pushed to CopyFactory while active |
| POST   | `/:id/pause`      | Pauses copying (`pauseReason: user`)                                                               |
| POST   | `/:id/resume`     | Only for pauses the user or a stop-out caused; others restart by themselves                        |
| POST   | `/:id/cancel`     |                                                                                                    |
| POST   | `/:id/auto-renew` | `{enabled}`. Off means copying ends when the paid period does (nothing is charged again)           |

## Billing `/api/billing` (signed in)

Details, verification status and the renewal rules are in `docs/PAYMENTS.md`. A subscription is
created as `pending_payment`; nothing is copied until a payment for it succeeds.

| Method | Path                           | Notes                                                                                                                                                                                                                                         |
| ------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/summary`                     | Payments (newest 30), saved cards, the USD to NGN rate, offered crypto coins                                                                                                                                                                  |
| POST   | `/checkout`                    | `subscriptionId, provider (paystack or nowpayments), payCurrency?`. Needs a verified email. Returns the payment: `checkoutUrl` for card; `crypto {payAddress, payAmount, payCurrency, network, qr}` for crypto. Re-uses a still-open checkout |
| GET    | `/payments/:id`                | One of your payments                                                                                                                                                                                                                          |
| POST   | `/payments/:id/verify`         | Asks the provider (never trusts the browser) and settles the payment if it was paid                                                                                                                                                           |
| POST   | `/subscriptions/:id/pay-saved` | Charge the default saved card now (past due, paused for non-payment, or paying early). `409 no_saved_card`, `402 card_declined`                                                                                                               |
| POST   | `/methods/:id/default`         | Make a saved card the default                                                                                                                                                                                                                 |
| DELETE | `/methods/:id`                 | Remove a saved card (it is no longer used for renewals)                                                                                                                                                                                       |
| POST   | `/mock/:id/complete`           | **Development only**, and only while that provider is mocked. `{outcome}` plays the provider's part and delivers a signed webhook through the real handler                                                                                    |

## Webhooks `/api/webhooks/:provider` (no login; the signature is the credential)

`POST /api/webhooks/paystack` (header `x-paystack-signature`) and `POST /api/webhooks/nowpayments`
(header `x-nowpayments-sig`). The body is read raw. `200`: processed, duplicate, or unknown
reference. `401`: missing or bad signature. `400`: empty or malformed body. `500`: processing failed
(the provider should retry).

## Me `/api/me` (signed in)

The signed-in person: profile, setup, and the data behind the home screens. Money in these
responses is in the **display currency** (`?currency=NGN|USD`, default from the user's setting or
country), converted with the admin-set rates; money that cannot be converted is left out and its
currencies are listed in `unconverted`.

| Method | Path                                                          | Notes                                                                                                                                                                                                                    |
| ------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/`                                                           | Profile, mode, display currency, setup state and which disclosure version is accepted                                                                                                                                    |
| PATCH  | `/`                                                           | `name, phone, experienceMode, displayCurrency, emailNotifications`. Unknown fields are refused. A mode change is audited                                                                                                 |
| GET    | `/onboarding`                                                 | The user plus the risk questions                                                                                                                                                                                         |
| PATCH  | `/onboarding`                                                 | `step, goal, amount, amountCurrency, experience, markets, style, tourSeen, complete`. `complete` needs a risk result and an accepted disclosure (`409 onboarding_incomplete`)                                            |
| POST   | `/risk-profile`                                               | `{answers}`: all five questions, each 0 to 3. Stores the score and result (low, medium, high), not the answers                                                                                                           |
| POST   | `/disclosures`                                                | `{doc: "risk", version}`. Only the current version is accepted (`409 disclosure_outdated`)                                                                                                                               |
| GET    | `/summary`                                                    | `range` (`7d`, `30d`, `90d`, `all`). Balance, equity, this month, floating P&L, active strategies, last trade, one equity line across accounts, and alerts (disconnected account, overdue payment, unpaid fee, stop-out) |
| GET    | `/activity`                                                   | Copied trades across accounts, newest first. `limit`, `before` (cursor from `next`). The first page also has a seven-day summary                                                                                         |
| GET    | `/analytics`                                                  | Per strategy, from closed trades: win rate, profit factor, average, best, worst, realised drawdown, Sharpe-style ratio (needs 10 trading days)                                                                           |
| GET    | `/referrals`                                                  | The user's code and who joined (first name and an initial only)                                                                                                                                                          |
| GET    | `/export/data.json`, `/export/trades.csv`, `/export/fees.csv` | Download your data. Rate limited and audited; refused while an admin views as you                                                                                                                                        |
| POST   | `/delete`                                                     | `{password, confirm: "DELETE"}`. Refused while a subscription runs (`409 subscriptions_active`) or a fee is due (`409 fees_due`). Removes personal details, disconnects accounts, ends all sessions                      |

Creating a subscription now also needs the current risk disclosure accepted
(`409 disclosure_required`).

## Performance fees `/api/fees` (signed in)

Rules and collection are in `docs/FEES.md`.

| Method | Path             | Notes                                                                                                                                  |
| ------ | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`              | Your statements, newest first, with the amount due and what it would be charged as now                                                 |
| GET    | `/:id`           | One statement with every trade line, the high-water mark before and after, and the formula in words                                    |
| POST   | `/:id/checkout`  | `provider, payCurrency?`. Card page or crypto address for a due fee; re-uses an open checkout. `409 no_rate` if it cannot be converted |
| POST   | `/:id/pay-saved` | Charge the default saved card now. `409 no_saved_card`, `402 card_declined`                                                            |

## Predictions `/api/predictions` (signed in)

Predictions are free for all signed-in users. The feature can still be disabled globally or by
country. Accept the current disclaimer first (`403 disclaimer_required`). See
`docs/BOT_CONTRACT.md` for how predictions are graded.

| Method  | Path                 | Notes                                                                                                      |
| ------- | -------------------- | ---------------------------------------------------------------------------------------------------------- |
| GET     | `/status`            | Disclaimer version and acceptance, offered symbols and timeframes. Works before the disclaimer is accepted |
| POST    | `/disclaimer`        | `{doc: "predictions", version}`                                                                            |
| GET     | `/`                  | The feed. Filters: `symbol, timeframe, bot, status, minConfidence, open, before, limit`                    |
| GET     | `/:id`, `/:id/chart` | One prediction; thinned 1-minute candles around it (not for locked ones)                                   |
| GET     | `/track-record`      | Figures over every call, including stops, expiries and withdrawals (all time and 90 days)                  |
| GET     | `/history`           | Settled calls, newest first                                                                                |
| GET/PUT | `/watchlist`         | `{symbols, alerts: {newPredictions, statusChanges, minConfidence, email}}`                                 |
| GET     | `/prices?symbols=`   | Latest price for offered symbols                                                                           |

Live events on the user socket: `prediction:new` and `prediction:updated`, sent only to people with
full access who accepted the disclaimer.

## Public `/api/public` (no sign-in)

| Method | Path            | Notes                                                                                                                     |
| ------ | --------------- | ------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`             | `regulatorText, maintenanceMode, allowedCountries, riskToleranceMode, usdNgnRate, recommendedBroker ({name,url} or null)` |
| GET    | `/content/:doc` | A super admin's edited legal page (`terms, privacy, refunds, risk-disclosure`), or `markdown: null`                       |
| GET    | `/track-record` | Settled predictions only, with every loss and expiry                                                                      |

## Identity `/api/kyc` (signed in)

`GET /` status. `POST /` `{idType, files: [{name, mime, data (base64)}]}`: 1 to 3 JPG, PNG or PDF files,
2 MB each, checked by content not just name, stored encrypted. Manual review in v1.

## Bot Gateway `/api/bot/v1`

Signed requests from bots: `POST /heartbeat`, `GET /control`, `POST /events`, `POST /predictions`,
`POST /predictions/:id/invalidate`, `GET /market`. The trading engine adds `GET /config`, `GET /bars`,
`POST /signals/claim`, `POST /signals/:id/finish` (see `docs/BOT_ENGINE.md`). See `docs/BOT_CONTRACT.md`.

### Strategy Studio (admin, `/api/admin/studio/...`)

`GET /studio/meta`, `GET|POST /studio/defs`, `GET|PUT|DELETE /studio/defs/:id`, `POST /studio/validate`,
`POST /studio/defs/:id/backtest`, `POST /studio/defs/:id/approve` (super admin), `POST /studio/ai/draft`,
`POST /studio/defs/:id/ai/critique`, `GET /studio/ai/usage`, `GET /studio/signals`,
`GET|POST /studio/events`, `DELETE /studio/events/:id`; and on bots: `POST /bots/:id/rules`,
`POST /bots/:id/mode` (super admin, typed confirmation for demo and live).

## Notifications `/api/notifications` (signed in)

`GET /` (latest 50 and the unread count), `POST /read-all`, `POST /:id/read`.

## Realtime (Socket.io)

Connect to the `/user` namespace with `auth: { token: <access token> }`. Each socket joins its own
room. The `/admin` namespace needs an admin with a 2FA-verified session.

| Event                           | Payload                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `account:link`                  | `{accountId, step, status, message?, code?, fix?, balanceWarning?}`. Steps: `deploying`, `connecting`, `verifying`, `saving`, `done` |
| `account:updated`               | The account (connection state changes)                                                                                               |
| `trade:opened` / `trade:closed` | A copied trade (money in minor units)                                                                                                |
| `equity:update`                 | `{accountId, balance, equity, currency, at}`                                                                                         |
| `subscription:updated`          | The subscription                                                                                                                     |
| `payment:updated`               | `{id, status}` (the checkout page re-fetches)                                                                                        |
| `notification:new`              | `{id, type, title, body, data, createdAt}`                                                                                           |
