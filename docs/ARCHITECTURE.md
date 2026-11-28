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
  fonts (Fraunces for display, Inter for UI, tabular figures on by default).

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
- **Not yet built:** 2FA recovery codes, email-change flow, account deletion, country allowlist.

Data model for later phases is documented here as it is built.
