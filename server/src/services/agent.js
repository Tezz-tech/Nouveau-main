import { atr, ema, rsi } from '@nouveau/shared/indicators';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { getAgentBroker, resolveSymbol } from '../integrations/agentBroker.js';
import { Bot } from '../models/Bot.js';
import { Prediction } from '../models/Prediction.js';
import { getMetaApi } from '../integrations/metaapi/index.js';
import { MasterAccount } from '../models/MasterAccount.js';
import { Strategy } from '../models/Strategy.js';
import { createStrategy, setStrategyStatus } from './strategies.js';
import { AgentTrade } from '../models/AgentTrade.js';
import { MarketEvent } from '../models/BotEngine.js';
import { Setting } from '../models/Setting.js';
import {
  AiUnavailable,
  decideTrade,
  manageTrades,
  planDay,
  rankSetups,
  reviewClosedTrade,
} from './ai.js';
import { audit } from './audit.js';
import { createBot, getGlobalKill } from './bots.js';
import { blackoutEvent, eventsAround } from './context.js';
import { publishPrediction } from './predictions.js';
import {
  AGENT_TIERS,
  TIER_KEYS,
  betterStop,
  canTrade,
  marketsIn,
  plainSymbol,
  canAddTo,
  capsCheck,
  clampRisk,
  openRiskOf,
  rMultiple,
  riskBase,
  sizeTrade,
  tierOf,
  worthReviewing,
} from './agentRisk.js';

/**
 * The AI agent. It reads the market, the economic calendar and its own past lessons, then decides to
 * buy, sell or wait. It trades ONLY on a demo account, and the code (not the AI) enforces that, the
 * stop loss, the size, the risk per trade, the daily loss limit, the total risk open at once and the
 * news pause (see agentRisk.js). The AI only picks side, stop shape and a risk inside the allowed
 * range. After each trade closes it writes a lesson, which it reads before every later decision.
 *
 * Two tiers run side by side, each on its own demo account and strategy: "standard" and "micro".
 */
export const AGENT_SYMBOLS = AGENT_TIERS.standard.symbols;
const NEWS_PAUSE_MINUTES = 30;
const REVIEW_EVERY_MS = 30 * 60_000;
const DEMO = 'ACCOUNT_TRADE_MODE_DEMO';

const configKey = (tier) => (tier === 'standard' ? 'aiAgent' : `aiAgent:${tier}`);
const readConfig = async (tier = 'standard') =>
  (await Setting.findOne({ key: configKey(tier) }))?.value ?? null;
const writeConfig = (tier, value) =>
  Setting.updateOne({ key: configKey(tier) }, { value }, { upsert: true });
/** Trades of one tier. Older rows have no tier and are standard. */
const ofTier = (tier) =>
  tier === 'standard' ? { $or: [{ tier: 'standard' }, { tier: { $exists: false } }] } : { tier };

const connected = async (tier = 'standard') => {
  const cfg = await readConfig(tier);
  if (!cfg?.accountId)
    throw new AppError(409, 'agent_not_connected', 'Connect a demo trading account first.');
  return cfg;
};

const brokerError = (err) =>
  err instanceof AppError
    ? err
    : // 424, not 502: only admins see these, and a 5xx hides the reason in production.
      new AppError(
        424,
        'broker_error',
        `The broker connection failed: ${err.message.slice(0, 160)}`,
      );

export async function connectAgent(
  actor,
  { platform, server, login, password, tier = 'standard' },
  req,
) {
  tierOf(tier);
  let accountId;
  try {
    accountId = await getAgentBroker().provision({
      name: `AI agent (${tier}) demo ${login}`,
      platform,
      server,
      login,
      password, // handed to MetaApi once; never stored here
    });
  } catch (err) {
    throw brokerError(err);
  }
  await writeConfig(tier, {
    accountId,
    platform,
    server,
    login,
    auto: false,
    autoSymbol: 'XAUUSD',
  });
  await audit(req, { actor, action: 'agent.connected', meta: { server, login, tier } });
  return agentState(tier);
}

export async function disconnectAgent(actor, req, tier = 'standard') {
  const cfg = await connected(tier);
  await getAgentBroker()
    .remove(cfg.accountId)
    .catch((err) => logger.warn({ err: err.message }, 'Could not remove the agent account'));
  await writeConfig(tier, null);
  await audit(req, { actor, action: 'agent.disconnected', meta: { tier } });
  return agentState(tier);
}

/**
 * Offer the agent's demo account to customers as a strategy they can copy: the account becomes a
 * copy-trading master and a live strategy is created on it. Whatever the agent trades there, the
 * customers' accounts copy. Idempotent.
 */
