import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, useTestDb, PASSWORD } from './helpers/index.js';
import { outbox } from '../src/lib/mailer.js';
import {
  useTradingEnv,
  sessionFor,
  linkAccount,
  createWorld,
  activeSubscription,
  bearer,
} from './helpers/trading.js';
import { CURRENT_DISCLOSURES, RISK_QUESTIONS } from '@nouveau/shared/experience';
import { User } from '../src/models/User.js';
import { TradingAccount } from '../src/models/TradingAccount.js';
import { Subscription } from '../src/models/Subscription.js';
import { CopiedTrade } from '../src/models/CopiedTrade.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { FeeStatement } from '../src/models/FeeStatement.js';
import { EquitySnapshot } from '../src/models/EquitySnapshot.js';
import { notify } from '../src/services/notify.js';
import { updateSettings } from '../src/services/settings.js';

useTestDb();
useTradingEnv();
const DAY = 86_400_000;

const get = (s, path) => request(app).get(`/api/me${path}`).set(bearer(s.token));
const send = (method, s, path, body) =>
  request(app)[method](`/api/me${path}`).set(bearer(s.token)).send(body);
const answers = (n) => Object.fromEntries(RISK_QUESTIONS.map((q) => [q.id, n]));

let seq = 0;
async function trade(sub, closeTime, net, { currency = 'USD', open = false } = {}) {
  return CopiedTrade.create({
    tradingAccount: sub.tradingAccount,
    user: sub.user,
    strategy: sub.strategy,
    subscription: sub._id,
    externalId: `M${++seq}`,
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 0.1,
    openTime: new Date(closeTime.getTime() - 3_600_000),
    closeTime: open ? undefined : closeTime,
    profit: net,
    net,
    currency,
    status: open ? 'open' : 'closed',
  });
}

describe('profile', () => {
  it('returns a safe view with country-based display currency', async () => {
    const s = await sessionFor({ country: 'NG' });
    const res = await get(s, '');
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ displayCurrency: 'NGN', emailNotifications: true });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|secretEnc|recoveryCodes/);
    const abroad = await sessionFor({ country: 'GB' });
    expect((await get(abroad, '')).body.user.displayCurrency).toBe('USD');
  });

  it('needs a signed-in user', async () => {
    expect((await request(app).get('/api/me')).status).toBe(401);
    expect((await request(app).get('/api/me/summary')).status).toBe(401);
  });

  it('switches experience mode, keeps the original choice, and audits it', async () => {
    const s = await sessionFor({ userType: 'non_trader', experienceMode: 'autopilot' });
    const res = await send('patch', s, '', { experienceMode: 'pro' });
    expect(res.body.user.experienceMode).toBe('pro');
    expect((await User.findById(s.id)).userType).toBe('non_trader');
    expect(await AuditLog.countDocuments({ action: 'user.mode_changed', actor: s.user._id })).toBe(
      1,
    );
  });

  it('updates name, phone, currency and mail preference, and refuses anything else', async () => {
    const s = await sessionFor();
    const ok = await send('patch', s, '', {
      name: 'Ada Obi',
      phone: '+2348000000000',
      displayCurrency: 'USD',
      emailNotifications: false,
    });
    expect(ok.body.user).toMatchObject({
      name: 'Ada Obi',
      displayCurrency: 'USD',
      emailNotifications: false,
    });
    for (const bad of [{ role: 'super_admin' }, { email: 'x@y.co' }, { experienceMode: 'god' }])
      expect((await send('patch', s, '', bad)).status).toBe(422);
    expect((await User.findById(s.id)).role).toBe('user');
  });
});

