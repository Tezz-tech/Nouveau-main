/**
 * Performance-fee maths. Pure functions only: no database, no clock, no I/O.
 *
 * All money is integer minor units (cents, kobo). Profit and the high-water mark are in the
 * account's own currency; conversion to what a provider charges happens once, at charge time.
 *
 * The rule (per subscription, one account + one strategy):
 *   cumulative  = running total of realised net profit since the subscription started
 *   feeBase     = max(0, cumulative - highWaterMark)
 *   fee         = feeBase x feePct
 *   if fee > 0:  highWaterMark = cumulative.  Otherwise the mark stays where it was.
 * "Net" is profit + swap + commission of trades that are closed. Floating P&L never counts.
 */

/** Fee periods are aligned to the calendar (UTC). Allowed lengths divide a year evenly. */
export const FEE_PERIOD_MONTHS = Object.freeze([1, 2, 3, 6, 12]);

/** Net result of one closed trade, in minor units. */
export const tradeNet = (t) => (t.profit ?? 0) + (t.swap ?? 0) + (t.commission ?? 0);

/** Percentage -> basis points, so 27.5% is exactly 2750 and never a float multiplication. */
export function pctToBps(pct) {
  if (!(pct >= 0 && pct <= 100)) throw new RangeError('feePct must be between 0 and 100');
  return Math.round(pct * 100);
}

/** Round half up for non-negative values. Money is never negative here. */
const roundDiv = (numerator, denominator) =>
  Math.floor((numerator * 2 + denominator) / (denominator * 2));

/**
 * One period's fee.
 * @param {object} p
 * @param {number} p.cumulativeBefore  running net profit before this period
 * @param {number} p.hwmBefore         high-water mark before this period
 * @param {number} p.periodNet         realised net profit in this period (can be negative)
 * @param {number} p.feePct            for example 25 or 27.5
 */
export function computeFee({ cumulativeBefore, hwmBefore, periodNet, feePct }) {
  for (const [k, v] of Object.entries({ cumulativeBefore, hwmBefore, periodNet }))
    if (!Number.isInteger(v)) throw new TypeError(`${k} must be an integer (minor units)`);
  const cumulativeAfter = cumulativeBefore + periodNet;
  const feeBase = Math.max(0, cumulativeAfter - hwmBefore);
  const fee = feeBase > 0 ? roundDiv(feeBase * pctToBps(feePct), 10_000) : 0;
  // The mark only moves when a fee is actually charged. A loss never lowers it, and a recovery
  // that stays below it charges nothing, so nobody pays twice for the same profit.
  const hwmAfter = fee > 0 ? cumulativeAfter : hwmBefore;
  return { cumulativeBefore, periodNet, cumulativeAfter, hwmBefore, hwmAfter, feeBase, fee };
}

/**
 * Add up a list of closed trades into the statement figures.
 * @param {{profit?: number, swap?: number, commission?: number}[]} trades
 */
export function summariseTrades(trades) {
  let gross = 0;
  let swap = 0;
  let commission = 0;
  let wins = 0;
  for (const t of trades) {
    gross += t.profit ?? 0;
    swap += t.swap ?? 0;
    commission += t.commission ?? 0;
    if (tradeNet(t) > 0) wins++;
  }
  return {
    count: trades.length,
    wins,
    profit: gross,
    swap,
    commission,
    net: gross + swap + commission,
  };
}

// ---------- periods ----------

const monthIndex = (d) => d.getUTCFullYear() * 12 + d.getUTCMonth();
const boundaryFromIndex = (i) => new Date(Date.UTC(Math.floor(i / 12), i % 12, 1));

function assertMonths(months) {
  if (!FEE_PERIOD_MONTHS.includes(months))
    throw new RangeError(`period must be one of ${FEE_PERIOD_MONTHS.join(', ')} months`);
}

/** The latest period boundary at or before `date` (first instant of a calendar period, UTC). */
export function boundaryAtOrBefore(date, months = 1) {
  assertMonths(months);
  return boundaryFromIndex(Math.floor(monthIndex(date) / months) * months);
}

