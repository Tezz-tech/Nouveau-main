import { STRATEGY_DEFS } from '@nouveau/shared/seed';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { getQueue } from '../queue/index.js';
import { getMetaApi } from '../integrations/metaapi/index.js';
import { Strategy } from '../models/Strategy.js';
import { runBillingSweep } from '../services/renewals.js';
import { runFeeSweep } from '../services/fees.js';
import { sweepBotHealth } from '../services/bots.js';
import { evaluatePredictions } from '../services/predictions.js';
import { linkAccountJob } from '../services/accounts.js';
import {
  syncAllTrades,
  snapshotAllEquity,
  monitorAllAccounts,
  recalcAllStrategyStats,
  undeployIdleAccounts,
} from '../services/sync.js';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Job name -> handler. The link job takes an account id; the rest are sweeps over all accounts. */
export const HANDLERS = {
  'link-account': linkAccountJob,
  'sync-trades': syncAllTrades,
  'snapshot-equity': snapshotAllEquity,
  'monitor-accounts': monitorAllAccounts,
  'recalc-stats': recalcAllStrategyStats,
  'undeploy-idle': () => undeployIdleAccounts(),
  'billing-sweep': () => runBillingSweep(),
  'fee-sweep': () => runFeeSweep(),
  'bot-health': () => sweepBotHealth(),
  'evaluate-predictions': () => evaluatePredictions(),
};

/** Recurring work and how often it runs. */
export const SCHEDULE = [
  ['sync-trades', 3 * MIN],
  ['monitor-accounts', 2 * MIN],
  ['snapshot-equity', HOUR],
  ['recalc-stats', HOUR],
  ['undeploy-idle', 24 * HOUR],
  ['billing-sweep', env.BILLING_SCHEDULE_MINUTES * MIN],
  ['fee-sweep', env.BILLING_SCHEDULE_MINUTES * MIN],
  ['bot-health', 30_000],
  ['evaluate-predictions', 30_000],
];

/** Register handlers on the queue. Safe to call more than once. */
export async function registerJobs() {
  const queue = await getQueue();
  for (const [name, fn] of Object.entries(HANDLERS)) queue.registerHandler(name, fn);
  return queue;
}

/** In mock mode the simulator forgets everything on restart: teach it the strategies we have. */
export async function bootstrapMock() {
  const gw = getMetaApi();
  if (gw.raw?.kind !== 'mock') return;
  const strategies = await Strategy.find({ copyFactoryStrategyId: { $exists: true } });
  for (const s of strategies) {
    gw.raw.registerStrategy(s.copyFactoryStrategyId, {
      name: s.name,
      masterId: undefined,
      profile: STRATEGY_DEFS.find((d) => d.slug === s.slug)?.model,
    });
  }
  if (strategies.length)
    logger.info({ count: strategies.length }, 'Mock MetaApi: strategies registered');
}

/** Start recurring jobs and, in mock mode, the trade simulation. Called once at server start. */
export async function startBackgroundWork() {
  const queue = await registerJobs();
  if (!env.schedulerEnabled) return queue;
  const gw = getMetaApi();
  const every = new Map(SCHEDULE);
  if (gw.raw?.kind === 'mock') {
    await bootstrapMock();
    gw.raw.start(env.MOCK_TICK_MS);
    // Make the demo feel alive: sync far more often than production would.
    every.set('sync-trades', Math.round(env.MOCK_TICK_MS * 1.5));
    every.set('monitor-accounts', env.MOCK_TICK_MS * 2);
  }
  for (const [name, ms] of every) await queue.schedule(name, ms);
  logger.info({ queue: queue.kind }, 'Background jobs scheduled');
  return queue;
}
