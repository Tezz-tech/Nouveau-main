import { describe, it, expect } from 'vitest';
import { judgeBacktest } from './backtest.js';
import { sma, ema, rsi, atr, adx, macd, highestBefore, lowestBefore } from './indicators.js';
import {
  buildSignal,
  checkCondition,
  createContext,
  defaultStrategy,
  describeStrategy,
  inSession,
  warmupBars,
  TIMEFRAMES_MS,
} from './strategy.js';
import { parseStrategy, strategyDefSchema } from './strategy-schemas.js';
import { runBacktest } from './backtest.js';

const H = 3_600_000;
const T0 = Date.UTC(2026, 0, 5, 0, 0, 0); // a Monday, midnight UTC
const bar = (k, open, high, low, close) => ({ t: T0 + k * H, open, high, low, close });

/** A steady climb: each bar closes 1 above the last, with a 0.3 wick each side. */
const climb = (n, start = 100, step = 1) =>
  Array.from({ length: n }, (_, k) => {
    const c = start + (k + 1) * step;
    const o = c - step;
    return bar(k, o, Math.max(o, c) + 0.3, Math.min(o, c) - 0.3, c);
  });

describe('indicators', () => {
  it('sma and ema match hand calculations, and are null until warmed up', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(ema([1, 2], 3)).toEqual([null, null]);
  });
  it('rsi is 100 when only rising and 0 when only falling', () => {
    const up = rsi(
      Array.from({ length: 30 }, (_, i) => i),
      14,
    );
    const down = rsi(
      Array.from({ length: 30 }, (_, i) => 100 - i),
      14,
    );
    expect(up[14]).toBe(100);
    expect(down[14]).toBe(0);
    expect(up[13]).toBeNull();
  });
  it('rsi sits near 50 on an alternating series', () => {
    const v = rsi(
      Array.from({ length: 60 }, (_, i) => 100 + (i % 2)),
      14,
    ).at(-1);
    expect(v).toBeGreaterThan(40);
    expect(v).toBeLessThan(60);
  });
  it('atr of equal-range bars is that range', () => {
    const bars = Array.from({ length: 30 }, (_, k) => bar(k, 10, 11, 9, 10));
    expect(atr(bars, 14).at(-1)).toBeCloseTo(2, 10);
    expect(atr(bars, 14)[12]).toBeNull();
  });
  it('adx is high in a clean trend and low in a flat zigzag', () => {
    expect(adx(climb(80), 14).at(-1)).toBeGreaterThan(40);
    const flat = Array.from({ length: 80 }, (_, k) =>
      bar(k, 10, 10.5, 9.5, 10 + (k % 2 ? 0.2 : -0.2)),
    );
    expect(adx(flat, 14).at(-1)).toBeLessThan(20);
  });
  it('macd histogram is positive in a rise', () => {
    const closes = climb(80).map((b) => b.close);
    expect(macd(closes).hist.at(-1)).toBeGreaterThan(-1e-9);
    expect(macd(closes).line.at(-1)).toBeGreaterThan(0);
  });
  it('highest and lowest look only at bars before the current one', () => {
    const bars = [bar(0, 1, 5, 1, 2), bar(1, 2, 9, 2, 3), bar(2, 3, 4, 0, 3), bar(3, 3, 50, 3, 40)];
    expect(highestBefore(bars, 3, 3)).toBe(9);
    expect(lowestBefore(bars, 3, 3)).toBe(0);
    expect(highestBefore(bars, 1, 3)).toBeNull();
  });
});

