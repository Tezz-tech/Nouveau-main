import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';
import { useTradingEnv, createWorld } from './helpers/trading.js';
import { Strategy } from '../src/models/Strategy.js';
import { updateSettings } from '../src/services/settings.js';

useTestDb();
useTradingEnv();

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);

describe('public showcase', () => {
  it('leaves out a strategy with no track record yet', async () => {
    await createWorld();
    const res = await request(app).get('/api/strategies/showcase');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ strategies: [], sample: false });
  });

  it('serves the real cached record and holds back trades newer than the delay', async () => {
    const { strategy } = await createWorld();
    await Strategy.updateOne(
      { _id: strategy._id },
      {
        'stats.totalReturnPct': 12,
        'stats.last12MonthsReturnPct': 12,
        'stats.maxDrawdownPct': 4,
        'stats.trades': 40,
        'stats.worstMonth': { year: 2026, month: 3, pct: -2 },
        'stats.equity': [
          { t: now() - 40 * DAY, v: 100 },
          { t: now() - 20 * DAY, v: 95 },
          { t: now(), v: 112 },
        ],
        'stats.recentTrades': [
          { symbol: 'XAUUSD', side: 'buy', closedAt: now() - 2 * DAY, pnlPct: 1.2, holdMin: 30 },
          { symbol: 'XAUUSD', side: 'sell', closedAt: now() - 3600, pnlPct: -0.8, holdMin: 20 },
        ],
      },
    );
    await updateSettings(null, { publicTradesDelayHours: 24 });
    const res = await request(app).get('/api/strategies/showcase');
    const [s] = res.body.strategies;
    expect(s.slug).toBe(strategy.slug);
    expect(res.body.sample).toBe(false);
    expect(s.equity).toHaveLength(3);
    expect(s.drawdown.at(1).v).toBeLessThan(0); // the dip is visible, not hidden
    expect(s.recentTrades).toHaveLength(1); // the trade from an hour ago is held back
    expect(s.recentTrades[0].pnlPct).toBe(1.2);
    // nothing internal leaks
    expect(JSON.stringify(s)).not.toMatch(/masterAccount|copyFactory|botId/i);

    await updateSettings(null, { publicTradesDelayHours: 0 });
    expect(
      (await request(app).get('/api/strategies/showcase')).body.strategies[0].recentTrades,
    ).toHaveLength(2);
  });

  it('shows the recommended broker and the naira rate to everyone, or no broker when unset', async () => {
    expect((await request(app).get('/api/public')).body.recommendedBroker).toBeNull();
    await updateSettings(null, {
      recommendedBrokerName: 'Example Broker',
      recommendedBrokerUrl: 'https://broker.example/open',
    });
    const pub = (await request(app).get('/api/public')).body;
    expect(pub.recommendedBroker).toEqual({
      name: 'Example Broker',
      url: 'https://broker.example/open',
    });
    expect(typeof pub.usdNgnRate).toBe('number');
  });
});

describe('admin bots page: master account', () => {
  it('shows the master account balance and floating result read from the broker', async () => {
    const { adminSession, bearer } = await import('./helpers/trading.js');
    const { botClient } = await import('./helpers/phase7.js');
    const { strategy } = await createWorld();
    const admin = await adminSession();
    await botClient(admin, { strategyId: String(strategy._id) });
    const res = await request(app).get('/api/admin/bots').set(bearer(admin.token));
    expect(res.status).toBe(200);
    const m = res.body.bots[0].master;
    expect(m).toMatchObject({ currency: expect.any(String) });
    expect(typeof m.balance).toBe('number');
    expect(typeof m.floating).toBe('number');
  });
});
