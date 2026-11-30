/**
 * Strategy definitions: a strategy is DATA (a set of checkable rules), never code. The same rules
 * run in the backtester, in paper mode and on the master account, so what was tested is what trades.
 * Pure functions only. Bars are `{t, open, high, low, close}`, oldest first, `t` in ms.
 *
 * A bar's rules are evaluated when it CLOSES. A signal gives an entry zone, a stop and up to three
 * targets measured in multiples of the risk (R), exactly the shape a prediction needs, so a signal
 * can be published and graded by the platform with the same rules as any other prediction.
 */
import { adx, atr, ema, highestBefore, lowestBefore, macd, rsi } from './indicators.js';
import { pipSize } from './predictions.js';

export const TIMEFRAMES_MS = Object.freeze({ M15: 15 * 60_000, H1: 3_600_000, H4: 4 * 3_600_000 });
export const STRATEGY_TIMEFRAMES = Object.freeze(Object.keys(TIMEFRAMES_MS));

/** Every kind of condition a rule can use, with its parameters. The Studio builds from this list. */
export const CONDITION_TYPES = Object.freeze({
  ema_trend: { label: 'Trend: fast average vs slow average', params: ['fast', 'slow', 'dir'] },
  price_vs_ema: { label: 'Price above or below an average', params: ['period', 'side'] },
  ema_cross: { label: 'Two averages just crossed', params: ['fast', 'slow', 'dir'] },
  rsi: { label: 'RSI level', params: ['period', 'op', 'value'] },
  rsi_turn: { label: 'RSI turns back across a level', params: ['period', 'level', 'dir'] },
  breakout: { label: 'Breaks the recent high or low', params: ['lookback', 'dir'] },
  pullback: {
    label: 'Pulls back to an average and holds',
    params: ['period', 'atrTolerance', 'side'],
  },
  adx_min: { label: 'Trend is strong enough (ADX)', params: ['period', 'min'] },
  atr_min: { label: 'Market is moving enough (ATR)', params: ['period', 'minPips'] },
  macd_hist: { label: 'MACD histogram sign', params: ['dir'] },
  candle: { label: 'The bar closed up or down', params: ['dir'] },
});

/** A strategy people can start from. */
export const defaultStrategy = (over = {}) => ({
  version: 1,
  name: 'Trend pullback',
  description: 'Buy dips in an uptrend and sell rallies in a downtrend.',
  symbol: 'XAUUSD',
  timeframe: 'H1',
  directions: 'both',
  long: {
    conditions: [
      { type: 'ema_trend', fast: 20, slow: 50, dir: 'bull' },
      { type: 'adx_min', period: 14, min: 20 },
      { type: 'pullback', period: 20, atrTolerance: 0.3, side: 'above' },
    ],
  },
  short: {
    conditions: [
      { type: 'ema_trend', fast: 20, slow: 50, dir: 'bear' },
      { type: 'adx_min', period: 14, min: 20 },
      { type: 'pullback', period: 20, atrTolerance: 0.3, side: 'below' },
    ],
  },
  sessions: [{ from: '07:00', to: '17:00' }],
  stop: { type: 'atr', period: 14, mult: 1.5 },
  targets: [{ r: 1 }, { r: 2 }, { r: 3 }],
  entry: { zoneAtr: 0.1 },
  validBars: 8,
  risk: { riskPct: 0.5, maxOpen: 2, dailyLossPct: 2 },
  filters: { newsBlackoutMinutes: 30 },
  ai: { enabled: true, mode: 'veto', minConfidence: 55 },
  ...over,
});

// ---------- evaluating ----------

/** Lazily computed, cached indicator series for one set of bars. */
export function createContext(bars) {
  const cache = new Map();
  const get = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  const closes = bars.map((b) => b.close);
  return {
    bars,
    ema: (n) => get(`ema${n}`, () => ema(closes, n)),
    rsi: (n) => get(`rsi${n}`, () => rsi(closes, n)),
    atr: (n) => get(`atr${n}`, () => atr(bars, n)),
    adx: (n) => get(`adx${n}`, () => adx(bars, n)),
    macd: () => get('macd', () => macd(closes)),
  };
}

const ok = (...v) => v.every((x) => x != null);

/**
 * Does one condition hold on the bar that just closed (index `i`)?
 * `side` is 'long' or 'short': conditions that name a direction are written for the rule set they
 * sit in, and are checked as written (no hidden mirroring).
 */