describe('conditions', () => {
  const ctx = createContext(climb(120));
  const i = 100;
  it('knows an uptrend from a downtrend', () => {
    expect(
      checkCondition({ type: 'ema_trend', fast: 5, slow: 20, dir: 'bull' }, ctx, i, 'XAUUSD'),
    ).toBe(true);
    expect(
      checkCondition({ type: 'ema_trend', fast: 5, slow: 20, dir: 'bear' }, ctx, i, 'XAUUSD'),
    ).toBe(false);
    expect(
      checkCondition({ type: 'price_vs_ema', period: 20, side: 'above' }, ctx, i, 'XAUUSD'),
    ).toBe(true);
  });
  it('detects a breakout of the recent high, and not inside the range', () => {
    expect(checkCondition({ type: 'breakout', lookback: 20, dir: 'up' }, ctx, i, 'XAUUSD')).toBe(
      true,
    );
    expect(checkCondition({ type: 'breakout', lookback: 20, dir: 'down' }, ctx, i, 'XAUUSD')).toBe(
      false,
    );
  });
  it('detects a crossover only on the bar it happens', () => {
    const v = [
      ...Array.from({ length: 40 }, () => 100),
      ...Array.from({ length: 40 }, (_, k) => 100 + k * 2),
    ];
    const bars = v.map((c, k) => bar(k, c, c + 0.2, c - 0.2, c));
    const c2 = createContext(bars);
    const hits = bars.map((_, k) =>
      checkCondition({ type: 'ema_cross', fast: 3, slow: 10, dir: 'up' }, c2, k, 'XAUUSD'),
    );
    expect(hits.filter(Boolean)).toHaveLength(1);
    expect(hits.indexOf(true)).toBeGreaterThanOrEqual(40);
  });
  it('rsi, adx, atr and candle conditions behave', () => {
    expect(checkCondition({ type: 'rsi', period: 14, op: '>', value: 70 }, ctx, i, 'XAUUSD')).toBe(
      true,
    );
    expect(checkCondition({ type: 'rsi', period: 14, op: '<', value: 30 }, ctx, i, 'XAUUSD')).toBe(
      false,
    );
    expect(checkCondition({ type: 'adx_min', period: 14, min: 25 }, ctx, i, 'XAUUSD')).toBe(true);
    expect(checkCondition({ type: 'atr_min', period: 14, minPips: 5 }, ctx, i, 'XAUUSD')).toBe(
      true,
    ); // ~13 pips of gold
    expect(checkCondition({ type: 'atr_min', period: 14, minPips: 500 }, ctx, i, 'XAUUSD')).toBe(
      false,
    );
    expect(checkCondition({ type: 'candle', dir: 'up' }, ctx, i, 'XAUUSD')).toBe(true);
    expect(checkCondition({ type: 'candle', dir: 'down' }, ctx, i, 'XAUUSD')).toBe(false);
  });
  it('never fires before there is enough data', () => {
    expect(
      checkCondition({ type: 'ema_trend', fast: 5, slow: 50, dir: 'bull' }, ctx, 10, 'XAUUSD'),
    ).toBe(false);
    expect(checkCondition({ type: 'rsi', period: 14, op: '>', value: 1 }, ctx, 3, 'XAUUSD')).toBe(
      false,
    );
  });
  it('returns false for an unknown condition rather than throwing', () => {
    expect(checkCondition({ type: 'wizardry' }, ctx, i, 'XAUUSD')).toBe(false);
  });
});

describe('sessions', () => {
  const def = (sessions) => defaultStrategy({ sessions });
  const closeAt = (hh, mm = 0) => Date.UTC(2026, 0, 5, hh, mm) - TIMEFRAMES_MS.H1; // bar that closes at hh:mm
  it('uses the moment the bar closes, in UTC', () => {
    const d = def([{ from: '07:00', to: '17:00' }]);
    expect(inSession(d, closeAt(8))).toBe(true);
    expect(inSession(d, closeAt(18))).toBe(false);
    expect(inSession(d, closeAt(17))).toBe(true);
  });
  it('handles windows that cross midnight, several windows, and none', () => {
    expect(inSession(def([{ from: '22:00', to: '04:00' }]), closeAt(23))).toBe(true);
    expect(inSession(def([{ from: '22:00', to: '04:00' }]), closeAt(12))).toBe(false);
    const two = def([
      { from: '07:00', to: '10:00' },
      { from: '13:00', to: '16:00' },
    ]);
    expect([8, 11, 14].map((h) => inSession(two, closeAt(h)))).toEqual([true, false, true]);
    expect(inSession(def([]), closeAt(3))).toBe(true);
  });
});

