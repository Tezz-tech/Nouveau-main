/**
 * SAMPLE strategy data for development, the marketing preview and the database seed script.
 * Everything here is synthetic. It must never be presented as a real track record: the UI shows a
 * "sample data" notice while `isSampleData` is true. Prices and fee percentages are placeholders
 * until the operator sets real ones.
 */
import {
  totalReturnPct,
  maxDrawdownPct,
  drawdownSeries,
  monthlyReturns,
  bestWorstMonth,
  profitFactor,
  winRate,
  histogram,
} from './stats.js';

export const isSampleData = true;

/**
 * Fixed end of the sample history, so prerendered HTML and the browser always agree. Real data
 * (Phase 3) replaces this; until then the sample simply ends on this date.
 */
export const SAMPLE_END_DATE = new Date('2026-10-31T21:00:00Z');

/** Small deterministic PRNG so the same seed always gives the same history. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY = 86400;

/**
 * Strategy definitions. `model` drives the synthetic trade generator:
 * win probability, average win/loss (percent of account per trade), trades per weekday,
 * average hold in minutes.
 */
export const STRATEGY_DEFS = [
  {
    slug: 'gold-steady',
    name: 'Gold Steady',
    tagline: 'Patient, low-risk trading on gold with small positions.',
    riskLevel: 2,
    markets: ['XAUUSD'],
    style: 'Swing, a few trades a day',
    timeframe: 'H1',
    minBalanceUsd: 300,
    plans: [
      { interval: 'monthly', priceUsdCents: 2900 },
      { interval: 'quarterly', priceUsdCents: 7500 },
    ],
    performanceFeePct: 25,
    copiers: 1204,
    seed: 11,
    model: { p: 0.62, win: 0.34, loss: 0.4, perDay: 1.2, holdMin: 210, symbols: ['XAUUSD'] },
    whatItDoes:
      'Trades gold only. It looks for calm, repeatable moves, takes small positions and cuts losing trades early. It trades a few times a day and tends to have smaller swings than the other strategies.',
    badMonth:
      'Even this strategy has losing months. Gold can move sharply on news, and the bot can take several small losses in a row before a good week.',
  },
  {
    slug: 'fx-trend',
    name: 'FX Trend',
    tagline: 'Follows the big currency moves on the major pairs.',
    riskLevel: 3,
    markets: ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'],
    style: 'Trend following, about one trade a day',
    timeframe: 'H4',
    minBalanceUsd: 500,
    plans: [
      { interval: 'monthly', priceUsdCents: 3900 },
      { interval: 'quarterly', priceUsdCents: 9900 },
    ],
    performanceFeePct: 25,
    copiers: 612,
    seed: 23,
    model: {
      p: 0.42,
      win: 0.85,
      loss: 0.52,
      perDay: 1.0,
      holdMin: 1100,
      symbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'],
    },
    whatItDoes:
      'Trades the major currency pairs and tries to ride long moves. It loses on more than half its trades but aims to win bigger than it loses, so long sideways stretches can feel slow.',
    badMonth:
      'When markets drift sideways, a trend strategy takes a string of small losses. Expect flat or negative months, sometimes several in a row.',
  },
  {
    slug: 'index-swing',
    name: 'Index Swing',
    tagline: 'A handful of trades a week on the big stock indices.',
    riskLevel: 3,
    markets: ['US30', 'NAS100', 'GER40'],
    style: 'Swing, a few trades a week',
    timeframe: 'H4',
    minBalanceUsd: 500,
    plans: [
      { interval: 'monthly', priceUsdCents: 3900 },
      { interval: 'quarterly', priceUsdCents: 9900 },
    ],
    performanceFeePct: 25,
    copiers: 298,
    seed: 37,
    model: {
      p: 0.5,
      win: 0.78,
      loss: 0.54,
      perDay: 0.6,
      holdMin: 1900,
      symbols: ['US30', 'NAS100', 'GER40'],
    },
    whatItDoes:
      'Trades a few stock indices, holding positions for a day or more. It trades less often than the others and each trade matters more.',
    badMonth:
      'Indices can gap overnight, so a losing trade can lose more than planned. Bad months here tend to come from one or two big moves.',
  },
  {
    slug: 'momentum-burst',
    name: 'Momentum Burst',
    tagline: 'Aggressive, fast trades on gold and the Nasdaq. Bigger swings.',
    riskLevel: 5,
    markets: ['XAUUSD', 'NAS100'],
    style: 'Short-term, many trades a day',
    timeframe: 'M15',
    minBalanceUsd: 1000,
    plans: [
      { interval: 'monthly', priceUsdCents: 4900 },
      { interval: 'quarterly', priceUsdCents: 12500 },
    ],
    performanceFeePct: 30,
    copiers: 187,
    seed: 53,
    model: {
      p: 0.4,
      win: 1.5,
      loss: 0.85,
      perDay: 1.4,
      holdMin: 55,
      symbols: ['XAUUSD', 'NAS100'],
    },
    whatItDoes:
      'Trades fast and hard on gold and the Nasdaq. It aims for large wins and accepts frequent small losses. It has the highest potential and the biggest drops.',
    badMonth:
      'This is the strategy most likely to lose a large share of your balance in a bad month. Only use money you can afford to see drop sharply.',
  },
];

