/**
 * The product on this computer with the REAL broker connection (MetaApi) and the REAL AI, for
 * recording the demo without touching the hosted site or its database: an in-memory MongoDB, one
 * first admin, the website served by the API, and the card page simulated (no real money).
 *
 *   LIVE_METAAPI_TOKEN=... ADMIN_EMAIL=... ADMIN_PASSWORD=... node e2e/stack-live.mjs
 *
 * Open http://localhost:4100. The AI key and region come from server/.env as usual. The MetaApi key is
 * read from the environment only, never from a file.
 */
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'server/package.json'));
const { MongoMemoryServer } = require('mongodb-memory-server');
const { LIVE_METAAPI_TOKEN, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!LIVE_METAAPI_TOKEN || !ADMIN_EMAIL || !ADMIN_PASSWORD)
  throw new Error('Set LIVE_METAAPI_TOKEN, ADMIN_EMAIL and ADMIN_PASSWORD');

const mongo = await MongoMemoryServer.create();
Object.assign(process.env, {
  NODE_ENV: 'development',
  PORT: '4100',
  CLIENT_ORIGINS: 'http://localhost:4100',
  MONGODB_URI: mongo.getUri('nouveau_live_demo'),
  LOG_LEVEL: 'warn',
  METAAPI_MODE: 'live',
  METAAPI_TOKEN: LIVE_METAAPI_TOKEN,
  PAYSTACK_MODE: 'mock',
  NOWPAYMENTS_MODE: 'mock',
  MAIL_MODE: 'off',
  QUEUE_MODE: 'inline',
  RATE_LIMITS: 'off',
  ADMIN_REQUIRE_2FA: 'off',
  SERVE_CLIENT: 'true',
  RUN_BOTS_IN_API: 'true',
  KEEP_AWAKE: 'off',
  SEED_ADMIN_EMAIL: ADMIN_EMAIL,
  SEED_ADMIN_PASSWORD: ADMIN_PASSWORD,
});
process.chdir(path.join(root, 'server'));

const seeded = await new Promise((resolve) =>
  spawn(process.execPath, ['src/scripts/seed.js'], { env: process.env, stdio: 'inherit' }).on(
    'exit',
    resolve,
  ),
);
if (seeded !== 0) {
  await mongo.stop();
  process.exit(1);
}
await import(pathToFileURL(path.join(root, 'server/src/index.js')).href);
console.log('[live-stack] ready on http://localhost:4100');