describe('onboarding and disclosures', () => {
  it('scores the risk questions and stores the result, not the raw answers', async () => {
    const s = await sessionFor({ acceptances: [] });
    const res = await send('post', s, '/risk-profile', { answers: answers(0) });
    expect(res.body.user.onboarding).toMatchObject({ riskResult: 'low', riskScore: 0 });
    expect((await send('post', s, '/risk-profile', { answers: { drop: 1 } })).status).toBe(422);
    expect((await User.findById(s.id)).toObject()).not.toHaveProperty('onboarding.answers');
  });

  it('cannot finish setup until the risk questions are done and the disclosure accepted', async () => {
    const s = await sessionFor({ acceptances: [] });
    const early = await send('patch', s, '/onboarding', { complete: true });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('onboarding_incomplete');

    await send('post', s, '/risk-profile', { answers: answers(2) });
    expect((await send('patch', s, '/onboarding', { complete: true })).status).toBe(409);

    const accepted = await send('post', s, '/disclosures', {
      doc: 'risk',
      version: CURRENT_DISCLOSURES.risk,
    });
    expect(accepted.body.user.disclosures.risk.accepted).toBe(CURRENT_DISCLOSURES.risk);
    const done = await send('patch', s, '/onboarding', {
      goal: 'steady',
      amount: 50_000_000,
      amountCurrency: 'NGN',
      complete: true,
    });
    expect(done.body.user.onboarding).toMatchObject({
      completed: true,
      goal: 'steady',
      amount: 50_000_000,
    });
  });

  it('refuses to accept an out-of-date version', async () => {
    const s = await sessionFor({ acceptances: [] });
    const res = await send('post', s, '/disclosures', { doc: 'risk', version: '1999-01' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('disclosure_outdated');
    expect((await send('post', s, '/disclosures', { doc: 'nope', version: 'x' })).status).toBe(422);
  });

  it('a new disclosure version forces re-acceptance before subscribing', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor({
      acceptances: [{ doc: 'risk', version: 'older', at: new Date() }],
    });
    const account = (await linkAccount(s)).body.account;
    const body = {
      strategyId: String(strategy._id),
      tradingAccountId: account.id,
      plan: 'monthly',
    };
    const blocked = await request(app).post('/api/subscriptions').set(bearer(s.token)).send(body);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('disclosure_required');

    await send('post', s, '/disclosures', { doc: 'risk', version: CURRENT_DISCLOSURES.risk });
    const ok = await request(app).post('/api/subscriptions').set(bearer(s.token)).send(body);
    expect(ok.status).toBe(201);
  });
});

describe('summary', () => {
  async function withMoney() {
    const { strategy } = await createWorld();
    const s = await sessionFor({ country: 'NG' });
    const { account, subscription } = await activeSubscription(null, s, strategy);
    const sub = await Subscription.findById(subscription.id);
    return { s, strategy, account, sub };
  }

  it('shows the balance in naira at the admin rate, with this month and the live state', async () => {
    const { s, account, sub } = await withMoney();
    await TradingAccount.updateOne(
      { _id: account.id },
      { balance: 100_000, equity: 100_000, currency: 'USD' },
    );
    await trade(sub, new Date(Date.now() - 1_000), 2_500); // closed just now
    await trade(sub, new Date(), 700, { open: true });
    const res = await get(s, '/summary?range=30d');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      currency: 'NGN',
      balance: 100_000 * 1600,
      equity: 100_000 * 1600,
      activeStrategies: 1,
      openPositions: 1,
      accounts: { total: 1, connected: 1 },
      unconverted: [],
    });
    expect(res.body.monthPnl).toBe(2_500 * 1600);
    expect(res.body.openPnl).toBe(700 * 1600);
    expect(res.body.lastTradeAt).toBeTruthy();
    // The line always ends at today's equity.
    expect(res.body.series.at(-1).v).toBe(100_000 * 1600);
  });

  it('follows a changed rate and a chosen currency', async () => {
    const { s, account } = await withMoney();
    await TradingAccount.updateOne(
      { _id: account.id },
      { balance: 10_000, equity: 10_000, currency: 'USD' },
    );
    await updateSettings(s.id, { usdNgnRate: 1500 }, null);
    expect((await get(s, '/summary')).body.balance).toBe(10_000 * 1500);
    const usd = await get(s, '/summary?currency=USD');
    expect(usd.body).toMatchObject({ currency: 'USD', balance: 10_000 });
  });

  it('does not guess a rate: unconvertible money is left out and reported', async () => {
    const { s, account } = await withMoney();
    await TradingAccount.updateOne(
      { _id: account.id },
      { balance: 10_000, equity: 10_000, currency: 'XTS' },
    );
    const res = await get(s, '/summary');
    expect(res.body.balance).toBe(0);
    expect(res.body.unconverted).toEqual(['XTS']);
  });

  it('builds one equity line from snapshots, carrying each account forward', async () => {
    const { s, account } = await withMoney();
    await TradingAccount.updateOne(
      { _id: account.id },
      { balance: 120_000, equity: 120_000, currency: 'USD' },
    );
    const day = (n) => new Date(Math.floor((Date.now() - n * DAY) / DAY) * DAY);
    await EquitySnapshot.create([
      {
        tradingAccount: account.id,
        granularity: 'day',
        at: day(3),
        balance: 100_000,
        equity: 100_000,
        currency: 'USD',
      },
      {
        tradingAccount: account.id,
        granularity: 'day',
        at: day(2),
        balance: 110_000,
        equity: 110_000,
        currency: 'USD',
      },
    ]);
    const res = await get(s, '/summary?range=7d&currency=USD');
    // 7d uses hourly snapshots, so daily ones only appear for longer ranges.
    expect(res.body.series.at(-1).v).toBe(120_000);
    const long = await get(s, '/summary?range=30d&currency=USD');
    expect(long.body.series.map((p) => p.v)).toEqual([100_000, 110_000, 120_000]);
  });

  it('raises alerts for things the person has to act on', async () => {
    const { s, sub, account } = await withMoney();
    await Subscription.updateOne({ _id: sub._id }, { status: 'past_due' });
    await FeeStatement.create({
      subscription: sub._id,
      user: s.id,
      strategy: sub.strategy,
      currency: 'USD',
      periodKey: '2026-01',
      periodStart: new Date(),
      periodEnd: new Date(),
      feePct: 25,
      cumulativeBefore: 0,
      periodNet: 1,
      cumulativeAfter: 1,
      hwmBefore: 0,
      hwmAfter: 1,
      feeBase: 1,
      fee: 1,
      status: 'due',
      dueAt: new Date(),
    });
    await TradingAccount.updateOne({ _id: account.id }, { connectionState: 'disconnected' });
    const types = (await get(s, '/summary')).body.alerts.map((a) => a.type).sort();
    expect(types).toEqual(['account_disconnected', 'fee_due', 'payment_overdue']);
  });

  it("never includes another person's money", async () => {
    await withMoney();
    const other = await sessionFor();
    const res = await get(other, '/summary');
    expect(res.body).toMatchObject({ balance: 0, activeStrategies: 0, series: [], alerts: [] });
  });

  it('validates the range', async () => {
    const s = await sessionFor();
    expect((await get(s, '/summary?range=forever')).status).toBe(422);
  });
});

