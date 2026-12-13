import { createRequire } from 'node:module';

// A plain `require` bound to this file, so Vercel's file tracer can see the SDK is needed and ships it.
const require = createRequire(import.meta.url);
import { MetaApiError } from './errors.js';

/**
 * Live MetaApi + CopyFactory adapter. Method and field names were checked against the installed
 * SDK (metaapi.cloud-sdk 29.x and metaapi.cloud-copyfactory-sdk 11.x), see docs/METAAPI.md.
 * It has NOT been run against a real MetaApi account (no key was available while building it):
 * the pure helpers below are unit-tested, and the call shapes are tested against a fake SDK.
 *
 * Note: the SDK must be loaded as CommonJS. `import 'metaapi.cloud-sdk'` resolves to its browser
 * build under native ESM and crashes.
 */

// ---------- pure helpers (unit-tested) ----------

/** Map an SDK error (or a connection failure message) onto our normalised codes. */
export function mapSdkError(err) {
  if (err instanceof MetaApiError) return err;
  const msg = String(err?.message ?? err ?? '');
  const name = err?.name ?? '';
  const status = err?.status;

  // Our own MetaApi plan has lapsed, run out of credit or been refused: nothing the user can fix.
  if (
    name === 'ForbiddenError' ||
    name === 'UnauthorizedError' ||
    [401, 402, 403].includes(status) ||
    /top[ -]?up|payment required|billing|insufficient (credit|account balance)|subscription.{0,30}(expired|ended|finished|inactive|cancell?ed)/i.test(
      msg,
    )
  )
    return new MetaApiError('service_down', msg);

  if (name === 'TooManyRequestsError' || status === 429) {
    const when = err?.metadata?.recommendedRetryTime ?? err?.recommendedRetryTime;
    const retryAfterMs = when ? Math.max(0, new Date(when).getTime() - Date.now()) : 5000;
    return new MetaApiError('rate_limited', msg, { retriable: true, retryAfterMs });
  }
  if (name === 'ConflictError' || status === 409) return new MetaApiError('account_exists', msg);
  if (name === 'NotFoundError' || status === 404) return new MetaApiError('not_found', msg);
  // Connection failures arrive as messages from the terminal/broker. Best-effort matching.
  if (/E_SRV_NOT_FOUND|server.{0,30}not found|no such server/i.test(msg))
    return new MetaApiError('server_not_found', msg);
  if (
    /E_AUTH|authori[sz]ation failed|invalid (account|password|credentials)|incorrect (login|password)/i.test(
      msg,
    )
  )
    return new MetaApiError('invalid_credentials', msg);
  if (/not supported|unsupported broker|E_BROKER/i.test(msg))
    return new MetaApiError('broker_unsupported', msg);
  if (name === 'TimeoutError' || /timed? ?out|ETIMEDOUT/i.test(msg))
    return new MetaApiError('timeout', msg, { retriable: false });
  if (
    name === 'InternalError' ||
    (status && status >= 500) ||
    /ECONNRESET|ECONNREFUSED|ENOTFOUND|socket hang up/i.test(msg)
  )
    return new MetaApiError('unavailable', msg, { retriable: true });
  if (name === 'ValidationError' || status === 400) return new MetaApiError('unknown', msg);
  return new MetaApiError('unknown', msg);
}

/**
 * Our subscription settings -> a CopyFactory subscription object.
 * Approximation to note: CopyFactory risk limits are measured from `startTime`, not from a running
 * peak, so "max drawdown" here means "stop copying if equity falls this far below where it was
 * when the subscription started". When the limit is hit, copying stops AND open positions are closed.
 */
export function toCopyFactorySubscription(strategyId, s = {}) {
  const sub = { strategyId, multiplier: s.multiplier ?? 1 };
  if (s.maxRiskPerTradePct) sub.maxTradeRisk = s.maxRiskPerTradePct / 100;
  if (s.symbolFilter?.length) sub.symbolFilter = { included: s.symbolFilter, excluded: [] };
  // Small-account strategies copy the smallest trade whatever the customer's balance.
  if (s.tradeSizing?.mode === 'fixedVolume')
    sub.tradeSizeScaling = { mode: 'fixedVolume', tradeVolume: s.tradeSizing.volume };
  if (s.maxDrawdownPct) {
    sub.riskLimits = [
      {
        type: 'lifetime',
        applyTo: 'equity-difference',
        maxRelativeRisk: s.maxDrawdownPct / 100,
        closePositions: true,
        startTime: s.startTime ?? new Date(),
      },
    ];
  }
  return sub;
}