export async function publishAgentStrategy(actor, req, tier = 'standard') {
  const cfg = await connected(tier);
  const tc = tierOf(tier);
  if (cfg.strategySlug) return agentState(tier);
  const broker = getAgentBroker();
  let info;
  try {
    info = await broker.info(cfg.accountId);
    if (info.type !== DEMO)
      throw new AppError(409, 'demo_only', 'Only a demo account can be offered this way.');
    await getMetaApi().enableProvider(cfg.accountId);
    await broker.reset(cfg.accountId);
  } catch (err) {
    throw brokerError(err);
  }
  const master =
    (await MasterAccount.findOne({ metaApiAccountId: cfg.accountId })) ??
    (await MasterAccount.create({
      label: `ISI AI ${tc.label} demo account`,
      platform: cfg.platform,
      server: cfg.server,
      broker: info.broker,
      metaApiAccountId: cfg.accountId,
      connectionState: 'connected',
      currency: info.currency,
      balance: Math.round(info.balance * 100),
      equity: Math.round(info.equity * 100),
    }));
  const micro = tier === 'micro';
  const strategy =
    (await Strategy.findOne({ slug: tc.slug })) ??
    (await createStrategy(
      actor,
      {
        name: tc.strategyName,
        slug: tc.slug,
        tagline: micro
          ? 'The AI for small accounts: cheap pairs, the smallest trade size, strict limits.'
          : 'An AI that reads the market and the economic calendar before it trades.',
        description: micro
          ? 'ISI AI Micro is built for small accounts. It scans the cheaper currency pairs, takes at most one or two of the clearest setups, always at the smallest trade size, and stops for the day after a small loss. It reads the economic calendar and its own lessons before each decision.'
          : 'ISI AI studies short-term price action together with the day’s economic calendar across gold and the major pairs, then buys, sells or waits. It picks the best one or two setups your account can afford, moves its stop to break-even once a trade works, adds to winners only when protected, and closes a losing trade early when the reason for it no longer holds. After every closed trade it writes down what it learned.',
        whatItDoes: micro
          ? 'Trades a few low-cost pairs with a stop loss on every trade, at the smallest size, and stays out around high-impact news.'
          : 'Scans gold and the major pairs, risks a small, capped share of the account per trade with a stop loss on each, and stays out around high-impact news.',
        badMonth:
          'Some months lose money. The AI can misread a move, and news can still jump the price past a stop. Never put in money you cannot afford to lose.',
        riskLevel: micro ? 2 : 3,
        markets: tc.symbols,
        timeframe: 'M15',
        style: 'AI agent',
        plans: micro
          ? [
              { interval: 'monthly', priceUsdCents: 1900 },
              { interval: 'quarterly', priceUsdCents: 4900 },
            ]
          : [
              { interval: 'monthly', priceUsdCents: 2900 },
              { interval: 'quarterly', priceUsdCents: 7500 },
            ],
        minAccountBalanceUsdCents: tc.minAccountBalanceUsdCents,
        masterAccountId: String(master._id),
      },
      req,
    ));
  if (tc.tradeSizing)
    await Strategy.updateOne({ _id: strategy._id }, { $set: { tradeSizing: tc.tradeSizing } });
  if (strategy.status !== 'live') await setStrategyStatus(actor, strategy._id, 'live', req);
  await writeConfig(tier, { ...cfg, strategySlug: tc.slug, masterId: String(master._id) });
  await audit(req, { actor, action: 'agent.published', meta: { slug: tc.slug, tier } });
  return agentState(tier);
}

export async function setAgentAuto(actor, { auto, symbol, tier = 'standard' }, req) {
  const cfg = await connected(tier);
  await writeConfig(tier, { ...cfg, auto, autoSymbol: symbol ?? cfg.autoSymbol });
  await audit(req, { actor, action: 'agent.auto', meta: { auto, symbol, tier } });
  return agentState(tier);
}

const lessons = async (limit = 8) =>
  (
    await AgentTrade.find({ 'review.lesson': { $exists: true } })
      .sort({ closedAt: -1 })
      .limit(limit)
  ).map((t) => ({
    symbol: t.symbol,
    side: t.side,
    result: t.profit,
    lesson: t.review.lesson,
  }));

export { resolveSymbol };

const round = (v, d) => Number(v.toFixed(d));

function readMarket(bars) {
  const closes = bars.map((b) => b.close);
  const at = (series) => series.at(-1);
  return {
    price: closes.at(-1),
    ema20: at(ema(closes, 20)),
    ema50: at(ema(closes, 50)),
    rsi14: at(rsi(closes, 14)),
    atr14: at(atr(bars, 14)),
    closes: closes.slice(-40),
  };
}

const startOfDay = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

const calendarFor = async (symbol, afterMs = 4 * 3_600_000) =>
  (await eventsAround(symbol, new Date(), { beforeMs: 24 * 3_600_000, afterMs }))
    .filter((e) => e.impact !== 'low')
    .slice(0, 12)
    .map((e) => ({
      title: e.title,
      currency: e.affects.join(','),
      impact: e.impact,
      minutesFromNow: Math.round((e.at - Date.now()) / 60_000),
      forecast: e.forecast,
      previous: e.previous,
    }));

/** Refuse anything but a demo, US-dollar account: the code enforces this, not the AI. */
async function checkedInfo(broker, id) {
  const info = await broker.info(id);
  if (info.type !== DEMO)
    throw new AppError(
      409,
      'demo_only',
      'This is not a demo account. The agent only trades demo money.',
    );
  if (info.currency !== 'USD')
    throw new AppError(409, 'usd_only', 'Use a demo account in US dollars.');
  return info;
}

const haltIfKilled = async () => {
  if ((await getGlobalKill()).mode !== 'normal')
    throw new AppError(409, 'halted', 'Trading is halted by the kill switch.');
};

/** What the tier has open, what is at risk, and what it made or lost today (closed trades plus floating). */
async function exposure(tier, positions) {
  const open = await AgentTrade.find({ status: 'open', ...ofTier(tier) });
  const floating = new Map(positions.map((p) => [String(p.id), p.profit ?? 0]));
  const closedToday = await AgentTrade.find({
    status: 'closed',
    closedAt: { $gte: startOfDay() },
    ...ofTier(tier),
  }).select('profit');
  const todayPnlUsd =
    closedToday.reduce((n, t) => n + (t.profit ?? 0), 0) +
    open.reduce((n, t) => n + (floating.get(t.positionId) ?? 0), 0);
  return {
    open,
    openCount: open.length,
    openRiskUsd: open.reduce((n, t) => n + openRiskOf(t), 0),
    todayPnlUsd: round(todayPnlUsd, 2),
  };
}