describe('activity', () => {
  it('lists trades newest first with a page cursor and a weekly summary', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor({ country: 'NG' });
    const { subscription } = await activeSubscription(null, s, strategy);
    const sub = await Subscription.findById(subscription.id);
    const now = Date.now();
    for (let i = 0; i < 5; i++) await trade(sub, new Date(now - i * 3_600_000), i % 2 ? -100 : 400);
    await trade(sub, new Date(now - 30 * DAY), 999); // older than a week

    const first = await get(s, '/activity?limit=3');
    expect(first.body.items).toHaveLength(3);
    expect(first.body.items[0]).toMatchObject({
      symbol: 'XAUUSD',
      currency: 'USD',
      netDisplay: 400 * 1600,
      strategy: { name: 'Gold Steady' },
    });
    expect(first.body.weekly).toMatchObject({
      trades: 5,
      wins: 3,
      net: (3 * 400 - 2 * 100) * 1600,
    });
    expect(first.body.next).toBeTruthy();

    const second = await get(s, `/activity?limit=3&before=${encodeURIComponent(first.body.next)}`);
    expect(second.body.items).toHaveLength(3);
    expect(second.body.weekly).toBeUndefined();
    const ids = [...first.body.items, ...second.body.items].map((t) => t.id);
    expect(new Set(ids).size).toBe(6);
    expect(second.body.next).toBeNull();
  });

  it('includes open trades, as they happen', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { subscription } = await activeSubscription(null, s, strategy);
    const sub = await Subscription.findById(subscription.id);
    await trade(sub, new Date(), 50, { open: true });
    const res = await get(s, '/activity');
    expect(res.body.items[0]).toMatchObject({ status: 'open' });
  });
});

