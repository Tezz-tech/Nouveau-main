import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';
import {
  useTradingEnv,
  sessionFor,
  createWorld,
  activeSubscription,
  linkAccount,
  bearer,
} from './helpers/trading.js';
import { outbox } from '../src/lib/mailer.js';
import { TradingAccount } from '../src/models/TradingAccount.js';
import { Subscription } from '../src/models/Subscription.js';
import { CopiedTrade } from '../src/models/CopiedTrade.js';
import { EquitySnapshot } from '../src/models/EquitySnapshot.js';
import { Notification } from '../src/models/Notification.js';
import { Strategy } from '../src/models/Strategy.js';
import {
  syncAccountTrades,
  syncAllTrades,
  snapshotAccountEquity,
  monitorAccount,
  undeployIdleAccounts,
  recalcStrategyStats,
  metaApiStats,
} from '../src/services/sync.js';

useTestDb();
const ctx = useTradingEnv();

/** A world with one user following the strategy on a connected account. */
async function setup(opts = {}) {
  const { strategy } = await createWorld();
  const s = await sessionFor();
  const sub = await activeSubscription(ctx, s, strategy, opts);
  const account = await TradingAccount.findById(sub.account.id);
  return { strategy, s, sub, account, cf: strategy.copyFactoryStrategyId };
}

