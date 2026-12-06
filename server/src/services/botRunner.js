import { runOnce, heartbeat } from '@nouveau/bot-engine/engine';
import { paperExecutor, metaApiExecutor } from '@nouveau/bot-engine/executors';
import { botHeartbeatSchema, botEventSchema } from '@nouveau/shared/predictions';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { Bot } from '../models/Bot.js';
import { MasterAccount } from '../models/MasterAccount.js';
import { Strategy } from '../models/Strategy.js';
import { botConfig, claimSignal, finishSignal, recentBars } from './botEngine.js';
import { logEvent, recordHeartbeat } from './bots.js';
import { publishPrediction } from './predictions.js';

/**
 * Runs the trading bots from inside the API, once per cron tick. Vercel cannot keep a bot process
 * alive, so instead of a separate worker talking to the Bot Gateway over HTTP, the same engine code
 * (`bots/src/engine.js`) is given a gateway that calls the platform's own services directly. The
 * rules, the AI review, the news blackout, the risk caps and the one-claim-per-bar guarantee are the
 * very same code paths; only the transport differs.
 */
export function inProcessGateway(bot) {
  const notFound = (p) => new AppError(404, 'not_found', `No such bot call: ${p}`);
  return {
    async get(path) {
      const u = new URL(path, 'http://internal');
      if (u.pathname === '/config') return botConfig(bot);
      if (u.pathname === '/bars')
        return {
          bars: await recentBars(
            u.searchParams.get('symbol'),
            u.searchParams.get('timeframe'),
            Number(u.searchParams.get('count')) || 300,
          ),
        };
      throw notFound(path);
    },
    async post(path, body = {}) {
      if (path === '/heartbeat') return recordHeartbeat(bot, botHeartbeatSchema.parse(body));
      if (path === '/events') {
        const e = botEventSchema.parse(body);
        await logEvent(bot, e.type, e.payload, { notifyAdmins: e.type === 'error' });
        return { ok: true };
      }
      if (path === '/predictions') {
        const p = await publishPrediction(bot, body);
        return { id: String(p._id), publishedAt: p.publishedAt };
      }
      if (path === '/signals/claim') return claimSignal(bot, body);
      const finish = path.match(/^\/signals\/([a-f0-9]{24})\/finish$/i);
      if (finish) {
        await finishSignal(bot, finish[1], body);
        return { ok: true };
      }
      throw notFound(path);
    },
  };
}

/** Paper bots never touch the broker. Demo and live bots need the master account's MetaApi id. */
async function executorFor(bot) {
  if (bot.mode === 'paper' || env.METAAPI_MODE !== 'live') return paperExecutor();
  const strategy = bot.strategy
    ? await Strategy.findById(bot.strategy).select('masterAccount')
    : null;
  const master = strategy?.masterAccount
    ? await MasterAccount.findById(strategy.masterAccount).select('metaApiAccountId')
    : null;
  if (!master?.metaApiAccountId) return null;
  return metaApiExecutor({ token: env.METAAPI_TOKEN, accountId: master.metaApiAccountId });
}

/** One pass over every enabled bot that has approved rules. Never throws: one bot cannot stop the rest. */
export async function runBots({ now = Date.now() } = {}) {
  const bots = await Bot.find({ enabled: true, strategyDef: { $exists: true, $ne: null } });
  const results = [];
  for (const bot of bots) {
    const gw = inProcessGateway(bot);
    let executor;
    try {
      executor = await executorFor(bot);
      if (!executor) {
        await logEvent(bot, 'error', {
          message: `${bot.mode} mode needs this bot's strategy to have a connected master account.`,
        });
        results.push({ bot: bot.name, status: 'no_master_account' });
        continue;
      }
      await heartbeat({ gw, executor, version: 'serverless-1.0' });
      const out = await runOnce({
        gw,
        executor,
        now,
        log: (...a) => logger.info({ bot: bot.name }, a.join(' ')),
      });
      results.push({ bot: bot.name, ...out });
    } catch (err) {
      logger.error({ err: err.message, bot: bot.name }, 'Bot run failed');
      await logEvent(bot, 'error', { message: `Engine error: ${err.message}`.slice(0, 200) }).catch(
        () => {},
      );
      results.push({ bot: bot.name, status: 'error', error: err.message });
    } finally {
      await executor?.close?.();
    }
  }
  return results;
}
