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
   Subscribing takes you to checkout. In mock mode the "provider" page lets you pay, decline, pay a
   card that fails on renewal, or pay crypto too little, too much or not at all. See
   `docs/PAYMENTS.md`.
4. For admin routes: set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`, run `npm run seed -w server`,
   sign in, enable 2FA, then sign in again with a code.

## Checks

- `npm test`, `npm run lint`, `npm run format:check`, `npm run check:phrases`
- Performance: `npm run build -w client`, then `npm run preview -w client -- --port 4173`, then
  `npx lighthouse http://localhost:4173/ --preset=perf --form-factor=mobile`. Lighthouse is noisy on
  a busy machine, so judge by the median of five runs.

## Brand assets

- `npm run brand:palette` re-samples the gold from the logo.
- `node scripts/make-icons.mjs` regenerates favicon and PWA icons into `client/public`.

Deploy, key rotation and kill-switch procedures are added in later phases.