/** Standard normal-ish number from the PRNG (Box-Muller). */
const gauss = (rnd) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());

/**
 * Generate trades then build the equity curve from them, so win rate, profit factor and drawdown
 * all agree with each other.
 */
function simulate(def, endSeconds, months) {
  const rnd = mulberry32(def.seed);
  const { p, win, loss, perDay, holdMin, symbols } = def.model;
  const days = Math.round(months * 30.4);
  const startDay = Math.floor(endSeconds / DAY) * DAY - days * DAY;

  let equity = 100;
  const curve = [];
  const trades = [];
  for (let d = 0; d <= days; d++) {
    const t = startDay + d * DAY;
    const dow = new Date(t * 1000).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    // Whole number of trades today with mean `perDay`.
    const n = Math.floor(perDay) + (rnd() < perDay - Math.floor(perDay) ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const isWin = rnd() < p;
      // Size varies trade to trade; mean stays at the configured average.
      const size = (isWin ? win : loss) * (0.45 + rnd() * 1.1) * (1 + 0.15 * gauss(rnd));
      const pnlPct = isWin ? size : -size;
      const open = t + Math.floor(rnd() * 14 * 3600) + 3600;
      const hold = Math.max(5, Math.round(holdMin * (0.4 + rnd() * 1.2)));
      equity *= 1 + pnlPct / 100;
      trades.push({
        symbol: symbols[Math.floor(rnd() * symbols.length)],
        side: rnd() < 0.5 ? 'buy' : 'sell',
        openedAt: open,
        closedAt: open + hold * 60,
        pnlPct,
        holdMin: hold,
      });
    }
    curve.push({ t: t + DAY - 1, v: equity });
  }
  return { curve, trades };
}

/**
 * Build the full sample dataset.
 * @param {{endDate?: Date, months?: number}} [opts] `endDate` pins the history end (tests)
 */
export function generateStrategies({ endDate = SAMPLE_END_DATE, months = 24 } = {}) {
  const endSeconds = Math.floor(endDate.getTime() / 1000);
  return STRATEGY_DEFS.map((def) => {
    const { curve, trades } = simulate(def, endSeconds, months);
    const pnls = trades.map((t) => t.pnlPct);
    const monthly = monthlyReturns(curve);
    const { best, worst } = bestWorstMonth(monthly);
    const last12 = curve.filter((p) => p.t >= endSeconds - 365 * DAY);
    return {
      slug: def.slug,
      name: def.name,
      tagline: def.tagline,
      riskLevel: def.riskLevel,
      markets: def.markets,
      style: def.style,
      timeframe: def.timeframe,
      minBalanceUsd: def.minBalanceUsd,
      plans: def.plans,
      performanceFeePct: def.performanceFeePct,
      copiers: def.copiers,
      whatItDoes: def.whatItDoes,
      badMonth: def.badMonth,
      equity: curve,
      drawdown: drawdownSeries(curve),
      monthly,
      distribution: histogram(pnls, 0.25),
      recentTrades: trades.slice(-12).reverse(),
      stats: {
        totalReturnPct: totalReturnPct(curve),
        last12MonthsReturnPct: totalReturnPct(last12),
        maxDrawdownPct: maxDrawdownPct(curve),
        winRatePct: winRate(pnls) * 100,
        profitFactor: profitFactor(pnls),
        trades: trades.length,
        avgHoldMin: Math.round(trades.reduce((a, t) => a + t.holdMin, 0) / trades.length),
        bestMonth: best,
        worstMonth: worst,
        profitableMonthsPct: (monthly.filter((m) => m.pct > 0).length / monthly.length) * 100,
      },
    };
  });
}
