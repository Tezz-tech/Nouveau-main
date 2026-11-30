const MIN = 60_000;
const TF_MS = { M15: 15 * MIN, H1: 60 * MIN, H4: 240 * MIN };
const BASE = { XAUUSD: 2000, XAGUSD: 24, EURUSD: 1.08, GBPUSD: 1.27, USDJPY: 150, BTCUSD: 60000 };

/** Deterministic pseudo-random number in [-1, 1) from an integer. */
function noise(n) {
  let x = (n ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (((x ^ (x >>> 16)) >>> 0) / 0xffffffff) * 2 - 1;
}
const seedOf = (symbol) => [...symbol].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) | 0, 7);

/**
 * Mock price feed: the same minute always gives the same candle, so grading is repeatable and a
 * running server and a test agree. `setCandles` / `setBars` replace a symbol's feed with exact data.
 * Prices wander gently; this is not market data and is never shown as if it were.
 */
export function createMockPrices() {
  const fixed = new Map();
  const fixedBars = new Map();
  const base = (symbol) => BASE[symbol] ?? 100;
  const priceAt = (symbol, minute) => {
    const b = base(symbol);
    const s = seedOf(symbol);
    return (
      b *
      (1 +
        0.004 * Math.sin(minute / 180 + (s % 7)) +
        0.0015 * Math.sin(minute / 37 + (s % 5)) +
        0.0004 * noise(minute + s))
    );
  };
  const minuteCandle = (symbol, m) => {
    const open = priceAt(symbol, m);
    const close = priceAt(symbol, m + 1);
    const wick = Math.abs(noise(m * 3 + seedOf(symbol))) * base(symbol) * 0.0002;
    return {
      t: m * MIN,
      open,
      close,
      high: Math.max(open, close) + wick,
      low: Math.min(open, close) - wick,
    };
  };
  return {
    kind: 'mock',
    /** @returns {Promise<{t: number, open: number, high: number, low: number, close: number}[]>} */
    async candles(symbol, fromMs, toMs) {
      const list = fixed.get(symbol);
      if (list) return list.filter((c) => c.t >= fromMs && c.t < toMs);
      const out = [];
      for (let t = Math.ceil(fromMs / MIN) * MIN; t < toMs && out.length < 20_000; t += MIN)
        out.push(minuteCandle(symbol, t / MIN));
      return out;
    },
    /** Bars at a strategy timeframe (M15, H1, H4), built from the same deterministic minutes. */
    async bars(symbol, timeframe, fromMs, toMs) {
      const override = fixedBars.get(`${symbol}:${timeframe}`);
      if (override) return override.filter((b) => b.t >= fromMs && b.t < toMs);
      const size = TF_MS[timeframe];
      if (!size) throw new Error(`Unknown timeframe ${timeframe}`);
      const out = [];
      for (
        let t = Math.ceil(fromMs / size) * size;
        t + size <= toMs && out.length < 5000;
        t += size
      ) {
        const mins = [];
        for (let k = 0; k < size / MIN; k++) mins.push(minuteCandle(symbol, t / MIN + k));
        out.push({
          t,
          open: mins[0].open,
          close: mins.at(-1).close,
          high: Math.max(...mins.map((c) => c.high)),
          low: Math.min(...mins.map((c) => c.low)),
        });
      }
      return out;
    },
    async latest(symbols, now = Date.now()) {
      const out = {};
      for (const s of symbols) {
        const [c] = (
          await this.candles(s, Math.floor(now / MIN) * MIN - MIN, Math.floor(now / MIN) * MIN)
        ).slice(-1);
        if (c) out[s] = { price: c.close, at: c.t + MIN };
      }
      return out;
    },
    // simulation controls
    setCandles(symbol, candles) {
      fixed.set(
        symbol,
        [...candles].sort((a, b) => a.t - b.t),
      );
    },
    setBars(symbol, timeframe, bars) {
      fixedBars.set(
        `${symbol}:${timeframe}`,
        [...bars].sort((a, b) => a.t - b.t),
      );
    },
    clear() {
      fixed.clear();
      fixedBars.clear();
    },
  };
}
