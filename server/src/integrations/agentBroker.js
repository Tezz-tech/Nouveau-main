import { createRequire } from 'node:module';
import { env } from '../config/env.js';

// A plain `require` bound to this file, so Vercel's file tracer can see the SDK is needed and ships it.
const require = createRequire(import.meta.url);
const OK_CODES = new Set([0, 10008, 10009, 10010, 10025]);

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
    async candles(id, symbol, limit) {
      const { account } = await connection(id);
      const got = await account.getHistoricalCandles(symbol, '15m', new Date(), limit);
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
    async deals(id, positionId) {
      const { conn } = await connection(id);
      const out = await conn.getDealsByPosition(positionId);
      return out.deals ?? out ?? [];
    },
  };
}

/** A simulated broker (METAAPI_MODE=mock and tests): a demo account with a gently moving market. */
export function createMockBroker({ type = 'ACCOUNT_TRADE_MODE_DEMO' } = {}) {
  const base = { XAUUSD: 2650, EURUSD: 1.085, GBPUSD: 1.27 };
  const positions = new Map();
  const closed = new Map();
  let balance = 10_000;
  let n = 0;
  const last = (s) => base[s.replace(/m$/, '')] ?? 100;
  return {
    kind: 'mock',
    positionsMap: positions,
    provision: async () => 'mock-agent-account',
    state: async () => ({ state: 'DEPLOYED', connected: true }),
    reset: async () => {},
    remove: async () => {},
    info: async () => ({ type, currency: 'USD', balance, equity: balance, broker: 'Simulated' }),
    positions: async () => [...positions.values()],
    symbols: async () => ['XAUUSDm', 'EURUSDm', 'GBPUSDm'],
    spec: async (_id, s) => ({
      contractSize: s.startsWith('XAU') ? 100 : 100_000,
      volumeStep: 0.01,
      minVolume: 0.01,
      digits: s.startsWith('XAU') ? 2 : 5,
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
