/**
 * Technical indicators. Pure functions over arrays. Every series has the same length as its input
 * and holds `null` until there is enough data, so a rule can never read a half-warmed value.
 * Bars are `{t, open, high, low, close}` (t = open time in ms), oldest first.
 */

/** Simple moving average. */
export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** Exponential moving average, seeded with the simple average of the first `n` values. */
export function ema(values, n) {
  const out = new Array(values.length).fill(null);
  if (values.length < n) return out;
  const k = 2 / (n + 1);
  let prev = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Relative strength index (Wilder smoothing), 0 to 100. */
export function rsi(closes, n = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  const at = () => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
  out[n] = at();
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = at();
  }
  return out;
}

/** True range of each bar. */
export function trueRange(bars) {
  return bars.map((b, i) =>
    i === 0
      ? b.high - b.low
      : Math.max(
          b.high - b.low,
          Math.abs(b.high - bars[i - 1].close),
          Math.abs(b.low - bars[i - 1].close),
        ),
  );
}

/** Average true range (Wilder smoothing), in price units. */
export function atr(bars, n = 14) {
  const out = new Array(bars.length).fill(null);
  if (bars.length < n) return out;
  const tr = trueRange(bars);
  let prev = tr.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < bars.length; i++) {
    prev = (prev * (n - 1) + tr[i]) / n;
    out[i] = prev;
  }
  return out;
}

/** Average directional index (Wilder): how strong a trend is, 0 to 100, not which way. */
export function adx(bars, n = 14) {
  const out = new Array(bars.length).fill(null);
  if (bars.length < n * 2) return out;
  const tr = trueRange(bars);
  const plus = [0];
  const minus = [0];
  for (let i = 1; i < bars.length; i++) {
    const up = bars[i].high - bars[i - 1].high;
    const down = bars[i - 1].low - bars[i].low;
    plus.push(up > down && up > 0 ? up : 0);
    minus.push(down > up && down > 0 ? down : 0);
  }
  const sum = (a, from, to) => a.slice(from, to).reduce((x, y) => x + y, 0);
  let sTr = sum(tr, 1, n + 1);
  let sPlus = sum(plus, 1, n + 1);
  let sMinus = sum(minus, 1, n + 1);
  const dx = [];
  const dxAt = () => {
    const pdi = sTr === 0 ? 0 : (100 * sPlus) / sTr;
    const mdi = sTr === 0 ? 0 : (100 * sMinus) / sTr;
    return pdi + mdi === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / (pdi + mdi);
  };
  dx[n] = dxAt();
  for (let i = n + 1; i < bars.length; i++) {
    sTr = sTr - sTr / n + tr[i];
    sPlus = sPlus - sPlus / n + plus[i];
    sMinus = sMinus - sMinus / n + minus[i];
    dx[i] = dxAt();
  }
  let prev = sum(dx, n, 2 * n) / n;
  out[2 * n - 1] = prev;
  for (let i = 2 * n; i < bars.length; i++) {
    prev = (prev * (n - 1) + dx[i]) / n;
    out[i] = prev;
  }
  return out;
}

/** MACD line, signal line and histogram. */
export function macd(closes, fast = 12, slow = 26, signal = 9) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => (f[i] == null || s[i] == null ? null : f[i] - s[i]));
  const start = line.findIndex((v) => v != null);
  const sig = new Array(closes.length).fill(null);
  if (start >= 0) {
    const e = ema(line.slice(start), signal);
    e.forEach((v, j) => (sig[start + j] = v));
  }
  const hist = line.map((v, i) => (v == null || sig[i] == null ? null : v - sig[i]));
  return { line, signal: sig, hist };
}

/** Highest value of `pick(bar)` over the `n` bars before index `i` (not including `i`). */
export function highestBefore(bars, i, n, pick = (b) => b.high) {
  if (i < n) return null;
  let m = -Infinity;
  for (let j = i - n; j < i; j++) m = Math.max(m, pick(bars[j]));
  return m;
}
export function lowestBefore(bars, i, n, pick = (b) => b.low) {
  if (i < n) return null;
  let m = Infinity;
  for (let j = i - n; j < i; j++) m = Math.min(m, pick(bars[j]));
  return m;
}
