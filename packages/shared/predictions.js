/**
 * Predictions: validation, the grading rules and the track-record maths. Pure functions only.
 * The platform grades every prediction itself (never the bot that published it), using exactly
 * these rules, which are also published on the methodology page.
 *
 * Grading rules (1-minute candles from the master account's broker feed):
 *  - Only candles that open at or after the publication time count.
 *  - `pending` becomes `triggered` when a candle's range overlaps the entry zone.
 *  - If the SAME candle reaches both the stop loss and a take profit, it counts as a stop loss.
 *    The same applies to the candle that triggers the entry: a stop loss in it is a stop loss,
 *    and a take profit in it is not counted (the candle's order of events is unknown).
 *  - A stop loss at any point after triggering is a loss of exactly -1R, even if an earlier take
 *    profit was reached. We never rewrite a stop loss into a partial win.
 *  - Reaching the last take profit resolves the prediction. Earlier take profits move it to
 *    `tp1_hit`, `tp2_hit` and so on without resolving it.
 *  - At `validUntil`: a prediction that never triggered is `expired`; one that triggered and
 *    reached a take profit keeps that result; one that triggered but reached nothing is `expired`
 *    and is marked at the last price.
 *  - Bots can invalidate a prediction only while it is `pending`. Invalidations are counted and
 *    shown in the track record, never hidden.
 */
import { z } from 'zod';

/** Calls at or below this confidence are free for everyone; stronger calls are for paying users. */
export const FREE_MAX_CONFIDENCE = 50;

export const DIRECTIONS = Object.freeze(['buy', 'sell']);
export const PREDICTION_STATUSES = Object.freeze([
  'pending',
  'triggered',
  'tp1_hit',
  'tp2_hit',
  'tp3_hit',
  'sl_hit',
  'expired',
  'invalidated',
]);
/** Statuses that can still change. */
export const OPEN_STATUSES = Object.freeze(['pending', 'triggered', 'tp1_hit', 'tp2_hit']);
export const TIMEFRAMES = Object.freeze(['M15', 'H1', 'H4', 'D1']);

const MIN = 60_000;
export const MIN_VALIDITY_MS = 5 * MIN;
export const MAX_VALIDITY_MS = 14 * 24 * 60 * MIN;

/** Price size of one pip. Symbols not listed use the common 4-decimal convention. */
const PIP = { XAUUSD: 0.1, XAGUSD: 0.01, BTCUSD: 1, NAS100: 1, US30: 1 };
export function pipSize(symbol) {
  if (PIP[symbol]) return PIP[symbol];
  return /JPY$/.test(symbol) ? 0.01 : 0.0001;
}

// ---------- input ----------

const price = z.number().positive().finite();

/** The shape of a published prediction. Cross-field rules are in {@link checkPrediction}. */
export const predictionInputSchema = z
  .object({
    symbol: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9._-]{3,15}$/),
    timeframe: z.enum(TIMEFRAMES),
    direction: z.enum(DIRECTIONS),
    entryZone: z.object({ from: price, to: price }).strict(),
    stopLoss: price,
    takeProfits: z.array(price).min(1).max(3),
    confidence: z.number().int().min(0).max(100),
    rationale: z.string().trim().min(10).max(600),
    validUntil: z.coerce.date(),
    chartAnnotations: z
      .array(z.object({ label: z.string().max(40), price }).strict())
      .max(8)
      .optional(),
  })
  .strict();

/**
 * Cross-field checks. Returns a list of plain-language problems (empty when valid).
 * @param {z.infer<typeof predictionInputSchema>} p
 * @param {{now?: Date, symbols?: string[], timeframes?: string[]}} [ctx]
 */
export function checkPrediction(p, { now = new Date(), symbols, timeframes } = {}) {
  const problems = [];
  const { from, to } = p.entryZone;
  if (from > to) problems.push('Entry zone "from" must not be above "to".');
  const buy = p.direction === 'buy';
  if (buy ? p.stopLoss >= from : p.stopLoss <= to)
    problems.push(
      buy
        ? 'For a buy, the stop loss must be below the entry zone.'
        : 'For a sell, the stop loss must be above the entry zone.',
    );
  const sorted = buy
    ? p.takeProfits.every((t, i) => t > (i ? p.takeProfits[i - 1] : to))
    : p.takeProfits.every((t, i) => t < (i ? p.takeProfits[i - 1] : from));
  if (!sorted)
    problems.push(
      buy
        ? 'For a buy, take profits must be above the entry zone and rise from TP1 to TP3.'
        : 'For a sell, take profits must be below the entry zone and fall from TP1 to TP3.',
    );
  const ms = p.validUntil.getTime() - now.getTime();
  if (ms < MIN_VALIDITY_MS) problems.push('The prediction must stay valid for at least 5 minutes.');
  if (ms > MAX_VALIDITY_MS)
    problems.push('The prediction cannot stay valid for more than 14 days.');
  if (symbols && !symbols.includes(p.symbol))
    problems.push(`${p.symbol} is not an allowed symbol.`);
  if (timeframes && !timeframes.includes(p.timeframe))
    problems.push(`${p.timeframe} is not an allowed timeframe.`);
  // A stop loss absurdly far away makes every R figure meaningless.
  const mid = (from + to) / 2;
  if (Math.abs(mid - p.stopLoss) / mid > 0.2)
    problems.push('The stop loss is more than 20% away from the entry.');
  return problems;
}

