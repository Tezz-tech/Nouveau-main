/**
 * The AI agent's risk rules. These are plain functions with no AI and no broker in them, because the
 * limits must be enforced by code: the AI may suggest a size or a trade, never override a limit.
 *
 * Two tiers share the rules and differ in the numbers:
 *   standard  trades gold and the major pairs, sizes each trade by a percentage of the account.
 *   micro     for small accounts: cheap pairs only, always the smallest trade (0.01 lot), and the
 *             risk is measured against a reference balance, because a broker's minimum trade size
 *             means a tiny account cannot be risked by a percentage.
 */

export const AGENT_TIERS = Object.freeze({
  standard: {
    tier: 'standard',
    label: 'Standard',
    slug: 'isi-ai-gold',
    strategyName: 'ISI AI Agent',
    symbols: ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'NZDUSD', 'USDCHF'],
    maxOpen: 3,
    maxNewPerScan: 2,
    // Per-trade risk, as a percentage of the account. The AI picks inside this range by setup.
    riskPct: { min: 0.25, max: 1, default: 0.5 },
    dailyLossPct: 3, // stop opening trades for the day after losing this much
    openRiskPct: 2.5, // the most that can be at risk across all open trades at once
    maxLots: 0.1,
    minAccountBalanceUsdCents: 10_000,
    tradeSizing: undefined, // copies scale by the customer's balance (the copy service's default)
  },
  micro: {
    tier: 'micro',
    label: 'Micro',
    slug: 'isi-ai-micro',
    strategyName: 'ISI AI Micro',
    symbols: ['AUDUSD', 'NZDUSD', 'EURUSD', 'USDCAD'],
    maxOpen: 2,
    maxNewPerScan: 1,
    riskPct: { min: 1, max: 3, default: 2 }, // of the reference balance
    referenceBalanceUsd: 100,
    fixedLots: 0.01,
    dailyLossPct: 6,
    openRiskPct: 5,
    maxLots: 0.01,
    minAccountBalanceUsdCents: 3_000,
    // Every customer copy is the smallest trade, whatever their balance.
    tradeSizing: { mode: 'fixedVolume', volume: 0.01 },
  },
});

export const TIER_KEYS = Object.keys(AGENT_TIERS);
export const ALL_AGENT_SYMBOLS = [...new Set(TIER_KEYS.flatMap((k) => AGENT_TIERS[k].symbols))];

export const tierOf = (key = 'standard') => {
  const t = AGENT_TIERS[key];
  if (!t) throw new RangeError(`unknown tier ${key}`);
  return t;
};

const NAMES = [
  [/\bgold\b/i, 'XAUUSD'],
  [/\bsilver\b/i, 'XAGUSD'],
  [/\beuro\b/i, 'EURUSD'],
  [/\b(pound|sterling|cable)\b/i, 'GBPUSD'],
  [/\byen\b/i, 'USDJPY'],
  [/\b(aussie|australian dollar)\b/i, 'AUDUSD'],
  [/\b(loonie|canadian dollar)\b/i, 'USDCAD'],
  [/\b(kiwi|new zealand dollar)\b/i, 'NZDUSD'],
  [/\b(franc|swissie)\b/i, 'USDCHF'],
  [/\bbitcoin\b/i, 'BTCUSD'],
  [/\b(ethereum|ether)\b/i, 'ETHUSD'],
];

/** The markets a typed request names: by symbol ("eurusd", "BTC/USD") or by everyday name ("gold"). */
export function marketsIn(text = '') {
  const found = NAMES.filter(([re]) => re.test(text)).map(([, s]) => s);
  for (const [, a, b] of text.matchAll(/\b([a-z]{3,5})\/?(usd)\b|\b(?:usd)\/?(?:jpy|cad|chf)\b/gi))
    if (a) found.push((a + b).toUpperCase());
  for (const [s] of text.matchAll(/\busd\/?(?:jpy|cad|chf)\b/gi))
    found.push(s.replace('/', '').toUpperCase());
  return [...new Set(found)];
}

/**
 * Whether a tier may trade a market. The standard agent takes any market the broker offers (the risk
 * is converted to US dollars before sizing); Micro keeps to its short list.
 */