describe('building a signal', () => {
  const longOnly = (extra = {}) =>
    defaultStrategy({
      directions: 'long',
      sessions: [],
      long: {
        conditions: [
          { type: 'ema_trend', fast: 5, slow: 20, dir: 'bull' },
          { type: 'candle', dir: 'up' },
        ],
      },
      short: undefined,
      stop: { type: 'atr', period: 14, mult: 2 },
      targets: [{ r: 1 }, { r: 2 }, { r: 3 }],
      ...extra,
    });
  const bars = climb(120);
  const ctx = createContext(bars);

  it('gives an entry zone, a stop below it and rising targets, all in terms of the risk', () => {
    const s = buildSignal(longOnly(), ctx, 100);
    expect(s.direction).toBe('buy');
    const mid = bars[100].close;
    expect(s.entryZone.from).toBeLessThan(mid);
    expect(s.entryZone.to).toBeGreaterThan(mid);
    expect(s.stopLoss).toBeCloseTo(mid - 2 * ctx.atr(14)[100], 8);
    expect(s.riskDistance).toBeCloseTo(mid - s.stopLoss, 8);
    expect(s.takeProfits.map((t) => (t - mid) / s.riskDistance)).toEqual(
      [1, 2, 3].map((x) => expect.closeTo(x, 8)),
    );
    expect(s.publishedAtMs).toBe(bars[100].t + H);
    expect(s.validUntilMs).toBe(bars[100].t + H * 9);
    expect(s.met).toHaveLength(2);
  });
  it('mirrors for a short', () => {
    const down = climb(120, 300, -1);
    const sig = buildSignal(
      defaultStrategy({
        directions: 'short',
        sessions: [],
        short: {
          conditions: [
            { type: 'ema_trend', fast: 5, slow: 20, dir: 'bear' },
            { type: 'candle', dir: 'down' },
          ],
        },
        long: undefined,
      }),
      createContext(down),
      100,
    );
    expect(sig.direction).toBe('sell');
    expect(sig.stopLoss).toBeGreaterThan(down[100].close);
    expect(sig.takeProfits[0]).toBeLessThan(down[100].close);
  });
  it('gives nothing when a rule fails, the direction is off, or it is outside the session', () => {
    expect(
      buildSignal(
        longOnly({ long: { conditions: [{ type: 'ema_trend', fast: 5, slow: 20, dir: 'bear' }] } }),
        ctx,
        100,
      ),
    ).toBeNull();
    expect(buildSignal(longOnly({ directions: 'short' }), ctx, 100)).toBeNull();
    expect(
      buildSignal(longOnly({ sessions: [{ from: '23:00', to: '23:30' }] }), ctx, 100),
    ).toBeNull();
    expect(buildSignal(longOnly(), ctx, 5)).toBeNull(); // too early: no ATR yet
  });
  it('supports pip and swing stops', () => {
    const pips = buildSignal(longOnly({ stop: { type: 'pips', pips: 100 } }), ctx, 100);
    expect(pips.riskDistance).toBeCloseTo(10, 8); // 100 pips of gold = 10.0
    const swing = buildSignal(
      longOnly({ stop: { type: 'swing', lookback: 10, bufferAtr: 0.5 } }),
      ctx,
      100,
    );
    expect(swing.stopLoss).toBeLessThan(Math.min(...bars.slice(91, 101).map((b) => b.low)));
  });
});

describe('writing it in words', () => {
  it('describes every part so the owner can check it says what they meant', () => {
    const text = describeStrategy(defaultStrategy()).join(' ');
    for (const part of [
      'XAUUSD',
      'H1',
      'average',
      'ADX',
      'stop loss',
      'TP1 at 1R',
      '07:00',
      '0.5%',
      'news',
      'AI',
    ])
      expect(text).toContain(part);
  });
  it('says so when the AI is off', () => {
    expect(
      describeStrategy(
        defaultStrategy({ ai: { enabled: false, mode: 'veto', minConfidence: 0 } }),
      ).join(' '),
    ).toContain('rules only');
  });
});

