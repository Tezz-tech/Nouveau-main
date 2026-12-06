import { createRequire } from 'node:module';

// A plain `require` bound to this file, so Vercel's file tracer can see the SDK is needed and ships it.
const require = createRequire(import.meta.url);

/** Paper: places nothing. The account is a stand-in so risk checks still run. */
export const paperExecutor = () => ({
  kind: 'paper',
  account: async () => ({ openPositions: 0, equity: undefined, dayLossPct: null }),
  open: async () => ({ ok: false, reason: 'paper executor places no orders' }),
});

const OK_CODES = new Set([0, 10008, 10009, 10010, 10025]);
const floorTo = (v, step) => Math.floor(v / step + 1e-9) * step;

/**
 * Lots from risk. Valid only where a price move is worth a fixed number of account dollars:
 * a symbol quoted in USD on a USD account (XAUUSD, EURUSD, GBPUSD). Anything else is refused
 * rather than guessed.
 *   lots = (equity * risk%) / (stop distance * contract size)
 */
export function lotSize({ equity, riskPct, riskDistance, spec }) {
  const raw = (equity * (riskPct / 100)) / (riskDistance * spec.contractSize);
  const step = spec.volumeStep || 0.01;
  const lots = Math.min(spec.maxVolume ?? 100, floorTo(raw, step));
  return lots >= (spec.minVolume ?? step) ? Number(lots.toFixed(2)) : 0;
}

/**
 * Orders on the master account through MetaApi's RPC connection (names checked against the
 * installed SDK's type definitions; NOT run against a real account). One market order per
 * take-profit level, the volume split between them, every order with the stop loss attached.
 */
export function metaApiExecutor({ token, accountId, sdk }) {
  const lib = sdk ?? require('metaapi.cloud-sdk');
  const api = new (lib.default ?? lib)(token);
  let conn;
  const connect = async () => {
    if (conn) return conn;
    const account = await api.metatraderAccountApi.getAccount(accountId);
    conn = account.getRPCConnection();
    await conn.connect();
    await conn.waitSynchronized(60);
    return conn;
  };
  return {
    kind: 'metaapi',
    /** Release the broker connection. Needed when the process does not live on between runs. */
    async close() {
      const c = conn;
      conn = undefined;
      await c?.close?.().catch(() => {});
    },
    async account() {
      const c = await connect();
      const [info, positions] = await Promise.all([c.getAccountInformation(), c.getPositions()]);
      const dayLossPct = info.balance
        ? Math.max(0, ((info.balance - info.equity) / info.balance) * 100)
        : null;
      return {
        equity: info.equity,
        currency: info.currency,
        openPositions: positions.length,
        dayLossPct,
      };
    },
    async open({ symbol, signal, riskPct, comment }) {
      const c = await connect();
      const info = await c.getAccountInformation();
      if (info.currency !== 'USD' || !symbol.endsWith('USD'))
        return {
          ok: false,
          reason: `Sizing is only supported for USD-quoted symbols on a USD account (${symbol}, ${info.currency}).`,
        };
      const spec = await c.getSymbolSpecification(symbol);
      const total = lotSize({
        equity: info.equity,
        riskPct,
        riskDistance: signal.riskDistance,
        spec,
      });
      if (!total)
        return {
          ok: false,
          reason:
            'The account is too small to risk this much on one trade at the minimum lot size.',
        };
      const step = spec.volumeStep || 0.01;
      const each = floorTo(total / signal.takeProfits.length, step);
      const legs =
        each >= (spec.minVolume ?? step)
          ? signal.takeProfits.map((tp) => ({ tp, lots: each }))
          : [{ tp: signal.takeProfits[0], lots: total }];
      const ids = [];
      for (const leg of legs) {
        const place = signal.direction === 'buy' ? c.createMarketBuyOrder : c.createMarketSellOrder;
        const res = await place.call(
          c,
          symbol,
          Number(leg.lots.toFixed(2)),
          signal.stopLoss,
          leg.tp,
          { comment, clientId: `${comment}-${ids.length}` },
        );
        if (!OK_CODES.has(res.numericCode))
          return { ok: false, reason: `Broker refused: ${res.stringCode ?? res.numericCode}`, ids };
        ids.push(res.orderId ?? res.positionId);
      }
      return { ok: true, lots: legs.reduce((a, l) => a + l.lots, 0), orders: legs.length, ids };
    },
  };
}