export const canTrade = (tier, symbol) =>
  tierOf(tier).symbols.includes(symbol) ||
  (tier === 'standard' && /^[A-Z0-9._#-]{2,20}$/.test(symbol));

/** A broker's symbol without its account suffix: "XAUUSDm" and "EURUSD.r" become the plain name. */
export const plainSymbol = (name) =>
  name.replace(/\..*$/, '').replace(/(?<=[A-Z0-9])[a-z]{1,2}$/, '');

const r2 = (v) => Math.round(v * 100) / 100;

/** What the sizes are measured against: the whole account, or the fixed reference for the micro tier. */
export const riskBase = (tier, equity) => tierOf(tier).referenceBalanceUsd ?? equity;

/** The AI's suggested risk, held inside the tier's range. Anything unusable becomes the default. */
export function clampRisk(tier, suggested) {
  const { min, max, default: d } = tierOf(tier).riskPct;
  if (!Number.isFinite(suggested)) return d;
  return Math.min(max, Math.max(min, suggested));
}

/**
 * Lots and the money at risk for one trade.
 * `stopDistance` is the price distance to the stop; `contractSize` the units in one lot.
 * `ok` is false when even the smallest allowed trade is too big for this account.
 */
export function sizeTrade({ tier, equity, riskPct, stopDistance, contractSize, spec = {} }) {
  const cfg = tierOf(tier);
  const base = riskBase(tier, equity);
  const step = spec.volumeStep || 0.01;
  const min = spec.minVolume ?? step;
  const perLot = stopDistance * contractSize;
  if (!(perLot > 0)) return { ok: false, reason: 'No usable stop distance.', lots: 0, riskUsd: 0 };
  const pct = clampRisk(tier, riskPct);
  const target = (base * pct) / 100;

  let lots;
  if (cfg.fixedLots) lots = Math.max(min, cfg.fixedLots);
  else lots = Math.min(cfg.maxLots, Math.max(min, Math.floor(target / perLot / step) * step));
  lots = r2(lots);
  const riskUsd = r2(lots * perLot);
  const limit = cfg.fixedLots ? (base * cfg.riskPct.max) / 100 : target * 1.5;
  if (riskUsd > limit)
    return {
      ok: false,
      lots,
      riskUsd,
      riskPct: r2((riskUsd / base) * 100),
      reason: `The smallest trade would risk $${riskUsd.toFixed(2)}, more than this account should (limit $${r2(limit)}).`,
    };
  return { ok: true, lots, riskUsd, riskPct: r2((riskUsd / base) * 100) };
}

/**
 * May another trade be opened? Checks the number of open trades, the money already at risk, and
 * how much has been lost today.
 */
export function capsCheck({ tier, equity, openCount, openRiskUsd, newRiskUsd, todayPnlUsd }) {
  const cfg = tierOf(tier);
  const base = riskBase(tier, equity);
  const dailyLimit = (base * cfg.dailyLossPct) / 100;
  if (todayPnlUsd <= -dailyLimit)
    return {
      ok: false,
      reason: `Daily loss limit reached (down $${Math.abs(r2(todayPnlUsd)).toFixed(2)} today, limit $${r2(dailyLimit)}). No new trades until tomorrow.`,
    };
  if (openCount >= cfg.maxOpen)
    return { ok: false, reason: `Already ${openCount} trades open (the most is ${cfg.maxOpen}).` };
  const openLimit = (base * cfg.openRiskPct) / 100;
  if (openRiskUsd + newRiskUsd > openLimit)
    return {
      ok: false,
      reason: `Too much at risk at once ($${r2(openRiskUsd + newRiskUsd)} against a limit of $${r2(openLimit)}).`,
    };
  return { ok: true };
}

const dir = (side) => (side === 'buy' ? 1 : -1);

/** How far the trade has moved, in multiples of what it risked at the start (1 = it has made what it risked). */
export function rMultiple(t, price) {
  if (!(t.initialRisk > 0)) return 0;
  return ((price - t.openPrice) * dir(t.side)) / t.initialRisk;
}

/**
 * A better stop for an open trade, or null. At +1R the stop moves to break-even; at +2R it locks in
 * +1R. A stop only ever moves in the trade's favour.
 */
export function betterStop(t, price, digits = 5) {
  const r = rMultiple(t, price);
  let target = null;
  if (r >= 2) target = t.openPrice + dir(t.side) * t.initialRisk;
  else if (r >= 1) target = t.openPrice;
  if (target == null) return null;
  const improves = dir(t.side) === 1 ? target > t.stopLoss : target < t.stopLoss;
  return improves ? Number(target.toFixed(digits)) : null;
}

/**
 * Is the stop at or past the entry price? A stop is rounded to the pair's digits, so it may sit a
 * hair behind the unrounded entry; anything within 2% of the first risk counts as break-even.
 */
const atBreakEven = (t) => dir(t.side) * (t.stopLoss - t.openPrice) >= -0.02 * (t.initialRisk ?? 0);

/** Money still at risk on an open trade: nothing once its stop is at or past break-even. */
export function openRiskOf(t) {
  return atBreakEven(t) ? 0 : (t.riskUsd ?? 0);
}

/** May this winner be added to? Only once it is clearly working, protected, and not already added to. */
export function canAddTo(t, price) {
  return !t.added && atBreakEven(t) && rMultiple(t, price) >= 1.5;
}

/** Is a losing trade worth asking the AI about? Down at least half of what it risked, and not brand new. */
export function worthReviewing(t, price, now = Date.now()) {
  const heldMin = (now - new Date(t.openedAt).getTime()) / 60_000;
  return rMultiple(t, price) <= -0.5 && heldMin >= 20;
}
