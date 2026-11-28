# Runbook

## Local development

1. `npm install`
2. `docker compose up -d` (MongoDB replica set + Redis). Without Docker, install both locally or
   run the app anyway: the API starts and `/api/health` reports them as `down`.
3. `npm run dev` starts the API (`:4000`) and the client (`:5173`).

## Checks

- `npm test`, `npm run lint`, `npm run format:check`, `npm run check:phrases`

## Brand assets

- `npm run brand:palette` re-samples the gold from the logo.
- `node scripts/make-icons.mjs` regenerates favicon and PWA icons into `client/public`.

Deploy, key rotation and kill-switch procedures are added in later phases.
