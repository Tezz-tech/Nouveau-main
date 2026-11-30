/**
 * Shared logic for the signed-in experience: risk questionnaire, strategy recommendation, risk
 * presets, "what to expect" figures and currency conversion for display. Pure functions only, so
 * the server and the app give the same answers and everything here is unit-tested.
 */
import { z } from 'zod';
import { EXPERIENCE_MODES } from './index.js';

// ---------- disclosures ----------

/** The version users must have accepted before subscribing. Bump to force re-acceptance. */
export const CURRENT_DISCLOSURES = Object.freeze({ risk: '2026-01', predictions: '2026-01' });
export const DISCLOSURE_DOCS = Object.freeze(Object.keys(CURRENT_DISCLOSURES));

// ---------- goals and the risk questionnaire ----------

export const GOALS = Object.freeze(['steady', 'faster', 'unsure']);
export const EXPERIENCE_LEVELS = Object.freeze(['new', 'some', 'experienced']);
export const TRADER_STYLES = Object.freeze(['scalping', 'day', 'swing', 'position']);
export const TRADER_MARKETS = Object.freeze(['forex', 'gold', 'indices', 'crypto']);

/** Each answer is worth 0 (very cautious) to 3 (comfortable with big swings). */
export const RISK_QUESTIONS = Object.freeze([
  {
    id: 'horizon',
    text: 'How long could you leave this money invested?',
    options: ['Under 3 months', '3 to 12 months', '1 to 3 years', 'More than 3 years'],
  },
  {
    id: 'drop',
    text: 'Your balance falls 20% in a month. What do you do?',
    options: [
      'Stop everything and take what is left',
      'Pause and wait to see what happens',
      'Stay in and keep going',
      'Add more while it is lower',
    ],
  },
  {
    id: 'afford',
    text: 'How much of your savings is this money?',
    options: ['Most of it', 'About half', 'A small part', 'Only money I can afford to lose'],
  },
  {
    id: 'experience',
    text: 'Have you invested or traded before?',
    options: [
      'Never',
      'A little (savings or fixed income)',
      'Stocks, forex or crypto',
      'For years',
    ],
  },
  {
    id: 'swing',
    text: 'Which would you rather have?',
    options: [
      'Small, steady gains, even if slow',
      'Mostly steady with some bumps',
      'Bigger gains with bigger dips',
      'The biggest gains, whatever the dips',
    ],
  },
]);

/**
 * Turn answers (question id -> option index 0..3) into a tolerance. Needs every question answered.
 * @returns {{score: number, result: 'low'|'medium'|'high'}} score is 0 to 100
 */
export function scoreRisk(answers) {
  let total = 0;
  for (const q of RISK_QUESTIONS) {
    const a = answers?.[q.id];
    if (!Number.isInteger(a) || a < 0 || a >= q.options.length)
      throw new RangeError(`Missing or invalid answer for ${q.id}`);
    total += a;
  }
  const score = Math.round((total / (RISK_QUESTIONS.length * 3)) * 100);
  // Wanting the biggest swings counts for less if the person cannot afford a loss or would panic.
  const cautious = answers.drop === 0 || answers.afford === 0;
  const result = score < 34 || cautious ? 'low' : score < 67 ? 'medium' : 'high';
  return { score, result };
}

/** The highest strategy risk level (1 to 5) we suggest for each tolerance. */
export const MAX_RISK_LEVEL = Object.freeze({ low: 2, medium: 3, high: 5 });

/** The risk level each goal aims for. */
const GOAL_TARGET = Object.freeze({ steady: 2, unsure: 3, faster: 4 });

/**
 * Pick one strategy for a person, and say why in plain words. Never recommends above their risk
 * tolerance; if every strategy is above it, picks the lowest-risk one and says so.
 * @param {{slug: string, name: string, riskLevel: number, stats?: object}[]} strategies
 * @param {{goal: 'steady'|'faster'|'unsure', risk: 'low'|'medium'|'high'}} p
 */
export function recommendStrategy(strategies, { goal, risk }) {
  if (!strategies.length) return null;
  const cap = MAX_RISK_LEVEL[risk] ?? 3;
  const allowed = strategies.filter((s) => s.riskLevel <= cap);
  const pool = allowed.length ? allowed : [...strategies].sort((a, b) => a.riskLevel - b.riskLevel);
  const target = Math.min(GOAL_TARGET[goal] ?? 3, cap);
  const ranked = [...(allowed.length ? pool : [pool[0]])].sort(
    (a, b) =>
      Math.abs(a.riskLevel - target) - Math.abs(b.riskLevel - target) ||
      (b.stats?.profitFactor ?? 0) - (a.stats?.profitFactor ?? 0) ||
      a.slug.localeCompare(b.slug),
  );
  const strategy = ranked[0];
  const aboveComfort = !allowed.length;
  const aim =
    goal === 'faster'
      ? 'you want to grow faster'
      : goal === 'steady'
        ? 'you want steady growth'
        : 'you are not sure yet';
  const reason = aboveComfort
    ? `${strategy.name} is the gentlest option we have, but it may still be riskier than you are comfortable with. Read what a bad month looks like before you decide.`
    : `${strategy.name} suits you because ${aim}, and its risk level (${strategy.riskLevel} of 5) fits how you said you feel about losses.`;
  return { strategy, reason, aboveComfort };
}

