import { createRequire } from 'node:module';

const MIN = 60_000;

/**
 * Live price feed: 1-minute candles read through a master account's MetaApi connection.
 * `MetatraderAccount.getHistoricalCandles(symbol, timeframe, startTime, limit)` was checked
 * against the installed SDK (metaapi.cloud-sdk). It loads BACKWARDS from `startTime`, at most
 * 1000 candles a call, so we page back from the end of the range until we pass its start.
 * It has not been run against a real account.
 */
export function createLivePrices({ token, getAccountId, sdk }) {
  const lib = sdk ?? createRequire(import.meta.url)('metaapi.cloud-sdk');
  const MetaApi = lib.default ?? lib;
  const api = new MetaApi(token);

  async function account() {
    const id = await getAccountId();
    if (!id) throw new Error('No deployed master account is available for the price feed');
    return api.metatraderAccountApi.getAccount(id);
  }

  return {
    kind: 'live',
    async candles(symbol, fromMs, toMs) {
      const acc = await account();
      const out = new Map();
      let cursor = new Date(toMs);
      for (let page = 0; page < 20; page++) {
        const got = await acc.getHistoricalCandles(symbol, '1m', cursor, 1000);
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