/** The first period boundary strictly after `date`. This is where the period containing it ends. */
export function boundaryAfter(date, months = 1) {
  assertMonths(months);
  return boundaryFromIndex((Math.floor(monthIndex(date) / months) + 1) * months);
}

/** "2026-03" for a one-month period, "2026-01..03" for longer ones. Stable and sortable. */
export function periodLabel(end, months = 1) {
  const last = new Date(end.getTime() - 1);
  const pad = (n) => String(n + 1).padStart(2, '0');
  if (months === 1) return `${last.getUTCFullYear()}-${pad(last.getUTCMonth())}`;
  const first = boundaryFromIndex(monthIndex(last) - (months - 1));
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth())}..${pad(last.getUTCMonth())}`;
}

/**
 * Every regular period end that has passed and not yet been closed: boundaries after `since`
 * and at or before `upTo`. A subscription started mid-month gets a short first period.
 */
export function dueBoundaries(since, upTo, months = 1, limit = 36) {
  const out = [];
  let b = boundaryAfter(since, months);
  while (b <= upTo && out.length < limit) {
    out.push(b);
    b = boundaryAfter(b, months);
  }
  return out;
}

/** Start of the period that ends at `end` (a regular boundary or a final close time). */
export function periodStartFor(end, startedAt, months = 1) {
  const start = boundaryAtOrBefore(new Date(end.getTime() - 1), months);
  return startedAt > start ? startedAt : start;
}

// ---------- currency ----------

/**
 * What to charge for a fee, converted once at charge time.
 *
 * `toUsd` is US dollars per one unit of the account currency (for example 1.08 for EUR).
 * `usdNgnRate` is naira per dollar. Naira accounts are charged in kobo exactly as calculated
 * rather than being converted to dollars and back, which would round twice.
 * @returns {{usdCents: number, kobo: number, toUsd: number, usdNgnRate: number}}
 */
export function feeCharge({ feeMinor, currency, toUsd, usdNgnRate }) {
  if (!Number.isInteger(feeMinor) || feeMinor < 0)
    throw new RangeError('feeMinor must be a non-negative integer');
  if (!(usdNgnRate > 0)) throw new RangeError('usdNgnRate must be positive');
  if (currency === 'NGN') {
    // 1 kobo = 1 / (100 x rate) dollars = 1 / rate cents.
    return {
      usdCents: Math.round(feeMinor / usdNgnRate),
      kobo: feeMinor,
      toUsd: 1 / usdNgnRate,
      usdNgnRate,
    };
  }
  if (currency !== 'USD' && !(toUsd > 0)) throw new RangeError(`no exchange rate for ${currency}`);
  const usdCents = currency === 'USD' ? feeMinor : Math.round(feeMinor * toUsd);
  return {
    usdCents,
    kobo: Math.round(usdCents * usdNgnRate),
    toUsd: currency === 'USD' ? 1 : toUsd,
    usdNgnRate,
  };
}

// ---------- explaining ----------

const money = (minor, currency) =>
  `${currency} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The formula for a statement as plain sentences, so the app, emails and support all say the
 * same thing. Takes the figures stored on a FeeStatement.
 */
export function explainStatement(s) {
  const c = s.currency;
  const lines = [
    `Net realised profit this period: ${money(s.periodNet, c)}.`,
    `Your total since you started: ${money(s.cumulativeAfter, c)}. Your previous peak (high-water mark): ${money(s.hwmBefore, c)}.`,
  ];
  if (s.feeBase > 0) {
    lines.push(
      `You are ${money(s.feeBase, c)} above your previous peak, and the fee is ${s.feePct}% of that: ${money(s.fee, c)}.`,
      `Your new peak is ${money(s.hwmAfter, c)}.`,
    );
  } else if (s.periodNet < 0) {
    lines.push('This period lost money, so there is no fee, and your peak stays where it was.');
  } else {
    lines.push(
      'You have not yet gone above your previous peak, so there is no fee. You never pay twice for recovering a loss.',
    );
  }
  return lines;
}
