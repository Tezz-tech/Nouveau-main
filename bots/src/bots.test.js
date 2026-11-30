import { describe, it, expect } from 'vitest';
import { runOnce } from './engine.js';
import { lotSize, metaApiExecutor, paperExecutor } from './executors.js';
import { createGateway } from './gateway.js';
import { defaultStrategy } from '@nouveau/shared/strategy';

const H = 3_600_000;
const bars = (n, end) =>
  Array.from({ length: n }, (_, i) => {
    const p = 2000 + i * 0.6 + Math.sin(i / 3) * 2;
    return { t: end - (n - i) * H, open: p, high: p + 1.5, low: p - 1.5, close: p + 0.4 };
  });

/** A fake platform: records what the bot sends and answers from the script. */
function fakeGw({ cfg, barList, claim }) {
  const sent = [];
  return {
    sent,
    get: async (p) => (p.startsWith('/config') ? cfg : { bars: barList }),
    post: async (p, b) => {
      sent.push([p, b]);
      if (p === '/signals/claim') return claim;
      if (p === '/predictions') return { id: 'p1' };
      return { ok: true };
    },
  };
}
const trendDef = (over = {}) =>
  defaultStrategy({
    directions: 'long',
    sessions: [],
    long: { conditions: [{ type: 'ema_trend', fast: 20, slow: 50, dir: 'bull' }] },
    short: undefined,
    ...over,
  });
const NOW = Math.floor(Date.now() / H) * H + 60_000;
const baseCfg = (def, over = {}) => ({
  mode: 'paper',
  control: { enabled: true, mode: 'normal' },
  strategy: { id: 's', revision: 1, def },
  ...over,
});
const allowed = {
  id: 'c1234567890',
  allowed: true,
  riskPct: 0.25,
  confidence: 70,
  rationale: 'Looks fine.',
};

describe('engine pass', () => {
  it('does nothing without approved rules, when halted, or in close-only mode', async () => {
    const barList = bars(400, NOW - 60_000);
    for (const cfg of [
      { ...baseCfg(trendDef()), strategy: null },
      baseCfg(trendDef(), { control: { enabled: false, mode: 'halt' } }),
      baseCfg(trendDef(), { control: { enabled: true, mode: 'close_only' } }),
    ]) {
      const gw = fakeGw({ cfg, barList, claim: allowed });
      const out = await runOnce({ gw, executor: paperExecutor(), now: NOW });
      expect(['idle', 'halted', 'close_only']).toContain(out.status);
      expect(gw.sent).toEqual([]);
    }
  });

  it('claims the signal, publishes the prediction and places no order in paper mode', async () => {
    const gw = fakeGw({
      cfg: baseCfg(trendDef()),
      barList: bars(400, NOW - 60_000),
      claim: allowed,
    });
    const out = await runOnce({ gw, executor: paperExecutor(), now: NOW });
    expect(out.status).toBe('published');
    expect(gw.sent.map((s) => s[0])).toEqual([
      '/signals/claim',
      '/predictions',
      '/signals/c1234567890/finish',
    ]);
    expect(gw.sent[0][1].signal.direction).toBe('buy');
    expect(gw.sent[1][1].takeProfits.length).toBeGreaterThan(0);
  });

  it('stops when the platform says no, and never publishes', async () => {
    const claim = { id: 'x', allowed: false, action: 'skipped_ai', note: 'no' };
    const gw = fakeGw({ cfg: baseCfg(trendDef()), barList: bars(400, NOW - 60_000), claim });
    expect((await runOnce({ gw, executor: paperExecutor(), now: NOW })).status).toBe('skipped');
    expect(gw.sent.map((s) => s[0])).toEqual(['/signals/claim']);
  });

  it('ignores a stale bar, and a bar that is still open', async () => {
    const barList = bars(400, NOW - 60_000);
    const cfg = baseCfg(trendDef());
    const gw = fakeGw({ cfg, barList, claim: allowed });
    expect((await runOnce({ gw, executor: paperExecutor(), now: NOW + 40 * 60_000 })).status).toBe(
      'stale',
    );
    expect((await runOnce({ gw, executor: paperExecutor(), now: NOW - 90 * 60_000 })).status).toBe(
      'waiting',
    );
    expect(gw.sent).toEqual([]);
  });

  it('respects its own max-open and daily-loss limits after the platform allows the trade', async () => {
    const cfg = baseCfg(trendDef(), { mode: 'demo' });
    for (const acct of [{ openPositions: 5 }, { openPositions: 0, dayLossPct: 9 }]) {
      const gw = fakeGw({ cfg, barList: bars(400, NOW - 60_000), claim: allowed });
      const executor = {
        kind: 'metaapi',
        account: async () => acct,
        open: async () => {
          throw new Error('must not trade');
        },
      };
      const out = await runOnce({ gw, executor, now: NOW });
      expect(out).toMatchObject({ status: 'skipped', action: 'skipped_risk' });
      expect(gw.sent.map((s) => s[0])).not.toContain('/predictions');
    }
  });

  it('places an order in demo mode with the risk the platform allowed, and reports a refusal', async () => {
    const cfg = baseCfg(trendDef(), { mode: 'demo' });
    const calls = [];
    const executor = {
      kind: 'metaapi',
      account: async () => ({ openPositions: 0, dayLossPct: 0 }),
      open: async (o) => {
        calls.push(o);
        return { ok: true, lots: 0.3, orders: 3, ids: ['1'] };
      },
    };
    const gw = fakeGw({ cfg, barList: bars(400, NOW - 60_000), claim: allowed });
    expect((await runOnce({ gw, executor, now: NOW })).status).toBe('ordered');
    expect(calls[0].riskPct).toBe(0.25);

    const bad = { ...executor, open: async () => ({ ok: false, reason: 'Broker refused' }) };
    const gw2 = fakeGw({ cfg, barList: bars(400, NOW - 60_000), claim: allowed });
    expect((await runOnce({ gw: gw2, executor: bad, now: NOW })).status).toBe('order_failed');
    expect(gw2.sent.map((s) => s[0])).toContain('/events');
  });

  it('an executor of "paper" never orders even when the platform says demo', async () => {
    const gw = fakeGw({
      cfg: baseCfg(trendDef(), { mode: 'live' }),
      barList: bars(400, NOW - 60_000),
      claim: allowed,
    });
    expect((await runOnce({ gw, executor: paperExecutor(), now: NOW })).status).toBe('published');
  });
});

