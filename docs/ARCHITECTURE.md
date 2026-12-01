# Architecture

Nouveau is an npm-workspaces monorepo.

| Path               | Purpose                                                         |
| ------------------ | --------------------------------------------------------------- |
| `client/`          | React + Vite + Tailwind SPA (JavaScript/JSX)                    |
| `server/`          | Express API (ES modules), Mongoose, Redis/BullMQ (later phases) |
| `packages/shared/` | Constants, Zod schemas, fee maths shared by client and server   |
| `scripts/`         | Brand sampling, icon generation, lint helpers                   |
| `docs/`            | This documentation                                              |

## Principles

- JavaScript only. No TypeScript; JSDoc where useful.
- Every external integration (MetaApi, Paystack, NOWPayments, KYC) sits behind an adapter with a
  `mock` implementation chosen by env var, so the app runs end to end without keys.
- Money is stored as integer minor units with an explicit currency. Never floats.
- Users' funds never touch Nouveau; only copied trades are placed.

## Phase 0: foundations

- Express skeleton: helmet, CORS allowlist, pino request logging with request IDs and redaction,
  centralised error handler (no stack traces in production), `/api/health`.
- Mongo and Redis connect on start. In development a missing service is logged and reported as
  `down` by `/api/health`; in production a missing Mongo is fatal.
- Client: Tailwind with design tokens as CSS variables (`client/src/styles/tokens.css`), self-hosted
  fonts (Source Serif 4 for headlines, system font for UI).

## Phase 1: auth and users

- **Models:** `User`, `RefreshToken` (one row per issued token; rows sharing `family` are one
  session), `EmailToken` (hashed single-use links), `AuditLog` (append-only).
- **Sessions:** short-lived access JWT plus a rotating refresh cookie with reuse detection. The
  access middleware re-reads role and status from the database and checks the session family is not
  revoked, so suspension, demotion, logout and "sign out everywhere" take effect immediately.
- **Passwords:** argon2id. Unknown emails are verified against a dummy hash to flatten timing.
- **2FA:** TOTP (otplib v13 functional API). Secrets are AES-256-GCM encrypted with versioned keys;
  each time step can be used once. Admin routes need 2FA enabled and a session that passed it.
- **Lockout:** 5 failures give a 15 minute lock and an emailed unlock link.
- **Input safety:** Zod on every body, query and param; `$` and `.` keys stripped from bodies; Origin
  guard on cookie endpoints. `hpp` and `express-mongo-sanitize` are not used because they assign to
  `req.query`, which is read-only in Express 5; Zod rejects arrays and objects where strings are
  expected.
- **Rate limits:** `express-rate-limit`, Redis-backed in production and in-memory elsewhere. Off under
  test unless a test opts in with `createApp({ rateLimits: true })`.
- **Audit:** `audit(req, {...})` records register, login (ok and failed), lockout, resets, 2FA changes,
  session revocation and refresh-token reuse. Sensitive keys are redacted.
- **Not yet built:** email-change flow, account deletion, country allowlist.

## Phase 2: marketing site and design system

- **Shared data:** `packages/shared/stats.js` (return, drawdown, monthly returns, profit factor,
  histogram; unit-tested) and `seed.js` (synthetic strategies built from generated trades, so every
  statistic agrees with the others). Sample data ends on a fixed date so prerendered HTML and the
  browser match. Every page that shows performance carries a "sample data" notice until real data
  replaces it.
- **Routes:** `client/src/routes.jsx` is shared by the browser entry and the build-time prerenderer.
  Only the landing page is in the first bundle; every other route is code-split.
- **Prerender and lazy hydration** (`client/scripts/prerender.mjs`, run by `npm run build -w client`):
  the landing page is rendered to HTML at build time and the CSS is inlined.
  `<link rel="expect" blocking="render">` holds the first render until the document is parsed, so
  there is one layout pass instead of several. The app script loads on first interaction or after
  10 s on `/`, and immediately on every other path, where the prerendered markup is hidden before
  first paint. Links are plain anchors until hydration, so they work either way.
- **Motion:** page entrance, logo reveal and the sparkline reveal are CSS animations on transform and
  opacity only. Framer Motion lives in lazy chunks (scroll reveals, cross-fades) through
  `MotionProvider`. GSAP is not used: Framer Motion covers the same scroll storytelling within the
  bundle budget. Lenis smooth scroll loads after first paint and is skipped under reduced motion.
- **Charts:** lightweight-charts v5 (`addSeries(AreaSeries, ...)`) in a lazy chunk, recoloured when
  the theme changes. The heatmap and distribution are plain HTML and CSS.
