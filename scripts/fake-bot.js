#!/usr/bin/env node
/**
 * A stand-in for an AI bot, to try the Bot Gateway end to end. It sends heartbeats, reads the
 * control settings before doing anything, and publishes a prediction now and then. It places no
 * trades: it only talks to the gateway, exactly as a real bot would (docs/BOT_CONTRACT.md).
 *
 *   BOT_ID=... BOT_API_KEY=... BOT_SIGNING_SECRET=... node scripts/fake-bot.js
 *   node scripts/fake-bot.js --once      publish one prediction and exit
 *
 * Create the bot first in the admin app (Bots > New bot): the key and secret are shown once.
 * Optional: API_URL (default http://localhost:4000), SYMBOL (default XAUUSD),
 * PREDICT_EVERY_SECONDS (default 120).
 */
import { createHmac, createHash } from 'node:crypto';

const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const { BOT_ID, BOT_API_KEY, BOT_SIGNING_SECRET } = process.env;
const SYMBOL = process.env.SYMBOL ?? 'XAUUSD';
const EVERY = Number(process.env.PREDICT_EVERY_SECONDS ?? 120) * 1000;
const once = process.argv.includes('--once');

if (!BOT_ID || !BOT_API_KEY || !BOT_SIGNING_SECRET) {
  console.error(
    'Set BOT_ID, BOT_API_KEY and BOT_SIGNING_SECRET (shown once when the bot is created).',
  );
  process.exit(1);
}

/** Send one signed request. The signature covers time, method, path and the body's hash. */
async function call(method, path, body) {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const timestamp = String(Date.now());
  const fullPath = `/api/bot/v1${path}`;
  const canonical = [
    timestamp,
    method,
    fullPath.split('?')[0],
    createHash('sha256').update(raw).digest('hex'),
  ].join('\n');
  const signature = createHmac('sha256', BOT_SIGNING_SECRET).update(canonical).digest('hex');
  const res = await fetch(`${API}${fullPath}`, {
    method,
    headers: {
      'x-bot-id': BOT_ID,
      'x-bot-key': BOT_API_KEY,
      'x-timestamp': timestamp,
      'x-signature': signature,
      ...(raw ? { 'content-type': 'application/json' } : {}),
    },
    body: raw || undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(
      `${method} ${path} -> ${res.status} ${json.error?.message ?? ''} ${JSON.stringify(json.error?.details ?? '')}`,
    );
  return json;
}

const log = (...a) => console.log(new Date().toISOString(), ...a);

async function heartbeat() {
  const out = await call('POST', '/heartbeat', {
    version: 'fake-1.0',
    status: 'ok',
    openPositions: 0,
  });
  log('heartbeat ok; control:', out.control.mode, out.control.enabled ? '(enabled)' : '(DISABLED)');
}

async function predict() {
  // A bot must read the kill switch before acting. This one only publishes, but it still checks.
  const control = await call('GET', '/control');
  if (!control.enabled || control.mode === 'halt') return log('halted by control; not publishing');
  const { prices } = await call('GET', `/market?symbols=${SYMBOL}`);
  const price = prices[SYMBOL]?.price;
  if (!price) return log('no price for', SYMBOL);

  const buy = Math.random() < 0.5;
  const step = price * 0.004;
  const zone = price * 0.0004;
  const prediction = {
    symbol: SYMBOL,
    timeframe: 'H1',
    direction: buy ? 'buy' : 'sell',
    entryZone: { from: +(price - zone).toFixed(5), to: +(price + zone).toFixed(5) },
    stopLoss: +(buy ? price - step : price + step).toFixed(5),
    takeProfits: [1, 2, 3].map((k) => +(buy ? price + step * k : price - step * k).toFixed(5)),
    confidence: 55 + Math.floor(Math.random() * 35),
    rationale: 'Demo prediction from the fake bot. It is not based on any analysis.',
    validUntil: new Date(Date.now() + 2 * 3_600_000).toISOString(),
  };
  const out = await call('POST', '/predictions', prediction);
  log(
    'published',
    out.id,
    prediction.direction,
    SYMBOL,
    'entry',
    prediction.entryZone.from,
    '-',
    prediction.entryZone.to,
  );
  await call('POST', '/events', {
    type: 'info',
    payload: { message: `Published ${SYMBOL} ${prediction.direction}` },
  });
}

async function main() {
  await heartbeat();
  if (once) return predict();
  await predict();
  setInterval(() => heartbeat().catch((e) => log('heartbeat failed:', e.message)), 30_000);
  setInterval(() => predict().catch((e) => log('predict failed:', e.message)), EVERY);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