describe('lot size', () => {
  const spec = { contractSize: 100, volumeStep: 0.01, minVolume: 0.01, maxVolume: 50 };
  it('risks the stated percentage and rounds down', () => {
    // 10,000 * 0.5% = 50 USD; stop 5.00 * 100 oz = 500 per lot -> 0.10 lots
    expect(lotSize({ equity: 10_000, riskPct: 0.5, riskDistance: 5, spec })).toBe(0.1);
    expect(lotSize({ equity: 10_000, riskPct: 0.5, riskDistance: 7, spec })).toBe(0.07);
  });
  it('returns 0 when even the smallest lot would risk too much', () => {
    expect(lotSize({ equity: 200, riskPct: 0.5, riskDistance: 5, spec })).toBe(0);
  });
});

describe('MetaApi executor', () => {
  const sdk = (calls, { currency = 'USD', code = 10009 } = {}) => ({
    default: class {
      metatraderAccountApi = {
        getAccount: async () => ({
          getRPCConnection: () => ({
            connect: async () => {},
            waitSynchronized: async () => {},
            getAccountInformation: async () => ({ currency, equity: 10_000, balance: 10_000 }),
            getPositions: async () => [],
            getSymbolSpecification: async () => ({
              contractSize: 100,
              volumeStep: 0.01,
              minVolume: 0.01,
              maxVolume: 50,
            }),
            createMarketBuyOrder: async (...a) => {
              calls.push(['buy', ...a]);
              return { numericCode: code, orderId: String(calls.length) };
            },
            createMarketSellOrder: async (...a) => {
              calls.push(['sell', ...a]);
              return { numericCode: code };
            },
          }),
        }),
      };
    },
  });
  const signal = {
    direction: 'buy',
    stopLoss: 1995,
    takeProfits: [2005, 2010, 2015],
    riskDistance: 5,
  };

  it('splits the lots across the targets, each with the stop loss attached', async () => {
    const calls = [];
    const ex = metaApiExecutor({ token: 't', accountId: 'a', sdk: sdk(calls) });
    const out = await ex.open({ symbol: 'XAUUSD', signal, riskPct: 0.5, comment: 'nv-1' });
    expect(out).toMatchObject({ ok: true, orders: 3 });
    expect(calls).toHaveLength(3);
    expect(calls[0].slice(0, 5)).toEqual(['buy', 'XAUUSD', 0.03, 1995, 2005]);
  });
  it('refuses a non-USD account and a broker rejection', async () => {
    const eur = metaApiExecutor({ token: 't', accountId: 'a', sdk: sdk([], { currency: 'EUR' }) });
    expect((await eur.open({ symbol: 'XAUUSD', signal, riskPct: 0.5, comment: 'c' })).ok).toBe(
      false,
    );
    const rej = metaApiExecutor({ token: 't', accountId: 'a', sdk: sdk([], { code: 10006 }) });
    expect((await rej.open({ symbol: 'XAUUSD', signal, riskPct: 0.5, comment: 'c' })).ok).toBe(
      false,
    );
  });
});

describe('gateway client', () => {
  it('signs the path without the query string', async () => {
    let seen;
    const gw = createGateway({
      api: 'http://x',
      botId: 'b',
      apiKey: 'k',
      secret: 's',
      fetchImpl: async (url, init) => {
        seen = { url, init };
        return { ok: true, json: async () => ({}) };
      },
    });
    await gw.get('/bars?symbol=XAUUSD');
    expect(seen.url).toBe('http://x/api/bot/v1/bars?symbol=XAUUSD');
    expect(seen.init.headers['x-signature']).toMatch(/^[a-f0-9]{64}$/);
  });
});
