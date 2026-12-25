import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';
import { useTradingEnv, adminSession, bearer } from './helpers/trading.js';
import { createMockBroker, setAgentBroker } from '../src/integrations/agentBroker.js';
import { AgentTrade } from '../src/models/AgentTrade.js';
import { MarketEvent } from '../src/models/BotEngine.js';
import { Setting } from '../src/models/Setting.js';
import { Strategy } from '../src/models/Strategy.js';
import { Bot } from '../src/models/Bot.js';
import { Prediction } from '../src/models/Prediction.js';
import { autoRunAgent, ensureAgentBots, syncAgentTrades } from '../src/services/agent.js';
import { setAi } from '../src/services/ai.js';
import { canTrade, marketsIn, plainSymbol } from '../src/services/agentRisk.js';

useTestDb();
useTradingEnv();

const DETAILS = {
  platform: 'mt5',
  server: 'Exness-MT5Trial',
  login: '12345678',
  password: 'pw-123456',
};
let broker;
let boss;
const call = (method, path, body) =>
  request(app)[method](`/api/admin${path}`).set(bearer(boss.token)).send(body);
const sign = (t) => (t.side === 'buy' ? 1 : -1);
/** Put the market at a given number of R from the trade's entry. */
const moveTo = (t, r) => broker.setPrice(t.symbol, t.openPrice + sign(t) * t.initialRisk * r);

beforeEach(async () => {
  setAi(null);
  broker = createMockBroker();
  setAgentBroker(broker);
  await Promise.all([AgentTrade, MarketEvent, Setting, Strategy].map((m) => m.deleteMany({})));
  boss = await adminSession();
});

describe('scanning the whole list', () => {
  it('takes at most two of the best setups, each with a stop and a capped risk', async () => {
    await call('post', '/agent/connect', DETAILS);
    const res = await call('post', '/agent/scan', {});
    expect(res.status).toBe(200);
    const open = res.body.scan.trades.filter((t) => t.status === 'open');
    expect(open.length).toBeGreaterThan(0);
    expect(open.length).toBeLessThanOrEqual(2);
    for (const t of open) {
      expect(t.riskPct).toBeLessThanOrEqual(1.5); // 1% target, the smallest lot may round up a little
      expect(t.riskUsd).toBeGreaterThan(0);
      expect(t.stopLoss).toBeTruthy();
    }
    expect(new Set(open.map((t) => t.symbol)).size).toBe(open.length);
    expect(broker.positionsMap.size).toBe(open.length);
  });

  it('never goes past three open trades or opens a second on the same market', async () => {
    await call('post', '/agent/connect', DETAILS);
    for (let i = 0; i < 4; i++) await call('post', '/agent/scan', {});
    const open = await AgentTrade.find({ status: 'open' });
    expect(open.length).toBeLessThanOrEqual(3);
    expect(new Set(open.map((t) => t.symbol)).size).toBe(open.length);
  });

  it('stops opening trades for the day after the daily loss limit', async () => {
    await call('post', '/agent/connect', DETAILS);
    const first = await call('post', '/agent/scan', {});
    const t = await AgentTrade.findById(first.body.scan.trades[0].id);
    await broker.close('x', t.positionId, -400); // the limit is 3% of $10,000 = $300
    await syncAgentTrades();
    const again = await call('post', '/agent/scan', {});
    expect(again.body.scan.trades[0].status).toBe('waited');
    expect(again.body.scan.trades[0].note).toMatch(/daily loss limit/i);
    expect(await AgentTrade.countDocuments({ status: 'open' })).toBe(broker.positionsMap.size);
  });

  it('skips a market with news close by, and respects the kill switch and demo-only rules', async () => {
    await call('post', '/agent/connect', DETAILS);
    await MarketEvent.create({
      title: 'US CPI',
      at: new Date(Date.now() + 10 * 60_000),
      affects: ['USD'],
      impact: 'high',
    });
    const res = await call('post', '/agent/scan', { mustTrade: true });
    expect(res.body.scan.trades[0].status).toBe('waited'); // every pair has USD in it, or gold
    expect(broker.positionsMap.size).toBe(0);

    broker = createMockBroker({ type: 'ACCOUNT_TRADE_MODE_REAL' });
    setAgentBroker(broker);
    await MarketEvent.deleteMany({});
    const real = await call('post', '/agent/scan', {});
    expect(real.status).toBe(409);
    expect(real.body.error.code).toBe('demo_only');
  });
});

