import { mulberry32 } from '@nouveau/shared/seed';
import { MetaApiError } from './errors.js';

/**
 * In-memory MetaApi + CopyFactory simulator. Needs no keys. It mimics the parts of the real
 * service the app depends on: slow provisioning, connection failures that only show up when
 * connecting (as in the real API), per-subscriber copied trades with P&L, disconnections and
 * stop-outs.
 *
 * Triggers for exercising error paths (documented in docs/METAAPI.md):
 *   password "wrong-password"          -> invalid_credentials when connecting
 *   password "investor-password"       -> connects, but reports investor (read-only) mode
 *   server containing "unknown"        -> server_not_found
 *   server containing "unsupported"    -> broker_unsupported
 *   server containing "netting" (MT5)  -> netting account
 *   login ending in "9999"             -> timeout
 *   server containing "small"          -> balance of 150 (for minimum-balance checks)
 *
 * Money in and out of this adapter is in major units (like MetaApi); the app converts to minor
 * units at its boundary.
 */
export function createMockMetaApi({ speed = 1, chaos = false, seed = 42, now = Date.now } = {}) {
  const rnd = mulberry32(seed);
  const delay = (ms) =>
    speed > 0 ? new Promise((r) => setTimeout(r, ms * speed)) : Promise.resolve();
  let counter = 0;
  // Unique per simulator instance: the database outlives the in-memory mock (restarts, tests).
  const run = Math.random().toString(36).slice(2, 6);
  const nextId = (p) => `${p}-${run}-${++counter}`;

  /** @type {Map<string, any>} */ const accounts = new Map();
  /** @type {Map<string, any>} */ const strategies = new Map();
  /** subscriberId -> Map(strategyId -> settings + runtime) */ const subs = new Map();
  /** subscriberId -> trades */ const trades = new Map();
  /** strategyId -> master trades */ const masterTrades = new Map();
  /** subscriberId -> stop-out events */ const stopouts = new Map();

  const need = (id) => {
    let a = accounts.get(id);
    if (!a) {
      // After a server restart the DB still knows accounts the in-memory mock has forgotten.
      a = makeAccount(
        id,
        { name: id, platform: 'mt5', server: 'Demo-Server', login: '0', password: '' },
        'SUBSCRIBER',
      );
      a.state = 'DEPLOYED';
      a.connectionStatus = 'CONNECTED';
      accounts.set(id, a);
    }
    return a;
  };

  function makeAccount(id, { name, platform, server, login, password }, role) {
    const s = String(server).toLowerCase();
    const failure =
      password === 'wrong-password'
        ? 'invalid_credentials'
        : s.includes('unknown')
          ? 'server_not_found'
          : s.includes('unsupported')
            ? 'broker_unsupported'
            : String(login).endsWith('9999')
              ? 'timeout'
              : null;
    return {
      id,
      role,
      name,
      platform,
      server,
      login: String(login),
      failure,
      state: 'DEPLOYING',
      connectionStatus: 'DISCONNECTED',
      readyAt: now() + 3000 * speed,
      info: {
        balance: s.includes('small') ? 150 : 10_000,
        equity: s.includes('small') ? 150 : 10_000,
        currency: 'USD',
        leverage: 500,
        marginMode:
          platform === 'mt5' && s.includes('netting')
            ? 'ACCOUNT_MARGIN_MODE_RETAIL_NETTING'
            : 'ACCOUNT_MARGIN_MODE_RETAIL_HEDGING',
        investorMode: password === 'investor-password',
        tradeAllowed: true,
        broker: 'Mock Broker Ltd',
        server,
        login: Number(login) || 0,
      },
      // The password is never kept: only whether it would have worked.
    };
  }

  const settle = (a) => {
    if (a.state === 'DEPLOYING' && now() >= a.readyAt && !a.failure) {
      a.state = 'DEPLOYED';
      a.connectionStatus = 'CONNECTED';
    }
  };

  // ---------- accounts ----------
  const api = {
    kind: 'mock',

    async provisionSubscriberAccount(input) {
      await delay(400);
      const id = nextId('mock-acct');
      accounts.set(id, makeAccount(id, input, 'SUBSCRIBER'));
      return { metaApiAccountId: id };
    },
    async provisionMaster(input) {
      await delay(400);
      const id = nextId('mock-master');
      accounts.set(id, makeAccount(id, input, 'PROVIDER'));
      return { metaApiAccountId: id };
    },
    async enableProvider() {},
    async updateCredentials(id, { password }) {
      const a = need(id);
      a.failure =
        password === 'wrong-password'
          ? 'invalid_credentials'
          : a.failure === 'invalid_credentials'
            ? null
            : a.failure;
      a.info.investorMode = password === 'investor-password';
    },
    async deployAccount(id) {
      const a = need(id);
      if (a.state === 'UNDEPLOYED' || a.state === 'DEPLOY_FAILED') {
        a.state = 'DEPLOYING';
        a.readyAt = now() + 1500 * speed;
      }
    },
    async undeployAccount(id) {
      const a = need(id);
      a.state = 'UNDEPLOYED';
      a.connectionStatus = 'DISCONNECTED';
    },
    async removeAccount(id) {
      accounts.delete(id);
      subs.delete(id);
    },
    async waitConnected(id, { timeoutSeconds = 120 } = {}) {
      const a = need(id);
      await delay(2000);
      if (a.failure) {
        a.state = 'DEPLOY_FAILED';
        throw new MetaApiError(a.failure, `mock failure for ${id}`);
      }
      // Fast-forward the simulated deploy so "instant" mode and tests do not need real waiting.
      if (speed === 0) a.readyAt = 0;
      const deadline = now() + timeoutSeconds * 1000;
      while (now() < deadline) {
        settle(a);
        if (a.connectionStatus === 'CONNECTED') return;
        if (speed === 0) {
          a.readyAt = 0;
          continue;
        }
        await delay(200);
      }
      throw new MetaApiError('timeout', `mock account ${id} did not connect in ${timeoutSeconds}s`);
    },
    async getAccountState(id) {
      const a = need(id);
      settle(a);
      return { state: a.state, connectionStatus: a.connectionStatus };
    },
    async getAccountInfo(id) {
      const a = need(id);
      settle(a);
      if (a.connectionStatus !== 'CONNECTED')
        throw new MetaApiError('unavailable', 'account not connected', { retriable: true });
      return { ...a.info };
    },

    // ---------- strategies (master side) ----------
    async createStrategy({ name, masterMetaApiAccountId, profile }) {
      const id = nextId('mock-strat');
      strategies.set(id, {
        id,
        name,
        masterId: masterMetaApiAccountId,
        // How the simulated bot trades. Per-strategy tuning can be passed in `profile`.
        profile: {
          p: 0.5,
          win: 0.8,
          loss: 0.6,
          openProb: 0.35,
          holdTicks: 3,
          symbols: ['XAUUSD', 'EURUSD'],
          ...profile,
        },
      });
      masterTrades.set(id, []);
      return { strategyId: id };
    },
    /** Re-create a strategy the database knows about after a restart (the mock forgets everything). */
    registerStrategy(id, { name, masterId, profile } = {}) {
      if (strategies.has(id)) return;
      strategies.set(id, {
        id,
        name,
        masterId,
        profile: {
          p: 0.5,
          win: 0.8,
          loss: 0.6,
          openProb: 0.35,
          holdTicks: 3,
          symbols: ['XAUUSD', 'EURUSD'],
          ...profile,
        },
      });
      masterTrades.set(id, []);
    },
    async updateStrategy(id, patch) {
      const s = strategies.get(id);
      if (s) Object.assign(s, { name: patch.name ?? s.name });
    },
    async removeStrategy(id) {
      strategies.delete(id);
    },

    // ---------- subscriptions (subscriber side) ----------
    async subscribe({ subscriberAccountId, strategyId, settings = {} }) {
      const a = need(subscriberAccountId);
      const map = subs.get(subscriberAccountId) ?? new Map();
      const prev = map.get(strategyId);
      map.set(strategyId, {
        settings: { multiplier: 1, ...settings },
        startBalance: prev?.startBalance ?? a.info.balance,
        stopped: prev?.stopped ?? false,
      });
      subs.set(subscriberAccountId, map);
    },
    async unsubscribe({ subscriberAccountId, strategyId, closePositions = false }) {
      subs.get(subscriberAccountId)?.delete(strategyId);
      if (closePositions) {
        for (const t of trades.get(subscriberAccountId) ?? []) {
          if (t.strategyId === strategyId && !t.closeTime) closeTrade(t, subscriberAccountId, 0);
        }
      }
      // closePositions=false ("preserve"): open positions stay open and are no longer managed.
    },

    // ---------- history ----------
    async getSubscriberTrades({ subscriberAccountId, from, till, strategyIds }) {
      return (trades.get(subscriberAccountId) ?? [])
        .filter(
          (t) =>
            (!strategyIds || strategyIds.includes(t.strategyId)) &&
            (!from || (t.closeTime ?? new Date(8.64e15)) >= from) &&
            (!till || t.openTime <= till),
        )
        .map((t) => ({ ...t }));
    },
    async getStrategyTrades({ strategyId, from, till }) {
      return (masterTrades.get(strategyId) ?? [])
        .filter(
          (t) =>
            (!from || (t.closeTime ?? new Date(8.64e15)) >= from) && (!till || t.openTime <= till),
        )
        .map((t) => ({ ...t }));
    },
    async getStopouts(subscriberAccountId) {
      return (stopouts.get(subscriberAccountId) ?? []).map((s) => ({ ...s }));
    },
  };

  // ---------- simulation ----------
  function openCopy(subscriberId, strategyId, master, sub) {
    const a = accounts.get(subscriberId);
    const t = {
      externalId: `${master.externalId}:${subscriberId}`,
      strategyId,
      symbol: master.symbol,
      side: master.side,
      volume: Math.max(
        0.01,
        Math.round(0.01 * sub.settings.multiplier * (a.info.balance / 1000) * 100) / 100,
      ),
      openTime: new Date(now()),
      closeTime: null,
      openPrice: master.openPrice,
      closePrice: null,
      profit: 0,
      swap: 0,
      commission: 0,
      _balanceAtOpen: a.info.balance,
      _multiplier: sub.settings.multiplier,
    };
    const list = trades.get(subscriberId) ?? [];
    list.push(t);
    trades.set(subscriberId, list);
    return t;
  }

  function closeTrade(t, subscriberId, pnlPct) {
    const a = accounts.get(subscriberId);
    t.closeTime = new Date(now());
    t.closePrice = t.openPrice * (1 + ((t.side === 'buy' ? 1 : -1) * pnlPct) / 100);
    t.profit = Math.round(t._balanceAtOpen * (pnlPct / 100) * t._multiplier * 100) / 100;
    t.commission = -Math.round(t.volume * 7 * 100) / 100;
    t.swap = 0;
    if (a) {
      a.info.balance = Math.round((a.info.balance + t.profit + t.commission) * 100) / 100;
      a.info.equity = a.info.balance;
    }
  }

  const randomPnl = (profile) =>
    (rnd() < profile.p ? 1 : -1) * (rnd() < profile.p ? profile.win : profile.loss) * (0.5 + rnd());

  function openMasterTrade(strategy, over = {}) {
    const profile = strategy.profile;
    const m = {
      externalId: nextId('pos'),
      strategyId: strategy.id,
      symbol: over.symbol ?? profile.symbols[Math.floor(rnd() * profile.symbols.length)],
      side: over.side ?? (rnd() < 0.5 ? 'buy' : 'sell'),
      volume: 0.1,
      openTime: new Date(now()),
      closeTime: null,
      openPrice: 1000 + Math.round(rnd() * 1000) / 10,
      closePrice: null,
      profit: 0,
      swap: 0,
      commission: 0,
      _closeInTicks: over.holdTicks ?? profile.holdTicks,
      _copies: [],
    };
    masterTrades.get(strategy.id).push(m);
    for (const [subscriberId, map] of subs) {
      const sub = map.get(strategy.id);
      const a = accounts.get(subscriberId);
      if (!sub || sub.stopped || a?.connectionStatus !== 'CONNECTED') continue;
      const filter = sub.settings.symbolFilter;
      if (filter?.length && !filter.includes(m.symbol)) continue;
      m._copies.push([subscriberId, openCopy(subscriberId, strategy.id, m, sub)]);
    }
    return m;
  }

  function closeMasterTrade(m, pnlPct) {
    const strategy = strategies.get(m.strategyId);
    const pct = pnlPct ?? randomPnl(strategy.profile);
    m.closeTime = new Date(now());
    m.closePrice = m.openPrice * (1 + ((m.side === 'buy' ? 1 : -1) * pct) / 100);
    m.profit = Math.round(10_000 * (pct / 100) * 100) / 100; // master balance is notionally 10,000
    for (const [subscriberId, t] of m._copies) {
      if (!t.closeTime && subs.get(subscriberId)?.has(m.strategyId))
        closeTrade(t, subscriberId, pct);
    }
    m._closeInTicks = null;
  }

  function checkStopouts() {
    for (const [subscriberId, map] of subs) {
      const a = accounts.get(subscriberId);
      for (const [strategyId, sub] of map) {
        const limit = sub.settings.maxDrawdownPct;
        if (!limit || sub.stopped) continue;
        const dd = ((sub.startBalance - a.info.equity) / sub.startBalance) * 100;
        if (dd >= limit)
          api.forceStopout(
            subscriberId,
            strategyId,
            `Equity fell ${dd.toFixed(1)}% from the subscription start`,
          );
      }
    }
  }

  /** Advance the simulation by one step (called on a timer in dev, manually in tests). */
  api.tick = () => {
    if (chaos && rnd() < 0.02) {
      const live = [...accounts.values()].filter(
        (a) => a.role === 'SUBSCRIBER' && a.connectionStatus === 'CONNECTED',
      );
      if (live.length) api.forceDisconnect(live[Math.floor(rnd() * live.length)].id);
    }
    for (const a of accounts.values()) {
      settle(a);
      // Floating P&L wobbles equity around balance while positions are open.
      const open = [...(trades.get(a.id) ?? [])].filter((t) => !t.closeTime).length;
      a.info.equity =
        Math.round(a.info.balance * (1 + (open ? (rnd() - 0.5) * 0.004 * open : 0)) * 100) / 100;
    }
    for (const s of strategies.values()) {
      for (const m of masterTrades.get(s.id)) {
        if (m.closeTime || m._closeInTicks === null) continue;
        if (--m._closeInTicks <= 0) closeMasterTrade(m);
      }
      if (rnd() < s.profile.openProb) openMasterTrade(s);
    }
    checkStopouts();
  };

  // ---------- test and demo controls ----------
  api.forceDisconnect = (id) => {
    const a = need(id);
    a.connectionStatus = 'DISCONNECTED_FROM_BROKER';
  };
  api.forceReconnect = (id) => {
    const a = need(id);
    a.connectionStatus = 'CONNECTED';
    a.state = 'DEPLOYED';
  };
  api.forceStopout = (subscriberId, strategyId, description = 'Risk limit reached') => {
    const sub = subs.get(subscriberId)?.get(strategyId);
    if (sub) sub.stopped = true;
    // Like the real service: hitting the account stop closes what is open on that account.
    for (const t of trades.get(subscriberId) ?? []) {
      if (t.strategyId === strategyId && !t.closeTime) closeTrade(t, subscriberId, 0);
    }
    const list = stopouts.get(subscriberId) ?? [];
    list.push({
      strategyId,
      reason: 'lifetime-equity-difference',
      description,
      stoppedAt: new Date(now()),
      stoppedTill: new Date(now() + 864e5 * 365),
    });
    stopouts.set(subscriberId, list);
  };
  /** Open and close a master trade immediately with a chosen result (percent of account). */
  api.forceTrade = (strategyId, { pnlPct, symbol, side } = {}) => {
    const m = openMasterTrade(strategies.get(strategyId), { symbol, side });
    closeMasterTrade(m, pnlPct);
    return m;
  };
  api.forceOpen = (strategyId, opts) => openMasterTrade(strategies.get(strategyId), opts);
  api.forceClose = (strategyId, externalId, pnlPct) => {
    const m = masterTrades.get(strategyId).find((t) => t.externalId === externalId);
    closeMasterTrade(m, pnlPct);
    return m;
  };
  api.setBalance = (id, balance) => {
    const a = need(id);
    a.info.balance = balance;
    a.info.equity = balance;
  };
  /** Test helper: which strategies a subscriber account currently follows, and its open trades. */
  api.inspectSubscriptions = (id) => [...(subs.get(id)?.keys() ?? [])];
  api.inspectTrades = (id) => (trades.get(id) ?? []).map((t) => ({ ...t }));
  api.snapshot = () => ({ accounts: accounts.size, strategies: strategies.size });
  api._accounts = accounts;

  /** Start the background simulation (dev only). Returns a stop function. */
  api.start = (intervalMs = 15_000) => {
    const h = setInterval(api.tick, intervalMs);
    h.unref?.();
    return () => clearInterval(h);
  };

  return api;
}