describe('copied trade sync', () => {
  it('imports trades with money as integer minor units and pushes them live', async () => {
    const { s, account, cf } = await setup();
    ctx.raw.forceTrade(cf, { pnlPct: 1, symbol: 'XAUUSD', side: 'buy' });

    expect(await syncAccountTrades(account)).toEqual({ opened: 1, closed: 1 });
    const [t] = await CopiedTrade.find({ tradingAccount: account._id });
    expect(t).toMatchObject({
      status: 'closed',
      symbol: 'XAUUSD',
      side: 'buy',
      currency: 'USD',
      profit: 10_000,
      commission: -70,
      swap: 0,
      net: 9_930,
    });
    expect([t.profit, t.commission, t.net].every(Number.isInteger)).toBe(true);
    expect(ctx.eventsFor(s.id, 'trade:opened')).toHaveLength(1);
    expect(ctx.eventsFor(s.id, 'trade:closed')[0]).toMatchObject({ symbol: 'XAUUSD', net: 9_930 });
    // Closing a trade refreshes the balance straight away, not at the next hourly snapshot.
    expect((await TradingAccount.findById(account._id)).balance).toBe(1_009_930);
    expect(ctx.eventsFor(s.id, 'equity:update').at(-1)).toMatchObject({ balance: 1_009_930 });
  });

  it('is idempotent: syncing again, or with overlapping windows, creates no duplicates or events', async () => {
    const { s, account, cf } = await setup();
    ctx.raw.forceTrade(cf, { pnlPct: 0.5, symbol: 'XAUUSD' });
    await syncAccountTrades(account);
    const fresh = await TradingAccount.findById(account._id);
    expect(await syncAccountTrades(fresh)).toEqual({ opened: 0, closed: 0 });
    expect(await syncAccountTrades(fresh)).toEqual({ opened: 0, closed: 0 });
    expect(await CopiedTrade.countDocuments({ tradingAccount: account._id })).toBe(1);
    expect(ctx.eventsFor(s.id, 'trade:opened')).toHaveLength(1);
  });

  it('tracks a trade from open to closed without announcing it as new twice', async () => {
    const { s, account, cf } = await setup();
    const open = ctx.raw.forceOpen(cf, { symbol: 'XAUUSD' });
    expect(await syncAccountTrades(account)).toEqual({ opened: 1, closed: 0 });
    expect((await CopiedTrade.findOne({ tradingAccount: account._id })).status).toBe('open');

    ctx.raw.forceClose(cf, open.externalId, -0.5);
    expect(await syncAccountTrades(await TradingAccount.findById(account._id))).toEqual({
      opened: 0,
      closed: 1,
    });
    const t = await CopiedTrade.findOne({ tradingAccount: account._id });
    expect(t).toMatchObject({ status: 'closed', profit: -5_000 });
    expect(ctx.eventsFor(s.id, 'trade:opened')).toHaveLength(1);
    expect(ctx.eventsFor(s.id, 'trade:closed')).toHaveLength(1);
  });

  it("honours the symbol filter and keeps users' trades separate", async () => {
    const { strategy } = await createWorld();
    const a = await sessionFor();
    const b = await sessionFor();
    const subA = await activeSubscription(ctx, a, strategy, { risk: { symbolFilter: ['XAUUSD'] } });
    const subB = await activeSubscription(ctx, b, strategy);
    const cf = strategy.copyFactoryStrategyId;
    ctx.raw.forceTrade(cf, { pnlPct: 1, symbol: 'EURUSD' }); // not on A's filter
    ctx.raw.forceTrade(cf, { pnlPct: 1, symbol: 'XAUUSD' });
    for (const id of [subA.account.id, subB.account.id])
      await syncAccountTrades(await TradingAccount.findById(id));

    expect(await CopiedTrade.find({ tradingAccount: subA.account.id }).distinct('symbol')).toEqual([
      'XAUUSD',
    ]);
    expect(
      (await CopiedTrade.find({ tradingAccount: subB.account.id }).distinct('symbol')).sort(),
    ).toEqual(['EURUSD', 'XAUUSD']);
    expect(await CopiedTrade.countDocuments({ user: a.user._id })).toBe(1);
    expect(await CopiedTrade.countDocuments({ user: b.user._id })).toBe(2);
  });

  it('serves the trade feed over the API, newest first, only for the owner', async () => {
    const { s, account, cf } = await setup();
    ctx.raw.forceTrade(cf, { pnlPct: 1, symbol: 'XAUUSD' });
    await syncAccountTrades(account);
    const res = await request(app).get(`/api/accounts/${account._id}/trades`).set(bearer(s.token));
    expect(res.body.trades).toHaveLength(1);
    const other = await sessionFor();
    expect(
      (await request(app).get(`/api/accounts/${account._id}/trades`).set(bearer(other.token)))
        .status,
    ).toBe(404);
  });

  it('paginates a customer account trade history without skipping timestamp ties', async () => {
    const { s, account, sub } = await setup();
    const now = Date.now();
    await CopiedTrade.insertMany(
      Array.from({ length: 31 }, (_, i) => ({
        tradingAccount: account._id,
        user: s.id,
        strategy: sub.subscription.strategy,
        subscription: sub.subscription.id,
        externalId: `history-${i}`,
        symbol: 'XAUUSD',
        side: 'buy',
        volume: 0.1,
        openTime: new Date(now - Math.floor(i / 2) * 60_000),
        closeTime: new Date(now - Math.floor(i / 2) * 60_000 + 30_000),
        openPrice: 2000,
        closePrice: 2010,
        status: 'closed',
        net: 100,
        currency: 'USD',
      })),
    );
    const first = await request(app)
      .get(`/api/accounts/${account._id}/trades?limit=30`)
      .set(bearer(s.token));
    expect(first.status).toBe(200);
    expect(first.body.trades).toHaveLength(30);
    expect(first.body.trades[0]).toMatchObject({ openPrice: 2000, closePrice: 2010 });

    const { openTime, id } = first.body.next;
    const second = await request(app)
      .get(
        `/api/accounts/${account._id}/trades?limit=30&before=${encodeURIComponent(openTime)}&beforeId=${id}`,
      )
      .set(bearer(s.token));
    expect(second.body.trades).toHaveLength(1);
    expect(new Set([...first.body.trades, ...second.body.trades].map((t) => t.id)).size).toBe(31);
  });

  it('one failing account does not stop the others', async () => {
    const { strategy } = await createWorld();
    const users = [await sessionFor(), await sessionFor()];
    const subs = [];
    for (const u of users) subs.push(await activeSubscription(ctx, u, strategy));
    ctx.raw.forceTrade(strategy.copyFactoryStrategyId, { pnlPct: 1, symbol: 'XAUUSD' });

    const real = ctx.gw.getSubscriberTrades;
    let first = true;
    vi.spyOn(ctx.gw, 'getSubscriberTrades').mockImplementation((...a) =>
      first ? ((first = false), Promise.reject(new Error('boom'))) : real(...a),
    );
    const result = await syncAllTrades();
    expect(result).toEqual({ total: 2, failed: 1 });
    expect(await CopiedTrade.countDocuments()).toBe(1);
  });
});