describe('predictions from the agent', () => {
  beforeEach(() => Promise.all([Prediction, Bot].map((m) => m.deleteMany({}))));

  it('publishes each setup once, with levels on the right side of the entry', async () => {
    await call('post', '/agent/connect', DETAILS);
    await call('post', '/agent/scan', {});
    const first = await Prediction.find();
    expect(first.length).toBeGreaterThan(0);
    for (const p of first) {
      const up = p.direction === 'buy' ? 1 : -1;
      expect(up * (p.entryZone.from - p.stopLoss)).toBeGreaterThan(0);
      expect(up * (p.takeProfits[0] - p.entryZone.to)).toBeGreaterThan(0);
    }
    await call('post', '/agent/scan', {});
    const all = await Prediction.find({ resolved: false });
    expect(new Set(all.map((p) => p.symbol)).size).toBe(all.length);
    expect((await Bot.find()).map((b) => b.name)).toEqual(['ISI AI Agent']);
  });

  it('has its bot as soon as it is connected, and keeps a call open for a week', async () => {
    await ensureAgentBots();
    expect(await Bot.countDocuments()).toBe(0); // no agent connected, no bot
    await call('post', '/agent/connect', DETAILS);
    await ensureAgentBots();
    await ensureAgentBots();
    expect(await Bot.countDocuments()).toBe(1);
    await call('post', '/agent/scan', {});
    const p = await Prediction.findOne();
    expect((p.validUntil - p.publishedAt) / 86_400_000).toBeCloseTo(7, 1);
  });

  it('publishes on its own with auto trading off, without opening any trade', async () => {
    await call('post', '/agent/connect', DETAILS);
    const first = await autoRunAgent();
    expect(first.standard.published).toBeGreaterThan(0);
    expect(broker.positionsMap.size).toBe(0);
    expect(await AgentTrade.countDocuments()).toBe(0);
    await autoRunAgent();
    const open = await Prediction.find({ resolved: false });
    expect(new Set(open.map((p) => p.symbol)).size).toBe(open.length);
  });

  it('forecasts the days ahead while the market is closed', async () => {
    await call('post', '/agent/connect', DETAILS);
    const fresh = broker.candles;
    // The last bar is three days old: a weekend or holiday.
    broker.candles = async (...args) =>
      (await fresh(...args)).map((b) => ({ ...b, t: b.t - 3 * 86_400_000 }));
    await autoRunAgent();
    const rows = await Prediction.find();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((p) => p.timeframe === 'H4' && p.status === 'pending')).toBe(true);
    expect(broker.positionsMap.size).toBe(0);
  });

  it('publishes from a single run, but never from a forced practice trade', async () => {
    await call('post', '/agent/connect', DETAILS);
    await call('post', '/agent/run', { symbol: 'EURUSD', mustTrade: true });
    expect(await Prediction.countDocuments()).toBe(0);
    const run = await call('post', '/agent/run', { symbol: 'GBPUSD' });
    const expected = run.body.decision.side === 'wait' ? 0 : 1;
    expect(await Prediction.countDocuments()).toBe(expected);
  });
});

