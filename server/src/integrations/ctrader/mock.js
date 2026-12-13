/** A simulated cTrader, for development and tests. Same shape as the live client. */
const PRICES = {
  XAUUSD: 2650,
  EURUSD: 1.085,
  GBPUSD: 1.27,
  USDJPY: 150.2,
  AUDUSD: 0.655,
  USDCAD: 1.36,
  NZDUSD: 0.6,
  USDCHF: 0.88,
};
const lotSize = (s) => (s === 'XAUUSD' ? 10_000 : 10_000_000); // hundredths of a unit per lot

export function createMockCtrader({ balance = 10_000 } = {}) {
  const books = new Map(); // ctid -> { balance, floating, positions, closed, hedged }
  let n = 0;
  const book = (ctid) => {
    const key = String(ctid);
    if (!books.has(key))
      books.set(key, { balance, floating: 0, positions: new Map(), closed: [], hedged: true });
    return books.get(key);
  };
  const tokens = () => ({
    accessToken: `mock-access-${++n}`,
    refreshToken: `mock-refresh-${n}`,
    expiresAt: new Date(Date.now() + 30 * 86_400_000),
  });
  const api = {
    kind: 'mock',
    book,
    failAmend: false,
    loseReply: false,
    authUrl: (redirectUri) => `${redirectUri}?code=mock-code`,
    exchange: async (code) => {
      if (!code.startsWith('mock-code')) throw new Error('bad code');
      return tokens();
    },
    refresh: async () => tokens(),
    listAccounts: async () => [
      { ctid: '900001', isLive: false, login: '5000001', broker: 'Simulated cTrader' },
    ],
    trader: async (acc) => {
      const b = book(acc.ctid);
      return {
        balance: b.balance,
        equity: b.balance + b.floating,
        currency: 'USD',
        leverage: 100,
        broker: 'Simulated cTrader',
        hedged: b.hedged,
        tradeAllowed: true,
      };
    },
    symbols: async (_acc, names) =>
      new Map(
        names
          .filter((s) => PRICES[s])
          .map((s) => [
            s,
            {
              id: String(Object.keys(PRICES).indexOf(s) + 1),
              digits: s === 'XAUUSD' ? 2 : 5,
              lotSize: lotSize(s),
              minVolume: lotSize(s) / 100,
              stepVolume: lotSize(s) / 100,
              maxVolume: lotSize(s) * 100,
            },
          ]),
      ),
    positions: async (acc) => [...book(acc.ctid).positions.values()].map((p) => ({ ...p })),
    async open(acc, { symbolId, side, volume, label }) {
      const positionId = `ct-${++n}`;
      const price = Object.values(PRICES)[Number(symbolId) - 1];
      book(acc.ctid).positions.set(positionId, {
        positionId,
        symbolId,
        volume,
        side,
        label,
        price,
      });
      if (api.loseReply) throw new Error('TIMEOUT');
      return { positionId, price };
    },
    async amend(acc, { positionId, stopLoss, takeProfit }) {
      if (api.failAmend) throw new Error('TRADING_BAD_STOPS');
      Object.assign(book(acc.ctid).positions.get(positionId), { stopLoss, takeProfit });
    },
    async close(acc, { positionId }, profit = 5) {
      const b = book(acc.ctid);
      const p = b.positions.get(positionId);
      if (!p) return;
      b.positions.delete(positionId);
      b.balance += profit;
      b.closed.push({
        positionId,
        time: new Date(),
        price: p.price,
        profit,
        swap: 0,
        commission: 0,
      });
    },
    closedDeals: async (acc, from) => book(acc.ctid).closed.filter((d) => d.time >= from),
  };
  return api;
}