/**
 * Open one trade if every limit allows it. Returns { trade } (open, or failed at the broker) or
 * { skipped: reason }. The AI's risk suggestion is clamped; the size comes from the stop distance.
 */
async function placeTrade({
  actor,
  req,
  cfg,
  tier,
  info,
  symbol,
  brokerSymbol,
  market,
  setup,
  record,
  exp,
  addOnTo,
}) {
  const broker = getAgentBroker();
  const spec = await broker.spec(cfg.accountId, brokerSymbol);
  const quote = await broker.price(cfg.accountId, brokerSymbol);
  const digits = spec.digits ?? 2;
  const entry = setup.action === 'buy' ? quote.ask : quote.bid;
  const stopDistance = market.atr14 * setup.stopAtr;
  const sign = setup.action === 'buy' ? 1 : -1;
  const stopLoss = round(entry - sign * stopDistance, digits);
  const takeProfit = round(entry + sign * stopDistance * setup.rewardRatio, digits);
  const wanted = addOnTo
    ? clampRisk(tier, (addOnTo.riskPct ?? 0.5) / 2)
    : clampRisk(tier, setup.riskPct);
  const rate = await usdPerProfitUnit(broker, cfg.accountId, symbol, spec);
  if (!rate) return { skipped: `No price to work out the risk on ${symbol} in US dollars.` };
  // The size of one lot as the risk sums need it: in US dollars per 1.0 of price movement.
  const contractSize = spec.contractSize * rate;
  const size = sizeTrade({
    tier,
    equity: info.equity,
    riskPct: wanted,
    stopDistance,
    contractSize,
    spec,
  });
  if (!size.ok) return { skipped: size.reason };
  const caps = capsCheck({
    tier,
    equity: info.equity,
    openCount: exp.openCount,
    openRiskUsd: exp.openRiskUsd,
    newRiskUsd: size.riskUsd,
    todayPnlUsd: exp.todayPnlUsd,
  });
  if (!caps.ok) return { skipped: caps.reason };

  const base = {
    ...record,
    tier,
    symbol,
    brokerSymbol,
    side: setup.action,
    riskUsd: size.riskUsd,
    riskPct: size.riskPct,
    initialRisk: stopDistance,
    contractSize,
    addedFrom: addOnTo ? String(addOnTo._id) : undefined,
    added: addOnTo ? true : undefined, // an add-on is never added to again
  };
  let positionId;
  try {
    ({ positionId } = await broker.order(cfg.accountId, {
      side: setup.action,
      symbol: brokerSymbol,
      lots: size.lots,
      stopLoss,
      takeProfit,
    }));
  } catch (err) {
    return {
      trade: await AgentTrade.create({
        ...base,
        status: 'failed',
        note: err.message.slice(0, 200),
      }),
    };
  }
  const trade = await AgentTrade.create({
    ...base,
    status: 'open',
    lots: size.lots,
    openPrice: entry,
    stopLoss,
    takeProfit,
    positionId,
    openedAt: new Date(),
  });
  // Count it straight away so the next setup in the same scan sees it.
  exp.openCount += 1;
  exp.openRiskUsd += size.riskUsd;
  await audit(req, {
    actor,
    action: 'agent.trade_opened',
    target: { kind: 'agenttrade', id: trade._id },
    meta: { symbol, side: setup.action, lots: size.lots, tier, riskUsd: size.riskUsd },
  });
  return { trade };
}

const waitRow = (tier, symbol, note, extra = {}) =>
  AgentTrade.create({ tier, symbol, side: 'wait', status: 'waited', note, ...extra });

const PREDICTION_VALID_MS = 7 * 24 * 3_600_000;
const digitsFor = (symbol) => (symbol === 'XAUUSD' ? 2 : symbol.endsWith('JPY') ? 3 : 5);

/** The bot a tier's predictions appear under. Disable it in Admin, Bots to stop them. */
async function agentBot(actor, tier) {
  const name = tierOf(tier).strategyName;
  return (await Bot.findOne({ name })) ?? (await createBot(actor, { name }, null)).bot;
}

/** At server start: every connected agent has its bot, without waiting for its first setup. */
export async function ensureAgentBots() {
  for (const tier of TIER_KEYS) if ((await readConfig(tier))?.accountId) await agentBot(null, tier);
}

/**
 * Show a setup on the Predictions page. The platform grades it like any other prediction. One open call per market at a time,
 * and a failure here never gets in the way of trading.
 */
async function publishSetup(actor, tier, symbol, market, setup, timeframe = 'M15') {
  try {
    const bot = await agentBot(actor, tier);
    if (await Prediction.exists({ bot: bot._id, symbol, resolved: false })) return;
    const at = (v) => round(v, digitsFor(symbol));
    const sign = setup.action === 'buy' ? 1 : -1;
    const stop = market.atr14 * setup.stopAtr;
    await publishPrediction(bot, {
      symbol,
      timeframe,
      direction: setup.action,
      entryZone: {
        from: at(market.price - market.atr14 * 0.1),
        to: at(market.price + market.atr14 * 0.1),
      },
      stopLoss: at(market.price - sign * stop),
      takeProfits: [at(market.price + sign * stop * setup.rewardRatio)],
      confidence: setup.confidence,
      rationale: setup.reasoning.slice(0, 600),
      validUntil: new Date(Date.now() + PREDICTION_VALID_MS),
    });
  } catch (err) {
    logger.warn(
      { err: err.message, issues: err.details?.issues, symbol },
      'Agent prediction not published',
    );
  }
}

