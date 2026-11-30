import { describe, it, expect } from 'vitest';
import {
  predictionInputSchema,
  checkPrediction,
  advancePrediction,
  resultAt,
  summarise,
  pipSize,
  strictestMode,
} from './predictions.js';

const MIN = 60_000;
const T0 = Date.UTC(2026, 2, 10, 9, 0, 0);
const at = (n) => T0 + n * MIN;

const buy = {
  symbol: 'XAUUSD',
  timeframe: 'H1',
  direction: 'buy',
  entryZone: { from: 2000, to: 2002 },
  stopLoss: 1990, // mid 2001, risk 11
  takeProfits: [2012, 2023, 2034],
  confidence: 70,
  rationale: 'Pullback into support with momentum turning up.',
  validUntil: new Date(at(600)),
};
const sell = {
  ...buy,
  direction: 'sell',
  entryZone: { from: 2000, to: 2002 },
  stopLoss: 2012, // mid 2001, risk 11
  takeProfits: [1990, 1979, 1968],
};
const state = (p, extra = {}) => ({
  ...p,
  status: 'pending',
  publishedAt: new Date(T0),
  ...extra,
});
const c = (n, low, high, close = (low + high) / 2) => ({ t: at(n), open: close, high, low, close });
const NOW = new Date(at(30));

describe('input checks', () => {
  const now = new Date(T0);
  const ok = (p, ctx) => checkPrediction(predictionInputSchema.parse(p), { now, ...ctx });
  it('accepts a sensible buy and sell', () => {
    expect(ok(buy)).toEqual([]);
    expect(ok(sell)).toEqual([]);
  });
  it('puts the stop loss on the correct side', () => {
    expect(ok({ ...buy, stopLoss: 2005 })[0]).toMatch(/below the entry/);
    expect(ok({ ...sell, stopLoss: 1995 })[0]).toMatch(/above the entry/);
  });
  it('puts take profits on the correct side, in order', () => {
    expect(ok({ ...buy, takeProfits: [1999] }).join()).toMatch(/above the entry/);
    expect(ok({ ...buy, takeProfits: [2023, 2012] }).join()).toMatch(/rise from TP1/);
    expect(ok({ ...sell, takeProfits: [2005] }).join()).toMatch(/below the entry/);
  });
  it('limits the validity window', () => {
    expect(ok({ ...buy, validUntil: new Date(T0 + MIN) }).join()).toMatch(/at least 5 minutes/);
    expect(ok({ ...buy, validUntil: new Date(T0 + 30 * 86_400_000) }).join()).toMatch(/14 days/);
  });
  it('limits symbols and timeframes to the allowed ones', () => {
    expect(ok(buy, { symbols: ['EURUSD'] }).join()).toMatch(/not an allowed symbol/);
    expect(ok(buy, { timeframes: ['H4'] }).join()).toMatch(/not an allowed timeframe/);
  });
  it('rejects a stop loss absurdly far away', () => {
    expect(ok({ ...buy, stopLoss: 1500 }).join()).toMatch(/20%/);
  });
  it('rejects bad shapes, unknown fields and a confidence that is not a whole number', () => {
    expect(predictionInputSchema.safeParse({ ...buy, confidence: 101 }).success).toBe(false);
    expect(predictionInputSchema.safeParse({ ...buy, confidence: 70.5 }).success).toBe(false);
    expect(predictionInputSchema.safeParse({ ...buy, status: 'tp1_hit' }).success).toBe(false);
    expect(predictionInputSchema.safeParse({ ...buy, takeProfits: [] }).success).toBe(false);
    expect(predictionInputSchema.safeParse({ ...buy, rationale: 'short' }).success).toBe(false);
  });
});

