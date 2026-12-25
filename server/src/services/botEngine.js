import {
  TIMEFRAMES_MS,
  STRATEGY_TIMEFRAMES,
  describeStrategy,
  warmupBars,
} from '@nouveau/shared/strategy';
import { parseStrategy } from '@nouveau/shared/strategy-schemas';
import { judgeBacktest, runBacktest } from '@nouveau/shared/backtest';
import { getPrices } from '../integrations/prices/index.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { Bot } from '../models/Bot.js';
import { AiCall, BotSignal, MarketEvent, StrategyDef } from '../models/BotEngine.js';
import { audit } from './audit.js';
import { monthSpend, reviewSignal, aiAvailable } from './ai.js';
import { blackoutEvent, eventsAround, headlines } from './context.js';
import { effectiveControl } from './bots.js';
import { getSettings } from './settings.js';

const MAX_BACKTEST_BARS = 3000;

export const limitsOf = (s) => ({
  symbols: s.predictionsSymbols,
  timeframes: STRATEGY_TIMEFRAMES.filter((t) => s.predictionsTimeframes.includes(t)),
  maxRiskPct: s.botMaxRiskPct,
});

export const publicDef = (d) => ({
  id: String(d._id),
  name: d.name,
  symbol: d.symbol,
  timeframe: d.timeframe,
  status: d.status,
  revision: d.revision,
  origin: d.origin,
  def: d.def,
  summary: describeStrategy(d.def),
  backtest: d.backtest?.at ? d.backtest : null,
  backtestCurrent: d.backtest?.revision === d.revision,
  approvedAt: d.approvedAt,
  updatedAt: d.updatedAt,
});

// ---------- strategy definitions ----------

export async function validateDef(raw) {
  return parseStrategy(raw, limitsOf(await getSettings()));
}

export async function listDefs() {
  return (await StrategyDef.find({ status: { $ne: 'retired' } }).sort({ updatedAt: -1 })).map(
    publicDef,
  );
}

export async function getDef(id) {
  const d = await StrategyDef.findById(id);
  if (!d) throw new AppError(404, 'not_found', 'Strategy rules not found.');
  return d;
}

function mustBeValid(raw, check) {
  if (!check.ok)
    throw new AppError(422, 'invalid_strategy', 'The strategy rules are not valid.', {
      issues: check.problems,
    });
  return check.def;
}

export async function createDef(actor, raw, { origin = 'manual' } = {}, req) {
  const def = mustBeValid(raw, await validateDef(raw));
  const d = await StrategyDef.create({
    name: def.name,
    symbol: def.symbol,
    timeframe: def.timeframe,
    def,
    origin,
    createdBy: actor,
  });
  await audit(req, {
    actor,
    action: 'strategydef.created',
    target: { kind: 'strategydef', id: d._id },
    after: { name: def.name, origin },
  });
  return d;
}

/** Editing always returns the rules to draft and clears the approval: a bot never runs unreviewed rules. */
export async function updateDef(actor, id, raw, req) {
  const d = await getDef(id);
  const def = mustBeValid(raw, await validateDef(raw));
  const wasApproved = d.status === 'approved';
  d.name = def.name;
  d.symbol = def.symbol;
  d.timeframe = def.timeframe;
  d.def = def;
  d.revision += 1;
  d.status = 'draft';
  d.approvedBy = undefined;
  d.approvedAt = undefined;
  await d.save();
  await audit(req, {
    actor,
    action: 'strategydef.updated',
    target: { kind: 'strategydef', id: d._id },
    meta: { revision: d.revision, wasApproved },
  });
  return d;
}

export async function retireDef(actor, id, req) {
  const d = await getDef(id);
  if (await Bot.exists({ strategyDef: d._id, mode: { $ne: 'paper' } }))
    throw new AppError(
      409,
      'in_use',
      'A bot trading in demo or live mode uses these rules. Switch it to paper first.',
    );
  d.status = 'retired';
  await d.save();
  await Bot.updateMany({ strategyDef: d._id }, { $unset: { strategyDef: 1 } });
  await audit(req, {
    actor,
    action: 'strategydef.retired',
    target: { kind: 'strategydef', id: d._id },
  });
  return d;
}

// ---------- backtest ----------

