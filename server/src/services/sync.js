import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { getMetaApi } from '../integrations/metaapi/index.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { MasterAccount } from '../models/MasterAccount.js';
import { Subscription } from '../models/Subscription.js';
import { Strategy } from '../models/Strategy.js';
import { CopiedTrade } from '../models/CopiedTrade.js';
import { EquitySnapshot } from '../models/EquitySnapshot.js';
import { emitToUser } from '../realtime/index.js';
import {
  totalReturnPct,
  maxDrawdownPct,
  monthlyReturns,
  bestWorstMonth,
  profitFactor,
  winRate,
  histogram,
} from '@nouveau/shared/stats';
import { notify } from './notify.js';
import { publicAccount, toMinor } from './accounts.js';
import { pauseSubscription, activateSubscription } from './subscriptions.js';

const MIN = 60_000;
const DAY = 86_400_000;
const HOUR = 3_600_000;

export const publicTrade = (t) => ({
  id: String(t._id),
  strategy: String(t.strategy),
  symbol: t.symbol,
  side: t.side,
  volume: t.volume,
  openTime: t.openTime,
  closeTime: t.closeTime,
  openPrice: t.openPrice,
  closePrice: t.closePrice,
  status: t.status,
  profit: t.profit,
  swap: t.swap,
  commission: t.commission,
  net: t.net,
  currency: t.currency,
});

/** Run `fn` for each item, never letting one failure stop the rest. */
async function eachSafely(items, fn, label) {
  let failed = 0;
  await Promise.allSettled(
    items.map((item) =>
      fn(item).catch((err) => {
        failed++;
        logger.warn(
          { err: err.message, job: label, id: String(item._id) },
          'Per-account job step failed',
        );
      }),
    ),
  );
  return { total: items.length, failed };
}

const copyingAccounts = () =>
  TradingAccount.find({
    deletedAt: { $exists: false },
    deployed: true,
    metaApiAccountId: { $exists: true },
  });

// ------------------------------------------------------------------ trades

/**
 * Pull copied trades for one account from the gateway and upsert them idempotently (keyed on the
 * account and the position id, so running twice, or overlapping, is harmless). New and newly
 * closed trades are pushed to the user live.
 */
export async function syncAccountTrades(account, { now = new Date() } = {}) {
  const subs = await Subscription.find({
    tradingAccount: account._id,
    status: { $in: ['active', 'past_due', 'paused'] },
  });
  if (!subs.length) return { opened: 0, closed: 0 };
  const strategies = await Strategy.find({ _id: { $in: subs.map((s) => s.strategy) } });
  const byCfId = new Map(strategies.map((s) => [s.copyFactoryStrategyId, s]));
  const subByStrategy = new Map(subs.map((s) => [String(s.strategy), s]));

  // Overlap the window by two days: late-arriving deals and clock skew must not leave gaps.
  const from = new Date(
    (account.lastTradeSyncAt ?? new Date(now.getTime() - 30 * DAY)).getTime() - 2 * DAY,
  );
  const remote = await getMetaApi().getSubscriberTrades({
    subscriberAccountId: account.metaApiAccountId,
    from,
    till: now,
    strategyIds: [...byCfId.keys()],
  });
  const wanted = remote.filter((t) => byCfId.has(t.strategyId));
  if (!wanted.length) {
    await TradingAccount.updateOne({ _id: account._id }, { lastTradeSyncAt: now });
    return { opened: 0, closed: 0 };
  }

  const existing = new Map(
    (
      await CopiedTrade.find({
        tradingAccount: account._id,
        externalId: { $in: wanted.map((t) => t.externalId) },
      }).select('externalId status')
    ).map((t) => [t.externalId, t.status]),
  );

  const ops = wanted.map((t) => {
    const strategy = byCfId.get(t.strategyId);
    const profit = toMinor(t.profit);
    const swap = toMinor(t.swap ?? 0);
    const commission = toMinor(t.commission ?? 0);
    return {
      updateOne: {
        filter: { tradingAccount: account._id, externalId: t.externalId },
        update: {
          $set: {
            user: account.user,
            strategy: strategy._id,
            subscription: subByStrategy.get(String(strategy._id))?._id,
            symbol: t.symbol,
            side: t.side,
            volume: t.volume,
            openTime: t.openTime,
            closeTime: t.closeTime ?? undefined,
            openPrice: t.openPrice,
            closePrice: t.closePrice,
            profit,
            swap,
            commission,
            net: profit + swap + commission,
            currency: account.currency,
            status: t.closeTime ? 'closed' : 'open',
          },
        },
        upsert: true,
      },
    };
  });
  await CopiedTrade.bulkWrite(ops, { ordered: false });

  let opened = 0;
  let closed = 0;
  const rows = await CopiedTrade.find({
    tradingAccount: account._id,
    externalId: { $in: wanted.map((t) => t.externalId) },
  });
  for (const row of rows) {
    const was = existing.get(row.externalId);
    if (was === undefined) {
      opened++;
      emitToUser(account.user, 'trade:opened', publicTrade(row));
      if (row.status === 'closed') {
        closed++;
        emitToUser(account.user, 'trade:closed', publicTrade(row));
      }
    } else if (was === 'open' && row.status === 'closed') {
      closed++;
      emitToUser(account.user, 'trade:closed', publicTrade(row));
    }
  }
  await TradingAccount.updateOne(
    { _id: account._id },
    { lastTradeSyncAt: now, ...(opened || closed ? { lastActivityAt: now } : {}) },
  );
  // Realised P&L changes the balance: refresh it now so the user sees it live, not at the next hourly snapshot.
  if (closed)
    await snapshotAccountEquity(account, { now }).catch((err) =>
      logger.warn({ err: err.message }, 'Balance refresh failed'),
    );
  return { opened, closed };
}