describe('grading', () => {
  it('stays pending until price enters the entry zone', () => {
    const r = advancePrediction(state(buy), [c(1, 2010, 2015), c(2, 2005, 2009)], NOW);
    expect(r.status).toBe('pending');
    expect(r.resolved).toBe(false);
  });
  it('triggers when a candle overlaps the entry zone', () => {
    const r = advancePrediction(state(buy), [c(1, 2010, 2015), c(2, 2001, 2004)], NOW);
    expect(r.status).toBe('triggered');
    expect(r.triggeredAt).toEqual(new Date(at(2)));
  });
  it('walks through take profits and resolves at the last one', () => {
    const p = state(buy);
    const a = advancePrediction(p, [c(1, 2001, 2004), c(2, 2005, 2013)], NOW);
    expect(a.status).toBe('tp1_hit');
    expect(a.resolved).toBe(false);
    const b = advancePrediction({ ...p, ...a }, [c(3, 2010, 2024)], NOW);
    expect(b.status).toBe('tp2_hit');
    const done = advancePrediction({ ...p, ...b }, [c(4, 2020, 2040)], NOW);
    expect(done.status).toBe('tp3_hit');
    expect(done.resolved).toBe(true);
    expect(done.outcome).toMatchObject({ hitLevel: 'tp3', resultR: 3 }); // 33 / 11
    expect(done.outcome.resultPips).toBe(330); // gold pip = 0.1
  });
  it('one candle can pass several take profits', () => {
    const r = advancePrediction(state(buy), [c(1, 2001, 2004), c(2, 2005, 2025)], NOW);
    expect(r.status).toBe('tp2_hit');
  });
  it('a stop loss is exactly -1R', () => {
    const r = advancePrediction(state(buy), [c(1, 2001, 2004), c(2, 1985, 2003)], NOW);
    expect(r.status).toBe('sl_hit');
    expect(r.outcome).toMatchObject({ hitLevel: 'sl', resultR: -1, resultPips: -110 });
  });
  it('when one candle reaches both the stop loss and a take profit, it is a stop loss', () => {
    const r = advancePrediction(state(buy), [c(1, 2001, 2004), c(2, 1985, 2030)], NOW);
    expect(r.status).toBe('sl_hit');
    expect(r.outcome.resultR).toBe(-1);
  });
  it('the triggering candle: a stop loss in it counts, a take profit in it does not', () => {
    const sl = advancePrediction(state(buy), [c(1, 1985, 2003)], NOW);
    expect(sl.status).toBe('sl_hit');
    const tp = advancePrediction(state(buy), [c(1, 2001, 2030)], NOW);
    expect(tp.status).toBe('triggered');
  });
  it('a stop loss after an earlier take profit is still a loss, never a partial win', () => {
    const p = state(buy);
    const a = advancePrediction(p, [c(1, 2001, 2004), c(2, 2005, 2013)], NOW);
    expect(a.status).toBe('tp1_hit');
    const b = advancePrediction({ ...p, ...a }, [c(3, 1985, 2010)], NOW);
    expect(b.status).toBe('sl_hit');
    expect(b.outcome.resultR).toBe(-1);
  });
  it('sells mirror buys', () => {
    const r = advancePrediction(state(sell), [c(1, 1998, 2001), c(2, 1989, 1995)], NOW);
    expect(r.status).toBe('tp1_hit');
    const loss = advancePrediction(state(sell), [c(1, 1998, 2001), c(2, 1999, 2013)], NOW);
    expect(loss.status).toBe('sl_hit');
  });
  it('ignores candles from before publication and after validity', () => {
    const early = { t: T0 - MIN, open: 2001, high: 2001, low: 1980, close: 2001 };
    expect(advancePrediction(state(buy), [early], NOW).status).toBe('pending');
    const late = c(700, 2001, 2004); // after validUntil (600)
    const r = advancePrediction(state(buy), [late], new Date(at(800)));
    expect(r.status).toBe('expired');
  });
  it('expires a prediction that never triggered, with zero result', () => {
    const r = advancePrediction(state(buy), [c(1, 2010, 2015)], new Date(at(601)));
    expect(r.status).toBe('expired');
    expect(r.resolved).toBe(true);
    expect(r.outcome).toMatchObject({ resultR: 0, resultPips: 0 });
  });
  it('keeps a take-profit result when validity runs out', () => {
    const r = advancePrediction(
      state(buy),
      [c(1, 2001, 2004), c(2, 2005, 2013)],
      new Date(at(601)),
    );
    expect(r.status).toBe('tp1_hit');
    expect(r.resolved).toBe(true);
    expect(r.outcome.resultR).toBe(1); // 11 / 11
  });
  it('marks a triggered but unresolved prediction at the last price when it expires', () => {
    const r = advancePrediction(
      state(buy),
      [c(1, 2001, 2004), c(2, 1998, 2000, 1998)],
      new Date(at(601)),
    );
    expect(r.status).toBe('expired');
    expect(r.outcome.resultR).toBeLessThan(0);
    expect(r.outcome.resultR).toBeGreaterThan(-1);
  });
  it('resumes without double counting candles it has already graded', () => {
    const p = state(buy);
    const candles = [c(1, 2001, 2004), c(2, 2005, 2013)];
    const first = advancePrediction(p, candles, NOW);
    const again = advancePrediction({ ...p, ...first }, candles, NOW);
    expect(again.status).toBe('tp1_hit');
    expect(again.lastEvaluatedAt).toEqual(first.lastEvaluatedAt);
  });
  it('does not mutate its input', () => {
    const p = state(buy);
    const before = JSON.stringify(p);
    advancePrediction(p, [c(1, 2001, 2004)], NOW);
    expect(JSON.stringify(p)).toBe(before);
  });
});

