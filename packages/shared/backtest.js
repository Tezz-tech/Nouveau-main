/**
 * Backtester: replays a strategy over past bars and grades every signal with the SAME rules the
 * platform uses for live predictions (`advancePrediction`), so a backtest and a live record mean the
 * same thing. Pure and deterministic.
 *
 * What it does NOT know, and the result says so: news blackouts, the AI layer's judgement, the real
 * spread at the time, slippage beyond the cost you give it, and the order of events inside a single
 * bar. Where a bar touches both the stop and a target it counts the stop, so results lean pessimistic.
 */
import { advancePrediction, pipSize, riskDistance } from './predictions.js';
import { TIMEFRAMES_MS, buildSignal, createContext, warmupBars } from './strategy.js';

/** Typical all-in cost of a round trip (spread plus slippage plus commission), in pips. Placeholders: set real ones. */
export const DEFAULT_COST_PIPS = Object.freeze({ XAUUSD: 3, EURUSD: 1, GBPUSD: 1.4, USDJPY: 1.2 });

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** What a test on past prices must show before rules may be approved. */
export const BACKTEST_PASS = Object.freeze({
  minTrades: 30,
  minProfitFactor: 1.2,
  maxDrawdownPct: 15,
});

/** The pass or fail verdict on a backtest result, with the reason for each check. */
export function judgeBacktest(r, need = BACKTEST_PASS) {
  const later = r.outOfSample?.avgR;
  const checks = [
    {
      label: `At least ${need.minTrades} trades`,
      value: `${r.trades}`,
      ok: r.trades >= need.minTrades,
    },
    { label: 'Makes money after costs', value: `${r.avgR ?? '–'} R a trade`, ok: r.avgR > 0 },
    {
      label: `Profit factor ${need.minProfitFactor} or better`,
      value: `${r.profitFactor ?? '–'}`,
      // No losing trade leaves the factor undefined; that is not a failure if money was made.
      ok: r.profitFactor == null ? r.avgR > 0 : r.profitFactor >= need.minProfitFactor,
    },
    {
      label: `Worst drop no more than ${need.maxDrawdownPct}%`,
      value: `${r.maxDrawdownPct}%`,
      ok: r.maxDrawdownPct <= need.maxDrawdownPct,
    },
    {
      label: 'Still makes money on the latest 30% of trades',
      value: `${later ?? '–'} R a trade`,
      ok: later > 0,
    },
  ];
  return { passed: checks.every((c) => c.ok), checks };
}

function stats(trades, riskPct, startEquity = 10_000) {
  if (!trades.length)
    return {
      trades: 0,
      wins: 0,
      losses: 0,
      winRatePct: null,
      avgR: null,
      totalR: 0,
      profitFactor: null,
      maxDrawdownR: 0,
      longestLosingRun: 0,
      returnPct: 0,
      maxDrawdownPct: 0,
    };
  const rs = trades.map((t) => t.r);
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r < 0);
  const grossWin = wins.reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
  let cum = 0;
  let peak = 0;
  let ddR = 0;
  let equity = startEquity;
  let peakEq = startEquity;
  let ddPct = 0;
  let run = 0;
  let longest = 0;
  for (const r of rs) {
    cum += r;
    peak = Math.max(peak, cum);
    ddR = Math.max(ddR, peak - cum);
    equity *= 1 + (riskPct / 100) * r;
    peakEq = Math.max(peakEq, equity);
    ddPct = Math.max(ddPct, ((peakEq - equity) / peakEq) * 100);
    run = r < 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: round((wins.length / trades.length) * 100, 1),
    avgR: round(cum / trades.length),
    totalR: round(cum),
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
    maxDrawdownR: round(ddR),
    longestLosingRun: longest,
    returnPct: round((equity / startEquity - 1) * 100, 1),
    maxDrawdownPct: round(ddPct, 1),
  };
}

/**
 * @param {object} def a valid strategy definition
 * @param {{t:number,open:number,high:number,low:number,close:number}[]} bars oldest first
 * @param {{costPips?: number, startEquity?: number, source?: string, now?: Date}} [opts]
 */