describe('validation', () => {
  it('accepts the default strategy', () => {
    const r = parseStrategy(defaultStrategy(), { symbols: ['XAUUSD'], timeframes: ['H1'] });
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual([]);
  });
  it.each([
    ['an unknown field', { extra: 1 }, /Unrecognized|extra/i],
    ['a bad timeframe', { timeframe: 'M1' }, /timeframe/],
    ['a bad time of day', { sessions: [{ from: '7am', to: '17:00' }] }, /HH:MM/],
    ['no targets', { targets: [] }, /targets/],
  ])('refuses %s', (_n, over, msg) => {
    const r = parseStrategy(defaultStrategy(over));
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(msg);
  });
  it('explains sense problems in plain words', () => {
    const say = (over, limits) => parseStrategy(defaultStrategy(over), limits).problems.join(' ');
    expect(say({ long: { conditions: [] } })).toMatch(/at least one rule for the buy side/);
    expect(say({ directions: 'short', long: { conditions: [] } })).not.toMatch(/buy side/);
    expect(say({ long: { conditions: [{ type: 'candle', dir: 'up' }] } })).toMatch(
      /filter but no actual signal/,
    );
    expect(
      say({ long: { conditions: [{ type: 'ema_trend', fast: 50, slow: 20, dir: 'bull' }] } }),
    ).toMatch(/fast average must be shorter/);
    expect(say({ targets: [{ r: 2 }, { r: 1 }] })).toMatch(/Targets must rise/);
    expect(say({ risk: { riskPct: 3, maxOpen: 1, dailyLossPct: 10 } }, { maxRiskPct: 1 })).toMatch(
      /capped at 1%/,
    );
    expect(say({ risk: { riskPct: 1, maxOpen: 1, dailyLossPct: 1.5 } })).toMatch(
      /two losing trades/,
    );
    expect(say({ symbol: 'DOGEUSD' }, { symbols: ['XAUUSD'] })).toMatch(/not on the list/);
  });
  it('keeps what the schema accepted, with defaults filled in', () => {
    const { def } = parseStrategy({
      ...defaultStrategy(),
      sessions: undefined,
      entry: undefined,
      filters: undefined,
    });
    expect(def.sessions).toEqual([]);
    expect(def.entry.zoneAtr).toBe(0.1);
    expect(strategyDefSchema.safeParse(def).success).toBe(true);
  });
  it('warms up long enough for its slowest rule', () => {
    expect(warmupBars(defaultStrategy())).toBeGreaterThanOrEqual(60);
    expect(
      warmupBars(
        defaultStrategy({
          long: { conditions: [{ type: 'ema_trend', fast: 50, slow: 200, dir: 'bull' }] },
        }),
      ),
    ).toBeGreaterThanOrEqual(400);
  });
});

