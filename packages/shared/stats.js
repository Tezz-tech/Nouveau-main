/**
 * Performance statistics over an equity curve. Pure functions, shared by the API (strategy
 * stats jobs) and the client (charts and preview data).
 * An equity curve is `[{ t: unixSeconds, v: equity }]`, oldest first.
 */

/** Total return over the curve, in percent. */
export function totalReturnPct(eq) {
  if (eq.length < 2) return 0;
  return (eq.at(-1).v / eq[0].v - 1) * 100;
}

/** Drawdown at each point as a negative percent from the running peak (0 at new highs). */
export function drawdownSeries(eq) {
  let peak = -Infinity;
  return eq.map(({ t, v }) => {
    peak = Math.max(peak, v);
    return { t, v: v >= peak || peak <= 0 ? 0 : (v / peak - 1) * 100 };
  });
}

/** Largest peak-to-trough fall, as a positive percent. */
export function maxDrawdownPct(eq) {
  return Math.abs(Math.min(0, ...drawdownSeries(eq).map((p) => p.v)));
}

/**
 * Calendar-month returns. A month's return is measured from the previous month's last point
 * (or the first point of the curve for the first month).
 * @returns {{year: number, month: number, pct: number}[]} month is 0-11
 */
export function monthlyReturns(eq) {
  if (eq.length < 2) return [];
  const out = [];
  let prevClose = eq[0].v;
  let key = null;
  let last = eq[0].v;
  for (const { t, v } of eq) {
    const d = new Date(t * 1000);
    const k = d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (key !== null && k !== key) {
      out.push({ year: Math.floor(key / 12), month: key % 12, pct: (last / prevClose - 1) * 100 });
      prevClose = last;
    }
    key = k;
    last = v;
  }
  out.push({ year: Math.floor(key / 12), month: key % 12, pct: (last / prevClose - 1) * 100 });
  return out;
}

/** Best and worst calendar month. */
export function bestWorstMonth(months) {
  const sorted = [...months].sort((a, b) => a.pct - b.pct);
  return { worst: sorted[0], best: sorted.at(-1) };
}

/** Gross profit / gross loss over a list of trade results. Infinity if there are no losses. */
export function profitFactor(pnls) {
  const win = pnls.filter((p) => p > 0).reduce((a, b) => a + b, 0);
  const loss = -pnls.filter((p) => p < 0).reduce((a, b) => a + b, 0);
  return loss === 0 ? (win > 0 ? Infinity : 0) : win / loss;
}

export const winRate = (pnls) => (pnls.length ? pnls.filter((p) => p > 0).length / pnls.length : 0);

/**
 * Histogram of trade results for a distribution chart.
 * @param {number[]} pnls
 * @param {number} bucketSize
 * @returns {{from: number, to: number, count: number}[]}
 */
export function histogram(pnls, bucketSize) {
  if (!pnls.length) return [];
  const lo = Math.floor(Math.min(...pnls) / bucketSize);
  const hi = Math.floor(Math.max(...pnls) / bucketSize);
  const buckets = Array.from({ length: hi - lo + 1 }, (_, i) => ({
    from: (lo + i) * bucketSize,
    to: (lo + i + 1) * bucketSize,
    count: 0,
  }));
  for (const p of pnls) buckets[Math.floor(p / bucketSize) - lo].count++;
  return buckets;
}
