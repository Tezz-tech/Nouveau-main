import { atr, ema, rsi } from '@nouveau/shared/indicators';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { getAgentBroker } from '../integrations/agentBroker.js';
import { getMetaApi } from '../integrations/metaapi/index.js';
import { MasterAccount } from '../models/MasterAccount.js';
import { Strategy } from '../models/Strategy.js';
import { createStrategy, setStrategyStatus } from './strategies.js';
import { AgentTrade } from '../models/AgentTrade.js';
import { MarketEvent } from '../models/BotEngine.js';
import { Setting } from '../models/Setting.js';
import { AiUnavailable, decideTrade, planDay, reviewClosedTrade } from './ai.js';
import { audit } from './audit.js';
import { getGlobalKill } from './bots.js';
import { blackoutEvent, eventsAround } from './context.js';

/**
 * The AI agent. It reads the market, the economic calendar and its own past lessons, then decides to
 * buy, sell or wait. It trades ONLY on a demo account, and the code (not the AI) enforces that, the
 * stop loss, the size, the number of open trades and the news pause. After each trade closes the AI
 * writes down a lesson, which it is shown before every later decision.
 */
export const AGENT_SYMBOLS = ['XAUUSD', 'EURUSD', 'GBPUSD'];
const MAX_OPEN = 3;
const RISK_PCT = 0.5;
const MAX_LOTS = 0.1;
const NEWS_PAUSE_MINUTES = 30;
const DEMO = 'ACCOUNT_TRADE_MODE_DEMO';

const readConfig = async () => (await Setting.findOne({ key: 'aiAgent' }))?.value ?? null;
const writeConfig = (value) => Setting.updateOne({ key: 'aiAgent' }, { value }, { upsert: true });

const connected = async () => {
  const cfg = await readConfig();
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

export async function connectAgent(actor, { platform, server, login, password }, req) {
  let accountId;
  try {
    accountId = await getAgentBroker().provision({
      name: `AI agent demo ${login}`,
      platform,
      server,
      login,
      password, // handed to MetaApi once; never stored here
    });
  } catch (err) {
    throw brokerError(err);
  }
  await writeConfig({ accountId, platform, server, login, auto: false, autoSymbol: 'XAUUSD' });
  await audit(req, { actor, action: 'agent.connected', meta: { server, login } });
  return agentState();
}

export async function disconnectAgent(actor, req) {
  const cfg = await connected();
  await getAgentBroker()
    .remove(cfg.accountId)
    .catch((err) => logger.warn({ err: err.message }, 'Could not remove the agent account'));
  await writeConfig(null);
  await audit(req, { actor, action: 'agent.disconnected' });
  return agentState();
}

/**
 * Offer the agent's demo account to customers as a strategy they can copy: the account becomes a
 * copy-trading master and a live strategy is created on it. Whatever the agent trades there, the
 * customers' accounts copy. Idempotent.
 */
export async function publishAgentStrategy(actor, req) {
  const cfg = await connected();
  if (cfg.strategySlug) return agentState();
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
      label: 'ISI AI demo account',
      platform: cfg.platform,
      server: cfg.server,
      broker: info.broker,
      metaApiAccountId: cfg.accountId,
      connectionState: 'connected',
      currency: info.currency,
      balance: Math.round(info.balance * 100),
      equity: Math.round(info.equity * 100),
    }));
  const slug = 'isi-ai-gold';
  const strategy =
    (await Strategy.findOne({ slug })) ??
    (await createStrategy(
      actor,
      {
        name: 'ISI AI Agent',
        slug,
        tagline: 'An AI that reads the market and the economic calendar before it trades.',
        description:
          'ISI AI studies short-term price action together with the day’s economic calendar, then buys, sells or waits. After every closed trade it writes down what it learned and reads those lessons before the next decision.',
        whatItDoes:
          'Trades gold and major currency pairs with a stop loss on every trade, stays out around high-impact news, and keeps each position small.',
        badMonth:
          'Some months lose money. The AI can misread a move, and news can still jump the price past a stop. Never put in money you cannot afford to lose.',
        riskLevel: 3,
        markets: ['XAUUSD', 'EURUSD', 'GBPUSD'],
        timeframe: 'M15',
        style: 'AI agent',
        plans: [
          { interval: 'monthly', priceUsdCents: 2900 },
          { interval: 'quarterly', priceUsdCents: 7500 },
        ],
        minAccountBalanceUsdCents: 10_000,
        masterAccountId: String(master._id),
      },
      req,
    ));
  if (strategy.status !== 'live') await setStrategyStatus(actor, strategy._id, 'live', req);
  await writeConfig({ ...cfg, strategySlug: slug, masterId: String(master._id) });
  await audit(req, { actor, action: 'agent.published', meta: { slug } });
  return agentState();
}

