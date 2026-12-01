import { describe, it, expect } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app, useTestDb } from './helpers/index.js';
import {
  useTradingEnv,
  sessionFor,
  adminSession,
  linkAccount,
  createWorld,
  bearer,
} from './helpers/trading.js';
import { Subscription } from '../src/models/Subscription.js';
import { Strategy } from '../src/models/Strategy.js';
import { CopiedTrade } from '../src/models/CopiedTrade.js';
import { FeeStatement } from '../src/models/FeeStatement.js';
import { Payment } from '../src/models/Payment.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Notification } from '../src/models/Notification.js';
import { runFeeSweep, closeDuePeriods } from '../src/services/fees.js';
import { cancelSubscription } from '../src/services/subscriptions.js';
import { updateSettings } from '../src/services/settings.js';

useTestDb();
useTradingEnv();
const DAY = 86_400_000;
const at = (s) => new Date(`${s}Z`);

let seq = 0;
/** A closed (or open) trade on a subscription. Amounts are minor units. */
async function trade(
  sub,
  closeTime,
  profit,
  { swap = 0, commission = 0, currency = 'USD', open } = {},
) {
  return CopiedTrade.create({
    tradingAccount: sub.tradingAccount,
    user: sub.user,
    strategy: sub.strategy,
    subscription: sub._id,
    externalId: `T${++seq}`,
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 0.1,
    openTime: new Date(closeTime.getTime() - 3_600_000),
    closeTime: open ? undefined : closeTime,
    profit,
    swap,
    commission,
    net: profit + swap + commission,
    currency,
    status: open ? 'open' : 'closed',
  });
}

const checkout = (s, body) =>
  request(app).post('/api/billing/checkout').set(bearer(s.token)).send(body);
const complete = (s, id, outcome) =>
  request(app).post(`/api/billing/mock/${id}/complete`).set(bearer(s.token)).send({ outcome });

/**
 * A user who has paid for a subscription by card (so a card is saved) and is copying. Its start
 * date is moved to the given day so months can be simulated.
 */
async function copying({
  startedAt = at('2026-01-20T09:00:00'),
  outcome = 'success',
  strategy,
  s,
} = {}) {
  const world = strategy ? { strategy } : await createWorld();
  s ??= await sessionFor();
  const account = (await linkAccount(s)).body.account;
  const created = await request(app)
    .post('/api/subscriptions')
    .set(bearer(s.token))
    .send({
      strategyId: String(world.strategy._id),
      tradingAccountId: account.id,
      plan: 'monthly',
    });
  const subId = created.body.subscription.id;
  const c = await checkout(s, { subscriptionId: subId, provider: 'paystack' });
  await complete(s, c.body.payment.id, outcome);
  await Subscription.updateOne({ _id: subId }, { startedAt });
  return { s, ...world, account, sub: await Subscription.findById(subId) };
}

/** A user with a subscription and no saved card (activated without paying). */
async function copyingNoCard(opts = {}) {
  const world = opts.strategy ? { strategy: opts.strategy } : await createWorld();
  const s = opts.s ?? (await sessionFor());
  const account = (await linkAccount(s)).body.account;
  const created = await request(app)
    .post('/api/subscriptions')
    .set(bearer(s.token))
    .send({
      strategyId: String(world.strategy._id),
      tradingAccountId: account.id,
      plan: 'monthly',
    });
  const { activateSubscription } = await import('../src/services/subscriptions.js');
  await activateSubscription(created.body.subscription.id, { actor: s.id });
  await Subscription.updateOne(
    { _id: created.body.subscription.id },
    { startedAt: opts.startedAt ?? at('2026-01-20T09:00:00') },
  );
  return { s, ...world, account, sub: await Subscription.findById(created.body.subscription.id) };
}

const statements = (subId) => FeeStatement.find({ subscription: subId }).sort({ periodEnd: 1 });
const audits = (action, id) =>
  AuditLog.countDocuments({ action, 'target.id': new mongoose.Types.ObjectId(String(id)) });

