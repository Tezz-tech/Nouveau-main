/**
 * The whole product on one machine for end-to-end tests: an in-memory MongoDB, the real API with
 * every integration in mock mode (no keys, no real money), seeded demo strategies, and a small
 * side port that exposes the mail the app "sent" so a test can click the verification link.
 *
 *   node e2e/stack.mjs        API on :4100, mail peek on :4101
 *
 * The side port exists only in this script. Nothing in the server has a test-only route.
 */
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
  PAYSTACK_MODE: 'mock',
  NOWPAYMENTS_MODE: 'mock',
  MAIL_MODE: 'console',
  MOCK_SPEED: '0',
  MOCK_TICK_MS: process.env.MOCK_TICK_MS ?? '1500',
  QUEUE_MODE: 'inline',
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

http
  .createServer((req, res) => {
    const to = new URL(req.url, 'http://x').searchParams.get('to');
    const mail = outbox.filter((m) => !to || m.to === to);
    res.setHeader('content-type', 'application/json');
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

const stop = async () => {
  bot.kill();
  await mongo.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
