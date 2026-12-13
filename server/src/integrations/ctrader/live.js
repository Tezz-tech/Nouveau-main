/**
 * cTrader Open API over its JSON WebSocket (port 5036). Message numbers and enums come from
 * Spotware's published .proto files (github.com/spotware/openapi-proto-messages).
 * Not yet run against cTrader's servers: it needs an application's client id and secret.
 */
const HOSTS = { demo: 'wss://demo.ctraderapi.com:5036', live: 'wss://live.ctraderapi.com:5036' };
const AUTH_URL = 'https://id.ctrader.com/my/settings/openapi/grantingaccess/';
const TOKEN_URL = 'https://openapi.ctrader.com/apps/token';

const T = {
  HEARTBEAT: 51,
  PROXY_ERROR: 50,
  APP_AUTH: 2100,
  ACCOUNT_AUTH: 2102,
  NEW_ORDER: 2106,
  AMEND_SLTP: 2110,
  CLOSE_POSITION: 2111,
  ASSET_LIST: 2112,
  SYMBOLS_LIST: 2114,
  SYMBOL_BY_ID: 2116,
  TRADER: 2121,
  RECONCILE: 2124,
  EXECUTION: 2126,
  ORDER_ERROR: 2132,
  DEAL_LIST: 2133,
  ERROR: 2142,
  TOKEN_INVALIDATED: 2147,
  ACCOUNTS_BY_TOKEN: 2149,
  ACCOUNT_DISCONNECT: 2164,
  UNREALIZED_PNL: 2187,
};

/** Enums may arrive as numbers or as names. */
const is = (value, number, name) => value === number || value === name;
const money = (value, digits = 2) => Number(value ?? 0) / 10 ** digits;

/** "EUR/USD", "EURUSD" and Exness's "EURUSDm" are the same market. */
export const symbolKey = (name) =>
  String(name ?? '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 6)
    .toUpperCase();

export class CtraderError extends Error {
  constructor(code, description = '') {
    super(description ? `${code}: ${description}` : code);
    this.name = 'CtraderError';
    this.ctraderCode = code;
  }
}

/** One socket per environment (demo or live), shared by every account on it. */
function createConnection({ url, clientId, clientSecret, WebSocketImpl, timeoutMs }) {
  let socket;
  let ready;
  let heartbeat;
  let seq = 0;
  const pending = new Map();
  const authed = new Map(); // ctid -> access token

  const drop = (reason) => {
    clearInterval(heartbeat);
    socket = undefined;
    ready = undefined;
    authed.clear();
    for (const p of pending.values()) p.reject(new CtraderError('CONNECTION_LOST', reason));
    pending.clear();
  };

  const send = (payloadType, payload, done) =>
    new Promise((resolve, reject) => {
      const clientMsgId = `nv-${++seq}`;
      const timer = setTimeout(() => {
        pending.delete(clientMsgId);
        reject(new CtraderError('TIMEOUT', `no answer to message ${payloadType}`));
      }, timeoutMs);
      const settle = (fn) => (value) => {
        clearTimeout(timer);
        pending.delete(clientMsgId);
        fn(value);
      };
      pending.set(clientMsgId, { resolve: settle(resolve), reject: settle(reject), done });
      socket.send(JSON.stringify({ clientMsgId, payloadType, payload }));
    });

  const onMessage = (event) => {
    let msg;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }
    const { payloadType, payload = {}, clientMsgId } = msg;
    if (payloadType === T.ACCOUNT_DISCONNECT) authed.delete(String(payload.ctidTraderAccountId));
    if (payloadType === T.TOKEN_INVALIDATED)
      for (const id of payload.ctidTraderAccountIds ?? []) authed.delete(String(id));
    const waiting = pending.get(clientMsgId);
    if (!waiting) return;
    if ([T.ERROR, T.PROXY_ERROR, T.ORDER_ERROR].includes(payloadType))
      return waiting.reject(new CtraderError(payload.errorCode, payload.description));
    if (!waiting.done) return waiting.resolve(payload);
    const outcome = waiting.done(payload, payloadType);
    if (outcome === undefined) return; // an earlier step of the same request
    if (outcome instanceof Error) return waiting.reject(outcome);
    waiting.resolve(outcome);
  };

  const open = () => {
    ready ??= new Promise((resolve, reject) => {
      const ws = new WebSocketImpl(url);
      socket = ws;
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', () => {
        if (socket === ws) drop('socket closed');
        reject(new CtraderError('CONNECTION_LOST', 'could not connect'));
      });
      ws.addEventListener('error', () => {});
      ws.addEventListener('open', () => {
        heartbeat = setInterval(
          () => ws.send(JSON.stringify({ payloadType: T.HEARTBEAT, payload: {} })),
          10_000,
        );
        heartbeat.unref?.();
        send(T.APP_AUTH, { clientId, clientSecret }).then(resolve, (err) => {
          ws.close();
          drop(err.message);
          reject(err);
        });
      });
    });
    return ready;
  };

  return {
    async request(payloadType, payload, done) {
      await open();
      return send(payloadType, payload, done);
    },
    /** Send a request on behalf of an account, authorising it on this socket first. */
    async forAccount(acc, payloadType, payload = {}, done) {
      await open();
      const ctidTraderAccountId = Number(acc.ctid);
      if (authed.get(String(acc.ctid)) !== acc.accessToken) {
        await send(T.ACCOUNT_AUTH, { ctidTraderAccountId, accessToken: acc.accessToken }).catch(
          (err) => {
            if (err.ctraderCode !== 'ALREADY_LOGGED_IN') throw err;
          },
        );
        authed.set(String(acc.ctid), acc.accessToken);
      }
      return send(payloadType, { ctidTraderAccountId, ...payload }, done);
    },
  };
}