/**
 * Group CopyFactory transactions (deals) into one trade per subscriber position. The first deal
 * opens the position; a later deal closes it. Profit, swap and commission are summed over deals.
 * Unverified against live data: it assumes opening and closing deals share `slavePositionId`.
 */
export function dealsToTrades(deals) {
  const byPosition = new Map();
  for (const d of deals) {
    if (!/^DEAL_TYPE_(BUY|SELL)$/.test(d.type) || !d.slavePositionId) continue; // skip balance/credit deals
    const list = byPosition.get(d.slavePositionId) ?? [];
    list.push(d);
    byPosition.set(d.slavePositionId, list);
  }
  const out = [];
  for (const [positionId, list] of byPosition) {
    list.sort((a, b) => new Date(a.time) - new Date(b.time));
    const first = list[0];
    const closed = list.length >= 2;
    out.push({
      externalId: positionId,
      strategyId: first.strategy?.id,
      symbol: first.symbol,
      side: first.type === 'DEAL_TYPE_BUY' ? 'buy' : 'sell',
      volume: first.quantity,
      openTime: new Date(first.time),
      closeTime: closed ? new Date(list.at(-1).time) : null,
      openPrice: undefined,
      closePrice: undefined,
      profit: list.reduce((a, d) => a + (d.profit ?? 0), 0),
      swap: list.reduce((a, d) => a + (d.swap ?? 0), 0),
      commission: list.reduce((a, d) => a + (d.commission ?? 0), 0),
    });
  }
  return out;
}

// ---------- the adapter ----------

/** Run async tasks with the same key one after another (read-modify-write on a subscriber). */
function keyedLock() {
  const tails = new Map();
  return async (key, fn) => {
    const prev = tails.get(key) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    tails.set(key, run);
    try {
      return await run;
    } finally {
      if (tails.get(key) === run) tails.delete(key);
    }
  };
}

/**
 * @param {{token: string, region?: string, reliability?: 'regular'|'high', sdk?: any}} opts
 *   `sdk` can be injected for tests; by default the real SDK is loaded.
 */
