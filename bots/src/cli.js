#!/usr/bin/env node
/**
 * The always-on bot process.
 *
 *   BOT_ID, BOT_API_KEY, BOT_SIGNING_SECRET   shown once when the bot is created in the admin app
 *   API_URL                                   the platform API (default http://localhost:4000)
 *   EXECUTOR                                  paper (default) | metaapi
 *   METAAPI_TOKEN, METAAPI_ACCOUNT_ID         only for EXECUTOR=metaapi
 *   TICK_SECONDS                              how often to look for a new bar (default 30)
 *
 * The platform decides the mode (paper / demo / live). An executor of "paper" never places an
 * order whatever the platform says, so you cannot trade by accident from a laptop.
 */
import { createGateway } from './gateway.js';
import { runOnce, heartbeat } from './engine.js';
import { paperExecutor, metaApiExecutor } from './executors.js';

const {
  BOT_ID,
  BOT_API_KEY,
  BOT_SIGNING_SECRET,
  API_URL = 'http://localhost:4000',
  EXECUTOR = 'paper',
} = process.env;
if (!BOT_ID || !BOT_API_KEY || !BOT_SIGNING_SECRET) {
  console.error('Set BOT_ID, BOT_API_KEY and BOT_SIGNING_SECRET.');
  process.exit(1);
}
const gw = createGateway({
  api: API_URL,
  botId: BOT_ID,
  apiKey: BOT_API_KEY,
  secret: BOT_SIGNING_SECRET,
});
let executor;
if (EXECUTOR === 'metaapi') {
  if (!process.env.METAAPI_TOKEN || !process.env.METAAPI_ACCOUNT_ID) {
    console.error('EXECUTOR=metaapi needs METAAPI_TOKEN and METAAPI_ACCOUNT_ID.');
    process.exit(1);
  }
  executor = metaApiExecutor({
    token: process.env.METAAPI_TOKEN,
    accountId: process.env.METAAPI_ACCOUNT_ID,
  });
} else executor = paperExecutor();

const log = (...a) => console.log(new Date().toISOString(), ...a);
const VERSION = 'engine-1.0';
const every = Number(process.env.TICK_SECONDS ?? 30) * 1000;
const VERBOSE = process.env.BOT_VERBOSE === '1';
let busy = false;

async function tick() {
  if (busy) return;
  busy = true;
  try {
    await heartbeat({ gw, executor, version: VERSION });
    const out = await runOnce({ gw, executor, log });
    if (VERBOSE || !['no_signal', 'waiting', 'stale', 'already_handled'].includes(out.status))
      log(out);
  } catch (err) {
    log('tick failed:', err.message);
    await gw
      .post('/events', {
        type: 'error',
        payload: { message: `Engine error: ${err.message}`.slice(0, 200) },
      })
      .catch(() => {});
  } finally {
    busy = false;
  }
}

log(`bot engine started (executor: ${executor.kind}, api: ${API_URL})`);
tick();
setInterval(tick, every);
