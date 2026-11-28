import { describe, it, expect } from 'vitest';
import {
  totalReturnPct,
  drawdownSeries,
  maxDrawdownPct,
  monthlyReturns,
  bestWorstMonth,
  profitFactor,
  winRate,
  histogram,
} from './stats.js';

const day = (iso) => Date.parse(iso) / 1000;
const curve = (pairs) => pairs.map(([d, v]) => ({ t: day(d), v }));

describe('equity statistics', () => {
  const eq = curve([
    ['2026-01-02', 100],
    ['2026-01-30', 110],
    ['2026-02-10', 99], // -10% from the 110 peak
    ['2026-02-27', 104.5],
    ['2026-03-31', 121],
  ]);

  it('computes total return', () => {
    expect(totalReturnPct(eq)).toBeCloseTo(21, 6);
    expect(totalReturnPct([])).toBe(0);
  });

  it('computes drawdown from the running peak', () => {
    const dd = drawdownSeries(eq).map((p) => p.v);
    expect(dd[0]).toBe(0);
    expect(dd[1]).toBe(0);
    expect(dd[2]).toBeCloseTo(-10, 6);
    expect(maxDrawdownPct(eq)).toBeCloseTo(10, 6);
    expect(
      maxDrawdownPct(
        curve([
          ['2026-01-01', 1],
          ['2026-01-02', 2],
        ]),
      ),
    ).toBe(0);
  });

  it('computes calendar-month returns from the prior month close', () => {
    const m = monthlyReturns(eq);
    expect(m.map((x) => [x.year, x.month])).toEqual([
      [2026, 0],
      [2026, 1],
      [2026, 2],
    ]);
    expect(m[0].pct).toBeCloseTo(10, 6); // 100 -> 110
    expect(m[1].pct).toBeCloseTo(-5, 6); // 110 -> 104.5
    expect(m[2].pct).toBeCloseTo((121 / 104.5 - 1) * 100, 6);
    const { best, worst } = bestWorstMonth(m);
    expect(worst.month).toBe(1);
    expect(best.month).toBe(2);
  });

  it('handles trade-level stats', () => {
    const pnls = [2, -1, 3, -1, 0.5];
    expect(winRate(pnls)).toBeCloseTo(0.6, 6);
    expect(profitFactor(pnls)).toBeCloseTo(5.5 / 2, 6);
    expect(profitFactor([1, 2])).toBe(Infinity);
    expect(profitFactor([])).toBe(0);
  });

  it('buckets trade results', () => {
    const h = histogram([-0.6, -0.2, 0.1, 0.15, 0.7], 0.5);
    expect(h.reduce((a, b) => a + b.count, 0)).toBe(5);
    expect(h[0].from).toBe(-1);
    expect(h.find((b) => b.from === 0).count).toBe(2);
  });
});
