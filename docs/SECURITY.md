# Security review

A checklist against Section 11 of the build specification, with what proves each line. A tick means
the control exists **and** something in the repository checks it. Where a control is partial, or
something is not done, it says so. Re-run this review before launch and after any large change.

Last reviewed: Phase 8. `[x]` done and tested, `[~]` done with a stated limit, `[ ]` not done.

## Secrets and data at rest

- [x] **MetaTrader passwords are never stored.** They go to MetaApi once and are dropped; they are not
      in jobs (BullMQ keeps payloads in Redis), logs, audit entries or the database
      (`accounts.test.js`, `security.test.js`).
- [x] **AES-256-GCM with versioned keys** for 2FA secrets, Paystack authorization codes, bot signing
      secrets and identity documents (`lib/crypto.js`). A test scans every collection to confirm card
      codes are not stored in plain text (`billing.test.js`).
- [x] **Key rotation works.** Add a key, deploy, run `npm run rotate-keys -w server`, retire the old key
      (`key-rotation.test.js`).
- [x] **Bot API keys and recovery codes are stored as hashes only.** A bot's signing secret has to be
      readable to check an HMAC, so it is encrypted, not hashed (`bots.test.js`).
- [x] **Identity documents** are encrypted per file, checked by content (not file name), and opening
      one is audited (`adminops.test.js`).
- [x] Passwords are hashed with argon2id; the login path does equal work for an unknown email.

## Network and requests

- [x] **Webhook signatures are verified against the raw body**, unsigned requests are refused, and
      deliveries are processed once (`billing.test.js`: forged, tampered, duplicate and simultaneous
      deliveries).
- [x] **Rate limits**: 300 per 15 minutes generally, 20 on sign-in and recovery, 10 on account linking,
      payments, identity upload, downloads and account closure; backed by Redis in production so they
      hold across instances (`hardening.test.js` runs them switched on).
- [x] **Account lockout** after repeated failed sign-ins, with an emailed unlock link.
- [x] **Refresh tokens rotate, with reuse detection.** Presenting a used token ends the whole session
      family (`auth.test.js`).
- [x] **CORS** allows only `CLIENT_ORIGINS`; the cookie-authenticated endpoints also check the origin
      (`hardening.test.js`).
- [x] **Cookies**: the refresh token is httpOnly, `Secure` in production, `SameSite=Lax`, scoped to
      `/api/auth`.
- [x] **Helmet** on the API (`X-Content-Type-Options`, HSTS, CSP and others). The website's own headers
      and CSP are in `client/vercel.json`.
- [~] **CSP on the website allows `'unsafe-inline'` for scripts and styles.** The prerendered landing
  page inlines its CSS and a small loader, and the theme script runs before first paint. Moving
  to hashes or nonces is a follow-up; until then CSP still blocks other origins, framing, plugins
  and form posts elsewhere.
- [~] **No `hpp` package.** Repeated query parameters become arrays, and every route that takes input
  validates it with Zod, which rejects an array where a string is expected. Nothing reads
  `req.query` without validation.
- [x] **Input is validated with Zod** on every route that takes a body, query or params. The two
      exceptions are the bot gateway, which validates inside the handler against the same schemas,
      and the webhook route, whose body is the provider's. Mongo operator keys (`$…`, `a.b`) are
      stripped from bodies and params (`hardening.test.js`).
- [x] **Body size limits**: 100 KB generally, 9 MB only on identity upload, 200 KB on webhooks.
- [x] **No stack traces in production**; server errors say "Something went wrong" with a request id
      (`hardening.test.js`).

## Access control

- [x] **RBAC on every route.** A test walks the router, calls every route with no credentials and
      requires 401 or 403, except a short list of deliberately public routes each with its reason.
      Adding a route without protection fails the test (`route-inventory.test.js`, 120 checks).
- [x] **Admin routes** need the admin role, 2FA enabled, and a session that entered a 2FA code within
      `ADMIN_MFA_MAX_AGE_HOURS` (default 12). Refreshing a session does not make an old code look
      recent (`compliance.test.js`). The admin socket namespace uses the same rule.