describe('a simulated month', () => {
  it('turns closed trades into a correct statement, and ignores open ones', async () => {
    const { s, sub } = await copyingNoCard();
    await trade(sub, at('2026-01-22T10:00:00'), 100_000, { commission: -1_000 }); // +990.00
    await trade(sub, at('2026-01-25T10:00:00'), -20_000, { swap: -500, commission: -1_000 }); // -215.00
    await trade(sub, at('2026-01-30T22:00:00'), 50_000, { commission: -1_000 }); // +490.00
    await trade(sub, at('2026-01-31T12:00:00'), 99_999, { open: true }); // floating: never counts
    await trade(sub, at('2026-02-03T10:00:00'), 70_000); // next month

    const out = await runFeeSweep(at('2026-02-01T03:00:00'));
    expect(out.closed).toBe(1);

    const [st] = await statements(sub._id);
    expect(st).toMatchObject({
      periodKey: '2026-01',
      status: 'due',
      currency: 'USD',
      feePct: 25,
      tradeCount: 3,
      wins: 2,
      profit: 130_000,
      swap: -500,
      commission: -3_000,
      cumulativeBefore: 0,
      periodNet: 126_500,
      cumulativeAfter: 126_500,
      hwmBefore: 0,
      hwmAfter: 126_500,
      feeBase: 126_500,
      fee: 31_625, // 25% of 1,265.00
    });
    // The mid-month start is the period start, not the 1st.
    expect(st.periodStart).toEqual(at('2026-01-20T09:00:00'));
    expect(st.periodEnd).toEqual(at('2026-02-01T00:00:00'));
    expect(st.dueAt).toEqual(new Date(at('2026-02-01T03:00:00').getTime() + 7 * DAY));
    expect(st.lines).toHaveLength(3);
    expect(st.lines.map((l) => l.net)).toEqual([99_000, -21_500, 49_000]);

    const stored = await Subscription.findById(sub._id);
    expect(stored.cumulativeNetProfit).toBe(126_500);
    expect(stored.highWaterMark).toBe(126_500);
    // The three trades are marked as billed; the open one and the February one are not.
    expect(await CopiedTrade.countDocuments({ subscription: sub._id, feeStatement: st._id })).toBe(
      3,
    );
    expect(await CopiedTrade.countDocuments({ subscription: sub._id, feeStatement: null })).toBe(2);
    expect(await Notification.countDocuments({ user: s.id, type: 'fee.issued' })).toBe(1);
    expect(await audits('fee_statement.issued', st._id)).toBe(1);
  });

  it('is idempotent: running the sweep again changes nothing', async () => {
    const { s, sub } = await copyingNoCard();
    await trade(sub, at('2026-01-22T10:00:00'), 40_000);
    await runFeeSweep(at('2026-02-01T03:00:00'));
    await runFeeSweep(at('2026-02-01T04:00:00'));
    await runFeeSweep(at('2026-02-01T05:00:00'));
    expect(await FeeStatement.countDocuments({ subscription: sub._id })).toBe(1);
    expect(await Notification.countDocuments({ user: s.id, type: 'fee.issued' })).toBe(1);
  });

  it('repairs a statement whose follow-up steps never ran (a crash after the insert)', async () => {
    const { s, sub } = await copyingNoCard();
    const t = await trade(sub, at('2026-01-22T10:00:00'), 40_000);
    await runFeeSweep(at('2026-02-01T03:00:00'));
    // Simulate a crash: the trade is no longer marked and the sub ledger is stale.
    await CopiedTrade.updateOne({ _id: t._id }, { $unset: { feeStatement: 1 } });
    await Subscription.updateOne({ _id: sub._id }, { cumulativeNetProfit: 0, highWaterMark: 0 });
    await Subscription.updateOne({ _id: sub._id }, { $unset: { feeClosedThrough: 1 } });
    await runFeeSweep(at('2026-02-01T06:00:00'));
    expect(await FeeStatement.countDocuments({ subscription: sub._id })).toBe(1);
    expect((await CopiedTrade.findById(t._id)).feeStatement).toBeTruthy();
    expect((await Subscription.findById(sub._id)).highWaterMark).toBe(40_000);
    expect(await Notification.countDocuments({ user: s.id, type: 'fee.issued' })).toBe(1);
  });

  it('waits a little after month end so the last trades have synced', async () => {
    const { sub } = await copyingNoCard();
    await trade(sub, at('2026-01-31T23:50:00'), 40_000);
    expect(await closeDuePeriods(at('2026-02-01T00:30:00'))).toBe(0);
    expect(await closeDuePeriods(at('2026-02-01T02:30:00'))).toBe(1);
  });

  it('a late-synced trade from a closed month is billed in the next statement, marked late', async () => {
    const { sub } = await copyingNoCard();
    await trade(sub, at('2026-01-22T10:00:00'), 40_000);
    await runFeeSweep(at('2026-02-01T03:00:00'));
    await trade(sub, at('2026-01-31T10:00:00'), 10_000); // reached us after January closed
    await trade(sub, at('2026-02-10T10:00:00'), 20_000);
    await runFeeSweep(at('2026-03-01T03:00:00'));
    const [, feb] = await statements(sub._id);
    expect(feb.periodNet).toBe(30_000);
    expect(feb.lines.filter((l) => l.late)).toHaveLength(1);
    expect(feb.cumulativeBefore).toBe(40_000);
    expect(feb.fee).toBe(7_500);
  });

  it('catches up several missed months in order after downtime', async () => {
    const { sub } = await copyingNoCard();
    await trade(sub, at('2026-01-22T10:00:00'), 100_000);
    await trade(sub, at('2026-02-10T10:00:00'), -30_000);
    await trade(sub, at('2026-03-10T10:00:00'), 50_000);
    await runFeeSweep(at('2026-04-02T00:00:00'));
    const rows = await statements(sub._id);
    expect(rows.map((r) => [r.periodKey, r.fee, r.status])).toEqual([
      ['2026-01', 25_000, 'due'],
      ['2026-02', 0, 'no_fee'],
      ['2026-03', 5_000, 'due'], // 100 - 30 + 50 = 120: 20 above the 100 peak
    ]);
    expect(rows[2].cumulativeAfter).toBe(120_000);
    expect(rows[2].hwmBefore).toBe(100_000);
  });
});