export const syncAllTrades = async () =>
  eachSafely(await copyingAccounts(), (a) => syncAccountTrades(a), 'sync-trades');

// ------------------------------------------------------------------ equity

const startOf = (d, ms) => new Date(Math.floor(d.getTime() / ms) * ms);

/** Record balance and equity: an hourly snapshot, plus a daily one that holds the day's latest value. */
export async function snapshotAccountEquity(account, { now = new Date() } = {}) {
  const info = await getMetaApi().getAccountInfo(account.metaApiAccountId);
  const balance = toMinor(info.balance);
  const equity = toMinor(info.equity);
  await TradingAccount.updateOne(
    { _id: account._id },
    { balance, equity, currency: info.currency, leverage: info.leverage, lastSyncAt: now },
  );
  const base = { tradingAccount: account._id, balance, equity, currency: info.currency };
  await Promise.all([
    EquitySnapshot.updateOne(
      { tradingAccount: account._id, granularity: 'hour', at: startOf(now, HOUR) },
      { $set: base },
      { upsert: true },
    ),
    EquitySnapshot.updateOne(
      { tradingAccount: account._id, granularity: 'day', at: startOf(now, DAY) },
      { $set: base },
      { upsert: true },
    ),
  ]);
  emitToUser(account.user, 'equity:update', {
    accountId: String(account._id),
    balance,
    equity,
    currency: info.currency,
    at: now,
  });
  return { balance, equity };
}

export const snapshotAllEquity = async () =>
  eachSafely(
    (await copyingAccounts()).filter((a) => a.connectionState === 'connected'),
    (a) => snapshotAccountEquity(a),
    'snapshot-equity',
  );

// ------------------------------------------------------------------ health and stop-outs

/**
 * Check one account's connection. A drop notifies the user straight away; if it lasts past the
 * grace period the account's subscriptions are paused (account_disconnected), and they restart
 * on their own when the connection returns.
 */
export async function monitorAccount(account, { now = new Date() } = {}) {
  const gw = getMetaApi();
  const { state, connectionStatus } = await gw.getAccountState(account.metaApiAccountId);
  const up = state === 'DEPLOYED' && connectionStatus === 'CONNECTED';

  if (up) {
    if (account.connectionState !== 'connected') {
      await TradingAccount.updateOne(
        { _id: account._id },
        { connectionState: 'connected', $unset: { disconnectedSince: 1, disconnectNotifiedAt: 1 } },
      );
      const paused = await Subscription.find({
        tradingAccount: account._id,
        status: 'paused',
        pauseReason: 'account_disconnected',
      });
      for (const sub of paused) await activateSubscription(sub._id, {});
      await notify(account.user, {
        type: 'account.reconnected',
        title: 'Your broker account is connected again',
        body: paused.length ? 'Copying has restarted.' : undefined,
        data: { accountId: String(account._id) },
      });
      emitToUser(
        account.user,
        'account:updated',
        publicAccount(await TradingAccount.findById(account._id)),
      );
    }
    await checkStopouts(account, now);
    return 'connected';
  }

  const since = account.disconnectedSince ?? now;
  const update = { connectionState: 'disconnected', disconnectedSince: since };
  if (!account.disconnectNotifiedAt) {
    update.disconnectNotifiedAt = now;
    await notify(account.user, {
      type: 'account.disconnected',
      title: 'Your broker account lost its connection',
      body: `We will keep trying. If it is still down after ${env.ACCOUNT_DISCONNECT_GRACE_MINUTES} minutes we will pause copying to keep you safe.`,
      data: { accountId: String(account._id) },
      email: true,
    });
  }
  await TradingAccount.updateOne({ _id: account._id }, update);
  emitToUser(
    account.user,
    'account:updated',
    publicAccount(await TradingAccount.findById(account._id)),
  );

  if (now.getTime() - since.getTime() >= env.ACCOUNT_DISCONNECT_GRACE_MINUTES * MIN) {
    const active = await Subscription.find({
      tradingAccount: account._id,
      status: { $in: ['active', 'past_due'] },
    });
    for (const sub of active) {
      await pauseSubscription(sub._id, 'account_disconnected', {});
      await notify(account.user, {
        type: 'subscription.paused',
        title: 'Copying paused: account disconnected',
        body: 'Reconnect your broker account and copying will restart.',
        data: { subscriptionId: String(sub._id) },
        email: true,
      });
    }
  }
  return 'disconnected';
}

