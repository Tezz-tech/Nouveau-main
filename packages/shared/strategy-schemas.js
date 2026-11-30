/** Validation of strategy definitions (zod), plus the sense checks a schema cannot express. */
import { z } from 'zod';
import { STRATEGY_TIMEFRAMES } from './strategy.js';

const int = (min, max) => z.number().int().min(min).max(max);
const num = (min, max) => z.number().min(min).max(max).finite();

export const conditionSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('ema_trend'),
      fast: int(2, 200),
      slow: int(3, 400),
      dir: z.enum(['bull', 'bear']),
    })
    .strict(),
  z
    .object({
      type: z.literal('price_vs_ema'),
      period: int(2, 400),
      side: z.enum(['above', 'below']),
    })
    .strict(),
  z
    .object({
      type: z.literal('ema_cross'),
      fast: int(2, 200),
      slow: int(3, 400),
      dir: z.enum(['up', 'down']),
    })
    .strict(),
  z
    .object({
      type: z.literal('rsi'),
      period: int(2, 100),
      op: z.enum(['<', '>']),
      value: num(1, 99),
    })
    .strict(),
  z
    .object({
      type: z.literal('rsi_turn'),
      period: int(2, 100),
      level: num(1, 99),
      dir: z.enum(['up', 'down']),
    })
    .strict(),
  z
    .object({ type: z.literal('breakout'), lookback: int(3, 200), dir: z.enum(['up', 'down']) })
    .strict(),
  z
    .object({
      type: z.literal('pullback'),
      period: int(2, 400),
      atrTolerance: num(0, 3),
      side: z.enum(['above', 'below']),
    })
    .strict(),
  z.object({ type: z.literal('adx_min'), period: int(5, 50), min: num(5, 60) }).strict(),
  z.object({ type: z.literal('atr_min'), period: int(2, 100), minPips: num(0.1, 10_000) }).strict(),
  z.object({ type: z.literal('macd_hist'), dir: z.enum(['positive', 'negative']) }).strict(),
  z.object({ type: z.literal('candle'), dir: z.enum(['up', 'down']) }).strict(),
]);

const rules = z.object({ conditions: z.array(conditionSchema).max(8) }).strict();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, 24-hour, UTC');

export const strategyDefSchema = z
  .object({
    version: z.literal(1),
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(1500).optional(),
    symbol: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9._-]{3,15}$/),
    timeframe: z.enum(STRATEGY_TIMEFRAMES),
    directions: z.enum(['both', 'long', 'short']),
    long: rules.optional(),
    short: rules.optional(),
    sessions: z
      .array(z.object({ from: time, to: time }).strict())
      .max(3)
      .default([]),
    stop: z.discriminatedUnion('type', [
      z.object({ type: z.literal('atr'), period: int(2, 100), mult: num(0.3, 10) }).strict(),
      z.object({ type: z.literal('pips'), pips: num(1, 10_000) }).strict(),
      z.object({ type: z.literal('swing'), lookback: int(3, 100), bufferAtr: num(0, 3) }).strict(),
    ]),
    targets: z
      .array(z.object({ r: num(0.3, 10) }).strict())
      .min(1)
      .max(3),
    entry: z
      .object({ zoneAtr: num(0.02, 1) })
      .strict()
      .default({ zoneAtr: 0.1 }),
    validBars: int(1, 48),
    risk: z
      .object({ riskPct: num(0.05, 5), maxOpen: int(1, 5), dailyLossPct: num(0.2, 20) })
      .strict(),
    filters: z
      .object({ newsBlackoutMinutes: int(0, 240) })
      .strict()
      .default({ newsBlackoutMinutes: 30 }),
    ai: z
      .object({
        enabled: z.boolean(),
        mode: z.enum(['veto', 'advise']),
        minConfidence: int(0, 100),
      })
      .strict(),
  })
  .strict();

/**
 * Things the schema cannot say. Returns plain-language problems; an empty list means the strategy
 * makes sense. A strategy that fails here can be saved as a draft but never approved.
 * @param {z.infer<typeof strategyDefSchema>} def
 * @param {{symbols?: string[], timeframes?: string[], maxRiskPct?: number}} [limits]
 */
export function checkStrategy(def, { symbols, timeframes, maxRiskPct = 1 } = {}) {
  const problems = [];
  for (const [key, word] of [
    ['long', 'buy'],
    ['short', 'sell'],
  ]) {
    const allowed = def.directions === 'both' || def.directions === key;
    const n = def[key]?.conditions?.length ?? 0;
    if (allowed && n === 0)
      problems.push(`Add at least one rule for the ${word} side, or switch that direction off.`);
    if (
      allowed &&
      n === 1 &&
      ['candle', 'adx_min', 'atr_min'].includes(def[key].conditions[0].type)
    )
      problems.push(
        `The ${word} side has a filter but no actual signal. Add a trend, breakout, pullback or crossover rule.`,
      );
  }
  for (const key of ['long', 'short'])
    for (const c of def[key]?.conditions ?? [])
      if ((c.type === 'ema_trend' || c.type === 'ema_cross') && c.fast >= c.slow)
        problems.push(
          'In an average comparison, the fast average must be shorter than the slow one.',
        );
  const r = def.targets.map((t) => t.r);
  if (r.some((x, i) => i && x <= r[i - 1]))
    problems.push('Targets must rise: TP1 smaller than TP2, TP2 smaller than TP3.');
  if (def.risk.riskPct > maxRiskPct)
    problems.push(`Risk per trade is capped at ${maxRiskPct}% by the platform.`);
  if (def.risk.dailyLossPct < def.risk.riskPct * 2)
    problems.push('The daily loss limit should allow at least two losing trades.');
  if (symbols && !symbols.includes(def.symbol))
    problems.push(`${def.symbol} is not on the list of symbols we offer.`);
  if (timeframes && !timeframes.includes(def.timeframe))
    problems.push(`${def.timeframe} is not an offered timeframe.`);
  return problems;
}

/** What the platform will accept from the Studio or from the AI's draft, in one call. */
export function parseStrategy(raw, limits) {
  const parsed = strategyDefSchema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      def: null,
      problems: parsed.error.issues.map((i) => `${i.path.join('.') || 'strategy'}: ${i.message}`),
    };
  const problems = checkStrategy(parsed.data, limits);
  return { ok: problems.length === 0, def: parsed.data, problems };
}
