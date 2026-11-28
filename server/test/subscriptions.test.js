import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';
import {
  useTradingEnv,
  sessionFor,
  linkAccount,
  createWorld,
  activeSubscription,
  bearer,
} from './helpers/trading.js';
import { Subscription } from '../src/models/Subscription.js';
import { Strategy } from '../src/models/Strategy.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Notification } from '../src/models/Notification.js';
import { setStrategyStatus } from '../src/services/strategies.js';

useTestDb();
const ctx = useTradingEnv();

const create = (s, body) => request(app).post('/api/subscriptions').set(bearer(s.token)).send(body);
const act = (s, id, action) =>
  request(app).post(`/api/subscriptions/${id}/${action}`).set(bearer(s.token));

describe('creating a subscription', () => {
  it('starts as pending_payment and copies nothing yet', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { body } = await linkAccount(s);
    const res = await create(s, {
      strategyId: String(strategy._id),
      tradingAccountId: body.account.id,
      plan: 'quarterly',
    });
    expect(res.status).toBe(201);
    expect(res.body.subscription).toMatchObject({
      status: 'pending_payment',
      plan: 'quarterly',
      risk: { multiplier: 1 },
    });
    expect(ctx.raw.inspectSubscriptions(ctx.raw._accounts.keys().next().value)).toEqual([]);
  });

  it('validates the account, strategy, plan, size, symbols and balance', async () => {
    const { strategy } = await createWorld({ minBalanceCents: 30000 });
    const s = await sessionFor();
    const ok = (await linkAccount(s)).body.account;
    const base = { strategyId: String(strategy._id), tradingAccountId: ok.id, plan: 'monthly' };

    expect((await create(s, { ...base, plan: 'yearly' })).status).toBe(422);
    expect((await create(s, { ...base, risk: { multiplier: 50 } })).body.error.code).toBe(
      'multiplier_out_of_range',
    );
    expect((await create(s, { ...base, risk: { symbolFilter: ['EURUSD'] } })).body.error.code).toBe(
      'bad_symbol_filter',
    );
    expect((await create(s, { ...base, risk: { bogus: 1 } })).status).toBe(422);

    const broken = (await linkAccount(s, { password: 'wrong-password' })).body.account;
    expect((await create(s, { ...base, tradingAccountId: broken.id })).body.error.code).toBe(
      'account_not_connected',
    );

    const small = (await linkAccount(s, { server: 'Broker-Small01' })).body.account;
    expect((await create(s, { ...base, tradingAccountId: small.id })).body.error.code).toBe(
      'balance_too_low',
    );

    const other = await sessionFor();
    expect((await create(other, base)).status).toBe(404); // not their account
    await Strategy.updateOne({ _id: strategy._id }, { status: 'draft' });
    expect((await create(s, base)).status).toBe(404); // not live
  });

  it('refuses a duplicate on the same account but allows it again after cancelling', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { account, subscription } = await activeSubscription(ctx, s, strategy);
    const body = {
      strategyId: String(strategy._id),
      tradingAccountId: account.id,
      plan: 'monthly',
    };
    expect((await create(s, body)).body.error.code).toBe('already_subscribed');
    await act(s, subscription.id, 'cancel');
    expect((await create(s, body)).status).toBe(201);
  });

  it('respects the strategy subscriber cap', async () => {
    const { strategy } = await createWorld();
    await Strategy.updateOne({ _id: strategy._id }, { maxSubscribers: 1, copiers: 1 });
    const s = await sessionFor();
    const { body } = await linkAccount(s);
    expect(
      (
        await create(s, {
          strategyId: String(strategy._id),
          tradingAccountId: body.account.id,
          plan: 'monthly',
        })
      ).body.error.code,
    ).toBe('strategy_full');
  });
});