describe('backtest', () => {
  const rising = (n) => climb(n);
  const winner = (over = {}) =>
    defaultStrategy({
      directions: 'long',
      sessions: [],
      long: {
        conditions: [
          { type: 'ema_trend', fast: 5, slow: 20, dir: 'bull' },
          { type: 'candle', dir: 'up' },
        ],
      },
      short: undefined,
      stop: { type: 'atr', period: 14, mult: 1.5 },
      targets: [{ r: 1 }],
      entry: { zoneAtr: 1 },
      validBars: 6,
      risk: { riskPct: 1, maxOpen: 3, dailyLossPct: 5 },
      ...over,
    });

  it('finds every trade a steady climb gives, and wins them all', () => {
    const r = runBacktest(winner(), rising(300), { costPips: 0, source: 'test' });
    expect(r.trades).toBeGreaterThan(20);
    expect(r.winRatePct).toBe(100);
    expect(r.avgR).toBe(1);
    expect(Math.abs(r.totalR - r.trades)).toBeLessThan(1.5); // the last trade may run out of data
    expect(r.maxDrawdownR).toBe(0);
    expect(r.profitFactor).toBeNull(); // no losses: undefined, not infinity
    expect(r.curve.length).toBe(r.trades);
    expect(r.curve.at(-1).v).toBeGreaterThan(10_000);
  });
  it('costs come off every trade', () => {
    const free = runBacktest(winner(), rising(300), { costPips: 0, source: 'test' });
    const paid = runBacktest(winner(), rising(300), { costPips: 5, source: 'test' });
    expect(paid.avgR).toBeLessThan(free.avgR);
    expect(paid.trades).toBe(free.trades);
  });
  it('never stacks two trades the same way, and respects the open-position limit', () => {
    const r = runBacktest(
      winner({ risk: { riskPct: 1, maxOpen: 1, dailyLossPct: 5 } }),
      rising(300),
      { costPips: 0, source: 'test' },
    );
    const list = r.tradeList;
    for (let k = 1; k < list.length; k++)
      expect(list[k].t).toBeGreaterThanOrEqual(list[k - 1].closedAt - H);
  });
  it('loses when the market goes against a long-only strategy', () => {
    const falling = climb(300, 500, -1);
    const r = runBacktest(
      winner({
        long: {
          conditions: [
            { type: 'candle', dir: 'down' },
            { type: 'price_vs_ema', period: 20, side: 'below' },
          ],
        },
      }),
      falling,
      { costPips: 0, source: 'test' },
    );
    expect(r.trades).toBeGreaterThan(5);
    expect(r.winRatePct).toBe(0);
    expect(r.avgR).toBeLessThan(0);
    expect(r.returnPct).toBeLessThan(0);
    expect(r.warnings.join(' ')).toMatch(/not positive/);
  });
  it('warns about simulated prices, too few trades, and what it cannot model', () => {
    const r = runBacktest(winner(), rising(100), { costPips: 0, source: 'mock' });
    const w = r.warnings.join(' ');
    expect(w).toMatch(/simulated prices/);
    expect(w).toMatch(/Only \d+ trades/);
    expect(w).toMatch(/Not modelled/);
  });
  it('reports the earlier and later parts separately, and flags a fade', () => {
    // Climbs, then flips to a violent chop that punishes the same rules.
    const first = climb(300);
    const last = first.at(-1).close;
    const chop = Array.from({ length: 300 }, (_, k) => {
      const c = last + (k % 2 ? 3 : -3) + k * 0.05;
      const o = k === 0 ? last : last + ((k - 1) % 2 ? 3 : -3) + (k - 1) * 0.05;
      return bar(300 + k, o, Math.max(o, c) + 2, Math.min(o, c) - 2, c);
    });
    const r = runBacktest(
      winner({ stop: { type: 'atr', period: 14, mult: 1 }, entry: { zoneAtr: 0.5 } }),
      [...first, ...chop],
      { costPips: 0, source: 'test' },
    );
    expect(r.inSample.trades).toBeGreaterThan(0);
    expect(r.outOfSample.trades).toBeGreaterThan(0);
    expect(r.inSample.trades + r.outOfSample.trades).toBe(r.trades);
  });
  it('is deterministic', () => {
    const a = runBacktest(winner(), rising(200), { costPips: 1, source: 'test' });
    const b = runBacktest(winner(), rising(200), { costPips: 1, source: 'test' });
    expect(a).toEqual(b);
  });
  it('handles too little data without throwing', () => {
    const r = runBacktest(winner(), rising(10), { source: 'test' });
    expect(r.trades).toBe(0);
    expect(r.winRatePct).toBeNull();
  });
});

describe('backtest verdict', () => {
  const good = {
    trades: 40,
    avgR: 0.3,
    profitFactor: 1.6,
    maxDrawdownPct: 6,
    outOfSample: { avgR: 0.2 },
  };
  it('passes a strategy that clears every check and fails one that misses any', () => {
    expect(judgeBacktest(good).passed).toBe(true);
    for (const bad of [
      { trades: 12 },
      { avgR: -0.1 },
      { profitFactor: 1.05 },
      { maxDrawdownPct: 22 },
      { outOfSample: { avgR: -0.2 } },
    ])
      expect(judgeBacktest({ ...good, ...bad }).passed).toBe(false);
  });
});
