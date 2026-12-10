/**
 * The product on this computer for recording the AI demo WITHOUT real broker accounts: an in-memory
 * MongoDB, one first admin, the website served by the API, a SIMULATED broker and copy-trading, a
 * simulated card page, and the REAL AI and economic calendar (the AI key comes from server/.env).
 *
 * The AI agent's simulated trades are mirrored onto the simulated copy-trading strategy, so a trade the
 * AI places really does appear on the customer's account, and closing it closes the copy.
 *
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... node e2e/stack-sim.mjs      -> http://localhost:4100
 */
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'server/package.json'));
const { MongoMemoryServer } = require('mongodb-memory-server');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD');

const mongo = await MongoMemoryServer.create();
Object.assign(process.env, {
  NODE_ENV: 'development',
  PORT: '4100',
  CLIENT_ORIGINS: 'http://localhost:4100',
  MONGODB_URI: mongo.getUri('nouveau_sim_demo'),
  LOG_LEVEL: 'warn',
  METAAPI_MODE: 'mock',
  METAAPI_TOKEN: '',
  MOCK_SPEED: '0',
  MOCK_TICK_MS: '3600000', // no random background trades while recording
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

const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);
const { createMockBroker, setAgentBroker } = await load('server/src/integrations/agentBroker.js');
const { getMetaApi } = await load('server/src/integrations/metaapi/index.js');
const { Strategy } = await load('server/src/models/Strategy.js');
const { syncAllTrades } = await load('server/src/services/sync.js');

// Mirror the AI's simulated trades onto the simulated copy-trading strategy.
const base = createMockBroker();
const copies = new Map(); // agent position id -> { strategyId, externalId }
setAgentBroker({
  ...base,
  async order(id, o) {
    const res = await base.order(id, o);
    const s = await Strategy.findOne({ slug: 'isi-ai-gold' });
    if (s?.copyFactoryStrategyId) {
      const m = getMetaApi().raw.forceOpen(s.copyFactoryStrategyId, {
        symbol: o.symbol.replace(/m$/, ''),
        side: o.side,
      });
      copies.set(res.positionId, { strategyId: s.copyFactoryStrategyId, externalId: m.externalId });
      await syncAllTrades(); // the customer's page reads synced trades; do not wait for the timer
    }
    return res;
  },
  async close(id, positionId, profit) {
    await base.close(id, positionId, profit);
    const c = copies.get(positionId);
    if (c) {
      getMetaApi().raw.forceClose(c.strategyId, c.externalId, -0.04);
      await syncAllTrades();
    }
  },
});
console.log('[sim-stack] ready on http://localhost:4100');