/**
 * Forecasts of the days ahead, published as predictions. It reads 4-hour bars up to the last close,
 * so it works while the market is closed, and it never places an order. Markets that already have an
 * open call are left out; when none is left the AI is not asked.
 */
export async function publishAgentOutlook(tier = 'standard') {
  const cfg = await readConfig(tier);
  if (!cfg?.accountId) return 0;
  await haltIfKilled();
  const bot = await agentBot(null, tier);
  if (!bot.enabled) return 0;
  const called = new Set(await Prediction.distinct('symbol', { bot: bot._id, resolved: false }));
  const wanted = tierOf(tier).symbols.filter((s) => !called.has(s));
  if (!wanted.length) return 0;

  const broker = getAgentBroker();
  const info = await checkedInfo(broker, cfg.accountId);
  const list = await broker.symbols(cfg.accountId);
  const markets = [];
  const events = new Map();
  for (const symbol of wanted) {
    const brokerSymbol = resolveSymbol(list, symbol);
    if (!brokerSymbol) continue;
    const bars = await broker.candles(cfg.accountId, brokerSymbol, 200, '4h');
    if (bars.length < 60) continue;
    markets.push({ symbol, ...readMarket(bars) });
    for (const ev of await calendarFor(symbol, 7 * 24 * 3_600_000)) events.set(ev.title, ev);
  }
  if (!markets.length) return 0;

  const ranked = await rankSetups({
    user: null,
    tier,
    markets: markets.map(({ closes, ...m }) => ({ ...m, closes: closes.slice(-20) })),
    events: [...events.values()].slice(0, 20),
    lessons: await lessons(),
    mustTrade: false,
    balanceUsd: round(riskBase(tier, info.equity), 2),
    outlook: true,
  });
  for (const setup of ranked.setups) {
    const m = markets.find((x) => x.symbol === setup.symbol);
    if (m) await publishSetup(null, tier, setup.symbol, m, setup, 'H4');
  }
  return Prediction.countDocuments({
    bot: bot._id,
    resolved: false,
    symbol: { $nin: [...called] },
  });
}

/** Shown when the broker cannot be asked: the pairs most brokers carry. */
const COMMON_SYMBOLS = [
  ...AGENT_TIERS.standard.symbols,
  'XAGUSD',
  'BTCUSD',
  'ETHUSD',
  'EURGBP',
  'EURJPY',
  'GBPJPY',
  'AUDJPY',
  'EURAUD',
];

/** Every market the admin may pick for a tier, from the broker's own list. */
export async function agentSymbols(tier = 'standard') {
  const tc = tierOf(tier);
  if (tier !== 'standard') return tc.symbols;
  const cfg = await readConfig(tier);
  if (cfg?.accountId)
    try {
      const list = await getAgentBroker().symbols(cfg.accountId);
      const names = [...new Set(list.map(plainSymbol))].filter((s) => canTrade(tier, s));
      if (names.length) return names.sort();
    } catch (err) {
      logger.warn({ err: err.message }, 'Could not list the broker symbols');
    }
  return [...COMMON_SYMBOLS].sort();
}

/**
 * US dollars for one unit of the currency a market's profit is paid in (yen for USDJPY, pounds for
 * EURGBP). Null when the broker has no price to convert with, so the trade is not sized by guesswork.
 */
async function usdPerProfitUnit(broker, id, symbol, spec) {
  const currency = spec.profitCurrency ?? (/^[A-Z]{6}$/.test(symbol) ? symbol.slice(3) : 'USD');
  if (currency === 'USD') return 1;
  const list = await broker.symbols(id);
  for (const [pair, invert] of [
    [`${currency}USD`, false],
    [`USD${currency}`, true],
  ]) {
    const name = resolveSymbol(list, pair);
    if (!name) continue;
    const { bid } = await broker.price(id, name);
    if (bid > 0) return invert ? 1 / bid : bid;
  }
  return null;
}