export function createLiveMetaApi({ token, region, reliability = 'regular', sdk } = {}) {
  const lib = sdk ?? require('metaapi.cloud-sdk');
  const MetaApi = lib.default ?? lib;
  const api = new MetaApi(token);
  const copyFactory = new lib.CopyFactory(token);
  const accounts = () => api.metatraderAccountApi;
  const config = () => copyFactory.configurationApi;
  const history = () => copyFactory.historyApi;
  const lock = keyedLock();

  const guard =
    (fn) =>
    async (...args) => {
      try {
        return await fn(...args);
      } catch (err) {
        throw mapSdkError(err);
      }
    };

  async function create({ name, platform, server, login, password }, role) {
    const account = await accounts().createAccount({
      name,
      type: 'cloud-g2',
      platform,
      server,
      login: String(login),
      password,
      magic: 0,
      region,
      reliability,
      copyFactoryRoles: [role],
      manualTrades: false,
    });
    if (account.state !== 'DEPLOYED' && account.state !== 'DEPLOYING') await account.deploy();
    return { metaApiAccountId: account.id };
  }

  async function allDeals(fetchPage) {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const page = await fetchPage(offset, 1000);
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }

  return {
    kind: 'live',

    provisionSubscriberAccount: guard((input) => create(input, 'SUBSCRIBER')),
    provisionMaster: guard((input) => create(input, 'PROVIDER')),

    /** Add the PROVIDER role to an account that already exists (CopyFactory is a paid MetaApi option). */
    enableProvider: guard(async (id) => {
      const account = await accounts().getAccount(id);
      if (!account.copyFactoryRoles?.includes('PROVIDER'))
        await account.enableCopyFactoryApi(['PROVIDER'], 1);
      await account.waitDeployed(180);
      await account.waitConnected(180, 1000);
    }),

    updateCredentials: guard(async (id, { password }) => {
      const account = await accounts().getAccount(id);
      await account.update({
        password,
        name: account.name,
        server: account.server,
        magic: account.magic,
      });
      // A switched-off account is started by the linking job, with the new password.
      if (account.state !== 'UNDEPLOYED' && account.state !== 'UNDEPLOYING')
        await account.redeploy();
    }),
    deployAccount: guard(async (id) => (await accounts().getAccount(id)).deploy()),
    undeployAccount: guard(async (id) => (await accounts().getAccount(id)).undeploy()),
    removeAccount: guard(async (id) => (await accounts().getAccount(id)).remove()),

    waitConnected: guard(async (id, { timeoutSeconds = 120 } = {}) => {
      const account = await accounts().getAccount(id);
      await account.waitDeployed(timeoutSeconds);
      await account.waitConnected(timeoutSeconds, 1000);
    }),
    getAccountState: guard(async (id) => {
      const account = await accounts().getAccount(id);
      return { state: account.state, connectionStatus: account.connectionStatus };
    }),
    getAccountInfo: guard(async (id) => {
      const account = await accounts().getAccount(id);
      const conn = account.getRPCConnection();
      await conn.connect();
      try {
        // A freshly created account can take a couple of minutes to finish its first sync.
        await conn.waitSynchronized(150);
        return await conn.getAccountInformation();
      } finally {
        await conn.close();
      }
    }),

    createStrategy: guard(async ({ name, description, masterMetaApiAccountId }) => {
      const { id } = await config().generateStrategyId();
      await config().updateStrategy(id, {
        name,
        description: description || name,
        accountId: masterMetaApiAccountId,
      });
      return { strategyId: id };
    }),
    updateStrategy: guard(async (strategyId, patch) => {
      const current = await config().getStrategy(strategyId);
      await config().updateStrategy(strategyId, {
        name: patch.name ?? current.name,
        description: patch.description ?? current.description ?? current.name,
        accountId: current.accountId,
      });
    }),
    removeStrategy: guard((strategyId) =>
      config().removeStrategy(strategyId, { mode: 'preserve' }),
    ),

    /** Add or update one strategy in the subscriber's list, keeping its other subscriptions. */
    subscribe: guard(({ subscriberAccountId, strategyId, name, settings }) =>
      lock(subscriberAccountId, async () => {
        let existing = [];
        try {
          existing = (await config().getSubscriber(subscriberAccountId)).subscriptions ?? [];
        } catch (err) {
          if (mapSdkError(err).code !== 'not_found') throw err;
        }
        const next = existing.filter((s) => s.strategyId !== strategyId);
        next.push(toCopyFactorySubscription(strategyId, settings));
        await config().updateSubscriber(subscriberAccountId, {
          name: name ?? subscriberAccountId,
          subscriptions: next,
        });
      }),
    ),
    /**
     * Remove one strategy. The SDK default is to close positions immediately, so we always pass the
     * mode explicitly: 'preserve' leaves open positions alone, 'close-immediately' closes them.
     */
    unsubscribe: guard(({ subscriberAccountId, strategyId, closePositions = false }) =>
      lock(subscriberAccountId, () =>
        config().removeSubscription(subscriberAccountId, strategyId, {
          mode: closePositions ? 'close-immediately' : 'preserve',
        }),
      ),
    ),

    getSubscriberTrades: guard(async ({ subscriberAccountId, from, till, strategyIds }) =>
      dealsToTrades(
        await allDeals((offset, limit) =>
          history().getSubscriptionTransactions(
            from,
            till,
            strategyIds,
            [subscriberAccountId],
            offset,
            limit,
          ),
        ),
      ),
    ),
    getStrategyTrades: guard(async ({ strategyId, from, till }) =>
      dealsToTrades(
        await allDeals((offset, limit) =>
          history().getProvidedTransactions(from, till, [strategyId], undefined, offset, limit),
        ),
      ),
    ),
    getStopouts: guard(async (subscriberAccountId) =>
      (await copyFactory.tradingApi.getStopouts(subscriberAccountId)).map((s) => ({
        strategyId: s.strategy?.id,
        reason: s.reason,
        description: s.reasonDescription,
        stoppedAt: s.stoppedAt,
        stoppedTill: s.stoppedTill,
      })),
    ),
  };
}
