# Environment variables

## Server (`server/.env`, see `server/.env.example`)

| Variable                   | Default                             | Notes                                                                                            |
| -------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| `NODE_ENV`                 | `development`                       | `development`, `test`, `production`                                                              |
| `PORT`                     | `4000`                              | API port                                                                                         |
| `CLIENT_ORIGINS`           | `http://localhost:5173`             | Comma-separated CORS allowlist. The first entry is used in emailed links.                        |
| `MONGODB_URI`              | `mongodb://127.0.0.1:27017/nouveau` |                                                                                                  |
| `REDIS_URL`                | `redis://127.0.0.1:6379`            |                                                                                                  |
| `LOG_LEVEL`                | `info`                              | pino level                                                                                       |
| `METAAPI_MODE`             | `mock`                              | `mock` or `live`                                                                                 |
| `AI_MODE`                  | `mock`                              | `mock` or `live` (Gemini). `live` requires `GEMINI_API_KEY`                                      |
| `GEMINI_API_KEY`           |                                     | Google AI key (live AI only). Redacted from logs                                                 |
| `GEMINI_MODEL`             | `gemini-2.5-flash`                  | Model used for verdicts, drafts and critiques                                                    |
| `NEWS_FEEDS`               |                                     | Comma-separated RSS/Atom URLs whose headlines are shown to the AI (optional)                     |
| `PAYSTACK_MODE`            | `mock`                              | `mock` or `live`                                                                                 |
| `NOWPAYMENTS_MODE`         | `mock`                              | `mock` or `live`                                                                                 |
| `JWT_ACCESS_SECRET`        | dev fallback                        | 32+ chars. **Required in production.**                                                           |
| `ENCRYPTION_KEYS`          | dev fallback                        | See below. **Required in production.**                                                           |
| `ACCESS_TOKEN_TTL_SECONDS` | `900`                               | Access token lifetime                                                                            |
| `REFRESH_TOKEN_TTL_DAYS`   | `30`                                | Refresh cookie lifetime                                                                          |
| `COOKIE_SAMESITE`          | `lax`                               | Use `none` (implies Secure) if the API is on a different site than the client                    |
| `MAX_FAILED_LOGINS`        | `5`                                 | Failures before lockout                                                                          |
| `LOCKOUT_MINUTES`          | `15`                                | Lockout length                                                                                   |
| `MAIL_MODE`                | `console`                           | `console` logs mail instead of sending; `resend` uses the Resend API; `smtp` uses `SMTP_URL`     |
| `MAIL_FROM`                | `Nouveau <no-reply@nouveau.local>`  |                                                                                                  |
| `VERCEL`                   | set by Vercel                       | Serverless mode: no sockets, no in-process scheduler, jobs and the bot run from `/api/cron/tick` |
| `DEPLOY_TARGET`            |                                     | `vercel` forces serverless mode elsewhere (for testing); blank otherwise                         |
| `CRON_SECRET`              |                                     | 16+ characters. Required on Vercel: `/api/cron/*` refuses everything without it                  |
| `RESEND_API_KEY`           |                                     | Required when `MAIL_MODE=resend` (Resend). `MAIL_FROM` must be on a domain verified in Resend    |
| `SMTP_URL`                 |                                     | Required when `MAIL_MODE=smtp`                                                                   |
| `SEED_ADMIN_EMAIL`         |                                     | Used by `npm run seed -w server`                                                                 |
| `SEED_ADMIN_PASSWORD`      |                                     | 10+ characters                                                                                   |

Invalid values stop the server at boot with a readable message. The dev fallbacks for
`JWT_ACCESS_SECRET` and `ENCRYPTION_KEYS` are public and insecure; production refuses to start
without real values.

### Encryption keys