/** Wait for the fill (orders) or the replacement (stop changes) among the execution events. */
const executed = (wanted) => (payload, type) => {
  if (type !== T.EXECUTION) return undefined;
  const e = payload.executionType;
  if (is(e, 7, 'ORDER_REJECTED')) return new CtraderError(payload.errorCode ?? 'ORDER_REJECTED');
  return wanted.some(([n, name]) => is(e, n, name)) ? payload : undefined;
};
const FILLED = [[3, 'ORDER_FILLED']];
const CHANGED = [
  [2, 'ORDER_ACCEPTED'],
  [4, 'ORDER_REPLACED'],
];

export function createLiveCtrader({
  clientId,
  clientSecret,
  fetchImpl = fetch,
  WebSocketImpl = globalThis.WebSocket,
  timeoutMs = 20_000,
}) {
  const connections = new Map();
  const conn = (isLive) => {
    const env = isLive ? 'live' : 'demo';
    if (!connections.has(env))
      connections.set(
        env,
        createConnection({ url: HOSTS[env], clientId, clientSecret, WebSocketImpl, timeoutMs }),
      );
    return connections.get(env);
  };
  const call = (acc, type, payload, done) => conn(acc.isLive).forAccount(acc, type, payload, done);

  async function token(params) {
    const query = new URLSearchParams({
      ...params,
      client_id: clientId,
      client_secret: clientSecret,
    });
    const res = await fetchImpl(`${TOKEN_URL}?${query}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await res.json().catch(() => ({}));
    if (!body.accessToken)
      throw new CtraderError(body.errorCode ?? `HTTP_${res.status}`, body.description);
    return {
      accessToken: body.accessToken,
      refreshToken: body.refreshToken,
      expiresAt: new Date(Date.now() + Number(body.expiresIn ?? 0) * 1000),
    };
  }

  return {
    kind: 'live',

    authUrl: (redirectUri) =>
      `${AUTH_URL}?${new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, scope: 'trading', product: 'web' })}`,
    exchange: (code, redirectUri) =>
      token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
    refresh: (refreshToken) => token({ grant_type: 'refresh_token', refresh_token: refreshToken }),

    async listAccounts(accessToken) {
      const res = await conn(false).request(T.ACCOUNTS_BY_TOKEN, { accessToken });
      return (res.ctidTraderAccount ?? []).map((a) => ({
        ctid: String(a.ctidTraderAccountId),
        isLive: Boolean(a.isLive),
        login: String(a.traderLogin ?? a.ctidTraderAccountId),
        broker: a.brokerTitleShort,
      }));
    },

    async trader(acc) {
      const { trader } = await call(acc, T.TRADER, {});
      const { asset = [] } = await call(acc, T.ASSET_LIST, {});
      const balance = money(trader.balance, trader.moneyDigits ?? 2);
      const pnl = await call(acc, T.UNREALIZED_PNL, {});
      const floating = (pnl.positionUnrealizedPnL ?? []).reduce(
        (sum, p) => sum + money(p.netUnrealizedPnL, pnl.moneyDigits ?? 2),
        0,
      );
      return {
        balance,
        equity: balance + floating,
        currency: asset.find((a) => String(a.assetId) === String(trader.depositAssetId))?.name,
        leverage: trader.leverageInCents ? trader.leverageInCents / 100 : undefined,
        broker: trader.brokerName,
        hedged: trader.accountType === undefined || is(trader.accountType, 0, 'HEDGED'),
        tradeAllowed:
          trader.accessRights === undefined || is(trader.accessRights, 0, 'FULL_ACCESS'),
      };
    },

    async symbols(acc, names) {
      const list = (await call(acc, T.SYMBOLS_LIST, {})).symbol ?? [];
      const wanted = list.filter(
        (s) => s.enabled !== false && names.includes(symbolKey(s.symbolName)),
      );
      if (!wanted.length) return new Map();
      const full = (
        await call(acc, T.SYMBOL_BY_ID, { symbolId: wanted.map((s) => Number(s.symbolId)) })
      ).symbol;
      return new Map(
        wanted.map((s) => {
          const d = (full ?? []).find((f) => String(f.symbolId) === String(s.symbolId)) ?? {};
          return [
            symbolKey(s.symbolName),
            {
              id: String(s.symbolId),
              digits: d.digits ?? 5,
              lotSize: Number(d.lotSize),
              minVolume: Number(d.minVolume),
              stepVolume: Number(d.stepVolume),
              maxVolume: Number(d.maxVolume),
            },
          ];
        }),
      );
    },

    async positions(acc) {
      const res = await call(acc, T.RECONCILE, {});
      return (res.position ?? []).map((p) => ({
        positionId: String(p.positionId),
        symbolId: String(p.tradeData.symbolId),
        volume: Number(p.tradeData.volume),
        side: is(p.tradeData.tradeSide, 2, 'SELL') ? 'sell' : 'buy',
        label: p.tradeData.label,
        price: p.price,
        stopLoss: p.stopLoss,
        takeProfit: p.takeProfit,
      }));
    },

    /** Market order. Volume is in protocol units (hundredths of a unit). */
    async open(acc, { symbolId, side, volume, label }) {
      const order = {
        symbolId: Number(symbolId),
        orderType: 1,
        tradeSide: side === 'sell' ? 2 : 1,
        volume,
        label,
      };
      const e = await call(acc, T.NEW_ORDER, order, executed(FILLED));
      return {
        positionId: String(e.position?.positionId ?? e.deal?.positionId),
        price: e.deal?.executionPrice ?? e.position?.price,
      };
    },

    async amend(acc, { positionId, stopLoss, takeProfit }) {
      const change = {
        positionId: Number(positionId),
        ...(stopLoss ? { stopLoss } : {}),
        ...(takeProfit ? { takeProfit } : {}),
      };
      await call(acc, T.AMEND_SLTP, change, executed(CHANGED));
    },

    async close(acc, { positionId, volume }) {
      const request = { positionId: Number(positionId), volume };
      await call(acc, T.CLOSE_POSITION, request, executed(FILLED));
    },

    /** What closed since `from`, one entry per closing deal. */
    async closedDeals(acc, from, till = new Date()) {
      const out = [];
      const WEEK = 7 * 86_400_000; // the API limits how long one request may span
      for (let start = from.getTime(); start < till.getTime(); start += WEEK) {
        const res = await call(acc, T.DEAL_LIST, {
          fromTimestamp: start,
          toTimestamp: Math.min(start + WEEK, till.getTime()),
          maxRows: 1000,
        });
        for (const d of res.deal ?? []) {
          const c = d.closePositionDetail;
          if (!c) continue;
          const digits = c.moneyDigits ?? 2;
          out.push({
            positionId: String(d.positionId),
            time: new Date(Number(d.executionTimestamp)),
            price: d.executionPrice,
            profit: money(c.grossProfit, digits),
            swap: money(c.swap, digits),
            commission: money(c.commission, digits),
          });
        }
      }
      return out;
    },
  };
}
