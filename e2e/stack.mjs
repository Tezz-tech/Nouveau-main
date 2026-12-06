/**
 * The whole product on one machine for end-to-end tests: an in-memory MongoDB, the real API with
 * every integration in mock mode (no keys, no real money), seeded demo strategies, and a small
 * side port that exposes the mail the app "sent" so a test can click the verification link.
 *
 *   node e2e/stack.mjs        API on :4100, mail peek on :4101
 *
 * The side port exists only in this script. Nothing in the server has a test-only route.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'server/package.json'));
const { MongoMemoryServer } = require('mongodb-memory-server');

console.log('[e2e] starting mongo');
const mongo = await MongoMemoryServer.create();
console.log('[e2e] mongo up');
Object.assign(process.env, {
  NODE_ENV: 'development',
  PORT: '4100',
  CLIENT_ORIGINS: process.env.CLIENT_ORIGINS ?? 'http://localhost:4173',
  MONGODB_URI: mongo.getUri('nouveau_e2e'),
  LOG_LEVEL: 'warn',
  METAAPI_MODE: 'mock',
  AI_MODE: 'mock', // the demo never uses the live profile's keys, whatever server/.env holds
  GEMINI_API_KEY: '',
  METAAPI_TOKEN: '',
  PAYSTACK_MODE: 'mock',
  NOWPAYMENTS_MODE: 'mock',
  MAIL_MODE: 'console',
  MOCK_SPEED: '0',
  MOCK_TICK_MS: process.env.MOCK_TICK_MS ?? '1500',
  QUEUE_MODE: 'inline',
  RATE_LIMITS: 'off', // a demo or a recording makes many sign-ups and logins from one computer
});
process.chdir(path.join(root, 'server'));

const seed = await new Promise((resolve) => {
  const child = spawn(process.execPath, ['src/scripts/seed-demo.js'], {
    env: process.env,
    stdio: 'inherit',
  });
  child.on('exit', (code) => resolve({ status: code }));
});
if (seed.status !== 0) {
  await mongo.stop();
  process.exit(1);
}

console.log('[e2e] seeded; starting api');
await import(pathToFileURL(path.join(root, 'server/src/index.js')).href);
const { outbox } = await import(pathToFileURL(path.join(root, 'server/src/lib/mailer.js')).href);

const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);
const { getMetaApi } = await load('server/src/integrations/metaapi/index.js');
const { Subscription } = await load('server/src/models/Subscription.js');
const { TradingAccount } = await load('server/src/models/TradingAccount.js');
const { Strategy } = await load('server/src/models/Strategy.js');
const { User } = await load('server/src/models/User.js');

/** Demo controls: break things on cue to show what the system does. Simulated services only. */
async function demoControl(action, email) {
  const raw = getMetaApi().raw;
  if (action === 'botoff') {
    bot.kill();
    return 'The trading bot process was stopped. Admins are alerted after 90 seconds without a heartbeat.';
  }
  const user = await User.findOne({ email: email ?? 'investor@nouveau.local' });
  const sub =
    user && (await Subscription.findOne({ user: user._id, status: { $in: ['active', 'paused'] } }));
  if (!sub) throw new Error('That user has no subscription.');
  const account = await TradingAccount.findById(sub.tradingAccount);
  const strategy = await Strategy.findById(sub.strategy);
  if (action === 'win' || action === 'loss') {
    raw.forceTrade(strategy.copyFactoryStrategyId, {
      pnlPct: action === 'win' ? 1.2 : -0.9,
      symbol: 'XAUUSD',
    });
    return `A ${action} was closed on the master account; it reaches the customer within seconds.`;
  }
  if (action === 'stopout') {
    raw.forceStopout(
      account.metaApiAccountId,
      strategy.copyFactoryStrategyId,
      "The customer's loss limit was reached",
    );
    return "The customer's own loss limit was hit. Copying pauses on the next check (about 2 minutes, or 8 seconds in the demo).";
  }
  if (action === 'disconnect') {
    raw.forceDisconnect(account.metaApiAccountId);
    return "The customer's broker account dropped its connection.";
  }
  if (action === 'reconnect') {
    raw.forceReconnect(account.metaApiAccountId);
    return 'The broker connection is back.';
  }
  throw new Error('Unknown action. Use win, loss, stopout, disconnect, reconnect or botoff.');
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('content-type', 'application/json');
    if (url.pathname.startsWith('/demo/')) {
      try {
        const message = await demoControl(url.pathname.slice(6), url.searchParams.get('email'));
        res.end(JSON.stringify({ ok: true, message }));
      } catch (err) {
        res.statusCode = 400;
        res.end(JSON.stringify({ ok: false, message: err.message }));
      }
      return;
    }
    const to = url.searchParams.get('to');
    const mail = outbox.filter((m) => !to || m.to === to);
    res.end(JSON.stringify(mail));
  })
  .listen(4101, () =>
    console.log(
      '[e2e] ready. API http://localhost:4100  mail peek http://localhost:4101  demo login demo@nouveau.local / demo-password-1',
    ),
  );

// The trading bot runs here too (paper mode, simulated prices), so the whole chain is live in the demo:
// rules -> AI review (mock) -> gateway -> predictions. It places no orders.
const { ensureDemoBot } = await import(
  pathToFileURL(path.join(root, 'server/src/services/demoBot.js')).href
);
const creds = await ensureDemoBot();
// Lets `npm run demo:signal` fire a signal by hand during a presentation.
fs.mkdirSync(path.join(root, '.demo'), { recursive: true });
fs.writeFileSync(
  path.join(root, '.demo/bot.json'),
  JSON.stringify({
    api: `http://localhost:${process.env.PORT}`,
    botId: creds.botId,
    apiKey: creds.apiKey,
    secret: creds.signingSecret,
  }),
);
const bot = spawn(process.execPath, [path.join(root, 'bots/src/cli.js')], {
  env: {
    ...process.env,
    API_URL: `http://localhost:${process.env.PORT}`,
    BOT_ID: creds.botId,
    BOT_API_KEY: creds.apiKey,
    BOT_SIGNING_SECRET: creds.signingSecret,
    EXECUTOR: 'paper',
    TICK_SECONDS: process.env.BOT_TICK_SECONDS ?? '10',
    BOT_VERBOSE: process.env.BOT_VERBOSE ?? '',
  },
  stdio: ['ignore', 'inherit', 'inherit'],
});
bot.on('exit', (code) => console.log('[e2e] bot engine exited', code));

// A long-standing customer with trades and a fee statement, and an admin with two-step sign-in
// already on, so the demo needs no setup on stage.
const { prepareDemoStory } = await import(
  pathToFileURL(path.join(root, 'server/src/services/demoStory.js')).href
);
try {
  console.log('[e2e] demo story', JSON.stringify(await prepareDemoStory()));
} catch (err) {
  console.log('[e2e] demo story skipped:', err.message);
}

const stop = async () => {
  bot.kill();
  await mongo.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