describe('analytics', () => {
  it('works out win rate, profit factor, drawdown and totals per strategy', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { subscription } = await activeSubscription(null, s, strategy);
    const sub = await Subscription.findById(subscription.id);
    const t = (n) => new Date(Date.now() - n * 3_600_000);
    for (const [h, net] of [
      [10, 300],
      [9, -100],
      [8, 200],
      [7, -400],
      [6, 100],
    ])
      await trade(sub, t(h), net);
    const res = await get(s, '/analytics');
    const row = res.body.strategies[0];
    expect(row).toMatchObject({
      trades: 5,
      winRatePct: 60,
      profitFactor: 1.2, // 600 won / 500 lost
      net: 100,
      avgTrade: 20,
      best: 300,
      worst: -400,
      maxDrawdown: 400, // peak of 400 down to 0
      sharpe: null, // too few days to say anything
    });
  });
});

describe('referrals', () => {
  it('lists people who signed up with the code, as a first name and initial only', async () => {
    const owner = await sessionFor({ referralCode: 'REF123' });
    await sessionFor({ name: 'Chidi Okafor Junior', referredBy: owner.user._id });
    const res = await get(owner, '/referrals');
    expect(res.body.code).toBe('REF123');
    expect(res.body.referred).toHaveLength(1);
    expect(res.body.referred[0].name).toBe('Chidi O.');
    expect(JSON.stringify(res.body)).not.toMatch(/@|email/i);
    expect(res.body.referred[0].subscribed).toBe(false);
  });
});

describe('notification preferences', () => {
  it('turning email off stops account mail but never billing or security mail', async () => {
    const s = await sessionFor({ prefs: { emailNotifications: false } });
    await notify(s.id, {
      type: 'account.disconnected',
      title: 'Account disconnected',
      email: true,
    });
    expect(outbox).toHaveLength(0);
    await notify(s.id, { type: 'fee.issued', title: 'Fee ready', email: true });
    await notify(s.id, { type: 'payment.failed', title: 'Payment failed', email: true });
    expect(outbox.map((m) => m.subject)).toEqual(['Fee ready', 'Payment failed']);
    // The in-app notification is still created.
    const list = await request(app).get('/api/notifications').set(bearer(s.token));
    expect(list.body.notifications).toHaveLength(3);
  });
});

describe('closing an account', () => {
  const close = (s, body) => send('post', s, '/delete', body);

  it('refuses while a subscription is running, or the password is wrong', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    await activeSubscription(null, s, strategy);
    const live = await close(s, { password: PASSWORD, confirm: 'DELETE' });
    expect(live.status).toBe(409);
    expect(live.body.error.code).toBe('subscriptions_active');
    const bad = await close(s, { password: 'wrong-password-1', confirm: 'DELETE' });
    expect(bad.status).toBe(401);
    expect((await close(s, { password: PASSWORD, confirm: 'delete' })).status).toBe(422);
    expect((await User.findById(s.id)).status).toBe('active');
  });

  it('removes personal details, disconnects accounts and ends every session', async () => {
    const s = await sessionFor({ phone: '+2348000000000' });
    const account = (await linkAccount(s)).body.account;
    const res = await close(s, { password: PASSWORD, confirm: 'DELETE' });
    expect(res.status).toBe(204);
    const user = await User.findById(s.id).select('+passwordHash');
    expect(user.status).toBe('deleted');
    expect(user.email).toMatch(/@deleted\.invalid$/);
    expect(user.name).toBe('Deleted user');
    expect(user.phone).toBeUndefined();
    expect((await TradingAccount.findById(account.id)).deletedAt).toBeTruthy();
    expect(await AuditLog.countDocuments({ action: 'user.deleted', actor: user._id })).toBe(1);
    // The old token no longer works.
    expect((await get(s, '')).status).toBe(401);
  });

  it('is blocked while a performance fee is unpaid', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { subscription } = await activeSubscription(null, s, strategy);
    await request(app).post(`/api/subscriptions/${subscription.id}/cancel`).set(bearer(s.token));
    await FeeStatement.create({
      subscription: subscription.id,
      user: s.id,
      strategy: strategy._id,
      currency: 'USD',
      periodKey: '2026-01',
      periodStart: new Date(),
      periodEnd: new Date(),
      feePct: 25,
      cumulativeBefore: 0,
      periodNet: 1,
      cumulativeAfter: 1,
      hwmBefore: 0,
      hwmAfter: 1,
      feeBase: 1,
      fee: 1,
      status: 'due',
    });
    const res = await close(s, { password: PASSWORD, confirm: 'DELETE' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('fees_due');
  });
});