describe('lifecycle', () => {
  it('activation subscribes on the gateway, sets the period, counts the copier and notifies', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { account, subscription } = await activeSubscription(ctx, s, strategy);
    expect(subscription).toMatchObject({ status: 'active' });
    expect(
      new Date(subscription.currentPeriodEnd) - new Date(subscription.currentPeriodStart),
    ).toBe(30 * 86_400_000);
    expect(
      ctx.raw.inspectSubscriptions(
        [...ctx.raw._accounts.values()].find((a) => a.role === 'SUBSCRIBER').id,
      ),
    ).toHaveLength(1);
    expect((await Strategy.findById(strategy._id)).copiers).toBe(1);
    expect(
      await Notification.countDocuments({ user: s.user._id, type: 'subscription.activated' }),
    ).toBe(1);
    expect(ctx.eventsFor(s.id, 'subscription:updated').at(-1).status).toBe('active');
    expect(account.id).toBeTruthy();
  });

  it('writes an audit entry for every state change, with before and after', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { subscription } = await activeSubscription(ctx, s, strategy);
    await act(s, subscription.id, 'pause');
    await act(s, subscription.id, 'resume');
    await act(s, subscription.id, 'cancel');
    const actions = (await AuditLog.find({ 'target.id': subscription.id }).sort({ at: 1 })).map(
      (a) => a.action,
    );
    expect(actions).toEqual([
      'subscription.created',
      'subscription.active',
      'subscription.paused',
      'subscription.active',
      'subscription.cancelled',
    ]);
    const paused = await AuditLog.findOne({
      'target.id': subscription.id,
      action: 'subscription.paused',
    });
    expect(paused.diff).toEqual({ before: { status: 'active' }, after: { status: 'paused' } });
    expect(paused.meta.reason).toBe('user');
  });

  it('pausing with leave_open keeps open positions; close_positions closes them', async () => {
    for (const [onPause, stillOpen] of [
      ['leave_open', true],
      ['close_positions', false],
    ]) {
      const { strategy } = await createWorld({ slug: `s-${onPause}`, onPause });
      const s = await sessionFor();
      const { subscription } = await activeSubscription(ctx, s, strategy);
      const subscriberId = [...ctx.raw._accounts.values()]
        .reverse()
        .find((a) => a.role === 'SUBSCRIBER').id;
      ctx.raw.forceOpen(strategy.copyFactoryStrategyId);
      expect(ctx.raw.inspectTrades(subscriberId).filter((t) => !t.closeTime)).toHaveLength(1);

      const res = await act(s, subscription.id, 'pause');
      expect(res.body.subscription).toMatchObject({ status: 'paused', pauseReason: 'user' });
      expect(ctx.raw.inspectSubscriptions(subscriberId)).toEqual([]);
      expect(ctx.raw.inspectTrades(subscriberId).filter((t) => !t.closeTime).length === 1).toBe(
        stillOpen,
      );
    }
  });

  it('resumes a user pause but not one set by the system or an admin', async () => {
    const { strategy, admin } = await createWorld();
    const s = await sessionFor();
    const { subscription } = await activeSubscription(ctx, s, strategy);
    await act(s, subscription.id, 'pause');
    expect((await act(s, subscription.id, 'resume')).body.subscription.status).toBe('active');

    await setStrategyStatus(admin._id, strategy._id, 'paused', null);
    const sub = await Subscription.findById(subscription.id);
    expect(sub).toMatchObject({ status: 'paused', pauseReason: 'admin' });
    const res = await act(s, subscription.id, 'resume');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('cannot_resume');
  });

  it('refuses impossible transitions', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { subscription } = await activeSubscription(ctx, s, strategy);
    await act(s, subscription.id, 'cancel');
    expect((await act(s, subscription.id, 'pause')).status).toBe(409);
    expect((await act(s, subscription.id, 'resume')).status).toBe(409);
    expect((await Strategy.findById(strategy._id)).copiers).toBe(0);
  });

  it('keeps other users out of my subscriptions', async () => {
    const { strategy } = await createWorld();
    const a = await sessionFor();
    const b = await sessionFor();
    const { subscription } = await activeSubscription(ctx, a, strategy);
    for (const action of ['pause', 'resume', 'cancel'])
      expect((await act(b, subscription.id, action)).status).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/subscriptions/${subscription.id}/risk`)
          .set(bearer(b.token))
          .send({ multiplier: 2 })
      ).status,
    ).toBe(404);
    expect(
      (await request(app).get('/api/subscriptions').set(bearer(b.token))).body.subscriptions,
    ).toEqual([]);
  });

  it('updating risk settings pushes them to the gateway while active, and validates them', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { subscription } = await activeSubscription(ctx, s, strategy);
    const subscribe = vi.spyOn(ctx.gw, 'subscribe');
    const res = await request(app)
      .patch(`/api/subscriptions/${subscription.id}/risk`)
      .set(bearer(s.token))
      .send({ multiplier: 2, maxDrawdownPct: 15, symbolFilter: ['XAUUSD'] });
    expect(res.body.subscription.risk).toMatchObject({
      multiplier: 2,
      maxDrawdownPct: 15,
      symbolFilter: ['XAUUSD'],
    });
    expect(subscribe).toHaveBeenCalledOnce();
    expect(subscribe.mock.calls[0][0].settings).toMatchObject({
      multiplier: 2,
      maxDrawdownPct: 15,
      symbolFilter: ['XAUUSD'],
    });
    expect(
      (
        await request(app)
          .patch(`/api/subscriptions/${subscription.id}/risk`)
          .set(bearer(s.token))
          .send({ multiplier: 99 })
      ).status,
    ).toBe(422);
  });

  it('an admin pausing a strategy pauses every active subscriber', async () => {
    const { strategy, admin } = await createWorld();
    const users = [await sessionFor(), await sessionFor()];
    for (const u of users) await activeSubscription(ctx, u, strategy);
    expect((await Strategy.findById(strategy._id)).copiers).toBe(2);
    const { paused } = await setStrategyStatus(admin._id, strategy._id, 'retired', null);
    expect(paused).toBe(2);
    expect(
      await Subscription.countDocuments({
        strategy: strategy._id,
        status: 'paused',
        pauseReason: 'admin',
      }),
    ).toBe(2);
  });
});