/** CopyFactory stop-outs (the user's drawdown limit was hit): pause with reason risk_limit. */
export async function checkStopouts(account, now = new Date()) {
  const subs = await Subscription.find({ tradingAccount: account._id, status: 'active' });
  if (!subs.length) return 0;
  const strategies = await Strategy.find({ _id: { $in: subs.map((s) => s.strategy) } });
  const byCfId = new Map(strategies.map((s) => [s.copyFactoryStrategyId, s]));
  const events = await getMetaApi().getStopouts(account.metaApiAccountId);
  let paused = 0;
  for (const ev of events) {
    const strategy = byCfId.get(ev.strategyId);
    const sub = strategy && subs.find((s) => String(s.strategy) === String(strategy._id));
    if (
      !sub ||
      new Date(ev.stoppedTill) <= now ||
      new Date(ev.stoppedAt) < (sub.copyFactory?.syncedAt ?? sub.startedAt)
    )
      continue;
    const fresh = await Subscription.findById(sub._id);
    if (fresh.status !== 'active') continue; // already handled
    await pauseSubscription(sub._id, 'risk_limit', {});
    await notify(account.user, {
      type: 'subscription.stopout',
      title: `${strategy.name} was paused to protect your account`,
      body: `Your loss limit was reached. ${ev.description ?? ''} Review your settings before you resume.`.trim(),
      data: { subscriptionId: String(sub._id) },
      email: true,
    });
    paused++;
  }
  return paused;
}

export const monitorAllAccounts = async () =>
  eachSafely(await copyingAccounts(), (a) => monitorAccount(a), 'monitor-accounts');

// ------------------------------------------------------------------ strategy stats

/** Recompute a strategy's public stats from its master account history. */
export async function recalcStrategyStats(strategy, { now = new Date(), minTrades = 30 } = {}) {
  if (!strategy.copyFactoryStrategyId || !strategy.masterAccount) return { skipped: 'no master' };
  const master = await MasterAccount.findById(strategy.masterAccount);
  const gw = getMetaApi();
  const from = new Date(now.getTime() - 730 * DAY);
  const trades = (
    await gw.getStrategyTrades({ strategyId: strategy.copyFactoryStrategyId, from, till: now })
  )
    .filter((t) => t.closeTime)
    .sort((a, b) => a.closeTime - b.closeTime);
  // Do not overwrite good (e.g. seeded) stats with a handful of trades.
  if (trades.length < minTrades) return { skipped: `only ${trades.length} closed trades` };

  const info = await gw.getAccountInfo(master.metaApiAccountId);
  const startBalance =
    info.balance - trades.reduce((a, t) => a + t.profit + (t.swap ?? 0) + (t.commission ?? 0), 0);
  let equity = startBalance;
  const curve = [];
  const pnlPct = [];
  for (const t of trades) {
    const net = t.profit + (t.swap ?? 0) + (t.commission ?? 0);
    pnlPct.push((net / equity) * 100);
    equity += net;
    curve.push({ t: Math.floor(t.closeTime.getTime() / 1000), v: (equity / startBalance) * 100 });
  }
  const monthly = monthlyReturns(curve);
  const { best, worst } = bestWorstMonth(monthly);
  const lastYear = curve.filter((p) => p.t >= now.getTime() / 1000 - 365 * 86400);
  strategy.stats = {
    totalReturnPct: totalReturnPct([{ t: 0, v: 100 }, ...curve]),
    last12MonthsReturnPct: lastYear.length > 1 ? totalReturnPct(lastYear) : 0,
    maxDrawdownPct: maxDrawdownPct([{ t: 0, v: 100 }, ...curve]),
    winRatePct: winRate(pnlPct) * 100,
    profitFactor: profitFactor(pnlPct),
    trades: trades.length,
    avgHoldMin: Math.round(
      trades.reduce((a, t) => a + (t.closeTime - t.openTime) / MIN, 0) / trades.length,
    ),
    profitableMonthsPct: (monthly.filter((m) => m.pct > 0).length / monthly.length) * 100,
    bestMonth: best,
    worstMonth: worst,
    monthly,
    equity: curve.filter((_, i) => i % Math.max(1, Math.floor(curve.length / 400)) === 0),
    recentTrades: trades.slice(-30).map((t) => {
      const i = trades.indexOf(t);
      return {
        symbol: t.symbol,
        side: t.side === 'sell' ? 'sell' : 'buy',
        closedAt: Math.floor(t.closeTime.getTime() / 1000),
        pnlPct: pnlPct[i],
        holdMin: Math.round((t.closeTime - t.openTime) / MIN),
      };
    }),
    distribution: histogram(pnlPct, 0.25),
    updatedAt: now,
  };
  await strategy.save();
  return { updated: true, trades: trades.length };
}