describe('searching for what the admin typed', () => {
  it('reads markets out of plain words', () => {
    expect(marketsIn('a sell on the pound')).toEqual(['GBPUSD']);
    expect(marketsIn('btc/usd and gold')).toEqual(['XAUUSD', 'BTCUSD']);
    expect(marketsIn('usdjpy breakout')).toEqual(['USDJPY']);
    expect(marketsIn('the best breakout for today')).toEqual([]);
    expect(canTrade('standard', 'BTCUSD')).toBe(true);
    expect(canTrade('micro', 'XAUUSD')).toBe(false);
    expect(canTrade('standard', 'EURGBP')).toBe(true);
    expect(plainSymbol('XAUUSDm')).toBe('XAUUSD');
    expect(plainSymbol('EURUSD.r')).toBe('EURUSD');
  });

  it('lists the broker markets, and sizes a yen pair in dollars', async () => {
    await call('post', '/agent/connect', DETAILS);
    const list = await call('get', '/agent/symbols');
    expect(list.body.symbols).toContain('USDJPY');
    expect(list.body.symbols.some((s) => s.endsWith('m'))).toBe(false);
    const run = await call('post', '/agent/run', { symbol: 'USDJPY', mustTrade: true });
    expect(run.body.decision.status).toBe('open');
    // 1.5% of $10,000 at the very most: yen read as dollars would be some 150 times that
    expect(run.body.decision.riskUsd).toBeGreaterThan(0);
    expect(run.body.decision.riskUsd).toBeLessThanOrEqual(150);
  });

  it('decides on the one market named, scans when none is, and refuses what a tier cannot trade', async () => {
    await call('post', '/agent/connect', DETAILS);
    const one = await call('post', '/agent/run', { query: 'something on the euro' });
    expect(one.body.decision.symbol).toBe('EURUSD');
    const all = await call('post', '/agent/run', { query: 'strongest trend today' });
    expect(all.body.scan.summary).toBeTruthy();
    await call('post', '/agent/connect', { ...DETAILS, tier: 'micro' });
    const no = await call('post', '/agent/run', { query: 'gold', tier: 'micro' });
    expect(no.status).toBe(400);
    expect((await call('post', '/agent/run', {})).status).toBe(422);
  });
});

describe('looking after open trades', () => {
  const openOne = async () => {
    await call('post', '/agent/connect', DETAILS);
    const run = await call('post', '/agent/run', { symbol: 'EURUSD' });
    return AgentTrade.findById(run.body.decision.id);
  };

  it('moves the stop to break-even once the trade is a full risk ahead, and never back', async () => {
    const t = await openOne();
    expect(t.beSet).toBeFalsy();
    moveTo(t, 1.1);
    const res = await call('post', '/agent/manage', {});
    expect(res.body.managed.stopsMoved).toBe(1);
    const after = await AgentTrade.findById(t._id);
    expect(after.beSet).toBe(true);
    expect(after.stopLoss).toBeCloseTo(t.openPrice, 4);
    expect(broker.positionsMap.get(t.positionId).stopLoss).toBeCloseTo(t.openPrice, 4);
    // the price falls back: the stop stays where it is
    moveTo(t, 0.3);
    await call('post', '/agent/manage', {});
    expect((await AgentTrade.findById(t._id)).stopLoss).toBeCloseTo(t.openPrice, 4);
  });

  it('adds once to a winner that is protected, and not a second time', async () => {
    const t = await openOne();
    moveTo(t, 1.7);
    const res = await call('post', '/agent/manage', {});
    expect(res.body.managed.added).toBe(1);
    const all = await AgentTrade.find({ status: 'open' });
    expect(all).toHaveLength(2);
    const parent = all.find((x) => String(x._id) === String(t._id));
    const add = all.find((x) => x.addedFrom === String(t._id));
    expect(parent.added).toBe(true);
    expect(add.lots).toBeLessThanOrEqual(parent.lots);
    await call('post', '/agent/manage', {});
    expect(await AgentTrade.countDocuments({ status: 'open' })).toBe(2);
  });

  it('does not add to a winner whose stop is still below its entry', async () => {
    const t = await openOne();
    moveTo(t, 1.2); // break-even is set, but not far enough ahead to add
    const res = await call('post', '/agent/manage', {});
    expect(res.body.managed.added).toBe(0);
    expect(await AgentTrade.countDocuments({ status: 'open' })).toBe(1);
  });

  it('closes a clearly losing trade early when the AI says its reason is gone, and learns from it', async () => {
    const t = await openOne();
    await AgentTrade.updateOne({ _id: t._id }, { openedAt: new Date(Date.now() - 40 * 60_000) });
    moveTo(t, -0.9);
    const res = await call('post', '/agent/manage', {});
    expect(res.body.managed.exited).toBe(1);
    const after = await AgentTrade.findById(t._id);
    expect(after.status).toBe('closed');
    expect(after.note).toMatch(/^Closed early/);
    expect(after.review.lesson).toBeTruthy();
  });

  it('keeps a loser the AI wants to hold, and a brand-new loser is not even reviewed', async () => {
    const t = await openOne();
    let asked = 0;
    setAi({
      kind: 'mock',
      model: 'mock',
      call: async () => {
        asked++;
        return {
          data: {
            decisions: [{ id: String(t._id), action: 'hold', reason: 'The setup still holds up.' }],
          },
          usage: { prompt: 1, output: 1 },
        };
      },
    });
    moveTo(t, -0.7);
    await call('post', '/agent/manage', {}); // opened a moment ago: not reviewed
    expect(asked).toBe(0);
    await AgentTrade.updateOne({ _id: t._id }, { openedAt: new Date(Date.now() - 40 * 60_000) });
    await call('post', '/agent/manage', {});
    expect(asked).toBe(1);
    expect((await AgentTrade.findById(t._id)).status).toBe('open');
    await call('post', '/agent/manage', {}); // asked again only after a while
    expect(asked).toBe(1);
  });

  it('cannot be told by the AI to widen a stop: the stop only moves toward profit', async () => {
    const t = await openOne();
    const before = t.stopLoss;
    moveTo(t, 0.5);
    await call('post', '/agent/manage', {});
    expect((await AgentTrade.findById(t._id)).stopLoss).toBe(before);
  });
});