// ---------- results ----------

const mid = (p) => (p.entryZone.from + p.entryZone.to) / 2;
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Distance risked, in price. */
export const riskDistance = (p) => Math.abs(mid(p) - p.stopLoss);

/** Result at a price: signed pips and R (1R is the distance to the stop loss). */
export function resultAt(p, at) {
  const move = p.direction === 'buy' ? at - mid(p) : mid(p) - at;
  return { resultPips: round(move / pipSize(p.symbol), 1), resultR: round(move / riskDistance(p)) };
}

/**
 * Walk 1-minute candles through a prediction. Pure: returns the new state, and never changes
 * its input. Candles must be ascending by `t` (open time in ms) and may repeat earlier ones.
 * @param {object} p {direction, symbol, entryZone, stopLoss, takeProfits, status, validUntil, publishedAt, triggeredAt?, reached?}
 * @param {{t: number, open: number, high: number, low: number, close: number}[]} candles
 * @param {Date} now
 */
export function advancePrediction(p, candles, now = new Date(), { candleMs = MIN } = {}) {
  let { status } = p;
  let triggeredAt = p.triggeredAt ? new Date(p.triggeredAt) : null;
  let reached = p.reached ?? 0;
  let resolved = false;
  let hitLevel = null;
  let hitAt = null;
  let lastClose = null;
  let lastEvaluatedAt = p.lastEvaluatedAt ? new Date(p.lastEvaluatedAt) : null;
  const from = new Date(p.publishedAt).getTime();
  const until = new Date(p.validUntil).getTime();
  const buy = p.direction === 'buy';
  const tps = p.takeProfits;

  for (const c of candles) {
    if (c.t < from || c.t >= until) continue;
    if (lastEvaluatedAt && c.t + candleMs <= lastEvaluatedAt.getTime()) continue; // already graded
    lastEvaluatedAt = new Date(c.t + candleMs);
    lastClose = c.close;
    const slHit = buy ? c.low <= p.stopLoss : c.high >= p.stopLoss;

    if (status === 'pending') {
      if (c.low > p.entryZone.to || c.high < p.entryZone.from) continue;
      status = 'triggered';
      triggeredAt = new Date(c.t);
      if (slHit) {
        status = 'sl_hit';
        resolved = true;
        hitLevel = 'sl';
        hitAt = new Date(c.t);
        break;
      }
      continue; // take profits in the triggering candle are not counted
    }

    if (slHit) {
      status = 'sl_hit';
      resolved = true;
      hitLevel = 'sl';
      hitAt = new Date(c.t);
      break;
    }
    let top = reached;
    tps.forEach((tp, i) => {
      if (i + 1 > top && (buy ? c.high >= tp : c.low <= tp)) top = i + 1;
    });
    if (top > reached) {
      reached = top;
      status = `tp${reached}_hit`;
      hitLevel = `tp${reached}`;
      hitAt = new Date(c.t);
      if (reached === tps.length) {
        resolved = true;
        break;
      }
    }
  }

  let outcome = null;
  if (resolved) {
    outcome = {
      resolvedAt: hitAt,
      hitLevel,
      ...(hitLevel === 'sl'
        ? { resultPips: round(-riskDistance(p) / pipSize(p.symbol), 1), resultR: -1 }
        : resultAt(p, tps[reached - 1])),
    };
  } else if (now.getTime() >= until) {
    resolved = true;
    if (status === 'pending') {
      status = 'expired';
      outcome = { resolvedAt: new Date(until), hitLevel: 'none', resultPips: 0, resultR: 0 };
    } else if (reached > 0) {
      outcome = {
        resolvedAt: new Date(until),
        hitLevel: `tp${reached}`,
        ...resultAt(p, tps[reached - 1]),
      };
    } else {
      status = 'expired';
      outcome = {
        resolvedAt: new Date(until),
        hitLevel: 'expired',
        ...(lastClose == null ? { resultPips: 0, resultR: 0 } : resultAt(p, lastClose)),
      };
    }
  }
  return { status, triggeredAt, reached, resolved, outcome, lastEvaluatedAt };
}

// ---------- track record ----------

const WIN = new Set(['tp1_hit', 'tp2_hit', 'tp3_hit']);
/** Still moving: the platform sets `resolved`; without it only the early states count as open. */
const isOpen = (p) =>
  p.resolved === false || (p.resolved === undefined && ['pending', 'triggered'].includes(p.status));