describe('the high-water mark across months', () => {
  it('loss month, recovery below the mark, then recovery above it', async () => {
    const { sub } = await copyingNoCard();
    await trade(sub, at('2026-01-10T10:00:00'), 100_000); // Jan +1000: fee 250
    await trade(sub, at('2026-02-10T10:00:00'), -40_000); // Feb -400: none
    await trade(sub, at('2026-03-10T10:00:00'), 30_000); // Mar +300: 900 < 1000, none
    await trade(sub, at('2026-04-10T10:00:00'), 50_000); // Apr +500: 1400, 400 above the mark
    await runFeeSweep(at('2026-05-02T00:00:00'));
    const rows = await statements(sub._id);
    expect(rows.map((r) => r.fee)).toEqual([25_000, 0, 0, 10_000]);
    expect(rows.map((r) => r.status)).toEqual(['due', 'no_fee', 'no_fee', 'due']);
    expect(rows.map((r) => r.hwmAfter)).toEqual([100_000, 100_000, 100_000, 140_000]);
    const stored = await Subscription.findById(sub._id);
    expect([stored.cumulativeNetProfit, stored.highWaterMark]).toEqual([140_000, 140_000]);
  });

  it('two strategies on one account are billed separately', async () => {
    const first = await copyingNoCard();
    const second = await createWorld();
    const account = first.account;
    const created = await request(app)
      .post('/api/subscriptions')
      .set(bearer(first.s.token))
      .send({
        strategyId: String(second.strategy._id),
        tradingAccountId: account.id,
        plan: 'monthly',
      });
    const { activateSubscription } = await import('../src/services/subscriptions.js');
    await activateSubscription(created.body.subscription.id, {});
    await Subscription.updateOne(
      { _id: created.body.subscription.id },
      { startedAt: at('2026-01-20T09:00:00') },
    );
    await Strategy.updateOne({ _id: second.strategy._id }, { performanceFeePct: 30 });
    const subB = await Subscription.findById(created.body.subscription.id);

    await trade(first.sub, at('2026-01-25T10:00:00'), 200_000); // strategy A wins
    await trade(subB, at('2026-01-26T10:00:00'), -150_000); // strategy B loses
    await runFeeSweep(at('2026-02-02T00:00:00'));

    const [a] = await statements(first.sub._id);
    const [b] = await statements(subB._id);
    expect([a.fee, a.status]).toEqual([50_000, 'due']);
    expect([b.fee, b.status]).toEqual([0, 'no_fee']);
    expect(b.cumulativeAfter).toBe(-150_000);
  });

  it('a cancelled subscription gets a final statement, once', async () => {
    const { sub } = await copyingNoCard();
    await trade(sub, at('2026-01-22T10:00:00'), 100_000);
    await runFeeSweep(at('2026-02-02T00:00:00')); // January closes normally
    await trade(sub, at('2026-02-05T10:00:00'), 40_000);
    await cancelSubscription(sub._id, {});
    await Subscription.updateOne({ _id: sub._id }, { endedAt: at('2026-02-08T00:00:00') });
    await trade(sub, at('2026-02-07T10:00:00'), 20_000);

    await runFeeSweep(at('2026-02-08T01:00:00')); // too soon after cancelling? 1h < 2h delay
    expect(await FeeStatement.countDocuments({ subscription: sub._id })).toBe(1);

    await runFeeSweep(at('2026-02-08T03:00:00'));
    const rows = await statements(sub._id);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ final: true, periodNet: 60_000, fee: 15_000, status: 'due' });
    expect(rows[1].periodKey).toBe('2026-02-final');
    expect(rows[1].periodEnd).toEqual(at('2026-02-08T00:00:00'));
    expect((await Subscription.findById(sub._id)).feeFinalizedAt).toBeTruthy();

    await runFeeSweep(at('2026-03-05T00:00:00'));
    expect(await FeeStatement.countDocuments({ subscription: sub._id })).toBe(2);
  });

  it('a cancelled subscription with no unbilled trades gets no final statement', async () => {
    const { sub } = await copyingNoCard();
    await cancelSubscription(sub._id, {});
    await runFeeSweep(new Date(Date.now() + DAY));
    expect(await FeeStatement.countDocuments({ subscription: sub._id })).toBe(0);
  });

  it('uses the strategy fee percentage in force when the period closes, and shows it', async () => {
    const { sub, strategy } = await copyingNoCard();
    await Strategy.updateOne({ _id: strategy._id }, { performanceFeePct: 27.5 });
    await trade(sub, at('2026-01-22T10:00:00'), 10_000);
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(sub._id);
    expect([st.feePct, st.fee]).toEqual([27.5, 2_750]);
  });
});

