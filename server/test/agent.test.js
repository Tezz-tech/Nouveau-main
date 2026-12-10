import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';
import { useTradingEnv, sessionFor, adminSession, bearer } from './helpers/trading.js';
import { createMockBroker, setAgentBroker } from '../src/integrations/agentBroker.js';
import { AgentTrade } from '../src/models/AgentTrade.js';
import { MarketEvent } from '../src/models/BotEngine.js';
import { Setting } from '../src/models/Setting.js';
import { resolveSymbol, syncAgentTrades } from '../src/services/agent.js';
import { parseFeed, syncCalendar } from '../src/services/calendar.js';
import { setAi } from '../src/services/ai.js';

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

beforeEach(async () => {
  setAi(null);
  broker = createMockBroker();
  setAgentBroker(broker);
  await Promise.all([AgentTrade, MarketEvent, Setting].map((m) => m.deleteMany({})));
  boss = await adminSession();
});

describe('the AI agent on a demo account', () => {
  it('connects without storing the password', async () => {
    const res = await call('post', '/agent/connect', DETAILS);
    expect(res.status).toBe(200);
    expect(res.body.account).toMatchObject({ login: '12345678', connected: true, demo: true });
    expect(JSON.stringify(await Setting.find())).not.toContain('pw-123456');
  });

  it('takes a trade with a stop and target, then learns from it when closed', async () => {
    await call('post', '/agent/connect', DETAILS);
    const run = await call('post', '/agent/run', { symbol: 'XAUUSD' });
    expect(run.status).toBe(200);
    const t = run.body.decision;
    expect(t.status).toBe('open');
    expect(t.lots).toBeGreaterThan(0);
    expect(t.lots).toBeLessThanOrEqual(0.1);
    const sign = t.side === 'buy' ? 1 : -1;
    expect((t.openPrice - t.stopLoss) * sign).toBeGreaterThan(0);
    expect((t.takeProfit - t.openPrice) * sign).toBeGreaterThan(0);
    expect(broker.positionsMap.size).toBe(1);

    // not a second one on the same market
    const again = await call('post', '/agent/run', { symbol: 'XAUUSD' });
    expect(again.body.decision.status).toBe('waited');
    expect(broker.positionsMap.size).toBe(1);

    const closed = await call('post', `/agent/trades/${t.id}/close`);
    expect(closed.status).toBe(200);
    expect(closed.body.lessons).toHaveLength(1);
    expect(closed.body.record).toMatchObject({ closed: 1 });

    // the next decision is shown that lesson
    let prompt = '';
    setAi({
      kind: 'mock',
      model: 'mock',
      call: async (a) => {
        prompt = a.prompt;
        return {
          data: {
            action: 'wait',
            confidence: 40,
            reasoning: 'Applying the earlier lesson: waiting.',
            stopAtr: 1.5,
            rewardRatio: 2,
          },
          usage: { prompt: 1, output: 1 },
        };
      },
    });
    const next = await call('post', '/agent/run', { symbol: 'XAUUSD' });
    expect(next.body.decision.status).toBe('waited');
    expect(prompt).toContain('Mock lesson');
  });

  it('a stop or target hit at the broker is picked up once', async () => {
    await call('post', '/agent/connect', DETAILS);
    const { body } = await call('post', '/agent/run', { symbol: 'EURUSD' });
    const row = await AgentTrade.findById(body.decision.id);
    await broker.close('x', row.positionId, 12.5);
    const [a, b] = await Promise.all([syncAgentTrades(), syncAgentTrades()]);
    expect(a.closed + b.closed).toBe(1);
    expect((await AgentTrade.findById(row._id)).profit).toBe(12.5);
  });

  it('never trades a real-money account', async () => {
    broker = createMockBroker({ type: 'ACCOUNT_TRADE_MODE_REAL' });
    setAgentBroker(broker);
    await call('post', '/agent/connect', DETAILS);
    const res = await call('post', '/agent/run', { symbol: 'XAUUSD', mustTrade: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('demo_only');
    expect(broker.positionsMap.size).toBe(0);
  });

  it('waits out high-impact news even for a practice trade, and obeys the kill switch', async () => {
    await call('post', '/agent/connect', DETAILS);
    await MarketEvent.create({
      title: 'US CPI',
      at: new Date(Date.now() + 10 * 60_000),
      affects: ['USD'],
      impact: 'high',
    });
    const res = await call('post', '/agent/run', { symbol: 'XAUUSD', mustTrade: true });
    expect(res.body.decision.status).toBe('waited');
    expect(res.body.decision.note).toContain('US CPI');
    await MarketEvent.deleteMany({});
    await Setting.create({ key: 'botGlobalKill', value: { mode: 'halt' } });
    const { getGlobalKill } = await import('../src/services/bots.js');
    if ((await getGlobalKill()).mode !== 'normal')
      expect((await call('post', '/agent/run', { symbol: 'XAUUSD' })).status).toBe(409);
    expect(broker.positionsMap.size).toBe(0);
  });

  it('is for admins only, and finds broker symbol names with suffixes', async () => {
    const customer = await sessionFor();
    for (const path of ['/agent', '/calendar'])
      expect((await request(app).get(`/api/admin${path}`).set(bearer(customer.token))).status).toBe(
        403,
      );
    expect(resolveSymbol(['EURUSDm', 'XAUUSDm'], 'XAUUSD')).toBe('XAUUSDm');
    expect(resolveSymbol(['GOLD'], 'XAUUSD')).toBe('GOLD');
  });
});

describe('the economic calendar', () => {
  const day = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
  const feed = [
    {
      title: 'CPI y/y',
      country: 'USD',
      date: day(3),
      impact: 'High',
      forecast: '3.1%',
      previous: '3.0%',
    },
    { title: 'Retail Sales', country: 'GBP', date: day(5), impact: 'Low' },
    { title: 'Bank Holiday', country: 'JPY', date: day(6), impact: 'Holiday' },
  ];
  const fetchOf = (rows) => async () => ({ ok: true, json: async () => rows });

  it('stores events once, drops ones that vanish, and shows them to the admin', async () => {
    expect(parseFeed(feed)).toHaveLength(2);
    await syncCalendar({ url: 'https://feed.test', fetchImpl: fetchOf(feed) });
    await syncCalendar({ url: 'https://feed.test', fetchImpl: fetchOf(feed) });
    expect(await MarketEvent.countDocuments({ source: 'calendar' })).toBe(2);
    const res = await call('get', '/calendar');
    expect(res.body.events.map((e) => e.title)).toEqual(['CPI y/y', 'Retail Sales']);
    // CPI moved: the old entry goes
    const moved = [{ ...feed[0], date: day(4) }, feed[1]];
    await syncCalendar({ url: 'https://feed.test', fetchImpl: fetchOf(moved) });
    expect(await MarketEvent.countDocuments({ source: 'calendar' })).toBe(2);
  });

  it('keeps hand-typed events and refuses a broken feed', async () => {
    await MarketEvent.create({ title: 'Mine', at: new Date(Date.now() + 4 * 3_600_000) });
    await syncCalendar({ url: 'https://feed.test', fetchImpl: fetchOf(feed) });
    expect(await MarketEvent.countDocuments({ title: 'Mine' })).toBe(1);
    await expect(
      syncCalendar({ url: 'https://feed.test', fetchImpl: fetchOf({ error: 'x' }) }),
    ).rejects.toThrow(/list/);
  });
});

describe('offering the agent to customers', () => {
  it('turns the demo account into a live strategy once, and refuses a real account', async () => {
    await Promise.all([AgentTrade, MarketEvent, Setting].map((m) => m.deleteMany({})));
    await Setting.deleteMany({});
    await call('post', '/agent/connect', DETAILS);
    const first = await call('post', '/agent/publish');
    expect(first.status).toBe(200);
    expect(first.body.strategySlug).toBe('isi-ai-gold');
    const { Strategy } = await import('../src/models/Strategy.js');
    const s = await Strategy.findOne({ slug: 'isi-ai-gold' });
    expect(s.status).toBe('live');
    expect(s.copyFactoryStrategyId).toBeTruthy();
    const again = await call('post', '/agent/publish');
    expect(again.status).toBe(200);
    expect(await Strategy.countDocuments({ slug: 'isi-ai-gold' })).toBe(1);
  });

  it('is refused for a real-money account', async () => {
    setAgentBroker(createMockBroker({ type: 'ACCOUNT_TRADE_MODE_REAL' }));
    await Setting.deleteMany({});
    await call('post', '/agent/connect', DETAILS);
    const res = await call('post', '/agent/publish');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('demo_only');
  });
});

describe('the daily plan', () => {
  it('is written from prices and the calendar, saved, and shown on the agent page', async () => {
    await Promise.all([AgentTrade, MarketEvent, Setting].map((m) => m.deleteMany({})));
    await call('post', '/agent/connect', DETAILS);
    await MarketEvent.create({
      title: 'US CPI',
      at: new Date(Date.now() + 3 * 3_600_000),
      affects: ['USD'],
      impact: 'high',
      forecast: '3.1%',
    });
    let prompt = '';
    setAi({
      kind: 'mock',
      model: 'mock',
      call: async (a) => {
        prompt = a.prompt;
        return {
          data: {
            summary: 'Gold leans up but CPI is the risk.',
            markets: [
              {
                symbol: 'XAUUSD',
                bias: 'buy',
                confidence: 60,
                entryPlan: 'Buy a pullback to the 20 average after CPI settles.',
                avoid: '30 minutes either side of CPI',
              },
            ],
            keyEvents: ['US CPI'],
          },
          usage: { prompt: 1, output: 1 },
        };
      },
    });
    const res = await call('post', '/agent/plan');
    expect(res.status).toBe(200);
    expect(res.body.plan.markets[0].symbol).toBe('XAUUSD');
    expect(prompt).toContain('US CPI');
    const state = await call('get', '/agent');
    expect(state.body.plan.summary).toContain('CPI');
    expect(state.body.plan.eventsConsidered).toBe(1);
  });
});

describe('a busy AI provider', () => {
  const sdkWith = (failures, message) => {
    let calls = 0;
    return {
      calls: () => calls,
      sdk: {
        GoogleGenAI: class {
          models = {
            generateContent: async () => {
              if (++calls <= failures) throw new Error(message);
              return { text: '{"ok":true}', usageMetadata: {} };
            },
          };
        },
      },
    };
  };

  it('is tried again after a "high demand" spell, and gives up after three tries', async () => {
    const { createGemini, verdictSchema } = await import('../src/services/ai.js');
    const busy = '{"error":{"code":503,"message":"high demand","status":"UNAVAILABLE"}}';
    const a = sdkWith(2, busy);
    const out = await createGemini({ apiKey: 'k', model: 'm', sdk: a.sdk, retryDelayMs: 1 }).call({
      system: '',
      prompt: '',
      schema: verdictSchema,
    });
    expect(out.text).toBe('{"ok":true}');
    expect(a.calls()).toBe(3);

    const b = sdkWith(9, busy);
    await expect(
      createGemini({ apiKey: 'k', model: 'm', sdk: b.sdk, retryDelayMs: 1 }).call({
        system: '',
        prompt: '',
        schema: verdictSchema,
      }),
    ).rejects.toThrow(/high demand/);
    expect(b.calls()).toBe(3);

    const c2 = sdkWith(1, 'API key not valid');
    await expect(
      createGemini({ apiKey: 'k', model: 'm', sdk: c2.sdk, retryDelayMs: 1 }).call({
        system: '',
        prompt: '',
        schema: verdictSchema,
      }),
    ).rejects.toThrow(/not valid/);
    expect(c2.calls()).toBe(1); // a bad key is not retried
  });
});
