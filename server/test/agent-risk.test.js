import { describe, expect, it } from 'vitest';
import {
  AGENT_TIERS,
  ALL_AGENT_SYMBOLS,
  betterStop,
  canAddTo,
  capsCheck,
  clampRisk,
  openRiskOf,
  rMultiple,
  sizeTrade,
  worthReviewing,
} from '../src/services/agentRisk.js';

const spec = { volumeStep: 0.01, minVolume: 0.01 };

describe('the AI never sets its own limits', () => {
  it('holds the suggested risk inside the tier range', () => {
    expect(clampRisk('standard', 5)).toBe(1);
    expect(clampRisk('standard', 0.01)).toBe(0.25);
    expect(clampRisk('standard', 0.7)).toBe(0.7);
    expect(clampRisk('standard', NaN)).toBe(0.5);
    expect(clampRisk('standard', undefined)).toBe(0.5);
    expect(clampRisk('micro', 99)).toBe(3);
  });

  it('knows its markets: the micro tier avoids gold', () => {
    expect(AGENT_TIERS.micro.symbols).not.toContain('XAUUSD');
    expect(AGENT_TIERS.standard.symbols).toContain('XAUUSD');
    expect(ALL_AGENT_SYMBOLS).toContain('AUDUSD');
  });
});

describe('sizing a trade', () => {
  it('risks about the chosen percentage of a standard account', () => {
    // $10,000 at 0.5% = $50. Stop 0.0010 away on a 100,000 contract: $100 a lot => 0.5 lot, capped at 0.1.
    const s = sizeTrade({
      tier: 'standard',
      equity: 10_000,
      riskPct: 0.5,
      stopDistance: 0.001,
      contractSize: 100_000,
      spec,
    });
    expect(s.ok).toBe(true);
    expect(s.lots).toBe(0.1);
    // A wider stop needs a smaller trade: $50 / ($300 a lot) = 0.16 -> capped at 0.1; try a bigger one.
    const wide = sizeTrade({
      tier: 'standard',
      equity: 1_000,
      riskPct: 0.5,
      stopDistance: 0.003,
      contractSize: 100_000,
      spec,
    });
    // $5 target / $300 a lot = 0.016 -> 0.01 lot, risk $3 (0.3%).
    expect(wide.lots).toBe(0.01);
    expect(wide.riskUsd).toBe(3);
    expect(wide.ok).toBe(true);
  });

  it('refuses a trade whose smallest size is too big for the account', () => {
    // $100 account, gold, 0.01 lot, a $6 stop: risks $6 (6%) against a $0.50 target.
    const s = sizeTrade({
      tier: 'standard',
      equity: 100,
      riskPct: 0.5,
      stopDistance: 6,
      contractSize: 100,
      spec,
    });
    expect(s.ok).toBe(false);
    expect(s.reason).toMatch(/smallest trade/i);
  });

  it('always uses the smallest trade for the micro tier, and skips setups that cost too much', () => {
    const cheap = sizeTrade({
      tier: 'micro',
      equity: 50_000, // the master account's size does not matter: the base is $100
      riskPct: 2,
      stopDistance: 0.0012,
      contractSize: 100_000,
      spec,
    });
    expect(cheap.lots).toBe(0.01);
    expect(cheap.riskUsd).toBe(1.2);
    expect(cheap.ok).toBe(true);
    const dear = sizeTrade({
      tier: 'micro',
      equity: 50_000,
      riskPct: 2,
      stopDistance: 0.004, // $4 at 0.01 lot, above the $3 limit
      contractSize: 100_000,
      spec,
    });
    expect(dear.ok).toBe(false);
  });
});

describe('daily, count and open-risk limits', () => {
  const base = { tier: 'standard', equity: 10_000, openCount: 0, openRiskUsd: 0, newRiskUsd: 50 };
  it('allows a normal trade', () => {
    expect(capsCheck({ ...base, todayPnlUsd: 0 }).ok).toBe(true);
  });
  it('stops for the day after the daily loss limit', () => {
    const r = capsCheck({ ...base, todayPnlUsd: -300 }); // 3% of $10,000
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/daily loss limit/i);
    expect(capsCheck({ ...base, todayPnlUsd: -299 }).ok).toBe(true);
  });
  it('caps the number of open trades', () => {
    expect(capsCheck({ ...base, openCount: 3, todayPnlUsd: 0 }).ok).toBe(false);
  });
  it('caps the money at risk across open trades', () => {
    expect(capsCheck({ ...base, openRiskUsd: 220, newRiskUsd: 50, todayPnlUsd: 0 }).ok).toBe(false);
    expect(capsCheck({ ...base, openRiskUsd: 150, newRiskUsd: 50, todayPnlUsd: 0 }).ok).toBe(true);
  });
  it('measures the micro tier against its $100 reference', () => {
    const m = { tier: 'micro', equity: 50_000, openCount: 0, openRiskUsd: 0, newRiskUsd: 1 };
    expect(capsCheck({ ...m, todayPnlUsd: -6 }).ok).toBe(false); // 6% of $100
    expect(capsCheck({ ...m, todayPnlUsd: -5.9 }).ok).toBe(true);
  });
});

describe('managing an open trade', () => {
  const buy = { side: 'buy', openPrice: 100, stopLoss: 99, initialRisk: 1, riskUsd: 50, lots: 0.1 };
  const sell = {
    side: 'sell',
    openPrice: 100,
    stopLoss: 101,
    initialRisk: 1,
    riskUsd: 50,
    lots: 0.1,
  };

  it('measures progress in multiples of the original risk', () => {
    expect(rMultiple(buy, 101)).toBe(1);
    expect(rMultiple(buy, 99.5)).toBe(-0.5);
    expect(rMultiple(sell, 98)).toBe(2);
  });

  it('moves the stop to break-even at +1R, locks +1R at +2R, and never backwards', () => {
    expect(betterStop(buy, 100.5)).toBeNull();
    expect(betterStop(buy, 101)).toBe(100);
    expect(betterStop(buy, 102.2)).toBe(101);
    expect(betterStop({ ...buy, stopLoss: 101 }, 101.4)).toBeNull(); // already better than break-even
    expect(betterStop(sell, 99)).toBe(100);
    expect(betterStop(sell, 97.8)).toBe(99);
  });

  it('counts no money at risk once the stop is at break-even', () => {
    expect(openRiskOf(buy)).toBe(50);
    expect(openRiskOf({ ...buy, stopLoss: 100 })).toBe(0);
    expect(openRiskOf({ ...sell, stopLoss: 100 })).toBe(0);
  });

  it('adds to a winner only when it is protected, clearly working, and not added to before', () => {
    const protectedBuy = { ...buy, stopLoss: 100 };
    expect(canAddTo(buy, 102)).toBe(false); // stop still below entry
    expect(canAddTo(protectedBuy, 101.2)).toBe(false); // not +1.5R yet
    expect(canAddTo(protectedBuy, 101.6)).toBe(true);
    expect(canAddTo({ ...protectedBuy, added: true }, 102)).toBe(false);
  });

  it('only reviews a loser that is down half its risk and not brand new', () => {
    const now = Date.now();
    const old = new Date(now - 40 * 60_000);
    expect(worthReviewing({ ...buy, openedAt: old }, 99.4, now)).toBe(true);
    expect(worthReviewing({ ...buy, openedAt: old }, 99.9, now)).toBe(false);
    expect(worthReviewing({ ...buy, openedAt: new Date(now - 5 * 60_000) }, 99.4, now)).toBe(false);
  });
});
