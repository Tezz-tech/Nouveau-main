import { defaultStrategy } from '@nouveau/shared/strategy';
import { env } from '../config/env.js';
import { Bot } from '../models/Bot.js';
import { StrategyDef } from '../models/BotEngine.js';
import { User } from '../models/User.js';
import { approveDef, assignDef, backtestDef, createDef } from './botEngine.js';
import { createBot, rotateCredentials } from './bots.js';

const NAME = 'Demo bot';

/**
 * Development and demo only: make sure a paper bot exists with approved rules and fresh
 * credentials, so the whole chain (rules, AI review, gateway, engine process, predictions) runs
 * without anyone setting it up by hand. Refuses to run in production or against live services.
 * The rules fire often on purpose, because the simulated prices are not a market.
 */
export async function ensureDemoBot() {
  if (env.NODE_ENV === 'production' || env.METAAPI_MODE !== 'mock')
    throw new Error('The demo bot only runs with simulated services.');
  const admin = await User.findOne({ role: 'super_admin' });
  if (!admin) throw new Error('Seed the demo data first (npm run seed:demo -w server).');

  let def = await StrategyDef.findOne({ name: 'Demo trend (simulated prices)' });
  if (!def) {
    def = await createDef(
      admin._id,
      defaultStrategy({
        name: 'Demo trend (simulated prices)',
        description: 'A loose trend rule so the demo produces signals. Not a trading strategy.',
        symbol: 'XAUUSD',
        timeframe: 'M15',
        directions: 'both',
        long: {
          conditions: [
            { type: 'ema_trend', fast: 20, slow: 50, dir: 'bull' },
            { type: 'rsi', period: 14, op: '<', value: 80 },
          ],
        },
        short: {
          conditions: [
            { type: 'ema_trend', fast: 20, slow: 50, dir: 'bear' },
            { type: 'rsi', period: 14, op: '>', value: 20 },
          ],
        },
        sessions: [],
        validBars: 8,
      }),
    );
  }
  if (def.status !== 'approved') {
    if (def.backtest?.revision !== def.revision)
      await backtestDef(admin._id, def._id, { bars: 800 });
    def = await approveDef(admin._id, def._id);
  }

  const existing = await Bot.findOne({ name: NAME });
  const made = existing
    ? await rotateCredentials(admin._id, existing._id)
    : await createBot(admin._id, { name: NAME, symbols: ['XAUUSD'] });
  if (String(made.bot.strategyDef ?? '') !== String(def._id))
    await assignDef(admin._id, made.bot._id, def._id);
  return { botId: String(made.bot._id), apiKey: made.apiKey, signingSecret: made.signingSecret };
}