/**
 * Track-record figures for any group of predictions. Everything is included: stop losses,
 * expiries and invalidations are counted, never filtered out.
 * @param {{status: string, symbol: string, timeframe: string, outcome?: {resolvedAt?: Date|string, resultR?: number}, publishedAt: Date|string}[]} list
 */
export function summarise(list) {
  const graded = list.filter((p) => !isOpen(p) && (WIN.has(p.status) || p.status === 'sl_hit'));
  const wins = graded.filter((p) => WIN.has(p.status));
  const losses = graded.filter((p) => p.status === 'sl_hit');
  const rs = graded.map((p) => p.outcome?.resultR ?? 0);

  let bestStreak = 0;
  let worstStreak = 0;
  let run = 0;
  const ordered = [...graded].sort(
    (a, b) => new Date(a.outcome?.resolvedAt ?? 0) - new Date(b.outcome?.resolvedAt ?? 0),
  );
  for (const p of ordered) {
    const win = WIN.has(p.status);
    run = win ? (run > 0 ? run + 1 : 1) : run < 0 ? run - 1 : -1;
    bestStreak = Math.max(bestStreak, run);
    worstStreak = Math.min(worstStreak, run);
  }

  const group = (key) => {
    const out = {};
    for (const p of graded) {
      const k = key(p);
      out[k] ??= { total: 0, wins: 0, sumR: 0 };
      out[k].total++;
      if (WIN.has(p.status)) out[k].wins++;
      out[k].sumR += p.outcome?.resultR ?? 0;
    }
    for (const v of Object.values(out)) {
      v.winRatePct = round((v.wins / v.total) * 100, 1);
      v.avgR = round(v.sumR / v.total);
      v.sumR = round(v.sumR);
    }
    return out;
  };

  return {
    published: list.length,
    graded: graded.length,
    wins: wins.length,
    losses: losses.length,
    expired: list.filter((p) => p.status === 'expired').length,
    invalidated: list.filter((p) => p.status === 'invalidated').length,
    open: list.filter(isOpen).length,
    winRatePct: graded.length ? round((wins.length / graded.length) * 100, 1) : null,
    avgR: graded.length ? round(rs.reduce((a, b) => a + b, 0) / graded.length) : null,
    totalR: round(rs.reduce((a, b) => a + b, 0)),
    bestWinStreak: bestStreak,
    worstLossStreak: Math.abs(worstStreak),
    bySymbol: group((p) => p.symbol),
    byTimeframe: group((p) => p.timeframe),
    byMonth: group((p) =>
      new Date(p.outcome?.resolvedAt ?? p.publishedAt).toISOString().slice(0, 7),
    ),
  };
}

// ---------- API shapes ----------

export const invalidateSchema = z.object({ reason: z.string().trim().min(5).max(300) }).strict();

export const botHeartbeatSchema = z
  .object({
    version: z.string().trim().max(40),
    status: z.enum(['ok', 'degraded']),
    openPositions: z.number().int().min(0).max(10_000),
    equity: z.number().finite().optional(),
    message: z.string().trim().max(300).optional(),
  })
  .strict();

export const botEventSchema = z
  .object({
    type: z.enum(['trade_opened', 'trade_closed', 'error', 'info']),
    payload: z.record(z.unknown()).default({}),
  })
  .strict();

export const BOT_MODES = Object.freeze(['normal', 'close_only', 'halt']);
/** Most to least restrictive wins when the global switch and a strategy switch disagree. */
export const MODE_RANK = Object.freeze({ normal: 0, close_only: 1, halt: 2 });
export const strictestMode = (...modes) =>
  modes.reduce((a, b) => (MODE_RANK[b] > MODE_RANK[a] ? b : a), 'normal');

export const killSwitchSchema = z
  .object({
    mode: z.enum(BOT_MODES),
    /** Must equal the strategy name (or "ALL STRATEGIES" for the global switch). */
    confirm: z.string().trim().min(1).max(100),
    reason: z.string().trim().min(5).max(300),
  })
  .strict();

export const createBotSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    strategyId: z
      .string()
      .regex(/^[a-f0-9]{24}$/i)
      .optional(),
    symbols: z
      .array(
        z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9._-]{3,15}$/),
      )
      .max(40)
      .default([]),
  })
  .strict();

export const overridePredictionSchema = z
  .object({
    status: z.enum(['sl_hit', 'tp1_hit', 'tp2_hit', 'tp3_hit', 'expired', 'invalidated']),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const watchlistSchema = z
  .object({
    symbols: z
      .array(
        z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9._-]{3,15}$/),
      )
      .max(30),
    alerts: z
      .object({
        newPredictions: z.boolean(),
        statusChanges: z.boolean(),
        minConfidence: z.number().int().min(0).max(100),
        email: z.boolean(),
      })
      .strict(),
  })
  .partial()
  .strict();
