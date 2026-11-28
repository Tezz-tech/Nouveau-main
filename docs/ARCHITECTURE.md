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
- **Not built yet:** payments (the `dev-activate` route is a stand-in), the fee engine, the
  designed user app, the admin UI, bots and predictions.

Data model for later phases is documented here as it is built.
