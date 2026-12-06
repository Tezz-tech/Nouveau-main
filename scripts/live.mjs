/**
 * Starts the whole system on this computer with the REAL services (MetaApi, Gemini, and the payment
 * providers once their keys are in server/.env). No demo data, no simulated broker, no simulated AI.
 * The database is kept on disk in .live-data, so nothing is lost when you stop and start again.
 *
 *   npm run live
 *
 * It refuses to start if a required key is missing or rejected, and says exactly which one.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverDir = path.join(root, 'server');
const require = createRequire(path.join(serverDir, 'package.json'));
const dotenv = require('dotenv');
const envFile = path.join(serverDir, '.env');
if (!fs.existsSync(envFile)) {
  console.error('server/.env is missing. See docs/GO_LIVE.md.');
  process.exit(1);
}
const fileEnv = dotenv.parse(fs.readFileSync(envFile));
const val = (k) => (fileEnv[k] ?? '').trim();

// 1. Is everything that must be real, real and accepted?
console.log('Checking the real services first...');
const check = spawnSync(process.execPath, [path.join(serverDir, 'src/scripts/live-check.js')], {
  cwd: serverDir,
  encoding: 'utf8',
});
process.stdout.write(check.stdout);
if (check.status !== 0) {
  console.error(
    'Not starting: fix the FAIL lines above (details in docs/GO_LIVE.md), then run again.',
  );
  process.exit(1);
}

// 2. A database that survives restarts (a local file-backed one, unless MONGODB_URI points elsewhere)
const uri = val('MONGODB_URI') || 'mongodb://127.0.0.1:27017/nouveau';
const local = uri.match(/\/\/(?:127\.0\.0\.1|localhost):(\d+)/);
let mongo = null;
if (local) {
  const port = Number(local[1]);
  const inUse = await new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.on('connect', () => (s.destroy(), resolve(true)));
    s.on('error', () => resolve(false));
  });
  if (inUse) console.log(`Using the MongoDB already running on port ${port}.`);
  else {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    const dbPath = path.join(root, '.live-data', 'mongo');
    fs.mkdirSync(dbPath, { recursive: true });
    mongo = await MongoMemoryServer.create({
      instance: { port, dbPath, storageEngine: 'wiredTiger' },
    });
    console.log(`Local database started, saved in .live-data (port ${port}).`);
  }
}

// 3. Settings that depend on what keys exist. Anything without a key says so out loud.
const live = {
  NODE_ENV: 'development',
  PORT: val('PORT') || '4000',
  QUEUE_MODE: 'inline',
  METAAPI_MODE: 'live',
  AI_MODE: 'live',
  MAIL_MODE: 'off',
  PAYSTACK_MODE: val('PAYSTACK_SECRET_KEY') ? 'live' : 'mock',
  NOWPAYMENTS_MODE: val('NOWPAYMENTS_API_KEY') && val('NOWPAYMENTS_IPN_SECRET') ? 'live' : 'mock',
};
if (live.PAYSTACK_MODE === 'live' || live.NOWPAYMENTS_MODE === 'live')
  live.API_PUBLIC_URL = val('API_PUBLIC_URL') || `http://localhost:${live.PORT}`;
const childEnv = { ...process.env, ...live };

// 4. The first admin, if there is none
if (val('SEED_ADMIN_EMAIL') && val('SEED_ADMIN_PASSWORD')) {
  const seed = spawnSync(process.execPath, [path.join(serverDir, 'src/scripts/seed.js')], {
    cwd: serverDir,
    env: childEnv,
    encoding: 'utf8',
  });
  if (seed.status !== 0)
    console.error('Could not create the first admin:', (seed.stderr || seed.stdout).slice(0, 300));
}

// 5. Start the pieces
const children = [];
const start = (name, cmd, args, opts) => {
  const c = spawn(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'], ...opts });
  c.on('exit', (code) => console.log(`[${name}] stopped (${code})`));
  children.push(c);
  return c;
};
start('api', process.execPath, [path.join(serverDir, 'src/index.js')], {
  cwd: serverDir,
  env: childEnv,
});
start('site', 'npm', ['run', 'dev', '-w', 'client'], {
  cwd: root,
  shell: true,
  env: { ...childEnv, API_URL: `http://localhost:${live.PORT}` },
});
if (val('BOT_ID') && val('BOT_API_KEY') && val('BOT_SIGNING_SECRET')) {
  start('bot', process.execPath, [path.join(root, 'bots/src/cli.js')], {
    cwd: root,
    env: {
      ...childEnv,
      API_URL: `http://localhost:${live.PORT}`,
      BOT_ID: val('BOT_ID'),
      BOT_API_KEY: val('BOT_API_KEY'),
      BOT_SIGNING_SECRET: val('BOT_SIGNING_SECRET'),
      EXECUTOR: val('BOT_EXECUTOR') || 'paper',
      METAAPI_TOKEN: val('METAAPI_TOKEN'),
      METAAPI_ACCOUNT_ID: val('METAAPI_ACCOUNT_ID'),
    },
  });
}

setTimeout(() => {
  console.log(`
==============================================================
  Nouveau is LIVE on this computer
  Site   http://localhost:5173
  API    http://localhost:${live.PORT}
  MetaApi: real   Gemini: real   Email: paused
  Cards: ${live.PAYSTACK_MODE === 'live' ? 'real (Paystack)' : 'TEST PAGE (no Paystack key yet)'}
  Crypto: ${live.NOWPAYMENTS_MODE === 'live' ? 'real (NOWPayments)' : 'TEST PAGE (no NOWPayments key yet)'}
  Bot: ${val('BOT_ID') ? 'running (' + (val('BOT_EXECUTOR') || 'paper') + ')' : 'not started: create one in Admin > Bots, then add BOT_* to server/.env'}
  Stop with Ctrl+C. Your data stays in .live-data.
==============================================================`);
}, 9000);

const stop = async () => {
  for (const c of children) c.kill();
  if (mongo) await mongo.stop({ doCleanup: false }).catch(() => {});
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