describe('results', () => {
  it('measures pips and R for each pair', () => {
    expect(pipSize('EURUSD')).toBe(0.0001);
    expect(pipSize('USDJPY')).toBe(0.01);
    expect(pipSize('XAUUSD')).toBe(0.1);
    const eur = {
      symbol: 'EURUSD',
      direction: 'sell',
      entryZone: { from: 1.1, to: 1.1 },
      stopLoss: 1.102,
    };
    expect(resultAt(eur, 1.098)).toEqual({ resultPips: 20, resultR: 1 });
  });
});

describe('track record', () => {
  const mk = (status, resultR, over = {}) => ({
    status,
    symbol: 'XAUUSD',
    timeframe: 'H1',
    publishedAt: '2026-03-01T00:00:00Z',
    outcome: { resolvedAt: '2026-03-02T00:00:00Z', resultR },
    ...over,
  });
  it('counts every outcome, including losses, expiries and invalidations', () => {
    const s = summarise([
      mk('tp2_hit', 2),
      mk('tp1_hit', 1),
      mk('sl_hit', -1),
      mk('expired', 0),
      mk('invalidated', undefined),
      mk('pending', undefined),
    ]);
    expect(s).toMatchObject({
      published: 6,
      graded: 3,
      wins: 2,
      losses: 1,
      expired: 1,
      invalidated: 1,
      open: 1,
      winRatePct: 66.7,
      avgR: 0.67,
      totalR: 2,
    });
  });
  it('is null, not zero, with nothing graded', () => {
    expect(summarise([mk('expired', 0)])).toMatchObject({ winRatePct: null, avgR: null });
  });
  it('finds streaks in order of resolution', () => {
    const day = (n) => ({ outcome: { resolvedAt: `2026-03-0${n}T00:00:00Z`, resultR: 1 } });
    const list = [
      mk('tp1_hit', 1, day(1)),
      mk('tp1_hit', 1, day(2)),
      mk('tp1_hit', 1, day(3)),
      mk('sl_hit', -1, { outcome: { resolvedAt: '2026-03-04T00:00:00Z', resultR: -1 } }),
      mk('sl_hit', -1, { outcome: { resolvedAt: '2026-03-05T00:00:00Z', resultR: -1 } }),
    ];
    expect(summarise(list)).toMatchObject({ bestWinStreak: 3, worstLossStreak: 2 });
  });
  it('breaks results down by symbol, timeframe and month', () => {
    const s = summarise([
      mk('tp1_hit', 1),
      mk('sl_hit', -1, { symbol: 'EURUSD', timeframe: 'H4' }),
    ]);
    expect(s.bySymbol.XAUUSD).toMatchObject({ total: 1, winRatePct: 100 });
    expect(s.bySymbol.EURUSD).toMatchObject({ total: 1, winRatePct: 0, avgR: -1 });
    expect(s.byTimeframe.H4.total).toBe(1);
    expect(s.byMonth['2026-03'].total).toBe(2);
  });
});

describe('modes', () => {
  it('the strictest mode wins', () => {
    expect(strictestMode('normal', 'close_only')).toBe('close_only');
    expect(strictestMode('halt', 'normal', 'close_only')).toBe('halt');
    expect(strictestMode()).toBe('normal');
  });
});