describe('equity snapshots', () => {
  it('updates the cached balance and keeps one hourly and one daily row per period', async () => {
    const { s, account, cf } = await setup();
    ctx.raw.forceTrade(cf, { pnlPct: 1, symbol: 'XAUUSD' });
    const now = new Date('2026-05-05T10:30:00Z');
    expect(await snapshotAccountEquity(account, { now })).toEqual({
      balance: 1_009_930,
      equity: 1_009_930,
    });
    await snapshotAccountEquity(account, { now: new Date('2026-05-05T10:45:00Z') }); // same hour and day
    await snapshotAccountEquity(account, { now: new Date('2026-05-05T11:05:00Z') }); // next hour, same day

    expect(
      await EquitySnapshot.countDocuments({ tradingAccount: account._id, granularity: 'hour' }),
    ).toBe(2);
    expect(
      await EquitySnapshot.countDocuments({ tradingAccount: account._id, granularity: 'day' }),
    ).toBe(1);
    expect((await TradingAccount.findById(account._id)).balance).toBe(1_009_930);
    expect(ctx.eventsFor(s.id, 'equity:update').at(-1)).toMatchObject({
      balance: 1_009_930,
      currency: 'USD',
    });
  });
});

describe('connection health', () => {
  it('notifies on a drop, pauses after the grace period, and resumes by itself on reconnect', async () => {
    const { s, account, sub } = await setup();
    const metaId = account.metaApiAccountId;

    ctx.raw.forceDisconnect(metaId);
    expect(await monitorAccount(account)).toBe('disconnected');
    expect((await TradingAccount.findById(account._id)).connectionState).toBe('disconnected');
    expect(
      await Notification.countDocuments({ user: s.user._id, type: 'account.disconnected' }),
    ).toBe(1);
    expect(outbox.some((m) => m.to === s.user.email && /lost its connection/.test(m.subject))).toBe(
      true,
    );
    expect((await Subscription.findById(sub.subscription.id)).status).toBe('active'); // still within grace

    // Checking again does not spam the user.
    await monitorAccount(await TradingAccount.findById(account._id));
    expect(
      await Notification.countDocuments({ user: s.user._id, type: 'account.disconnected' }),
    ).toBe(1);

    // Past the grace period copying is paused.
    const later = new Date(Date.now() + 3 * 3_600_000);
    await monitorAccount(await TradingAccount.findById(account._id), { now: later });
    expect(await Subscription.findById(sub.subscription.id)).toMatchObject({
      status: 'paused',
      pauseReason: 'account_disconnected',
    });
    expect(
      await Notification.countDocuments({ user: s.user._id, type: 'subscription.paused' }),
    ).toBe(1);

    // The connection returns: everything restarts without the user doing anything.
    ctx.raw.forceReconnect(metaId);
    expect(await monitorAccount(await TradingAccount.findById(account._id))).toBe('connected');
    expect(await Subscription.findById(sub.subscription.id)).toMatchObject({ status: 'active' });
    expect((await TradingAccount.findById(account._id)).connectionState).toBe('connected');
    expect(
      await Notification.countDocuments({ user: s.user._id, type: 'account.reconnected' }),
    ).toBe(1);
  });

  it('pauses with risk_limit on a stop-out, tells the user once, and lets them resume without an instant re-trigger', async () => {
    const { s, account, sub, cf } = await setup({ risk: { maxDrawdownPct: 10 } });
    ctx.raw.forceStopout(account.metaApiAccountId, cf, 'Equity fell 10% from the start');

    expect(await monitorAccount(account)).toBe('connected');
    expect(await Subscription.findById(sub.subscription.id)).toMatchObject({
      status: 'paused',
      pauseReason: 'risk_limit',
    });
    expect(
      await Notification.countDocuments({ user: s.user._id, type: 'subscription.stopout' }),
    ).toBe(1);

    await monitorAccount(await TradingAccount.findById(account._id));
    expect(
      await Notification.countDocuments({ user: s.user._id, type: 'subscription.stopout' }),
    ).toBe(1);

    const resumed = await request(app)
      .post(`/api/subscriptions/${sub.subscription.id}/resume`)
      .set(bearer(s.token));
    expect(resumed.body.subscription.status).toBe('active');
    await monitorAccount(await TradingAccount.findById(account._id));
    expect((await Subscription.findById(sub.subscription.id)).status).toBe('active'); // the old stop-out is not re-applied
  });
});