describe('currency conversion at charge time', () => {
  it('charges a euro account in naira from the stored dollar and naira rates', async () => {
    const { s, sub } = await copying();
    await updateSettings(s.id, { fxToUsd: { EUR: 1.1, USD: 1 }, usdNgnRate: 1500 }, null);
    await trade(sub, at('2026-01-22T10:00:00'), 100_000, { currency: 'EUR' }); // EUR 1,000.00
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(sub._id);
    expect(st).toMatchObject({ currency: 'EUR', fee: 25_000, status: 'paid' });
    const p = await Payment.findById(st.paidPayment);
    expect(p).toMatchObject({
      purpose: 'performance_fee',
      kind: 'fee',
      provider: 'paystack',
      currency: 'NGN',
      usdCents: 27_500, // EUR 250.00 x 1.10
      fxToUsd: 1.1,
      fxRate: 1500,
      amount: 27_500 * 1500,
    });
    expect(String(p.feeStatement)).toBe(String(st._id));
  });

  it('holds a fee it cannot convert and tells support, instead of guessing a rate', async () => {
    const { s, sub } = await copying();
    await trade(sub, at('2026-01-22T10:00:00'), 100_000, { currency: 'XTS' });
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(sub._id);
    expect(st.status).toBe('due');
    expect(st.collectionNote).toBe('no_rate');
    expect(await Payment.countDocuments({ feeStatement: st._id })).toBe(0);
    // Customers cannot pay it by any route until a rate exists.
    const res = await request(app)
      .post(`/api/fees/${st._id}/checkout`)
      .set(bearer(s.token))
      .send({ provider: 'paystack' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('no_rate');
  });
});

describe('collection', () => {
  it('charges the saved card as soon as the statement is issued', async () => {
    const { s, sub } = await copying();
    await trade(sub, at('2026-01-22T10:00:00'), 100_000);
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(sub._id);
    expect(st.status).toBe('paid');
    expect(st.paidAt).toBeTruthy();
    const p = await Payment.findById(st.paidPayment);
    expect(p).toMatchObject({ status: 'succeeded', usdCents: 25_000, amount: 25_000 * 1600 });
    expect(await Notification.countDocuments({ user: s.id, type: 'fee.paid' })).toBe(1);
    expect(await audits('fee_statement.paid', st._id)).toBe(1);
    // A fee payment never touches the subscription's own paid period.
    const after = await Subscription.findById(sub._id);
    expect(after.currentPeriodEnd - after.currentPeriodStart).toBe(30 * DAY);
  });

  it('never charges the same statement twice', async () => {
    const { sub } = await copying();
    await trade(sub, at('2026-01-22T10:00:00'), 100_000);
    await Promise.all([
      runFeeSweep(at('2026-02-02T00:00:00')),
      runFeeSweep(at('2026-02-02T00:00:00')),
      runFeeSweep(at('2026-02-02T00:00:00')),
    ]);
    const [st] = await statements(sub._id);
    expect(st.status).toBe('paid');
    expect(await Payment.countDocuments({ feeStatement: st._id, status: 'succeeded' })).toBe(1);
  });

  it('with no saved card, the customer is told and pays from the app', async () => {
    const { s, sub } = await copyingNoCard();
    await trade(sub, at('2026-01-22T10:00:00'), 100_000);
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(sub._id);
    expect(st.status).toBe('due');
    expect(await Payment.countDocuments({ feeStatement: st._id })).toBe(0);

    const start = await request(app)
      .post(`/api/fees/${st._id}/checkout`)
      .set(bearer(s.token))
      .send({ provider: 'paystack' });
    expect(start.status).toBe(201);
    expect(start.body.payment).toMatchObject({
      purpose: 'performance_fee',
      amount: 25_000 * 1600,
      currency: 'NGN',
    });
    // Starting again re-uses the open checkout rather than creating a second charge.
    const again = await request(app)
      .post(`/api/fees/${st._id}/checkout`)
      .set(bearer(s.token))
      .send({ provider: 'paystack' });
    expect(again.body.payment.id).toBe(start.body.payment.id);

    await complete(s, start.body.payment.id, 'success');
    const paid = await FeeStatement.findById(st._id);
    expect(paid.status).toBe('paid');
    // Paying by card saved it, so the next fee is collected automatically.
    await trade(sub, at('2026-02-10T10:00:00'), 100_000);
    await runFeeSweep(at('2026-03-02T00:00:00'));
    const rows = await statements(sub._id);
    expect(rows[1].status).toBe('paid');
  });

  it('crypto customers get a hosted invoice instead of a card charge', async () => {
    const { s } = await copyingNoCard();
    // Make the customer a crypto payer, as the renewal flow does.
    const subDoc = await Subscription.findOne({ user: s.id });
    await Subscription.updateOne({ _id: subDoc._id }, { 'billing.provider': 'nowpayments' });
    await trade(subDoc, at('2026-01-22T10:00:00'), 100_000);
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(subDoc._id);
    const inv = await Payment.findOne({ feeStatement: st._id });
    expect(inv).toMatchObject({
      provider: 'nowpayments',
      currency: 'USD',
      amount: 25_000,
      status: 'pending',
    });
    expect(inv.checkoutUrl).toBeTruthy();
    expect((await FeeStatement.findById(st._id)).invoiceSentAt).toBeTruthy();

    await complete(s, inv._id, 'finished');
    expect((await FeeStatement.findById(st._id)).status).toBe('paid');
  });

  it('crypto checkout from the app pays a fee, and a short payment stays open', async () => {
    const { s, sub } = await copyingNoCard();
    await trade(sub, at('2026-01-22T10:00:00'), 100_000);
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(sub._id);
    const start = await request(app)
      .post(`/api/fees/${st._id}/checkout`)
      .set(bearer(s.token))
      .send({ provider: 'nowpayments', payCurrency: 'usdttrc20' });
    expect(start.status).toBe(201);
    expect(start.body.payment.crypto.payAddress).toBeTruthy();
    await complete(s, start.body.payment.id, 'partially_paid');
    expect((await FeeStatement.findById(st._id)).status).toBe('due');
    await complete(s, start.body.payment.id, 'finished');
    expect((await FeeStatement.findById(st._id)).status).toBe('paid');
  });

  it('a payment for a fee that was already settled is flagged, not applied twice', async () => {
    const { s, sub } = await copyingNoCard();
    await trade(sub, at('2026-01-22T10:00:00'), 100_000);
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(sub._id);
    const card = await request(app)
      .post(`/api/fees/${st._id}/checkout`)
      .set(bearer(s.token))
      .send({ provider: 'paystack' });
    const coin = await request(app)
      .post(`/api/fees/${st._id}/checkout`)
      .set(bearer(s.token))
      .send({ provider: 'nowpayments', payCurrency: 'usdttrc20' });
    await complete(s, card.body.payment.id, 'success');
    await complete(s, coin.body.payment.id, 'finished');
    expect((await FeeStatement.findById(st._id)).status).toBe('paid');
    expect(await audits('payment.orphaned', coin.body.payment.id)).toBe(1);
    expect(await Notification.countDocuments({ user: s.id, type: 'payment.orphaned' })).toBe(1);
  });
});

describe('unpaid fees', () => {
  /** A customer whose card works for the first payment and declines afterwards. */
  async function decliner() {
    const c = await copying({ outcome: 'success_card_declines' });
    await trade(c.sub, at('2026-01-22T10:00:00'), 100_000);
    return c;
  }

  it('retries the card, reminds on the due date, pauses after grace, and restarts when paid', async () => {
    const { s, sub } = await decliner();
    await runFeeSweep(at('2026-02-02T00:00:00')); // issued; the card declines
    const [st0] = await statements(sub._id);
    expect(st0.status).toBe('due');
    expect(st0.collectionNote).toBeTruthy();
    expect(await Payment.countDocuments({ feeStatement: st0._id, status: 'failed' })).toBe(1);

    await runFeeSweep(at('2026-02-03T01:00:00')); // retry day 1
    await runFeeSweep(at('2026-02-04T01:00:00')); // retry day 2
    expect(await Payment.countDocuments({ feeStatement: st0._id, status: 'failed' })).toBe(3);
    // Three failures: the card is not tried again.
    await runFeeSweep(at('2026-02-05T01:00:00'));
    expect(await Payment.countDocuments({ feeStatement: st0._id, status: 'failed' })).toBe(3);

    expect((await Subscription.findById(sub._id)).status).toBe('active');
    await runFeeSweep(at('2026-02-09T12:00:00')); // past the 7-day due date
    expect(await Notification.countDocuments({ user: s.id, type: 'fee.overdue' })).toBe(1);
    expect((await Subscription.findById(sub._id)).status).toBe('active'); // still in grace

    await runFeeSweep(at('2026-02-12T12:00:00')); // due + 3 days grace
    const paused = await Subscription.findById(sub._id);
    expect(paused.status).toBe('paused');
    expect(paused.pauseReason).toBe('unpaid_fee');
    expect(paused.billing.pausedFor).toBe('fee');
    expect(await Notification.countDocuments({ user: s.id, type: 'fee.paused' })).toBe(1);

    // Resuming by hand is refused, and so is paying the subscription instead.
    const resume = await request(app)
      .post(`/api/subscriptions/${sub._id}/resume`)
      .set(bearer(s.token));
    expect(resume.status).toBe(409);
    expect(resume.body.error.code).toBe('fee_unpaid');
    const sc = await checkout(s, { subscriptionId: String(sub._id), provider: 'paystack' });
    expect(sc.status).toBe(409);
    expect(sc.body.error.code).toBe('fee_unpaid');

    // Paying the fee restarts copying by itself.
    const start = await request(app)
      .post(`/api/fees/${st0._id}/checkout`)
      .set(bearer(s.token))
      .send({ provider: 'nowpayments', payCurrency: 'usdttrc20' });
    await complete(s, start.body.payment.id, 'finished');
    expect((await FeeStatement.findById(st0._id)).status).toBe('paid');
    const back = await Subscription.findById(sub._id);
    expect(back.status).toBe('active');
    expect(back.billing.pausedFor).toBeUndefined();
  });

  it('does not pause a subscription before the fee is even due', async () => {
    const { sub } = await decliner();
    await runFeeSweep(at('2026-02-02T00:00:00'));
    await runFeeSweep(at('2026-02-08T00:00:00')); // the fee falls due on the 9th
    expect((await Subscription.findById(sub._id)).status).toBe('active');
  });

  it('blocks starting a new subscription while a fee is overdue', async () => {
    const { s, sub, account } = await decliner();
    await runFeeSweep(at('2026-02-02T00:00:00'));
    await FeeStatement.updateOne(
      { subscription: sub._id },
      { dueAt: new Date(Date.now() - 10 * DAY) },
    );
    const other = await createWorld();
    const res = await request(app)
      .post('/api/subscriptions')
      .set(bearer(s.token))
      .send({
        strategyId: String(other.strategy._id),
        tradingAccountId: account.id,
        plan: 'monthly',
      });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('fees_unpaid');
  });

  it('a subscription paid while paused for a fee stays paused until the fee is paid', async () => {
    const { s, sub } = await decliner();
    await runFeeSweep(at('2026-02-02T00:00:00'));
    await runFeeSweep(at('2026-02-12T12:00:00'));
    expect((await Subscription.findById(sub._id)).status).toBe('paused');
    // A crypto renewal invoice created earlier is paid late.
    const { applyRenewal } = await import('../src/services/subscriptions.js');
    const before = await Subscription.findById(sub._id);
    await applyRenewal(sub._id, { provider: 'nowpayments', now: at('2026-02-13T00:00:00') });
    const after = await Subscription.findById(sub._id);
    expect(after.status).toBe('paused');
    expect(after.currentPeriodEnd > before.currentPeriodEnd).toBe(true);
    expect(s.id).toBeTruthy();
  });
});

describe('customer API', () => {
  async function withStatement() {
    const c = await copyingNoCard();
    await trade(c.sub, at('2026-01-22T10:00:00'), 100_000, { commission: -500 });
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(c.sub._id);
    return { ...c, st };
  }

  it('lists statements and shows the full breakdown with an explanation', async () => {
    const { s, st } = await withStatement();
    const list = await request(app).get('/api/fees').set(bearer(s.token));
    expect(list.status).toBe(200);
    expect(list.body.statements).toHaveLength(1);
    expect(list.body.statements[0]).toMatchObject({ amountDue: 24_875, status: 'due' });
    expect(list.body.statements[0].lines).toBeUndefined();
    expect(list.body.statements[0].charge).toMatchObject({ usdCents: 24_875 });

    const one = await request(app).get(`/api/fees/${st._id}`).set(bearer(s.token));
    expect(one.body.statement.lines).toHaveLength(1);
    expect(one.body.statement.lines[0]).toMatchObject({ symbol: 'XAUUSD', net: 99_500 });
    expect(one.body.statement).toMatchObject({ hwmBefore: 0, hwmAfter: 99_500, feeBase: 99_500 });
    expect(one.body.statement.explanation.join(' ')).toContain('25%');
    expect(JSON.stringify(one.body)).not.toContain('tradeIds');
  });

  it("will not show someone else's statement", async () => {
    const { st } = await withStatement();
    const other = await sessionFor();
    const res = await request(app).get(`/api/fees/${st._id}`).set(bearer(other.token));
    expect(res.status).toBe(404);
    const pay = await request(app)
      .post(`/api/fees/${st._id}/checkout`)
      .set(bearer(other.token))
      .send({ provider: 'paystack' });
    expect(pay.status).toBe(404);
    const list = await request(app).get('/api/fees').set(bearer(other.token));
    expect(list.body.statements).toHaveLength(0);
  });

  it('needs a signed-in user', async () => {
    expect((await request(app).get('/api/fees')).status).toBe(401);
  });

  it('pay-saved says so when there is no card', async () => {
    const { s, st } = await withStatement();
    const res = await request(app).post(`/api/fees/${st._id}/pay-saved`).set(bearer(s.token));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('no_saved_card');
  });

  it('pay-saved collects with the saved card', async () => {
    const c = await decliner2();
    const res = await request(app).post(`/api/fees/${c.st._id}/pay-saved`).set(bearer(c.s.token));
    expect(res.status).toBe(200);
    expect(res.body.statement.status).toBe('paid');
  });
  /** A saved card that works, with a statement that has not been charged yet. */
  async function decliner2() {
    const c = await copying();
    await trade(c.sub, at('2026-01-22T10:00:00'), 100_000);
    await closeDuePeriods(at('2026-02-02T00:00:00')); // issues, and charges
    const [st] = await statements(c.sub._id);
    // Put it back as an unpaid statement so the manual route has something to do.
    await FeeStatement.updateOne(
      { _id: st._id },
      { status: 'due', $unset: { paidAt: 1, paidPayment: 1 } },
    );
    return { ...c, st };
  }
});

describe('admin: waive and adjust', () => {
  async function due() {
    const c = await copyingNoCard();
    await trade(c.sub, at('2026-01-22T10:00:00'), 100_000);
    await runFeeSweep(at('2026-02-02T00:00:00'));
    const [st] = await statements(c.sub._id);
    return { ...c, st, admin: await adminSession() };
  }
  const waive = (admin, id, body) =>
    request(app).post(`/api/admin/fees/${id}/waive`).set(bearer(admin.token)).send(body);
  const adjust = (admin, id, body) =>
    request(app).post(`/api/admin/fees/${id}/adjust`).set(bearer(admin.token)).send(body);

  it('waives with a reason, writes it to the audit log and tells the customer', async () => {
    const { s, st, admin } = await due();
    const res = await waive(admin, st._id, { reason: 'Goodwill after a broker outage' });
    expect(res.status).toBe(200);
    expect(res.body.statement).toMatchObject({ status: 'waived', amountDue: 0 });
    const log = await AuditLog.findOne({
      action: 'fee_statement.waived',
      'target.id': new mongoose.Types.ObjectId(String(st._id)),
    });
    expect(log.meta.reason).toBe('Goodwill after a broker outage');
    expect(String(log.actor)).toBe(admin.id);
    expect(log.diff.before.amountDue).toBe(25_000);
    expect(await Notification.countDocuments({ user: s.id, type: 'fee.waived' })).toBe(1);
    // The mark stays raised: waiving never makes the customer pay for the same profit later.
    expect((await Subscription.findOne({ user: s.id })).highWaterMark).toBe(100_000);
  });

  it('refuses a waiver without a real reason', async () => {
    const { st, admin } = await due();
    expect((await waive(admin, st._id, {})).status).toBe(422);
    expect((await waive(admin, st._id, { reason: 'no' })).status).toBe(422);
    expect((await FeeStatement.findById(st._id)).status).toBe('due');
  });

  it('adjusts the amount, keeping the calculated fee for the record', async () => {
    const { st, admin } = await due();
    const res = await adjust(admin, st._id, { amount: 10_000, reason: 'Agreed with the customer' });
    expect(res.status).toBe(200);
    expect(res.body.statement).toMatchObject({ amountDue: 10_000, fee: 25_000, adjusted: true });
    expect(res.body.statement.adjustment).toMatchObject({ from: 25_000, to: 10_000 });
    expect(await audits('fee_statement.adjusted', st._id)).toBe(1);
  });

  it('collects the adjusted amount, not the calculated one', async () => {
    const { s, st, admin } = await due();
    await adjust(admin, st._id, { amount: 10_000, reason: 'Agreed with the customer' });
    const start = await request(app)
      .post(`/api/fees/${st._id}/checkout`)
      .set(bearer(s.token))
      .send({ provider: 'nowpayments', payCurrency: 'usdttrc20' });
    expect(start.body.payment.usdCents).toBe(10_000);
  });

  it('adjusting to zero is a waiver', async () => {
    const { st, admin } = await due();
    const res = await adjust(admin, st._id, { amount: 0, reason: 'Duplicate statement' });
    expect(res.body.statement.status).toBe('waived');
  });

  it('cannot change a paid or already waived statement', async () => {
    const { st, admin } = await due();
    await FeeStatement.updateOne({ _id: st._id }, { status: 'paid' });
    expect((await waive(admin, st._id, { reason: 'Too late to do this' })).status).toBe(409);
    expect((await adjust(admin, st._id, { amount: 1, reason: 'Too late to do this' })).status).toBe(
      409,
    );
  });

  it('will not change a statement while a payment for it is open', async () => {
    const { s, st, admin } = await due();
    await request(app)
      .post(`/api/fees/${st._id}/checkout`)
      .set(bearer(s.token))
      .send({ provider: 'paystack' });
    const res = await waive(admin, st._id, { reason: 'Customer asked nicely' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('payment_in_progress');
  });

  it('waiving a statement that paused copying restarts it', async () => {
    const c = await copying({ outcome: 'success_card_declines' });
    await trade(c.sub, at('2026-01-22T10:00:00'), 100_000);
    await runFeeSweep(at('2026-02-02T00:00:00'));
    await runFeeSweep(at('2026-02-12T12:00:00'));
    expect((await Subscription.findById(c.sub._id)).status).toBe('paused');
    const [st] = await statements(c.sub._id);
    const admin = await adminSession();
    await waive(admin, st._id, { reason: 'Billing error on our side' });
    expect((await Subscription.findById(c.sub._id)).status).toBe('active');
  });

  it('only admins can reach these routes', async () => {
    const { s, st } = await due();
    const res = await request(app)
      .post(`/api/admin/fees/${st._id}/waive`)
      .set(bearer(s.token))
      .send({ reason: 'I would like this waived please' });
    expect(res.status).toBe(403);
  });

  it('lists statements for support, with the collection note', async () => {
    const { admin } = await due();
    const res = await request(app).get('/api/admin/fees?status=due').set(bearer(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.statements).toHaveLength(1);
    expect(res.body.statements[0].lines).toBeUndefined();
  });

  it('lets a super admin run the sweep on demand', async () => {
    const { admin } = await due();
    const res = await request(app).post('/api/admin/fees/run').set(bearer(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.summary).toHaveProperty('closed');
  });
});

describe('settings', () => {
  it('validates the new fee settings and audits changes', async () => {
    const admin = await adminSession();
    const bad = await request(app)
      .patch('/api/admin/settings')
      .set(bearer(admin.token))
      .send({ feePeriodMonths: 5 });
    expect(bad.status).toBe(422);
    const bad2 = await request(app)
      .patch('/api/admin/settings')
      .set(bearer(admin.token))
      .send({ fxToUsd: { eur: 1.1 } });
    expect(bad2.status).toBe(422);
    const ok = await request(app)
      .patch('/api/admin/settings')
      .set(bearer(admin.token))
      .send({ feeDueDays: 10, feePeriodMonths: 3, fxToUsd: { USD: 1, EUR: 1.2 } });
    expect(ok.status).toBe(200);
    expect(ok.body.settings).toMatchObject({ feeDueDays: 10, feePeriodMonths: 3 });
    expect(ok.body.settings.fxToUsd.EUR).toBe(1.2);
  });

  it('quarterly periods close on quarter boundaries', async () => {
    const { s, sub } = await copyingNoCard();
    await updateSettings(s.id, { feePeriodMonths: 3 }, null);
    await trade(sub, at('2026-02-10T10:00:00'), 100_000);
    await trade(sub, at('2026-04-10T10:00:00'), 40_000);
    expect(await closeDuePeriods(at('2026-03-05T00:00:00'))).toBe(0);
    await runFeeSweep(at('2026-04-02T00:00:00'));
    const [q1] = await statements(sub._id);
    expect(q1.periodKey).toBe('2026-01..03');
    expect(q1.fee).toBe(25_000);
  });
});

describe('simulate a month (development helper)', () => {
  it('issues a real statement for a finished month, and only once', async () => {
    const { simulateMonth } = await import('../src/services/simulateMonth.js');
    const { activeSubscription } = await import('./helpers/trading.js');
    const ctx = useTradingEnv.ctx ?? {};
    const { strategy } = await createWorld();
    const s = await sessionFor();
    await activeSubscription(ctx, s, strategy);
    const now = new Date(Date.UTC(2026, 5, 10));
    const first = await simulateMonth({ email: s.user.email, now });
    expect(first.statements).toHaveLength(1);
    expect(first.statements[0]).toMatchObject({ period: '2026-05', tradeCount: 12 });
    expect(['due', 'no_fee']).toContain(first.statements[0].status);
    const again = await simulateMonth({ email: s.user.email, now });
    expect(again.skipped).toBe('already simulated');
    expect(await FeeStatement.countDocuments()).toBe(1);
  });
});
