import { describe, it, expect } from 'vitest';
import {
  RISK_QUESTIONS,
  scoreRisk,
  recommendStrategy,
  expectations,
  presetRisk,
  presetFor,
  convertMinor,
} from './experience.js';
import { riskAnswersSchema, profilePatchSchema } from './experience-schemas.js';

const answers = (n) => Object.fromEntries(RISK_QUESTIONS.map((q) => [q.id, n]));
const strat = (slug, riskLevel, profitFactor = 1.5) => ({
  slug,
  name: slug,
  riskLevel,
  stats: { profitFactor },
});
const all = [
  strat('calm', 1),
  strat('steady', 2),
  strat('mid', 3),
  strat('fast', 4),
  strat('wild', 5),
];

describe('scoreRisk', () => {
  it('scores all-cautious as low and all-bold as high', () => {
    expect(scoreRisk(answers(0))).toEqual({ score: 0, result: 'low' });
    expect(scoreRisk(answers(3))).toEqual({ score: 100, result: 'high' });
    expect(scoreRisk({ ...answers(2), swing: 1, experience: 1 }).result).toBe('medium');
    expect(scoreRisk(answers(2)).result).toBe('high'); // 67% is the lower edge of high
  });
  it('a person who would panic or cannot afford a loss is never rated above low', () => {
    expect(scoreRisk({ ...answers(3), drop: 0 }).result).toBe('low');
    expect(scoreRisk({ ...answers(3), afford: 0 }).result).toBe('low');
  });
  it('needs every question answered with a valid option', () => {
    const { drop: _drop, ...partial } = answers(1);
    expect(() => scoreRisk(partial)).toThrow(RangeError);
    expect(() => scoreRisk({ ...answers(1), drop: 4 })).toThrow(RangeError);
    expect(() => scoreRisk({ ...answers(1), drop: 1.5 })).toThrow(RangeError);
  });
  it('the schema rejects missing or out-of-range answers', () => {
    expect(riskAnswersSchema.safeParse({ answers: answers(2) }).success).toBe(true);
    expect(riskAnswersSchema.safeParse({ answers: { ...answers(2), swing: 9 } }).success).toBe(
      false,
    );
    expect(riskAnswersSchema.safeParse({ answers: {} }).success).toBe(false);
  });
});

describe('recommendStrategy', () => {
  it('matches the goal within the risk tolerance', () => {
    expect(recommendStrategy(all, { goal: 'steady', risk: 'high' }).strategy.slug).toBe('steady');
    expect(recommendStrategy(all, { goal: 'unsure', risk: 'high' }).strategy.slug).toBe('mid');
    expect(recommendStrategy(all, { goal: 'faster', risk: 'high' }).strategy.slug).toBe('fast');
  });
  it('never goes above the person’s tolerance, even if they want faster growth', () => {
    expect(
      recommendStrategy(all, { goal: 'faster', risk: 'low' }).strategy.riskLevel,
    ).toBeLessThanOrEqual(2);
    expect(
      recommendStrategy(all, { goal: 'faster', risk: 'medium' }).strategy.riskLevel,
    ).toBeLessThanOrEqual(3);
  });
  it('breaks ties by profit factor, then name', () => {
    const tie = [strat('b', 2, 1.2), strat('a', 2, 1.9), strat('c', 2, 1.9)];
    expect(recommendStrategy(tie, { goal: 'steady', risk: 'medium' }).strategy.slug).toBe('a');
  });
  it('says so when everything is riskier than the person likes', () => {
    const out = recommendStrategy([strat('fast', 4), strat('wild', 5)], {
      goal: 'steady',
      risk: 'low',
    });
    expect(out.strategy.slug).toBe('fast');
    expect(out.aboveComfort).toBe(true);
    expect(out.reason).toContain('riskier');
  });
  it('returns null when there is nothing to recommend', () => {
    expect(recommendStrategy([], { goal: 'steady', risk: 'low' })).toBeNull();
  });
  it('explains in plain words and promises nothing', () => {
    const { reason } = recommendStrategy(all, { goal: 'steady', risk: 'medium' });
    expect(reason).not.toMatch(/guarantee|risk-free|passive income/i);
    expect(reason).toContain('steady growth');
  });
});

describe('expectations', () => {
  const s = { stats: { bestMonth: { pct: 8 }, worstMonth: { pct: -5 }, maxDrawdownPct: 12 } };
  it('scales the strategy history to the amount', () => {
    // ₦500,000 = 50,000,000 kobo
    expect(expectations(s, 50_000_000)).toEqual({
      bestMonth: 4_000_000,
      worstMonth: -2_500_000,
      biggestDrop: -6_000_000,
    });
  });
  it('scales with the chosen size relative to the default', () => {
    expect(expectations(s, 100_000, 2).worstMonth).toBe(-10_000);
  });
  it('gives nulls when the history is not there yet', () => {
    expect(expectations({}, 100_000)).toEqual({
      bestMonth: null,
      worstMonth: null,
      biggestDrop: null,
    });
  });
});

describe('risk presets', () => {
  const strategy = { recommendedMultiplier: { min: 0.5, max: 2, default: 1 } };
  it('maps the slider to real settings', () => {
    expect(presetRisk(strategy, 'careful')).toEqual({ multiplier: 0.5, maxDrawdownPct: 10 });
    expect(presetRisk(strategy, 'balanced')).toEqual({ multiplier: 1, maxDrawdownPct: 20 });
    expect(presetRisk(strategy, 'bold')).toEqual({ multiplier: 2, maxDrawdownPct: 35 });
    expect(() => presetRisk(strategy, 'reckless')).toThrow(RangeError);
  });
  it('finds the nearest preset for any multiplier', () => {
    expect(presetFor(strategy, 0.6)).toBe('careful');
    expect(presetFor(strategy, 1.1)).toBe('balanced');
    expect(presetFor(strategy, 1.9)).toBe('bold');
  });
});

describe('convertMinor', () => {
  const rates = { fxToUsd: { EUR: 1.1 }, usdNgnRate: 1600 };
  it('converts through dollars', () => {
    expect(convertMinor(1000, 'USD', 'NGN', rates)).toBe(1_600_000);
    expect(convertMinor(1_600_000, 'NGN', 'USD', rates)).toBe(1000);
    expect(convertMinor(1000, 'EUR', 'NGN', rates)).toBe(1_760_000);
  });
  it('is the identity for the same currency, and null without a rate', () => {
    expect(convertMinor(123, 'EUR', 'EUR', {})).toBe(123);
    expect(convertMinor(100, 'ZAR', 'USD', rates)).toBeNull();
  });
});

describe('profile schema', () => {
  it('accepts partial updates and rejects unknown fields', () => {
    expect(profilePatchSchema.safeParse({ experienceMode: 'pro' }).success).toBe(true);
    expect(profilePatchSchema.safeParse({ role: 'super_admin' }).success).toBe(false);
    expect(profilePatchSchema.safeParse({ experienceMode: 'admin' }).success).toBe(false);
  });
});