/** One decision on one market, and the demo order if the AI chose a side. */
export async function runAgent(
  actor,
  { symbol, mustTrade = false, tier = 'standard', focus },
  req,
) {
  const cfg = await connected(tier);
  const tc = tierOf(tier);
  if (!canTrade(tier, symbol))
    throw new AppError(400, 'bad_symbol', `The ${tc.label} agent trades ${tc.symbols.join(', ')}.`);
  await haltIfKilled();
  const broker = getAgentBroker();
  const id = cfg.accountId;
  try {
    const info = await checkedInfo(broker, id);
    const wait = (note, extra) => waitRow(tier, symbol, note, extra);
    const exp = await exposure(tier, await broker.positions(id));
    if (exp.open.some((t) => t.symbol === symbol))
      return view(await wait(`Already holding a trade on ${symbol}.`));
    const news = await blackoutEvent(symbol, NEWS_PAUSE_MINUTES);
    if (news)
      return view(
        await wait(`Waiting out high-impact news: "${news.title}".`, { events: [news.title] }),
      );

    const brokerSymbol = resolveSymbol(await broker.symbols(id), symbol);
    if (!brokerSymbol)
      throw new AppError(409, 'no_symbol', `This account does not offer ${symbol}.`);
    const bars = await broker.candles(id, brokerSymbol, 200);
    if (bars.length < 60 || Date.now() - bars.at(-1).t > 45 * 60_000)
      return view(await wait('No fresh prices: the market looks closed.'));

    const market = readMarket(bars);
    const events = await calendarFor(symbol);
    const past = await lessons();
    const d = await decideTrade({
      user: actor,
      symbol,
      market,
      events,
      lessons: past,
      mustTrade,
      focus,
    });
    const record = {
      confidence: d.confidence,
      reasoning: d.reasoning,
      forced: mustTrade,
      events: events.map((e) => e.title),
      lessonsUsed: past.length,
      market: { ...market, closes: undefined },
    };
    if (d.action === 'wait')
      return view(await wait('The agent chose to wait.', { ...record, brokerSymbol }));
    // A forced practice trade is not a call the agent believes in, so it is not published.
    if (!mustTrade) await publishSetup(actor, tier, symbol, market, d);
    const placed = await placeTrade({
      actor,
      req,
      cfg,
      tier,
      info,
      symbol,
      brokerSymbol,
      market,
      setup: d,
      record,
      exp,
    });
    if (placed.skipped) return view(await wait(placed.skipped, { ...record, brokerSymbol }));
    return view(placed.trade);
  } catch (err) {
    if (err instanceof AiUnavailable) throw new AppError(503, 'ai_unavailable', err.message);
    throw brokerError(err);
  }
}

/** Read every market the tier trades, once. Markets with stale prices are left out. */
async function readMarkets(cfg, tc) {
  const broker = getAgentBroker();
  const list = await broker.symbols(cfg.accountId);
  const out = [];
  for (const symbol of tc.symbols) {
    const brokerSymbol = resolveSymbol(list, symbol);
    if (!brokerSymbol) continue;
    const bars = await broker.candles(cfg.accountId, brokerSymbol, 200);
    if (bars.length < 60 || Date.now() - bars.at(-1).t > 45 * 60_000) continue;
    out.push({ symbol, brokerSymbol, ...readMarket(bars) });
  }
  return out;
}

/**
 * What the admin typed. One market named: decide on that one. None, or several: scan (the ones
 * named, or the whole list). The words go to the AI too; every limit stays in code.
 */
export async function searchAgent(actor, { query, mustTrade = false, tier = 'standard' }, req) {
  const named = marketsIn(query);
  const usable = named.filter((s) => canTrade(tier, s));
  if (named.length && !usable.length)
    throw new AppError(
      400,
      'bad_symbol',
      `The ${tierOf(tier).label} agent cannot trade ${named.join(', ')}.`,
    );
  const options = { mustTrade, tier, focus: query };
  if (usable.length === 1)
    return { decision: await runAgent(actor, { ...options, symbol: usable[0] }, req) };
  const only = usable.filter((s) => tierOf(tier).symbols.includes(s));
  return { scan: await scanAgent(actor, { ...options, only }, req) };
}

/**
 * Scan the whole list, have the AI rank the setups, and take the best one or two the account can
 * afford. Every limit is checked here, in code, for each one.
 */
export async function scanAgent(
  actor,
  { mustTrade = false, tier = 'standard', focus, only } = {},
  req,
) {
  const cfg = await connected(tier);
  const tc = tierOf(tier);
  await haltIfKilled();
  const broker = getAgentBroker();
  try {
    const info = await checkedInfo(broker, cfg.accountId);
    const exp = await exposure(tier, await broker.positions(cfg.accountId));
    const gate = capsCheck({
      tier,
      equity: info.equity,
      openCount: exp.openCount,
      openRiskUsd: exp.openRiskUsd,
      newRiskUsd: 0,
      todayPnlUsd: exp.todayPnlUsd,
    });
    if (!gate.ok)
      return {
        summary: gate.reason,
        trades: [view(await waitRow(tier, 'ALL', gate.reason))],
        skipped: [],
      };

    const skipped = [];
    const held = new Set(exp.open.map((t) => t.symbol));
    const candidates = [];
    const wanted = only?.length ? { ...tc, symbols: only } : tc;
    for (const m of await readMarkets(cfg, wanted)) {
      if (held.has(m.symbol)) continue;
      const news = await blackoutEvent(m.symbol, NEWS_PAUSE_MINUTES);
      if (news) {
        skipped.push(`${m.symbol}: waiting out "${news.title}"`);
        continue;
      }
      // Can this account afford the cheapest sensible version of a trade here?
      const spec = await broker.spec(cfg.accountId, m.brokerSymbol);
      const rate = await usdPerProfitUnit(broker, cfg.accountId, m.symbol, spec);
      if (!rate) {
        skipped.push(`${m.symbol}: no price to convert its risk`);
        continue;
      }
      const probe = sizeTrade({
        tier,
        equity: info.equity,
        riskPct: tc.riskPct.default,
        stopDistance: m.atr14 * 1.5,
        contractSize: spec.contractSize * rate,
        spec,
      });
      if (!probe.ok) {
        skipped.push(`${m.symbol}: too big for this account`);
        continue;
      }
      candidates.push(m);
    }
    if (!candidates.length) {
      const note = `Nothing to trade: ${skipped.join('; ') || 'no fresh prices, the market looks closed'}.`;
      return { summary: note, trades: [view(await waitRow(tier, 'ALL', note))], skipped };
    }

    const events = [];
    const seen = new Set();
    for (const m of candidates)
      for (const e of await calendarFor(m.symbol))
        if (!seen.has(e.title)) {
          seen.add(e.title);
          events.push(e);
        }
    const past = await lessons();
    const ranked = await rankSetups({
      user: actor,
      tier,
      markets: candidates.map(({ brokerSymbol: _b, closes, ...m }) => ({
        ...m,
        closes: closes.slice(-20),
      })),
      events,
      lessons: past,
      mustTrade,
      balanceUsd: round(riskBase(tier, info.equity), 2),
      focus,
    });

    const trades = [];
    const bySymbol = new Map(candidates.map((m) => [m.symbol, m]));
    const used = new Set();
    // Every setup the AI ranked is a prediction, whether or not this account goes on to trade it.
    if (!mustTrade)
      for (const setup of ranked.setups) {
        const m = bySymbol.get(setup.symbol);
        if (m) await publishSetup(actor, tier, setup.symbol, m, setup);
      }
    for (const setup of ranked.setups) {
      if (trades.filter((t) => t.status === 'open').length >= tc.maxNewPerScan) break;
      const m = bySymbol.get(setup.symbol);
      if (!m || used.has(setup.symbol)) continue;
      used.add(setup.symbol);
      const record = {
        confidence: setup.confidence,
        reasoning: setup.reasoning,
        forced: mustTrade,
        events: events.map((e) => e.title),
        lessonsUsed: past.length,
        market: { ...m, closes: undefined, brokerSymbol: undefined },
      };
      const placed = await placeTrade({
        actor,
        req,
        cfg,
        tier,
        info,
        symbol: setup.symbol,
        brokerSymbol: m.brokerSymbol,
        market: m,
        setup,
        record,
        exp,
      });
      if (placed.trade) trades.push(view(placed.trade));
      else skipped.push(`${setup.symbol}: ${placed.skipped}`);
    }
    if (!trades.length) {
      const note = `The agent scanned ${candidates.length} markets and chose to wait. ${ranked.summary}`;
      trades.push(
        view(await waitRow(tier, 'ALL', note.slice(0, 600), { lessonsUsed: past.length })),
      );
    }
    await audit(req, {
      actor,
      action: 'agent.scanned',
      meta: {
        tier,
        markets: candidates.length,
        opened: trades.filter((t) => t.status === 'open').length,
      },
    });
    return { summary: ranked.summary, trades, skipped };
  } catch (err) {
    if (err instanceof AiUnavailable) throw new AppError(503, 'ai_unavailable', err.message);
    throw brokerError(err);
  }
}