export function checkCondition(c, ctx, i, symbol) {
  const { bars } = ctx;
  const b = bars[i];
  switch (c.type) {
    case 'ema_trend': {
      const f = ctx.ema(c.fast)[i];
      const s = ctx.ema(c.slow)[i];
      return ok(f, s) && (c.dir === 'bull' ? f > s : f < s);
    }
    case 'price_vs_ema': {
      const e = ctx.ema(c.period)[i];
      return ok(e) && (c.side === 'above' ? b.close > e : b.close < e);
    }
    case 'ema_cross': {
      const f = ctx.ema(c.fast);
      const s = ctx.ema(c.slow);
      if (i < 1 || !ok(f[i], s[i], f[i - 1], s[i - 1])) return false;
      return c.dir === 'up'
        ? f[i - 1] <= s[i - 1] && f[i] > s[i]
        : f[i - 1] >= s[i - 1] && f[i] < s[i];
    }
    case 'rsi': {
      const r = ctx.rsi(c.period)[i];
      return ok(r) && (c.op === '<' ? r < c.value : r > c.value);
    }
    case 'rsi_turn': {
      const r = ctx.rsi(c.period);
      if (i < 1 || !ok(r[i], r[i - 1])) return false;
      return c.dir === 'up'
        ? r[i - 1] < c.level && r[i] >= c.level
        : r[i - 1] > c.level && r[i] <= c.level;
    }
    case 'breakout': {
      if (c.dir === 'up') {
        const h = highestBefore(bars, i, c.lookback);
        return ok(h) && b.close > h;
      }
      const l = lowestBefore(bars, i, c.lookback);
      return ok(l) && b.close < l;
    }
    case 'pullback': {
      const e = ctx.ema(c.period)[i];
      const a = ctx.atr(14)[i];
      if (!ok(e, a)) return false;
      const tol = c.atrTolerance * a;
      return c.side === 'above'
        ? b.low <= e + tol && b.close > e
        : b.high >= e - tol && b.close < e;
    }
    case 'adx_min': {
      const v = ctx.adx(c.period)[i];
      return ok(v) && v >= c.min;
    }
    case 'atr_min': {
      const a = ctx.atr(c.period)[i];
      return ok(a) && a / pipSize(symbol) >= c.minPips;
    }
    case 'macd_hist': {
      const h = ctx.macd().hist[i];
      return ok(h) && (c.dir === 'positive' ? h > 0 : h < 0);
    }
    case 'candle':
      return c.dir === 'up' ? b.close > b.open : b.close < b.open;
    default:
      return false;
  }
}

/** Is this bar inside one of the strategy's trading windows (UTC, "HH:MM")? Empty list means always. */
export function inSession(def, tMs, tfMs = TIMEFRAMES_MS[def.timeframe]) {
  if (!def.sessions?.length) return true;
  const d = new Date(tMs + tfMs); // the bar has closed: this is the moment the signal exists
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  const mins = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  return def.sessions.some(({ from, to }) =>
    mins(from) <= mins(to) ? m >= mins(from) && m <= mins(to) : m >= mins(from) || m <= mins(to),
  );
}

/** Warm-up: the bars needed before every rule has real numbers. */
export function warmupBars(def) {
  let n = 60;
  const seen = [...(def.long?.conditions ?? []), ...(def.short?.conditions ?? [])];
  for (const c of seen) n = Math.max(n, (c.slow ?? c.period ?? c.lookback ?? 0) * 3, 40);
  return Math.min(n, 400);
}

/**
 * Check the strategy on the bar that just closed. Returns a signal, or null.
 * @returns {null | {
 *   direction: 'buy'|'sell', entryZone: {from: number, to: number}, stopLoss: number,
 *   takeProfits: number[], riskDistance: number, validBars: number, validUntilMs: number,
 *   publishedAtMs: number, atr: number, met: string[], timeframe: string
 * }}
 */
export function buildSignal(def, ctx, i) {
  const tfMs = TIMEFRAMES_MS[def.timeframe];
  const b = ctx.bars[i];
  if (!b || !inSession(def, b.t, tfMs)) return null;
  const a = ctx.atr(14)[i];
  if (!ok(a) || a <= 0) return null;

  for (const dir of ['long', 'short']) {
    if (def.directions !== 'both' && def.directions !== dir) continue;
    const rules = def[dir]?.conditions ?? [];
    if (!rules.length) continue;
    if (!rules.every((c) => checkCondition(c, ctx, i, def.symbol))) continue;

    const long = dir === 'long';
    const mid = b.close;
    const half = (def.entry?.zoneAtr ?? 0.1) * a;
    let stop;
    if (def.stop.type === 'atr')
      stop = long
        ? mid - def.stop.mult * (ctx.atr(def.stop.period)[i] ?? a)
        : mid + def.stop.mult * (ctx.atr(def.stop.period)[i] ?? a);
    else if (def.stop.type === 'pips')
      stop = long
        ? mid - def.stop.pips * pipSize(def.symbol)
        : mid + def.stop.pips * pipSize(def.symbol);
    else {
      const swing = long
        ? lowestBefore(ctx.bars, i + 1, def.stop.lookback)
        : highestBefore(ctx.bars, i + 1, def.stop.lookback);
      if (swing == null) return null;
      stop = long ? swing - def.stop.bufferAtr * a : swing + def.stop.bufferAtr * a;
    }
    const risk = Math.abs(mid - stop);
    // The entry zone must sit on the right side of the stop, (the whole zone must be above a long stop, below a short one).
    if (!(risk > half)) continue;
    const takeProfits = def.targets.map((t) => (long ? mid + t.r * risk : mid - t.r * risk));
    return {
      direction: long ? 'buy' : 'sell',
      entryZone: { from: mid - half, to: mid + half },
      stopLoss: stop,
      takeProfits,
      riskDistance: risk,
      validBars: def.validBars,
      publishedAtMs: b.t + tfMs,
      validUntilMs: b.t + tfMs * (def.validBars + 1),
      atr: a,
      met: rules.map((c) => describeCondition(c)),
      timeframe: def.timeframe,
    };
  }
  return null;
}