export async function setAgentAuto(actor, { auto, symbol }, req) {
  const cfg = await connected();
  await writeConfig({ ...cfg, auto, autoSymbol: symbol ?? cfg.autoSymbol });
  await audit(req, { actor, action: 'agent.auto', meta: { auto, symbol } });
  return agentState();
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

/** Brokers add suffixes (Exness calls gold "XAUUSDm"). */
export const resolveSymbol = (list, base) =>
  list.find((s) => s === base) ??
  list.find((s) => s.startsWith(base)) ??
  (base === 'XAUUSD' ? list.find((s) => s.startsWith('GOLD')) : undefined);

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

/** One decision, and the demo order if the AI chose a side. */
export async function runAgent(actor, { symbol, mustTrade = false }, req) {
  const cfg = await connected();
  if (!AGENT_SYMBOLS.includes(symbol))
    throw new AppError(400, 'bad_symbol', `The agent trades ${AGENT_SYMBOLS.join(', ')}.`);
  if ((await getGlobalKill()).mode !== 'normal')
    throw new AppError(409, 'halted', 'Trading is halted by the kill switch.');
  const broker = getAgentBroker();
  const id = cfg.accountId;
  try {
    const info = await broker.info(id);
    if (info.type !== DEMO)
      throw new AppError(
        409,
        'demo_only',
        'This is not a demo account. The agent only trades demo money.',
      );
    if (info.currency !== 'USD')
      throw new AppError(409, 'usd_only', 'Use a demo account in US dollars.');

    const wait = async (note, extra = {}) =>
      AgentTrade.create({ symbol, side: 'wait', status: 'waited', note, ...extra });

    const open = await AgentTrade.find({ status: 'open' });
    if (open.length >= MAX_OPEN || open.some((t) => t.symbol === symbol))
      return view(await wait(`Already holding a trade on ${symbol} (or ${MAX_OPEN} in total).`));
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
    const events = (
      await eventsAround(symbol, new Date(), {
        beforeMs: 24 * 3_600_000,
        afterMs: 4 * 3_600_000,
      })
    )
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
    const past = await lessons();
    const d = await decideTrade({
      user: actor,
      symbol,
      market,
      events,
      lessons: past,
      mustTrade,
    });
    const record = {
      symbol,
      brokerSymbol,
      confidence: d.confidence,
      reasoning: d.reasoning,
      forced: mustTrade,
      events: events.map((e) => e.title),
      lessonsUsed: past.length,
      market: { ...market, closes: undefined },
    };
    if (d.action === 'wait') return view(await wait('The agent chose to wait.', record));

    const spec = await broker.spec(id, brokerSymbol);
    const quote = await broker.price(id, brokerSymbol);
    const digits = spec.digits ?? 2;
    const entry = d.action === 'buy' ? quote.ask : quote.bid;
    const risk = market.atr14 * d.stopAtr;
    const sign = d.action === 'buy' ? 1 : -1;
    const stopLoss = round(entry - sign * risk, digits);
    const takeProfit = round(entry + sign * risk * d.rewardRatio, digits);
    const step = spec.volumeStep || 0.01;
    const min = spec.minVolume ?? step;
    const byRisk = (info.equity * (RISK_PCT / 100)) / (risk * spec.contractSize);
    const lots = round(Math.min(MAX_LOTS, Math.max(min, Math.floor(byRisk / step) * step)), 2);

    let positionId;
    try {
      ({ positionId } = await broker.order(id, {
        side: d.action,
        symbol: brokerSymbol,
        lots,
        stopLoss,
        takeProfit,
      }));
    } catch (err) {
      return view(
        await AgentTrade.create({
          ...record,
          side: d.action,
          status: 'failed',
          note: err.message.slice(0, 200),
        }),
      );
    }
    const trade = await AgentTrade.create({
      ...record,
      side: d.action,
      status: 'open',
      lots,
      openPrice: entry,
      stopLoss,
      takeProfit,
      positionId,
      openedAt: new Date(),
    });
    await audit(req, {
      actor,
      action: 'agent.trade_opened',
      target: { kind: 'agenttrade', id: trade._id },
      meta: { symbol, side: d.action, lots },
    });
    return view(trade);
  } catch (err) {
    if (err instanceof AiUnavailable) throw new AppError(503, 'ai_unavailable', err.message);
    throw brokerError(err);
  }
}

/** Ask the AI for today's plan across the agent's markets, using the economic calendar. */
export async function planAgentDay(actor, req) {
  const cfg = await connected();
  const broker = getAgentBroker();
  try {
    const list = await broker.symbols(cfg.accountId);
    const markets = [];
    for (const symbol of AGENT_SYMBOLS) {
      const brokerSymbol = resolveSymbol(list, symbol);
      if (!brokerSymbol) continue;
      const bars = await broker.candles(cfg.accountId, brokerSymbol, 200);
      if (bars.length >= 60) {
        const m = readMarket(bars);
        markets.push({ symbol, ...m, closes: m.closes.slice(-20) });
      }
    }
    if (!markets.length)
      throw new AppError(409, 'no_prices', 'No fresh prices: the market looks closed.');
    const from = new Date();
    const events = (
      await MarketEvent.find({
        at: { $gte: new Date(from - 2 * 3_600_000), $lte: new Date(+from + 24 * 3_600_000) },
        impact: { $in: ['high', 'medium'] },
        $or: [{ affects: { $in: ['USD', 'EUR', 'GBP'] } }, { affects: { $size: 0 } }],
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
    await Setting.updateOne({ key: 'aiAgentPlan' }, { value: saved }, { upsert: true });
    await audit(req, { actor, action: 'agent.planned' });
    return saved;
  } catch (err) {
    if (err instanceof AiUnavailable) throw new AppError(503, 'ai_unavailable', err.message);
    throw brokerError(err);
  }
}

/** Record trades the broker has closed (stop, target or by hand) and have the AI learn from them. */
export async function syncAgentTrades() {
  const cfg = await readConfig();
  if (!cfg?.accountId) return { closed: 0 };
  const open = await AgentTrade.find({ status: 'open' });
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
      closedBy: t.note === 'Closed by the operator.' ? 'operator' : 'stop or target',
    },
    lessons: await lessons(5),
  });
  t.review = { ...review, at: new Date() };
  await t.save();
}

export async function closeAgentTrade(actor, tradeId, req) {
  const cfg = await connected();
  const t = await AgentTrade.findOne({ _id: tradeId, status: 'open' });
  if (!t) throw new AppError(404, 'not_found', 'That trade is not open.');
  try {
    await getAgentBroker().close(cfg.accountId, t.positionId);
    await AgentTrade.updateOne({ _id: t._id }, { note: 'Closed by the operator.' });
    await syncAgentTrades();
  } catch (err) {
    throw brokerError(err);
  }
  await audit(req, {
    actor,
    action: 'agent.trade_closed',
    target: { kind: 'agenttrade', id: tradeId },
  });
  return agentState();
}

export async function autoRunAgent() {
  const cfg = await readConfig();
  if (!cfg?.accountId || !cfg.auto) return { skipped: true };
  const t = await runAgent(null, { symbol: cfg.autoSymbol }, null);
  return { status: t.status };
}

const view = (t) => ({
  id: String(t._id),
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
  review: t.review?.lesson ? t.review : null,
  at: t.createdAt,
});

/** Everything the admin page shows. A broker that is slow or still connecting never hides history. */
export async function agentState() {
  const cfg = await readConfig();
  let account = null;
  let floating = {};
  if (cfg?.accountId) {
    const broker = getAgentBroker();
    account = { login: cfg.login, server: cfg.server, connected: false };
    try {
      const s = await broker.state(cfg.accountId);
      account.connected = s.connected;
      if (s.connected) {
        await syncAgentTrades();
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
      }
    } catch (err) {
      account.error = err.message.slice(0, 160);
    }
  }
  const rows = await AgentTrade.find().sort({ createdAt: -1 }).limit(25);
  const closed = await AgentTrade.find({ status: 'closed' }).select('profit');
  return {
    account,
    auto: Boolean(cfg?.auto),
    autoSymbol: cfg?.autoSymbol ?? 'XAUUSD',
    strategySlug: cfg?.strategySlug ?? null,
    plan: (await Setting.findOne({ key: 'aiAgentPlan' }))?.value ?? null,
    symbols: AGENT_SYMBOLS,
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
