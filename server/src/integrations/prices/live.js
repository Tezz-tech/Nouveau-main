import { createRequire } from 'node:module';

// A plain `require` bound to this file, so Vercel's file tracer can see the SDK is needed and ships it.
const require = createRequire(import.meta.url);

const MIN = 60_000;
/** Our timeframe names to the ones MetaApi's historical candles accept (checked against the SDK docs). */
const METAAPI_TF = { M15: '15m', H1: '1h', H4: '4h' };

/**
 * Live price feed: candles read through a master account's MetaApi connection.
 * `MetatraderAccount.getHistoricalCandles(symbol, timeframe, startTime, limit)` was checked
 * against the installed SDK (metaapi.cloud-sdk). It loads BACKWARDS from `startTime`, at most
 * 1000 candles a call, so we page back from the end of the range until we pass its start.
 * It has not been run against a real account.
 */
export function createLivePrices({ token, getAccountId, sdk, brokerSymbol }) {
  const lib = sdk ?? require('metaapi.cloud-sdk');
  const MetaApi = lib.default ?? lib;
  const api = new MetaApi(token);

  async function account() {
    const id = await getAccountId();
    if (!id) throw new Error('No deployed master account is available for the price feed');
    return { id, acc: await api.metatraderAccountApi.getAccount(id) };
  }

  async function page(symbol, tf, fromMs, toMs, maxPages) {
    const { id, acc } = await account();
    // The broker may know the market by another name (XAUUSDm); ask for it by that one.
    const name = (await brokerSymbol?.(id, symbol)) ?? symbol;
    const out = new Map();
    let cursor = new Date(toMs);
    for (let p = 0; p < maxPages; p++) {
      const got = await acc.getHistoricalCandles(name, tf, cursor, 1000);
      if (!got?.length) break;
      for (const c of got) {
        const t = new Date(c.time).getTime();
        if (t >= fromMs && t < toMs)
          out.set(t, { t, open: c.open, high: c.high, low: c.low, close: c.close });
      }
      const oldest = Math.min(...got.map((c) => new Date(c.time).getTime()));
      if (oldest <= fromMs || got.length < 1000) break;
      cursor = new Date(oldest - 1);
    }
    return [...out.values()].sort((a, b) => a.t - b.t);
  }

  return {
    kind: 'live',
    candles: (symbol, fromMs, toMs) => page(symbol, '1m', fromMs, toMs, 20),
    /** Bars at a strategy timeframe, straight from the broker (no rebuilding from minutes). */
    bars: (symbol, timeframe, fromMs, toMs) => {
      const tf = METAAPI_TF[timeframe];
      if (!tf) throw new Error(`Unknown timeframe ${timeframe}`);
      return page(symbol, tf, fromMs, toMs, 10);
    },
    async latest(symbols, now = Date.now()) {
      const out = {};
      for (const s of symbols) {
        const list = await this.candles(s, now - 10 * MIN, now);
        const last = list.at(-1);
        if (last) out[s] = { price: last.close, at: last.t + MIN };
      }
      return out;
    },
  };
}