- [x] Every admin route refuses a signed-in customer (403) (`route-inventory.test.js`).
- [x] **Roles are read from the database**, never trusted from the token, so suspension and demotion
      take effect at once.
- [x] **Read-only impersonation**: 15 minutes, tied to the admin's session, every write refused, data
      downloads refused, audited (`adminops.test.js`, `compliance.test.js`).
- [x] **The audit log is append-only** (the model refuses updates and deletes) and records admin
      actions, subscription changes and money events, with before and after values and reasons.
- [x] Kill switches and manual prediction overrides need typed confirmation or a written reason, and
      are audited.

## Logging

- [x] **pino redaction** covers passwords, tokens, cookies, authorization headers, card codes, bot
      credentials, 2FA codes and document data, with tests that log each and check nothing leaks
      (`logger-redaction.test.js`).
- [x] Audit diffs are sanitised: keys that look like secrets are masked.

## Money

- [x] Amounts are integer minor units with a currency; the FX rate used is stored on every payment.
- [x] A webhook never decides an amount: the server asks the provider, and a different amount or
      currency fails the payment (`billing.test.js`).
- [x] A payment is settled by one atomic update, so races (webhook, return page, sweep) cannot
      fulfil it twice (`billing.test.js`: eight simultaneous deliveries).
- [ ] **The live Paystack and NOWPayments adapters have never run against real accounts.** Their
      call shapes are tested against fakes and the documentation we could read. See
      `docs/PAYMENTS.md` for exactly what is verified. Run a real test-mode payment in staging first.

## Privacy and compliance

- [x] Country allowlist at sign-up and sign-in (staff exempt).
- [x] Versioned risk disclosure and predictions disclaimer; a new version forces re-acceptance.
- [x] Risk questionnaire result; bold strategies warned about or hidden for low tolerance (setting).
- [x] Data export (JSON, trades CSV, fee statements CSV), CSV formula injection guarded, audited.
- [x] Account closure removes personal details and disconnects broker accounts; payment and fee
      records are kept without a name.
- [x] Banned marketing phrases are checked in CI (`npm run check:phrases`).
- [ ] **Legal text is a draft** and needs a lawyer's review: terms, privacy, refunds, risk
      disclosure, predictions disclaimer.
- [ ] **No data-retention schedule** is implemented beyond the TTLs on webhook records (30 days) and
      bot events (30 days). Decide how long to keep notifications, audit entries and closed-account
      payment records.

## Dependencies

- [x] `npm run audit:deps` runs in CI. It fails on any high or critical advisory in production
      dependencies that is not on a reviewed list with a reason and a review date
      (`scripts/audit-deps.mjs`).
- [~] **Accepted:** the MetaApi SDK pulls in packages with advisories (`axios`, `lodash`, `crypto-js`,
  `moment` and others). They are used server-side only, against fixed MetaApi hosts, with no
  user-supplied URLs, templates or paths, and npm's suggested fix is an older SDK. Re-check at each
  SDK release; the list expires on 2027-03-01.
- [~] **Accepted:** `react-router` 6 has a moderate advisory about open redirects through links built
  from user input; the app never builds a link or navigation from user input. Upgrading to 7
  adds about 10 KB to the first load and was not worth it for a vulnerability that does not apply.
- [x] Fixed in this phase: `zod` upgraded to 4.6.7 for the memory-exhaustion advisory.

## Operations

- [x] **`npm run preflight -w server`** checks a production environment (secrets, https, managed
      database and Redis, queue mode, email, live modes) and pings MongoDB and Redis. Exit code 1
      blocks a deploy (`preflight.test.js`).
- [x] Admin settings changes, legal page edits and disclosure versions are audited.
- [~] **Backups and restore** are the database host's job (Atlas). They are documented in
  `docs/DEPLOY.md`, but a restore has not been rehearsed.
- [ ] **No external uptime or error monitoring is wired in.** Health is at `/api/health`; connect it to
      an uptime monitor and send logs somewhere searchable before launch.
- [ ] **No penetration test** has been done. Commission one before taking real money.