/**
 * Look after the trades that are open: move the stop to break-even and then lock profit as a trade
 * works; ask the AI whether a clearly losing trade still has its reason; add once to a winner that
 * is already protected. The AI can only hold or exit: stops are only ever moved in the trade's favour.
 */
export async function manageAgent(actor, { tier = 'standard' } = {}, req) {
  const cfg = await connected(tier);
  const tc = tierOf(tier);
  await haltIfKilled();
  const broker = getAgentBroker();
  const result = { stopsMoved: 0, exited: 0, added: 0 };
  try {
    await syncAgentTrades(tier);
    const positions = await broker.positions(cfg.accountId);
    const byId = new Map(positions.map((p) => [String(p.id), p]));
    const open = await AgentTrade.find({ status: 'open', ...ofTier(tier) });
    const priceOf = (t) => byId.get(t.positionId)?.currentPrice;

    for (const t of open) {
      const price = priceOf(t);
      if (price == null || !t.initialRisk) continue;
      const spec = await broker.spec(cfg.accountId, t.brokerSymbol);
      const stop = betterStop(t, price, spec.digits ?? 2);
      if (stop == null) continue;
      await broker.modifyStop(cfg.accountId, t.positionId, {
        stopLoss: stop,
        takeProfit: t.takeProfit,
      });
      t.stopLoss = stop;
      t.beSet = true;
      await t.save();
      result.stopsMoved++;
    }

    const losing = open.filter(
      (t) =>
        priceOf(t) != null &&
        worthReviewing(t, priceOf(t)) &&
        !(t.reviewedAt && Date.now() - t.reviewedAt.getTime() < REVIEW_EVERY_MS),
    );
    if (losing.length) {
      const verdicts = await manageTrades({
        user: actor,
        trades: losing.map((t) => ({
          id: String(t._id),
          symbol: t.symbol,
          side: t.side,
          r: round(rMultiple(t, priceOf(t)), 2),
          minutesHeld: Math.round((Date.now() - t.openedAt) / 60_000),
          reasoningAtEntry: t.reasoning,
          marketAtEntry: t.market,
        })),
        lessons: await lessons(5),
      });
      for (const t of losing) {
        const d = verdicts.decisions.find((x) => x.id === String(t._id));
        await AgentTrade.updateOne({ _id: t._id }, { reviewedAt: new Date() });
        if (d?.action !== 'exit') continue;
        await broker.close(cfg.accountId, t.positionId);
        await AgentTrade.updateOne({ _id: t._id }, { note: `Closed early: ${d.reason}` });
        result.exited++;
      }
      if (result.exited) await syncAgentTrades(tier);
    }

    // Add to a winner: only when its stop is at break-even or better, and every limit still allows it.
    const info = await checkedInfo(broker, cfg.accountId);
    const fresh = await broker.positions(cfg.accountId);
    const exp = await exposure(tier, fresh);
    for (const t of exp.open) {
      const price = fresh.find((p) => String(p.id) === t.positionId)?.currentPrice;
      if (price == null || !canAddTo(t, price)) continue;
      if (await blackoutEvent(t.symbol, NEWS_PAUSE_MINUTES)) continue;
      if (exp.open.length >= tc.maxOpen) break;
      const bars = await broker.candles(cfg.accountId, t.brokerSymbol, 200);
      if (bars.length < 60) continue;
      const placed = await placeTrade({
        actor,
        req,
        cfg,
        tier,
        info,
        symbol: t.symbol,
        brokerSymbol: t.brokerSymbol,
        market: readMarket(bars),
        setup: { action: t.side, stopAtr: 1.5, rewardRatio: 2 },
        record: {
          reasoning: `Adding to a winner: the first trade is ${round(rMultiple(t, price), 1)}R up and its stop is at break-even or better.`,
          confidence: t.confidence,
          events: t.events,
          lessonsUsed: t.lessonsUsed,
        },
        exp,
        addOnTo: t,
      });
      if (placed.trade?.status === 'open') {
        await AgentTrade.updateOne({ _id: t._id }, { added: true });
        result.added++;
      }
    }
    if (result.stopsMoved || result.exited || result.added)
      await audit(req, { actor, action: 'agent.managed', meta: { tier, ...result } });
    return result;
  } catch (err) {
    if (err instanceof AiUnavailable) throw new AppError(503, 'ai_unavailable', err.message);
    throw brokerError(err);
  }
}