export async function backtestDef(actor, id, { bars = MAX_BACKTEST_BARS, costPips } = {}, req) {
  const d = await getDef(id);
  const prices = getPrices();
  const tf = TIMEFRAMES_MS[d.timeframe];
  const n = Math.min(MAX_BACKTEST_BARS, Math.max(warmupBars(d.def) + 200, bars));
  const to = Math.floor(Date.now() / tf) * tf;
  let data;
  try {
    data = await prices.bars(d.symbol, d.timeframe, to - n * tf, to);
  } catch (err) {
    logger.warn({ err: err.message }, 'No prices for a backtest');
    throw new AppError(
      503,
      'no_prices',
      'Past prices could not be read. Check that a broker account is connected, then test again.',
    );
  }
  if (data.length < warmupBars(d.def) + 50)
    throw new AppError(
      422,
      'not_enough_data',
      `The price feed returned only ${data.length} bars, which is too few to test.`,
    );
  const result = runBacktest(d.def, data, { costPips, source: prices.kind });
  d.backtest = {
    at: new Date(),
    revision: d.revision,
    source: prices.kind,
    from: data[0].t,
    to: data.at(-1).t + tf,
    summary: { ...result, curve: result.curve, tradeList: result.tradeList.slice(-200) },
  };
  await d.save();
  await audit(req, {
    actor,
    action: 'strategydef.backtested',
    target: { kind: 'strategydef', id: d._id },
    meta: { source: prices.kind, trades: result.trades },
  });
  return { result, def: d };
}

/**
 * Approval needs a backtest of this exact revision, and on real prices it must pass. Results on
 * simulated prices say nothing about the market, so they are not judged: they only allow paper and
 * demo use.
 */
export async function approveDef(actor, id, req) {
  const d = await getDef(id);
  if (d.status === 'retired') throw new AppError(409, 'retired', 'These rules are retired.');
  mustBeValid(d.def, await validateDef(d.def));
  if (d.backtest?.revision !== d.revision)
    throw new AppError(
      409,
      'needs_backtest',
      'Run a backtest on the current rules before approving them.',
    );
  if (d.backtest.source !== 'mock') {
    const verdict = judgeBacktest(d.backtest.summary);
    if (!verdict.passed)
      throw new AppError(
        409,
        'failed_backtest',
        `This strategy did not pass the test on past prices: ${verdict.checks
          .filter((c) => !c.ok)
          .map((c) => `${c.label} (was ${c.value})`)
          .join('; ')}.`,
      );
  }
  d.status = 'approved';
  d.approvedBy = actor;
  d.approvedAt = new Date();
  await d.save();
  await audit(req, {
    actor,
    action: 'strategydef.approved',
    target: { kind: 'strategydef', id: d._id },
    meta: { revision: d.revision, backtestSource: d.backtest.source },
  });
  return d;
}

// ---------- bot assignment and mode ----------

export async function assignDef(actor, botId, defId, req) {
  const bot = await Bot.findById(botId);
  if (!bot) throw new AppError(404, 'not_found', 'Bot not found.');
  if (bot.mode !== 'paper')
    throw new AppError(
      409,
      'switch_to_paper',
      'Switch the bot to paper mode before changing its rules.',
    );
  let d = null;
  if (defId) {
    d = await getDef(defId);
    if (d.status !== 'approved')
      throw new AppError(409, 'not_approved', 'Only approved rules can be given to a bot.');
  }
  const before = bot.strategyDef;
  bot.strategyDef = d?._id;
  await bot.save();
  await audit(req, {
    actor,
    action: 'bot.rules_assigned',
    target: { kind: 'bot', id: bot._id },
    before: { strategyDef: before },
    after: { strategyDef: d?._id },
  });
  return bot;
}

/**
 * Paper is the default and needs only a click. Demo and live place orders, so they need the bot's
 * name typed, rules that are approved, and (for live) a backtest that used real prices.
 */
export async function setBotMode(actor, botId, { mode, confirm }, req) {
  const bot = await Bot.findById(botId).populate('strategyDef');
  if (!bot) throw new AppError(404, 'not_found', 'Bot not found.');
  if (mode !== 'paper') {
    if (confirm !== bot.name)
      throw new AppError(422, 'confirm_mismatch', 'Type the bot name exactly to confirm.');
    const d = bot.strategyDef;
    if (!d || d.status !== 'approved')
      throw new AppError(409, 'not_approved', 'Give this bot approved rules first.');
    if (mode === 'live' && d.backtest?.source !== 'live')
      throw new AppError(
        409,
        'needs_real_data',
        'Live trading needs a backtest on real price data. This one used test data.',
      );
  }
  const before = bot.mode;
  bot.mode = mode;
  bot.modeChangedAt = new Date();
  bot.modeChangedBy = actor;
  await bot.save();
  await audit(req, {
    actor,
    action: 'bot.mode',
    target: { kind: 'bot', id: bot._id },
    before: { mode: before },
    after: { mode },
  });
  return bot;
}

// ---------- what a bot is told ----------

export async function botConfig(bot) {
  const settings = await getSettings();
  const control = await effectiveControl(bot);
  const d = bot.strategyDef ? await StrategyDef.findById(bot.strategyDef) : null;
  const ok = d && d.status === 'approved';
  return {
    mode: bot.mode,
    control,
    strategy: ok ? { id: String(d._id), revision: d.revision, def: d.def } : null,
    riskCapPct: Math.min(settings.botMaxRiskPct, control.maxRiskPerTradePct),
    ai: aiAvailable(),
    note: ok ? undefined : 'No approved rules are assigned to this bot, so it will not trade.',
  };
}