describe('idle accounts', () => {
  it('undeploys accounts with no active copying and brings them back when a subscription resumes', async () => {
    const { s, account, sub } = await setup();
    const old = new Date(Date.now() - 30 * 86_400_000);
    await TradingAccount.updateOne({ _id: account._id }, { lastActivityAt: old });

    expect(await undeployIdleAccounts()).toMatchObject({ undeployed: 0 }); // it is copying, so it is not idle

    await request(app).post(`/api/subscriptions/${sub.subscription.id}/pause`).set(bearer(s.token));
    await TradingAccount.updateOne({ _id: account._id }, { lastActivityAt: old });
    expect(await undeployIdleAccounts()).toMatchObject({ undeployed: 1 });
    expect(await TradingAccount.findById(account._id)).toMatchObject({ deployed: false });
    expect((await ctx.gw.getAccountState(account.metaApiAccountId)).state).toBe('UNDEPLOYED');

    const resumed = await request(app)
      .post(`/api/subscriptions/${sub.subscription.id}/resume`)
      .set(bearer(s.token));
    expect(resumed.body.subscription.status).toBe('active');
    expect(await TradingAccount.findById(account._id)).toMatchObject({
      deployed: true,
      connectionState: 'connected',
    });
    expect((await ctx.gw.getAccountState(account.metaApiAccountId)).connectionStatus).toBe(
      'CONNECTED',
    );
  });

  it('does not undeploy recently active accounts', async () => {
    const s = await sessionFor();
    await linkAccount(s);
    expect(await undeployIdleAccounts()).toMatchObject({ undeployed: 0 });
  });
});

describe('strategy stats', () => {
  it('keeps existing stats until there is enough history, then recomputes from the master account', async () => {
    const { strategy } = await createWorld();
    const cf = strategy.copyFactoryStrategyId;
    await Strategy.updateOne({ _id: strategy._id }, { 'stats.totalReturnPct': 99 });

    for (let i = 0; i < 5; i++) ctx.raw.forceTrade(cf, { pnlPct: 0.4 });
    expect(await recalcStrategyStats(await Strategy.findById(strategy._id))).toEqual({
      skipped: 'only 5 closed trades',
    });
    expect((await Strategy.findById(strategy._id)).stats.totalReturnPct).toBe(99);

    for (let i = 0; i < 40; i++) ctx.raw.forceTrade(cf, { pnlPct: i % 3 === 0 ? -0.6 : 0.5 });
    expect(await recalcStrategyStats(await Strategy.findById(strategy._id))).toMatchObject({
      updated: true,
      trades: 45,
    });
    const { stats } = await Strategy.findById(strategy._id);
    expect(stats.trades).toBe(45);
    expect(stats.totalReturnPct).not.toBe(99);
    expect(stats.winRatePct).toBeGreaterThan(50);
    expect(stats.maxDrawdownPct).toBeGreaterThan(0);
    expect(stats.equity.length).toBeGreaterThan(10);
    expect(stats.updatedAt).toBeTruthy();
  });
});

describe('admin metric', () => {
  it('counts deployed MetaApi accounts and estimates cost from the configured price', async () => {
    await createWorld();
    const s = await sessionFor();
    await linkAccount(s);
    await linkAccount(s);
    const stats = await metaApiStats();
    expect(stats).toMatchObject({
      mode: 'mock',
      subscriberAccounts: 2,
      estimatedMonthlyCostUsd: 0,
      costPerAccountConfigured: false,
    });
    expect(stats.masterAccounts).toBeGreaterThanOrEqual(1);
    expect(stats.activeAccounts).toBe(stats.subscriberAccounts + stats.masterAccounts);
    expect(stats.byState.connected).toBe(2);
  });
});