describe('the Micro tier for small accounts', () => {
  it('trades only cheap pairs at the smallest size, never gold', async () => {
    const bad = await call('post', '/agent/run', { symbol: 'XAUUSD', tier: 'micro' });
    expect(bad.status).toBe(409); // not connected yet
    await call('post', '/agent/connect', { ...DETAILS, tier: 'micro' });
    const gold = await call('post', '/agent/run', { symbol: 'XAUUSD', tier: 'micro' });
    expect(gold.status).toBe(400);
    const res = await call('post', '/agent/scan', { tier: 'micro' });
    const open = res.body.scan.trades.filter((t) => t.status === 'open');
    expect(open.length).toBeGreaterThan(0);
    expect(open.length).toBeLessThanOrEqual(1);
    for (const t of open) {
      expect(['AUDUSD', 'NZDUSD', 'EURUSD', 'USDCAD']).toContain(t.symbol);
      expect(t.lots).toBe(0.01);
      expect(t.riskUsd).toBeLessThanOrEqual(3);
      expect(t.tier).toBe('micro');
    }
  });

  it('keeps its trades and settings apart from the standard agent', async () => {
    await call('post', '/agent/connect', DETAILS);
    await call('post', '/agent/connect', { ...DETAILS, login: '87654321', tier: 'micro' });
    await call('post', '/agent/scan', { tier: 'micro' });
    const std = await call('get', '/agent');
    const micro = await call('get', '/agent?tier=micro');
    expect(std.body.trades).toHaveLength(0);
    expect(micro.body.trades.length).toBeGreaterThan(0);
    expect(std.body.tiers.map((x) => x.connected)).toEqual([true, true]);
    expect(micro.body.limits.fixedLots).toBe(0.01);
  });

  it('is offered as its own strategy that copies the smallest trade whatever the balance', async () => {
    await call('post', '/agent/connect', DETAILS);
    await call('post', '/agent/connect', { ...DETAILS, login: '87654321', tier: 'micro' });
    await call('post', '/agent/publish');
    const res = await call('post', '/agent/publish?tier=micro');
    expect(res.status).toBe(200);
    expect(res.body.strategySlug).toBe('isi-ai-micro');
    const micro = await Strategy.findOne({ slug: 'isi-ai-micro' });
    const std = await Strategy.findOne({ slug: 'isi-ai-gold' });
    expect(micro.tradeSizing).toMatchObject({ mode: 'fixedVolume', volume: 0.01 });
    expect(micro.minAccountBalanceUsdCents).toBe(3000);
    expect(std.tradeSizing?.mode).toBeUndefined();
    expect(String(micro.masterAccount)).not.toBe(String(std.masterAccount));
  });
});