export async function recentBars(symbol, timeframe, count = 300) {
  const tf = TIMEFRAMES_MS[timeframe];
  if (!tf) throw new AppError(422, 'bad_timeframe', 'Unknown timeframe.');
  const n = Math.min(1000, Math.max(20, count));
  const to = Math.floor(Date.now() / tf) * tf; // closed bars only
  return getPrices().bars(symbol, timeframe, to - n * tf, to);
}

// ---------- signals ----------

/**
 * A bot reports a signal its rules fired. The server decides what may happen to it: the kill
 * switch, the news blackout, the strategy's risk cap and the AI review all live here, so a bot
 * with a bug cannot talk its way past them. Each (bot, bar, direction, revision) can be claimed once.
 */
export async function claimSignal(bot, { barTime, signal, recentCloses = [] }) {
  const cfg = await botConfig(bot);
  if (!cfg.strategy) throw new AppError(409, 'no_rules', cfg.note);
  const def = cfg.strategy.def;
  const base = {
    bot: bot._id,
    strategyDef: cfg.strategy.id,
    revision: cfg.strategy.revision,
    symbol: def.symbol,
    timeframe: def.timeframe,
    barTime,
    direction: signal.direction,
    entryZone: signal.entryZone,
    stopLoss: signal.stopLoss,
    takeProfits: signal.takeProfits,
    met: signal.met,
    mode: bot.mode,
  };
  let row;
  try {
    row = await BotSignal.create({ ...base });
  } catch (err) {
    if (err.code === 11000)
      throw new AppError(409, 'already_claimed', 'This signal was already handled.');
    throw err;
  }
  const finish = async (action, note, verdict) => {
    row.action = action;
    row.note = note;
    if (verdict) row.verdict = verdict;
    await row.save();
    return { id: String(row._id), allowed: false, action, note, verdict };
  };

  if (!cfg.control.enabled || cfg.control.mode === 'halt')
    return finish('skipped_halt', 'The bot is halted.');
  if (cfg.control.mode === 'close_only')
    return finish('skipped_halt', 'Close-only mode: no new trades.');

  const blackout = await blackoutEvent(def.symbol, def.filters?.newsBlackoutMinutes ?? 0);
  if (blackout) return finish('skipped_news', `Waiting out "${blackout.title}".`);

  const upcoming = (await eventsAround(def.symbol)).map((e) => ({
    title: e.title,
    at: e.at,
    impact: e.impact,
  }));
  const verdict = await reviewSignal({
    bot: bot._id,
    def,
    signal: { ...signal, barTime },
    recentCloses: recentCloses.slice(-60),
    events: upcoming,
    headlines: def.ai?.enabled ? await headlines() : [],
  });
  row.verdict = verdict;
  if (verdict.decision === 'skip') return finish('skipped_ai', verdict.reason, verdict);

  const riskPct = Math.min(def.risk.riskPct, cfg.riskCapPct) * verdict.sizeFactor;
  row.action = 'published';
  await row.save();
  return {
    id: String(row._id),
    allowed: true,
    mode: bot.mode,
    riskPct: Math.round(riskPct * 1000) / 1000,
    sizeFactor: verdict.sizeFactor,
    confidence: verdict.confidence,
    rationale: verdict.reason,
    verdict,
  };
}

export async function finishSignal(bot, id, { action, prediction, note }) {
  const row = await BotSignal.findOne({ _id: id, bot: bot._id });
  if (!row) throw new AppError(404, 'not_found', 'Signal not found.');
  row.action = action;
  if (prediction) row.prediction = prediction;
  if (note) row.note = String(note).slice(0, 300);
  await row.save();
  return row;
}

export async function listSignals({ bot, limit = 50 } = {}) {
  const q = bot ? { bot } : {};
  return BotSignal.find(q).sort({ at: -1 }).limit(Math.min(200, limit));
}

// ---------- market events and AI usage ----------

export const listEvents = () =>
  // The Studio list is for events typed by hand; the feed has its own calendar page.
  MarketEvent.find({ source: { $ne: 'calendar' }, at: { $gte: new Date(Date.now() - 86_400_000) } })
    .sort({ at: 1 })
    .limit(200);

export async function createEvent(actor, body, req) {
  const e = await MarketEvent.create({ ...body, createdBy: actor });
  await audit(req, {
    actor,
    action: 'marketevent.created',
    target: { kind: 'marketevent', id: e._id },
    after: body,
  });
  return e;
}

export async function deleteEvent(actor, id, req) {
  const e = await MarketEvent.findByIdAndDelete(id);
  if (!e) throw new AppError(404, 'not_found', 'Event not found.');
  await audit(req, { actor, action: 'marketevent.deleted', target: { kind: 'marketevent', id } });
}

export async function aiUsage() {
  const spend = await monthSpend();
  const recent = await AiCall.find().sort({ at: -1 }).limit(30).select('-output -model');
  return { ...spend, ...aiAvailable(), recent };
}