`ENCRYPTION_KEYS` is a comma-separated list of `version:base64(32 random bytes)`. The highest version
encrypts new data; any listed version can decrypt. Generate a key with:
`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
To rotate: add `2:<new key>`, deploy, re-encrypt old data, then retire key 1.

## MetaApi, jobs and the mock (Phase 3)

| Variable                           | Default                                 | Notes                                                                                  |
| ---------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------- |
| `METAAPI_MODE`                     | `mock`                                  | `live` requires `METAAPI_TOKEN`                                                        |
| `METAAPI_TOKEN`                    |                                         | MetaApi API token (live mode only)                                                     |
| `METAAPI_REGION`                   |                                         | For example `london`, `new-york`, `singapore`                                          |
| `METAAPI_RELIABILITY`              | `regular`                               | `regular` or `high` (set per account at creation)                                      |
| `METAAPI_COST_PER_ACCOUNT_USD`     | `0`                                     | Used only for the admin cost estimate                                                  |
| `LINK_TIMEOUT_SECONDS`             | `600`                                   | How long to wait for a new account to connect (a new Exness demo took about 5 minutes) |
| `MAX_ACCOUNTS_PER_USER`            | `5`                                     |                                                                                        |
| `ACCOUNT_DISCONNECT_GRACE_MINUTES` | `60`                                    | Disconnected this long: copying is paused                                              |
| `IDLE_UNDEPLOY_DAYS`               | `7`                                     | Undeploy accounts with no active copying this long                                     |
| `QUEUE_MODE`                       | inline (dev, test); bullmq (production) | `bullmq` needs Redis                                                                   |
| `SCHEDULER_ENABLED`                | true, except in tests                   | Recurring jobs and the mock simulation                                                 |
| `MOCK_SPEED`                       | `1`                                     | Mock delay multiplier; `0` is instant (tests)                                          |
| `MOCK_TICK_MS`                     | `15000`                                 | Mock trade simulation step                                                             |
| `MOCK_CHAOS`                       | `false`                                 | Random disconnections in the mock                                                      |

## Payments (Phase 4)

| Variable                     | Default             | Notes                                                                                   |
| ---------------------------- | ------------------- | --------------------------------------------------------------------------------------- |
| `PAYSTACK_MODE`              | `mock`              | `live` needs `PAYSTACK_SECRET_KEY` and `API_PUBLIC_URL`                                 |
| `PAYSTACK_SECRET_KEY`        |                     | Also the webhook signing key                                                            |
| `NOWPAYMENTS_MODE`           | `mock`              | `live` needs `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET` and `API_PUBLIC_URL`       |
| `NOWPAYMENTS_API_KEY`        |                     |                                                                                         |
| `NOWPAYMENTS_IPN_SECRET`     |                     | From the NOWPayments dashboard (shown in full only once)                                |
| `NOWPAYMENTS_SANDBOX`        | `false`             | Use the sandbox host (confirm its URL first, see docs/PAYMENTS.md)                      |
| `NOWPAYMENTS_PAY_CURRENCIES` | `usdttrc20,btc,eth` | Coins offered at checkout. Confirm the codes with `GET /v1/currencies`                  |
| `API_PUBLIC_URL`             |                     | Public base URL of this server, used for webhook URLs. Required when a provider is live |
| `DEFAULT_USD_NGN_RATE`       | `1600`              | Used only until a super admin sets the rate in Settings                                 |
| `BILLING_SCHEDULE_MINUTES`   | `30`                | How often the renewal sweep runs                                                        |

## Phase 8

| Variable                  | Default | Notes                                                                       |
| ------------------------- | ------- | --------------------------------------------------------------------------- |
| `ADMIN_MFA_MAX_AGE_HOURS` | `12`    | Admin sessions must have entered a 2FA code this recently, or sign in again |

Run `npm run preflight -w server` against a production environment before launch; it checks these
and the rest (see `docs/DEPLOY.md`).

## Client (`client/.env`, see `client/.env.example`)

All are optional and build-time (Vite embeds them in the bundle, so never put secrets here).

| Variable                | Notes                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `VITE_REGULATOR_TEXT`   | Fallback footer wording; the live value is set in Admin, Settings                                           |
| `VITE_API_URL`          | Only if the API is on another domain and not behind a rewrite. Leave unset on Vercel (see `docs/DEPLOY.md`) |
| `VITE_SOCKET_URL`       | The API origin for live updates when it is not the same site                                                |
| `VITE_SUPPORT_EMAIL`    | Contact page email address                                                                                  |
| `VITE_SUPPORT_WHATSAPP` | Contact page WhatsApp number, digits only with country code                                                 |