- **Not built here:** sign-up and sign-in screens (Phase 6; `/login` and `/signup` are holding
  pages), PWA install, a 3D hero, and the super-admin editor for the legal pages (Phase 7; they
  already render from Markdown).

## Phase 3: MetaApi integration

Details, the verified-versus-unverified table and the mock triggers are in `docs/METAAPI.md`.

- **Gateway:** one interface (`provisionSubscriberAccount`, `subscribe`, `getSubscriberTrades`, ...)
  with `mock` and `live` implementations, wrapped in a limiter, retry with backoff and a circuit
  breaker. Errors are normalised (`MetaApiError` with a code), each with a user-facing message and a
  fix.
- **Models:** `TradingAccount`, `MasterAccount`, `Strategy`, `Subscription`, `CopiedTrade`,
  `EquitySnapshot`, `Notification`. Money is integer minor units with a currency. A trading account
  has an `isLinked` flag because MongoDB partial indexes cannot test for a missing field.
- **Linking:** the HTTP request creates the MetaApi account (the only place the password exists),
  then a job deploys, waits, verifies (investor password, netting, trading allowed), saves, and
  pushes progress over Socket.io after each step. State is persisted on the account, so the UI is
  correct after a reload.
- **Subscriptions:** every status change goes through one `transition()` that validates it against a
  table, audits it with before and after, and pushes it to the user. Pausing follows the strategy's
  `onPause` policy (`leave_open` by default) and always passes the close mode to CopyFactory, whose
  own default is to close everything.
- **Sync:** trades are upserted by (account, position id), so repeats and overlapping windows are
  harmless; the balance refreshes when trades close; one failing account never stops the others.
- **Monitoring:** a dropped connection notifies once, pauses copying after the grace period and
  resumes by itself on reconnect. A stop-out pauses with `risk_limit`; resuming restarts risk
  tracking, so the same loss does not trigger it again.
- **Queue:** `inline` (in-process, no Redis) or `bullmq`. Job payloads never carry secrets.
- **Realtime:** `/user` (per-user rooms) and `/admin` (2FA-verified admins), authenticated with the
  access token and the same database checks as HTTP. Redis adapter in production.
- Bots and predictions arrived in Phase 7; the trading engine and AI layer are described in `docs/BOT_ENGINE.md`.

## Phase 4: payments and subscription billing

Details, the verified-versus-unverified table, renewal rules and webhook URLs are in
`docs/PAYMENTS.md`.

- **Interface:** `PaymentProvider` = `createCheckout`, `verify`, `parseWebhook`, `chargeSaved?`.
  Paystack (cards in NGN, saved for renewals) and NOWPayments (crypto in USD), each with a `mock`
  and a `live` adapter. Results are normalised, so the rest of the app never reads provider fields.
- **Models:** `Payment` (amount, currency, USD price, the FX rate used, reference, status, sanitised
  events), `PaymentMethod` (encrypted authorization code, card display data), `WebhookEvent`
  (dedupe), `Setting` (super-admin values). `Subscription.billing` holds renewal state.
- **One place changes a payment:** `applyResult`. A webhook, the return page, a sweep and the admin
  recheck all end there, and only the caller that wins the atomic move to `succeeded` fulfils it.
  Webhooks only prompt a server-side `verify`; they are never trusted for amounts.
- **Fulfilment:** a first payment activates copying; a renewal moves the period on from the old end
  and restarts a subscription paused for non-payment.
- **Billing sweep:** the `billing-sweep` job runs the renewal, retry, past-due, grace, pause and
  expiry rules (`services/renewals.js`).
- **Replaces** the Phase 3 `dev-activate` route: nothing is copied until it is paid for.

## Phase 5: performance fees

Rules, collection and the currency handling are in `docs/FEES.md`.

- **Maths:** `packages/shared/fees.js`, pure and unit-tested. The server only gathers inputs.
- **Model:** `FeeStatement` is the per-subscription ledger (cumulative and high-water mark before
  and after, trade lines copied in). `CopiedTrade.feeStatement` stamps each billed trade.
- **Fee sweep:** the `fee-sweep` job closes ended periods (and final periods), then collects,
  retries, reminds and pauses. Every step is idempotent and repairs a half-finished earlier run.
- **Collection** reuses the Phase 4 `Payment`, `PaymentMethod` and `chargeSaved`; billing's
  `fulfil` hands `performance_fee` payments to the fee service.

## Phase 6: the user app in both modes