/** Ask the AI for today's plan across the tier's markets, using the economic calendar. */
export async function planAgentDay(actor, req, tier = 'standard') {
  const cfg = await connected(tier);
  const tc = tierOf(tier);
  try {
    const markets = (await readMarkets(cfg, tc)).map(({ brokerSymbol: _b, closes, ...m }) => ({
      ...m,
      closes: closes.slice(-20),
    }));
    if (!markets.length)
      throw new AppError(409, 'no_prices', 'No fresh prices: the market looks closed.');
    const from = new Date();
    const events = (
      await MarketEvent.find({
        at: { $gte: new Date(from - 2 * 3_600_000), $lte: new Date(+from + 24 * 3_600_000) },
        impact: { $in: ['high', 'medium'] },
        $or: [
          { affects: { $in: ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'NZD', 'CHF'] } },
          { affects: { $size: 0 } },
        ],
      })
        .sort({ at: 1 })
        .limit(25)
    ).map((e) => ({
      title: e.title,
      currency: e.affects.join(','),
      impact: e.impact,
      hoursFromNow: Number(((e.at - from) / 3_600_000).toFixed(1)),
      forecast: e.forecast,
      previous: e.previous,
    }));
    const plan = await planDay({ user: actor, markets, events, lessons: await lessons(5) });
    const saved = { ...plan, at: new Date().toISOString(), eventsConsidered: events.length };
    await Setting.updateOne(
      { key: tier === 'standard' ? 'aiAgentPlan' : `aiAgentPlan:${tier}` },
      { value: saved },
      { upsert: true },
    );
    await audit(req, { actor, action: 'agent.planned', meta: { tier } });
    return saved;
  } catch (err) {
    if (err instanceof AiUnavailable) throw new AppError(503, 'ai_unavailable', err.message);
    throw brokerError(err);
  }
}

/** Record trades the broker has closed (stop, target or by hand) and have the AI learn from them. */
export async function syncAgentTrades(tier) {
  if (!tier) {
    let closed = 0;
    for (const k of TIER_KEYS) closed += (await syncAgentTrades(k)).closed;
    return { closed };
  }
  const cfg = await readConfig(tier);
  if (!cfg?.accountId) return { closed: 0 };
  const open = await AgentTrade.find({ status: 'open', ...ofTier(tier) });
  let closed = 0;
  if (open.length) {
    const broker = getAgentBroker();
    const live = new Set((await broker.positions(cfg.accountId)).map((p) => String(p.id)));
    for (const t of open) {
      if (live.has(t.positionId)) continue;
      const out = (await broker.deals(cfg.accountId, t.positionId)).filter(
        (d) => d.entryType !== 'DEAL_ENTRY_IN',
      );
      if (!out.length) continue; // the broker has not published the closing deal yet
      const profit = out.reduce(
        (n, d) => n + (d.profit ?? 0) + (d.swap ?? 0) + (d.commission ?? 0),
        0,
      );
      // Only one caller moves it from open to closed, so a lesson is written once.
      const mine = await AgentTrade.findOneAndUpdate(
        { _id: t._id, status: 'open' },
        {
          status: 'closed',
          profit: round(profit, 2),
          closePrice: out.at(-1).price,
          closedAt: new Date(),
        },
        { new: true },
      );
      if (!mine) continue;
      closed++;
      await learnFrom(mine).catch((err) =>
        logger.warn({ err: err.message }, 'The AI could not review a closed trade'),
      );
    }
  }
  return { closed };
}

async function learnFrom(t) {
  const closedBy =
    t.note === 'Closed by the operator.'
      ? 'operator'
      : t.note?.startsWith('Closed early:')
        ? 'the agent itself, early, because its reason for the trade no longer held'
        : 'stop or target';
  const review = await reviewClosedTrade({
    trade: {
      symbol: t.symbol,
      side: t.side,
      openPrice: t.openPrice,
      closePrice: t.closePrice,
      stopLoss: t.stopLoss,
      takeProfit: t.takeProfit,
      profit: t.profit,
      minutesHeld: Math.round((t.closedAt - t.openedAt) / 60_000),
      reasoningAtEntry: t.reasoning,
      marketAtEntry: t.market,
      calendarAtEntry: t.events,
      closedBy,
    },
    lessons: await lessons(5),
  });
  t.review = { ...review, at: new Date() };
  await t.save();
}