export const recalcAllStrategyStats = async () =>
  eachSafely(
    await Strategy.find({
      status: { $in: ['live', 'paused'] },
      copyFactoryStrategyId: { $exists: true },
    }),
    (s) => recalcStrategyStats(s),
    'recalc-stats',
  );

// ------------------------------------------------------------------ idle accounts

/**
 * Undeploy accounts nobody is copying on, to stop paying for them. They are redeployed on demand
 * (see ensureDeployed). An account counts as idle after IDLE_UNDEPLOY_DAYS without activity.
 */
export async function undeployIdleAccounts({ now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - env.IDLE_UNDEPLOY_DAYS * DAY);
  const candidates = await TradingAccount.find({
    deletedAt: { $exists: false },
    deployed: true,
    connectionState: { $in: ['connected', 'disconnected'] },
    lastActivityAt: { $lt: cutoff },
  });
  let undeployed = 0;
  for (const account of candidates) {
    const copying = await Subscription.exists({
      tradingAccount: account._id,
      status: { $in: ['active', 'past_due'] },
    });
    if (copying) continue;
    await getMetaApi().undeployAccount(account.metaApiAccountId);
    await TradingAccount.updateOne({ _id: account._id }, { deployed: false, undeployedAt: now });
    undeployed++;
  }
  return { undeployed, removed: await removeAbandonedLinks(cutoff) };
}

/** A failed link nobody came back to still costs a little each month: remove it. */
async function removeAbandonedLinks(cutoff) {
  const abandoned = await TradingAccount.find({
    deletedAt: { $exists: false },
    connectionState: 'error',
    metaApiAccountId: { $exists: true },
    'lastError.at': { $lt: cutoff },
  });
  let removed = 0;
  for (const account of abandoned) {
    try {
      await getMetaApi().removeAccount(account.metaApiAccountId);
    } catch (err) {
      if (err.code !== 'not_found') {
        logger.warn({ err: err.message }, 'Could not remove an abandoned account');
        continue;
      }
    }
    await TradingAccount.updateOne({ _id: account._id }, { $unset: { metaApiAccountId: 1 } });
    removed++;
  }
  return removed;
}

/** Admin metric: how many MetaApi accounts are deployed (each one costs money). */
export async function metaApiStats() {
  const [subscriberAccounts, masterAccounts, idleCandidates, byState] = await Promise.all([
    TradingAccount.countDocuments({ deletedAt: { $exists: false }, deployed: true }),
    MasterAccount.countDocuments({}),
    TradingAccount.countDocuments({
      deletedAt: { $exists: false },
      deployed: true,
      lastActivityAt: { $lt: new Date(Date.now() - env.IDLE_UNDEPLOY_DAYS * DAY) },
    }),
    TradingAccount.aggregate([
      { $match: { deletedAt: { $exists: false } } },
      { $group: { _id: '$connectionState', n: { $sum: 1 } } },
    ]),
  ]);
  const active = subscriberAccounts + masterAccounts;
  return {
    mode: env.METAAPI_MODE,
    activeAccounts: active,
    subscriberAccounts,
    masterAccounts,
    idleCandidates,
    estimatedMonthlyCostUsd: active * env.METAAPI_COST_PER_ACCOUNT_USD,
    costPerAccountConfigured: env.METAAPI_COST_PER_ACCOUNT_USD > 0,
    byState: Object.fromEntries(byState.map((r) => [r._id, r.n])),
  };
}