// ---------- describing, in plain words ----------

export function describeCondition(c) {
  switch (c.type) {
    case 'ema_trend':
      return `The ${c.fast}-bar average is ${c.dir === 'bull' ? 'above' : 'below'} the ${c.slow}-bar average`;
    case 'price_vs_ema':
      return `Price closes ${c.side} the ${c.period}-bar average`;
    case 'ema_cross':
      return `The ${c.fast}-bar average just crossed ${c.dir === 'up' ? 'above' : 'below'} the ${c.slow}-bar average`;
    case 'rsi':
      return `RSI(${c.period}) is ${c.op === '<' ? 'below' : 'above'} ${c.value}`;
    case 'rsi_turn':
      return `RSI(${c.period}) turns ${c.dir === 'up' ? 'back above' : 'back below'} ${c.level}`;
    case 'breakout':
      return `Price closes ${c.dir === 'up' ? 'above the highest high' : 'below the lowest low'} of the last ${c.lookback} bars`;
    case 'pullback':
      return `Price pulls back to the ${c.period}-bar average (within ${c.atrTolerance} ATR) and closes ${c.side} it`;
    case 'adx_min':
      return `Trend strength (ADX ${c.period}) is at least ${c.min}`;
    case 'atr_min':
      return `The market is moving at least ${c.minPips} pips per bar (ATR ${c.period})`;
    case 'macd_hist':
      return `The MACD histogram is ${c.dir}`;
    case 'candle':
      return `The bar closed ${c.dir}`;
    default:
      return c.type;
  }
}

/** The whole strategy as sentences a person can check against what they meant. */
export function describeStrategy(def) {
  const out = [
    `${def.name}: trades ${def.symbol} on the ${def.timeframe} chart, checking each time a bar closes.`,
  ];
  const side = (key, word) => {
    if (def.directions !== 'both' && def.directions !== key) return;
    const rules = def[key]?.conditions ?? [];
    out.push(
      rules.length
        ? `It goes ${word} when ALL of these are true: ${rules.map((c) => describeCondition(c)).join('; ')}.`
        : `It never goes ${word} (no rules).`,
    );
  };
  side('long', 'long (buy)');
  side('short', 'short (sell)');
  const s = def.stop;
  out.push(
    s.type === 'atr'
      ? `The stop loss is ${s.mult} times the average bar range (ATR ${s.period}) away.`
      : s.type === 'pips'
        ? `The stop loss is ${s.pips} pips away.`
        : `The stop loss goes just beyond the last ${s.lookback} bars' swing (plus ${s.bufferAtr} ATR).`,
  );
  out.push(
    `Targets: ${def.targets.map((t, i) => `TP${i + 1} at ${t.r}R`).join(', ')} (1R is the distance to the stop).`,
  );
  out.push(
    def.sessions?.length
      ? `Only between ${def.sessions.map((x) => `${x.from} and ${x.to}`).join(' and ')} UTC.`
      : 'At any time of day.',
  );
  out.push(
    `Each signal expires after ${def.validBars} bars. Risk per trade: ${def.risk.riskPct}% of the account, at most ${def.risk.maxOpen} open, stop for the day at a ${def.risk.dailyLossPct}% loss.`,
  );
  out.push(
    def.filters?.newsBlackoutMinutes
      ? `No new trades within ${def.filters.newsBlackoutMinutes} minutes of marked high-impact news.`
      : 'No news blackout.',
  );
  out.push(
    def.ai?.enabled
      ? `The AI reviews each signal and can ${def.ai.mode === 'veto' ? 'skip or shrink it' : 'comment on it'}; it needs ${def.ai.minConfidence}% confidence to approve.`
      : 'The AI layer is off: rules only.',
  );
  return out;
}