- **One app, two experiences.** `useExperienceMode()` (backed by `GET /api/me`) decides Autopilot or
  Pro; pages and components adapt to it instead of being duplicated. `<Term>` explains a word on
  tap in Autopilot and is plain text in Pro. `experienceMode` is separate from the signup choice
  (`userType`), so switching later never loses what the person first chose.
- **Navigation.** Autopilot: Home, Strategies, Activity, Learn, Me. Pro: Dashboard, Strategies,
  Analytics, Activity, Me. A bottom bar on phones, a top bar on larger screens.
- **Setup wizard** (`/app/onboarding`) with different steps per mode, saved on the server so a
  reload resumes. Everyone is sent there until they have answered the risk questions and accepted
  the current risk disclosure. Linking an account and paying are the last steps and can be done
  later.
- **Shared logic** is in `packages/shared/experience.js` (risk scoring, strategy recommendation,
  "what to expect" in the person's money, the Careful/Balanced/Bold presets, display conversion)
  with unit tests, so the server and app give the same answers.
- **Data for the home screens** comes from `services/me.js`, not from the client adding things up.
- **Disclosures** are versioned on the user (`acceptances`). A new version in
  `CURRENT_DISCLOSURES` forces re-acceptance before the next subscription.
- **Mail preference:** `prefs.emailNotifications` stops account and trade email only. Billing,
  fee, subscription and security email is always sent.
- **Built later:** identity review and predictions arrived in Phase 7; the country allowlist and data export in Phase 8.

## Phase 7: admin, bots and predictions

- **Bot Gateway** (`routes/botGateway.js`, `services/bots.js`): mounted before the JSON parser
  because the HMAC covers the exact bytes. The API key is stored as a hash, the signing secret
  encrypted (an HMAC needs the secret itself, so a hash would not do). Each signature is accepted
  once (`BotNonce`, TTL), inside a 60-second window. Contract: `docs/BOT_CONTRACT.md`.
- **Kill switches:** a bot's mode (`normal`, `close_only`, `halt`) and a global mode are combined by
  taking the strictest. `halt` pauses subscribers with `kill_switch`; going back to normal restarts
  only the ones a kill switch paused, and only if no other switch still holds them. Confirmation by
  typing the strategy's name (or `ALL STRATEGIES`), with a reason.
- **Predictions:** the model makes the published fields immutable. Grading is a pure function
  (`packages/shared/predictions.js`) run by the `evaluate-predictions` job over one-minute candles
  from the price feed (`integrations/prices`, mock or live through MetaApi). Updates only apply if the
  prediction is still in the state it was read in, and graded candles are skipped, so the job is safe
  to repeat. The track record is computed from the predictions themselves (no separate cache).
- **Access:** Pro mode only, enforced on the server (404 otherwise), then a versioned disclaimer, then
  `full` or `preview` (delay and redaction in `viewOf`). Live pushes go to each entitled user's room.
  At large scale this should become a socket room per tier.
- **Admin app:** `/admin`, its own layout, API in `routes/adminOps.js` and `services/adminOps.js`.
  Read-only impersonation is a token flag (`ro`) checked in `authenticate`.
- **KYC:** manual review behind `integrations/kyc` semantics (`services/kyc.js`); files are encrypted
  at rest and opening them is audited.
- **Settings added:** maintenance mode (503 for customer routes, with sign-in, admin, health, webhooks
  and the gateway left open), regulator footer text, KYC requirement, predictions switches and pricing.

## Phase 8: compliance, hardening, launch

- **Compliance:** country allowlist (`services/policy.js`), versioned disclosures that a super admin
  can publish (`services/disclosures.js`), risk-tolerance handling (`riskToleranceMode`), data export
  (`services/exportData.js`, CSV written by `lib/csv.js` with formula guarding).
- **Hardening:** a recent-2FA window for admins (`mfaAt` travels with the session and does not move
  when the token rotates), key rotation (`services/keyRotation.js`), launch preflight
  (`lib/preflight.js`), the route inventory test, and the reviewed dependency audit.
- **Client:** installable (manifest and service worker, never touching `/api`), a friendly error
  screen for server failures, pages for the emailed verify, reset and unlock links, a country list at
  sign-up, downloads in Settings.
- **Delivery:** CI (lint, tests, build, audit, end-to-end), Dockerfile, `render.yaml`,
  `client/vercel.json`. See `docs/DEPLOY.md`, `docs/SECURITY.md`, `docs/QUALITY.md`.
- **Split:** the shared request schemas moved to `experience-schemas.js` so the app can use the pure
  helpers without shipping the validation library.

Data model for later phases is documented here as it is built.