// ---------- what to expect, in the person's own money ----------

/**
 * Scale a strategy's history to an amount. Percentages come from the strategy's own history and
 * are not a forecast. `multiplierRatio` is the chosen size over the strategy's default size.
 * @param {{stats?: {bestMonth?: {pct: number}, worstMonth?: {pct: number}, maxDrawdownPct?: number}}} strategy
 * @param {number} amountMinor the amount in minor units of any one currency
 * @returns {{bestMonth: number|null, worstMonth: number|null, biggestDrop: number|null}} minor units
 */
export function expectations(strategy, amountMinor, multiplierRatio = 1) {
  const s = strategy?.stats ?? {};
  const at = (pct) =>
    typeof pct === 'number' ? Math.round((amountMinor * pct * multiplierRatio) / 100) : null;
  return {
    bestMonth: at(s.bestMonth?.pct),
    worstMonth: at(s.worstMonth?.pct),
    biggestDrop: s.maxDrawdownPct == null ? null : -Math.abs(at(s.maxDrawdownPct)),
  };
}

// ---------- risk presets ----------

export const RISK_PRESETS = Object.freeze(['careful', 'balanced', 'bold']);

/**
 * Autopilot's three-position slider, as the settings the system really uses. Balanced is the
 * strategy's own default size; Careful and Bold are the ends of its recommended range.
 * @param {{recommendedMultiplier: {min: number, max: number, default: number}}} strategy
 */
export function presetRisk(strategy, preset) {
  const m = strategy.recommendedMultiplier;
  const multiplier = { careful: m.min, balanced: m.default, bold: m.max }[preset];
  if (multiplier == null) throw new RangeError(`unknown preset ${preset}`);
  return { multiplier, maxDrawdownPct: { careful: 10, balanced: 20, bold: 35 }[preset] };
}

/** Which preset a multiplier is closest to (for showing the slider in the right place). */
export function presetFor(strategy, multiplier) {
  const m = strategy.recommendedMultiplier;
  const d = { careful: m.min, balanced: m.default, bold: m.max };
  return RISK_PRESETS.reduce((best, p) =>
    Math.abs(d[p] - multiplier) < Math.abs(d[best] - multiplier) ? p : best,
  );
}

// ---------- currency for display ----------

/**
 * Convert minor units between currencies using the admin-set rates. Display only: charges use the
 * fee and payment code, which store the rate they used.
 * @param {number} minor
 * @param {string} from
 * @param {string} to
 * @param {{fxToUsd: Record<string, number>, usdNgnRate: number}} rates
 * @returns {number|null} null when a rate is missing
 */
export function convertMinor(minor, from, to, { fxToUsd, usdNgnRate }) {
  if (from === to) return minor;
  const toUsd = (cur) => (cur === 'USD' ? 1 : cur === 'NGN' ? 1 / usdNgnRate : fxToUsd?.[cur]);
  const a = toUsd(from);
  const b = toUsd(to);
  if (!(a > 0) || !(b > 0)) return null;
  return Math.round((minor * a) / b);
}

// ---------- API shapes ----------

const arr = (values, max) => z.array(z.enum(values)).max(max);

export const onboardingPatchSchema = z
  .object({
    step: z.string().trim().max(40),
    goal: z.enum(GOALS),
    /** The amount they plan to invest, in minor units of `amountCurrency`. */
    amount: z.number().int().min(0).max(100_000_000_000),
    amountCurrency: z.enum(['NGN', 'USD']),
    experience: z.enum(EXPERIENCE_LEVELS),
    markets: arr(TRADER_MARKETS, 4),
    style: z.enum(TRADER_STYLES),
    tourSeen: z.boolean(),
    complete: z.boolean(),
  })
  .partial()
  .strict();

export const riskAnswersSchema = z
  .object({
    answers: z.object(
      Object.fromEntries(RISK_QUESTIONS.map((q) => [q.id, z.number().int().min(0).max(3)])),
    ),
  })
  .strict();

export const acceptDisclosureSchema = z
  .object({
    doc: z.enum(DISCLOSURE_DOCS),
    version: z.string().min(1).max(20),
  })
  .strict();

export const profilePatchSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    phone: z.string().trim().max(24).nullable(),
    experienceMode: z.enum(EXPERIENCE_MODES),
    displayCurrency: z.enum(['NGN', 'USD']),
    emailNotifications: z.boolean(),
  })
  .partial()
  .strict();

export const deleteAccountSchema = z
  .object({ password: z.string().min(1).max(128), confirm: z.literal('DELETE') })
  .strict();

export const activityQuerySchema = z.object({
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  currency: z.enum(['NGN', 'USD']).optional(),
});
export const summaryQuerySchema = z.object({
  range: z.enum(['7d', '30d', '90d', 'all']).default('30d'),
  currency: z.enum(['NGN', 'USD']).optional(),
});