export function runBacktest(
  def,
  bars,
  { costPips = DEFAULT_COST_PIPS[def.symbol] ?? 2, startEquity = 10_000, source = 'unknown' } = {},
) {
  const tfMs = TIMEFRAMES_MS[def.timeframe];
  const warm = warmupBars(def);
  const ctx = createContext(bars);
  const trades = [];
  let signals = 0;
  let notFilled = 0;
  const open = []; // trades still unresolved: { endIndex, direction }

  for (let i = warm; i < bars.length - 1; i++) {
    // forget trades that finished before this bar
    for (let k = open.length - 1; k >= 0; k--) if (open[k].endIndex <= i) open.splice(k, 1);
    const sig = buildSignal(def, ctx, i);
    if (!sig) continue;
    signals++;
    if (open.length >= def.risk.maxOpen || open.some((o) => o.direction === sig.direction))
      continue; // no stacking

    const prediction = {
      symbol: def.symbol,
      direction: sig.direction,
      entryZone: sig.entryZone,
      stopLoss: sig.stopLoss,
      takeProfits: sig.takeProfits,
      status: 'pending',
      publishedAt: new Date(sig.publishedAtMs),
      validUntil: new Date(sig.validUntilMs),
    };
    const future = [];
    for (let j = i + 1; j < bars.length && bars[j].t < sig.validUntilMs; j++) future.push(bars[j]);
    const graded = advancePrediction(prediction, future, new Date(sig.validUntilMs), {
      candleMs: tfMs,
    });
    const triggered = graded.triggeredAt != null;
    if (!triggered) {
      notFilled++;
      continue;
    }
    const stopPips = riskDistance(prediction) / pipSize(def.symbol);
    const gross = graded.outcome?.resultR ?? 0;
    const r = gross - costPips / stopPips;
    const endAt = graded.outcome?.resolvedAt
      ? new Date(graded.outcome.resolvedAt).getTime()
      : sig.validUntilMs;
    let endIndex = i + 1;
    while (endIndex < bars.length && bars[endIndex].t < endAt) endIndex++;
    open.push({ endIndex, direction: sig.direction });
    trades.push({
      t: bars[i].t,
      closedAt: endAt,
      direction: sig.direction,
      entry: (sig.entryZone.from + sig.entryZone.to) / 2,
      stopLoss: sig.stopLoss,
      takeProfits: sig.takeProfits,
      status: graded.status,
      grossR: round(gross),
      r: round(r, 3),
    });
  }

  // Judge on data the rules were not built around: the first 70% of the signals and the last 30%.
  const cut = Math.floor(trades.length * 0.7);
  const inSample = trades.slice(0, cut);
  const outSample = trades.slice(cut);
  const all = stats(trades, def.risk.riskPct, startEquity);

  let equity = startEquity;
  const curve = [];
  for (const tr of trades) {
    equity *= 1 + (def.risk.riskPct / 100) * tr.r;
    curve.push({ t: Math.floor(tr.closedAt / 1000), v: round(equity, 2) });
  }

  const warnings = [];
  if (source === 'mock')
    warnings.push(
      'This ran on simulated prices, so the numbers mean nothing about the real market. Use the live price feed.',
    );
  if (trades.length < 30)
    warnings.push(
      `Only ${trades.length} trades. Fewer than about 30 cannot tell luck from skill; test a longer period.`,
    );
  const a = stats(inSample, def.risk.riskPct, startEquity);
  const b = stats(outSample, def.risk.riskPct, startEquity);
  if (a.trades >= 10 && b.trades >= 10 && a.avgR > 0 && b.avgR < a.avgR * 0.5)
    warnings.push(
      'The later 30% of trades did much worse than the earlier 70%. That is the usual look of a strategy fitted to the past.',
    );
  if (all.avgR != null && all.avgR <= 0)
    warnings.push('Average result per trade is not positive after costs.');
  warnings.push(
    'Not modelled: news blackouts, the AI layer, real spreads at the time, and order of events inside a bar (a bar that touches both stop and target counts as a stop).',
  );

  return {
    symbol: def.symbol,
    timeframe: def.timeframe,
    bars: bars.length,
    from: bars[0]?.t,
    to: bars.at(-1)?.t,
    source,
    costPips,
    signals,
    notFilled,
    ...all,
    inSample: a,
    outOfSample: b,
    curve,
    trades: trades.length,
    tradeList: trades.slice(-200),
    warnings,
  };
}