export async function closeAgentTrade(actor, tradeId, req) {
  const t = await AgentTrade.findOne({ _id: tradeId, status: 'open' });
  if (!t) throw new AppError(404, 'not_found', 'That trade is not open.');
  const tier = t.tier ?? 'standard';
  const cfg = await connected(tier);
  try {
    await getAgentBroker().close(cfg.accountId, t.positionId);
    await AgentTrade.updateOne({ _id: t._id }, { note: 'Closed by the operator.' });
    await syncAgentTrades(tier);
  } catch (err) {
    throw brokerError(err);
  }
  await audit(req, {
    actor,
    action: 'agent.trade_closed',
    target: { kind: 'agenttrade', id: tradeId },
  });
  return agentState(tier);
}

/** The timed job: for each tier that is switched on, look after open trades, then scan for new ones. */
export async function autoRunAgent() {
  const out = {};
  for (const tier of TIER_KEYS) {
    const cfg = await readConfig(tier);
    // The standard agent publishes its forecasts whether or not auto trading is on.
    if (!cfg?.accountId || (!cfg.auto && tier !== 'standard')) continue;
    try {
      let published;
      if (tier === 'standard')
        published = await publishAgentOutlook(tier).catch((err) => {
          logger.warn({ err: err.message }, 'The agent forecast failed');
          return 0;
        });
      if (!cfg.auto) {
        out[tier] = { published };
        continue;
      }
      const managed = await manageAgent(null, { tier }, null);
      const scan = await scanAgent(null, { tier }, null);
      out[tier] = { ...managed, status: scan.trades[0]?.status };
    } catch (err) {
      logger.warn({ tier, err: err.message }, 'The agent run failed');
      out[tier] = { error: err.message };
    }
  }
  return Object.keys(out).length ? out : { skipped: true };
}

const view = (t) => ({
  id: String(t._id),
  tier: t.tier ?? 'standard',
  symbol: t.symbol,
  side: t.side,
  status: t.status,
  lots: t.lots,
  openPrice: t.openPrice,
  stopLoss: t.stopLoss,
  takeProfit: t.takeProfit,
  closePrice: t.closePrice,
  profit: t.profit,
  confidence: t.confidence,
  reasoning: t.reasoning,
  note: t.note,
  forced: t.forced,
  events: t.events,
  lessonsUsed: t.lessonsUsed,
  riskUsd: t.riskUsd,
  riskPct: t.riskPct,
  beSet: t.beSet,
  added: t.added,
  addOn: Boolean(t.addedFrom),
  review: t.review?.lesson ? t.review : null,
  at: t.createdAt,
});

/** Everything the admin page shows. A broker that is slow or still connecting never hides history. */
export async function agentState(tier = 'standard') {
  const tc = tierOf(tier);
  const cfg = await readConfig(tier);
  let account = null;
  let floating = {};
  let limits = null;
  if (cfg?.accountId) {
    const broker = getAgentBroker();
    account = { login: cfg.login, server: cfg.server, connected: false };
    try {
      const s = await broker.state(cfg.accountId);
      account.connected = s.connected;
      if (s.connected) {
        await syncAgentTrades(tier);
        const [info, positions] = await Promise.all([
          broker.info(cfg.accountId),
          broker.positions(cfg.accountId),
        ]);
        Object.assign(account, {
          demo: info.type === DEMO,
          broker: info.broker,
          currency: info.currency,
          balance: info.balance,
          equity: info.equity,
        });
        floating = Object.fromEntries(positions.map((p) => [String(p.id), p.profit]));
        const exp = await exposure(tier, positions);
        const base = riskBase(tier, info.equity);
        limits = {
          perTradePct: tc.riskPct,
          dailyLossUsd: round((base * tc.dailyLossPct) / 100, 2),
          openRiskLimitUsd: round((base * tc.openRiskPct) / 100, 2),
          maxOpen: tc.maxOpen,
          todayPnlUsd: exp.todayPnlUsd,
          openRiskUsd: round(exp.openRiskUsd, 2),
          openCount: exp.openCount,
          fixedLots: tc.fixedLots ?? null,
        };
      }
    } catch (err) {
      account.error = err.message.slice(0, 160);
    }
  }
  const rows = await AgentTrade.find(ofTier(tier)).sort({ createdAt: -1 }).limit(25);
  const closed = await AgentTrade.find({ status: 'closed', ...ofTier(tier) }).select('profit');
  const tiers = await Promise.all(
    TIER_KEYS.map(async (k) => {
      const c = await readConfig(k);
      return {
        tier: k,
        label: AGENT_TIERS[k].label,
        connected: Boolean(c?.accountId),
        published: Boolean(c?.strategySlug),
      };
    }),
  );
  return {
    tier,
    tiers,
    account,
    limits,
    auto: Boolean(cfg?.auto),
    autoSymbol: cfg?.autoSymbol ?? 'XAUUSD',
    strategySlug: cfg?.strategySlug ?? null,
    plan:
      (await Setting.findOne({ key: tier === 'standard' ? 'aiAgentPlan' : `aiAgentPlan:${tier}` }))
        ?.value ?? null,
    symbols: tc.symbols,
    trades: rows.map((t) => ({ ...view(t), floating: floating[t.positionId] })),
    lessons: await lessons(10),
    record: {
      closed: closed.length,
      won: closed.filter((t) => t.profit > 0).length,
      profit: round(
        closed.reduce((n, t) => n + (t.profit ?? 0), 0),
        2,
      ),
    },
  };
}
