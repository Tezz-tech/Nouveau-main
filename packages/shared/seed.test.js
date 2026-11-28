import { describe, it, expect } from 'vitest';
import { generateStrategies, mulberry32 } from './seed.js';

const END = new Date('2026-10-31T12:00:00Z');
const data = generateStrategies({ endDate: END });
const by = Object.fromEntries(data.map((s) => [s.slug, s]));

describe('sample strategy data', () => {
  it('is deterministic for a given end date', () => {
    const again = generateStrategies({ endDate: END });
    expect(again[0].equity.at(-1).v).toBe(data[0].equity.at(-1).v);
    expect(again[1].stats.trades).toBe(data[1].stats.trades);
    const a = mulberry32(5);
    const b = mulberry32(5);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('produces about 24 months of weekday history', () => {
    for (const s of data) {
      expect(s.monthly.length).toBeGreaterThanOrEqual(24);
      expect(s.monthly.length).toBeLessThanOrEqual(26);
      expect(s.equity.length).toBeGreaterThan(480);
      expect(s.equity.every((p, i, a) => i === 0 || p.t > a[i - 1].t)).toBe(true);
    }
  });

  it('has internally consistent, believable statistics', () => {
    for (const s of data) {
      const { stats } = s;
      expect(stats.winRatePct).toBeGreaterThan(25);
      expect(stats.winRatePct).toBeLessThan(75);
      expect(stats.profitFactor).toBeGreaterThan(0.8);
      expect(stats.maxDrawdownPct).toBeGreaterThan(0);
      expect(stats.maxDrawdownPct).toBeLessThan(60);
      expect(Math.min(...s.drawdown.map((p) => p.v))).toBeCloseTo(-stats.maxDrawdownPct, 6);
      // No strategy is flawless: there are losing months.
      expect(s.monthly.some((m) => m.pct < 0)).toBe(true);
      expect(stats.worstMonth.pct).toBeLessThan(0);
      expect(s.distribution.reduce((a, b) => a + b.count, 0)).toBe(stats.trades);
    }
  });

  it('riskier strategies swing harder than the low-risk one', () => {
    expect(by['momentum-burst'].stats.maxDrawdownPct).toBeGreaterThan(
      by['gold-steady'].stats.maxDrawdownPct,
    );
    expect(by['momentum-burst'].riskLevel).toBeGreaterThan(by['gold-steady'].riskLevel);
  });

  it('prices are integer minor units and the quarterly plan beats 3 months of monthly', () => {
    for (const s of data) {
      const m = s.plans.find((p) => p.interval === 'monthly').priceUsdCents;
      const q = s.plans.find((p) => p.interval === 'quarterly').priceUsdCents;
      expect(Number.isInteger(m) && Number.isInteger(q)).toBe(true);
      expect(q).toBeLessThan(m * 3);
    }
  });
});
