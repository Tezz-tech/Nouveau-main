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

## Phase 0 status

- Express skeleton: helmet, CORS allowlist, pino request logging with request IDs and redaction,
  centralised error handler (no stack traces in production), `/api/health`.
- Mongo and Redis connect on start. In development a missing service is logged and reported as
  `down` by `/api/health`; in production a missing Mongo is fatal.
- Client: Tailwind with design tokens as CSS variables (`client/src/styles/tokens.css`), self-hosted
  fonts (Fraunces for display, Inter for UI, tabular figures on by default).

Data model, auth and later phases are documented here as they are built.
