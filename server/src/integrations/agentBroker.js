import { createRequire } from 'node:module';
import { env } from '../config/env.js';

// A plain `require` bound to this file, so Vercel's file tracer can see the SDK is needed and ships it.
const require = createRequire(import.meta.url);
const OK_CODES = new Set([0, 10008, 10009, 10010, 10025]);

/** Brokers add suffixes (Exness calls gold "XAUUSDm"). */
export const resolveSymbol = (list, base) =>
  list.find((s) => s === base) ??
  list.find((s) => s.startsWith(base)) ??
  (base === 'XAUUSD' ? list.find((s) => s.startsWith('GOLD')) : undefined);

/** The AI agent's view of one MetaTrader account, through MetaApi. */
export function createLiveBroker({ token, region, sdk }) {
  const lib = sdk ?? require('metaapi.cloud-sdk');
  const api = new (lib.default ?? lib)(token);
  const accounts = () => api.metatraderAccountApi;
  const connections = new Map();

  const connection = async (id) => {
    if (!connections.has(id))
      connections.set(
        id,
        (async () => {
          const account = await accounts().getAccount(id);
          const conn = account.getRPCConnection();
          await conn.connect();
          await conn.waitSynchronized(60);
          return { account, conn };
        })().catch((err) => {
          connections.delete(id);
          throw err;
        }),
      );
    return connections.get(id);
  };
  const checked = (res) => {
    if (!OK_CODES.has(res.numericCode))
      throw new Error(`Broker refused: ${res.message ?? res.stringCode ?? res.numericCode}`);
    return res;
  };

  return {
    kind: 'live',
    async provision({ name, platform, server, login, password }) {
      const account = await accounts().createAccount({
        name,
        type: 'cloud-g2',
        platform,
        server,
        login: String(login),
        password,
        magic: 776655,
        region,
        reliability: 'regular', // a demo account does not need the dearer "high reliability" setting
      });
      if (account.state !== 'DEPLOYED' && account.state !== 'DEPLOYING') await account.deploy();
      return account.id;
    },
    async state(id) {
      const a = await accounts().getAccount(id);
      return { state: a.state, connected: a.connectionStatus === 'CONNECTED' };
    },
    reset: async (id) => {
      connections.delete(id);
    },
    async remove(id) {
      connections.delete(id);
      await (await accounts().getAccount(id)).remove();
    },
    info: async (id) => (await connection(id)).conn.getAccountInformation(),
    positions: async (id) => (await connection(id)).conn.getPositions(),
    symbols: async (id) => (await connection(id)).conn.getSymbols(),
    spec: async (id, symbol) => (await connection(id)).conn.getSymbolSpecification(symbol),
    price: async (id, symbol) => (await connection(id)).conn.getSymbolPrice(symbol, false),
    async candles(id, symbol, limit, timeframe = '15m') {
      const { account } = await connection(id);
      const got = await account.getHistoricalCandles(symbol, timeframe, new Date(), limit);
      return (got ?? [])
        .map((c) => ({
          t: new Date(c.time).getTime(),
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
        .sort((a, b) => a.t - b.t);
    },
    async order(id, { side, symbol, lots, stopLoss, takeProfit }) {
      const { conn } = await connection(id);
      const place = side === 'buy' ? conn.createMarketBuyOrder : conn.createMarketSellOrder;
      const res = checked(
        await place.call(conn, symbol, lots, stopLoss, takeProfit, { comment: 'ai-agent' }),
      );
      return { positionId: String(res.positionId ?? res.orderId) };
    },
    async close(id, positionId) {
      const { conn } = await connection(id);
      checked(await conn.closePosition(positionId, {}));
    },
    async modifyStop(id, positionId, { stopLoss, takeProfit }) {
      const { conn } = await connection(id);
      checked(await conn.modifyPosition(positionId, stopLoss, takeProfit));
    },
    async deals(id, positionId) {
      const { conn } = await connection(id);
      const out = await conn.getDealsByPosition(positionId);
      return out.deals ?? out ?? [];
    },
  };
}

/** A simulated broker (METAAPI_MODE=mock and tests): a demo account with a gently moving market. */
export function createMockBroker({ type = 'ACCOUNT_TRADE_MODE_DEMO' } = {}) {
  const base = {
    XAUUSD: 2650,
    EURUSD: 1.085,
    GBPUSD: 1.27,
    USDJPY: 150.2,
    AUDUSD: 0.655,
    USDCAD: 1.36,
    NZDUSD: 0.6,
    USDCHF: 0.88,
  };
  const prices = new Map(); // tests and simulations can move a price
  let accounts = 0;
  const positions = new Map();
  const closed = new Map();
  let balance = 10_000;
  let n = 0;
  const last = (s) => prices.get(s.replace(/m$/, '')) ?? base[s.replace(/m$/, '')] ?? 100;
  return {
    kind: 'mock',
    positionsMap: positions,
    // One id per call, so two agent accounts (one per tier) never share a position list.
    provision: async () =>
      ++accounts === 1 ? 'mock-agent-account' : `mock-agent-account-${accounts}`,
    setPrice: (symbol, price) => prices.set(symbol, price),
    state: async () => ({ state: 'DEPLOYED', connected: true }),
    reset: async () => {},
    remove: async () => {},
    info: async () => ({ type, currency: 'USD', balance, equity: balance, broker: 'Simulated' }),
    positions: async () =>
      [...positions.values()].map((p) => {
        const price = last(p.symbol);
        const move = (p.side === 'buy' ? price - p.openPrice : p.openPrice - price) * p.volume;
        return { ...p, currentPrice: price, profit: Math.round(move * 100) / 100 };
      }),
    symbols: async () => Object.keys(base).map((s) => `${s}m`),
    spec: async (_id, s) => ({
      contractSize: s.startsWith('XAU') ? 100 : 100_000,
      volumeStep: 0.01,
      minVolume: 0.01,
      digits: s.startsWith('XAU') ? 2 : s.includes('JPY') ? 3 : 5,
    }),
    price: async (_id, s) => ({ bid: last(s), ask: last(s) * 1.00005 }),
    async candles(_id, s, limit) {
      const p = last(s);
      const now = Math.floor(Date.now() / 900_000) * 900_000;
      return Array.from({ length: limit }, (_, i) => {
        const c = p * (1 - (limit - i) * 0.00004 + Math.sin(i / 4) * 0.0006);
        return {
          t: now - (limit - 1 - i) * 900_000,
          open: c,
          high: c * 1.0008,
          low: c * 0.9992,
          close: c,
        };
      });
    },
    async order(_id, { side, symbol, lots, stopLoss, takeProfit }) {
      const id = `mock-${++n}`;
      const openPrice = last(symbol);
      positions.set(id, {
        id,
        symbol,
        side,
        volume: lots,
        openPrice,
        stopLoss,
        takeProfit,
        profit: 0,
      });
      return { positionId: id };
    },
    async modifyStop(_id, positionId, { stopLoss, takeProfit }) {
      const p = positions.get(positionId);
      if (p) Object.assign(p, { stopLoss, takeProfit: takeProfit ?? p.takeProfit });
    },
    async close(_id, positionId, profit = -4.2) {
      const p = positions.get(positionId);
      if (!p) return;
      positions.delete(positionId);
      balance += profit;
      closed.set(positionId, [
        { entryType: 'DEAL_ENTRY_OUT', profit, swap: 0, commission: 0, price: p.openPrice },
      ]);
    },
    deals: async (_id, positionId) => closed.get(positionId) ?? [],
  };
}

let instance = null;
export function getAgentBroker() {
  instance ??=
    env.METAAPI_MODE === 'live'
      ? createLiveBroker({ token: env.METAAPI_TOKEN, region: env.METAAPI_REGION })
      : createMockBroker();
  return instance;
}
export const setAgentBroker = (b) => {
  instance = b;
};
