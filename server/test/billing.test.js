import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app, useTestDb } from './helpers/index.js';
import { useTradingEnv, sessionFor, linkAccount, createWorld, bearer } from './helpers/trading.js';
import { Subscription } from '../src/models/Subscription.js';
import { Strategy } from '../src/models/Strategy.js';
import { Payment } from '../src/models/Payment.js';
import { PaymentMethod } from '../src/models/PaymentMethod.js';
import { WebhookEvent } from '../src/models/WebhookEvent.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Notification } from '../src/models/Notification.js';
import { getMockPayments } from '../src/integrations/payments/index.js';
import { paystackSignature, nowpaymentsSignature } from '../src/integrations/payments/signing.js';
import { MOCK_PAYSTACK_SECRET, MOCK_IPN_SECRET } from '../src/integrations/payments/mock.js';
import { handleWebhook, retryPendingActivations } from '../src/services/billing.js';
import { runBillingSweep } from '../src/services/renewals.js';
import { updateSettings } from '../src/services/settings.js';
import { cancelSubscription } from '../src/services/subscriptions.js';
import { Setting } from '../src/models/Setting.js';

useTestDb();
const ctx = useTradingEnv();
const DAY = 86_400_000;

/** A verified user with a linked account and a subscription waiting for payment. */
async function pendingSub({ plan = 'monthly' } = {}) {
  const { strategy } = await createWorld();
  const s = await sessionFor();
  const account = (await linkAccount(s)).body.account;
  const res = await request(app)
    .post('/api/subscriptions')
    .set(bearer(s.token))
    .send({ strategyId: String(strategy._id), tradingAccountId: account.id, plan });
  return { s, strategy, account, sub: res.body.subscription };
}

const checkout = (s, body) =>
  request(app).post('/api/billing/checkout').set(bearer(s.token)).send(body);
const card = (s, sub) => checkout(s, { subscriptionId: sub.id, provider: 'paystack' });
const crypto = (s, sub, payCurrency = 'usdttrc20') =>
  checkout(s, { subscriptionId: sub.id, provider: 'nowpayments', payCurrency });
const complete = (s, paymentId, outcome) =>
  request(app)
    .post(`/api/billing/mock/${paymentId}/complete`)
    .set(bearer(s.token))
    .send({ outcome });
const reload = (id) => Subscription.findById(id);
/** The audit log is append-only and shared, so always count one payment's entries. */
const audits = (action, paymentId) =>
  AuditLog.countDocuments({ action, 'target.id': new mongoose.Types.ObjectId(String(paymentId)) });

/** Pay a subscription by card in the mock and return the saved-card payment. */
async function payByCard(s, sub, outcome = 'success') {
  const c = await card(s, sub);
  await complete(s, c.body.payment.id, outcome);
  return c.body.payment.id;
}

/** Deliver a webhook the way a provider would. */
const post = (provider, body, headers) =>
  request(app)
    .post(`/api/webhooks/${provider}`)
    .set('content-type', 'application/json')
    .set(headers)
    .send(body);
const signedPaystack = (reference, event = 'charge.success') => {
  const body = JSON.stringify({ event, data: { reference } });
  return {
    body,
    headers: { 'x-paystack-signature': paystackSignature(MOCK_PAYSTACK_SECRET, body) },
  };
};

describe('card checkout (Paystack)', () => {
  it('charges in naira at the admin rate, stores the rate, and activates on success', async () => {
    const { s, sub, strategy } = await pendingSub();
    const res = await card(s, sub);
    expect(res.status).toBe(201);
    const p = res.body.payment;
    expect(p).toMatchObject({
      provider: 'paystack',
      currency: 'NGN',
      usdCents: 2900,
      status: 'pending',
      kind: 'initial',
    });
    expect(p.amount).toBe(2900 * 1600); // cents x naira-per-dollar = kobo
    expect(p.fxRate).toBe(1600);
    expect(p.checkoutUrl).toContain('mock-checkout');
    expect((await reload(sub.id)).status).toBe('pending_payment'); // nothing copied before payment

    const done = await complete(s, p.id, 'success');
    expect(done.body.payment.status).toBe('succeeded');
    const after = await reload(sub.id);
    expect(after.status).toBe('active');
    expect(after.copyFactory.synced).toBe(true);
    expect(after.billing.provider).toBe('paystack');
    expect(after.currentPeriodEnd - after.currentPeriodStart).toBe(30 * DAY);
    expect((await Strategy.findById(strategy._id)).copiers).toBe(1);
    const stored = await Payment.findById(p.id);
    expect(stored.periodEnd).toEqual(after.currentPeriodEnd);
    expect(ctx.eventsFor(s.id, 'payment:updated').at(-1)).toMatchObject({ status: 'succeeded' });
    expect(await Notification.countDocuments({ user: s.id, type: 'payment.succeeded' })).toBe(1);
    expect(await audits('payment.succeeded', p.id)).toBe(1);
  });

  it('uses a changed exchange rate for new payments only', async () => {
    const { s, sub } = await pendingSub();
    await updateSettings(s.id, { usdNgnRate: 1500 }, null);
    const p = (await card(s, sub)).body.payment;
    expect(p.amount).toBe(2900 * 1500);
    expect(p.fxRate).toBe(1500);
  });

  it('prices the quarterly plan from the strategy', async () => {
    const { s, sub } = await pendingSub({ plan: 'quarterly' });
    const p = (await card(s, sub)).body.payment;
    expect(p.usdCents).toBe(7500);
    await complete(s, p.id, 'success');
    const after = await reload(sub.id);
    expect(after.currentPeriodEnd - after.currentPeriodStart).toBe(90 * DAY);
  });

  it('re-uses an open checkout instead of creating a second charge', async () => {
    const { s, sub } = await pendingSub();
    const a = await card(s, sub);
    const b = await card(s, sub);
    expect(b.body.payment.id).toBe(a.body.payment.id);
    expect(await Payment.countDocuments({ subscription: sub.id })).toBe(1);
  });

  it('saves the card encrypted and never returns the authorization code', async () => {
    const { s, sub } = await pendingSub();
    const id = await payByCard(s, sub);
    const method = await PaymentMethod.findOne({ user: s.id });
    expect(method.authorizationCodeEnc).toMatch(/^v1:/);
    expect(method.authorizationCodeEnc).not.toContain('AUTH_mock');
    expect(method).toMatchObject({ brand: 'visa', last4: '4081', isDefault: true });
    const summary = (await request(app).get('/api/billing/summary').set(bearer(s.token))).body;
    expect(summary.methods).toHaveLength(1);
    expect(JSON.stringify(summary)).not.toMatch(/AUTH_mock|authorization/i);
    // The code appears nowhere in plain text in the database.
    for (const name of [
      'payments',
      'notifications',
      'auditlogs',
      'paymentmethods',
      'webhookevents',
    ]) {
      const docs = await mongoose.connection.collection(name).find().toArray();
      expect(JSON.stringify(docs)).not.toContain('AUTH_mock');
    }
    expect(id).toBeTruthy();
  });

  it('leaves the subscription unpaid when the card fails, and allows another try', async () => {
    const { s, sub } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    const failed = await complete(s, p.id, 'failed');
    expect(failed.body.payment.status).toBe('failed');
    expect((await reload(sub.id)).status).toBe('pending_payment');
    expect(await Notification.countDocuments({ user: s.id, type: 'payment.failed' })).toBe(1);
    const again = await card(s, sub);
    expect(again.body.payment.id).not.toBe(p.id);
    await complete(s, again.body.payment.id, 'success');
    expect((await reload(sub.id)).status).toBe('active');
  });

  it('refuses checkout for other people, missing subscriptions and wrong inputs', async () => {
    const { s, sub } = await pendingSub();
    const other = await sessionFor();
    expect((await card(other, sub)).status).toBe(404);
    expect((await checkout(s, { subscriptionId: sub.id, provider: 'stripe' })).status).toBe(422);
    expect(
      (await checkout(s, { subscriptionId: sub.id, provider: 'nowpayments' })).body.error.code,
    ).toBe('bad_pay_currency');
    expect(
      (await checkout(s, { subscriptionId: sub.id, provider: 'nowpayments', payCurrency: 'doge' }))
        .body.error.code,
    ).toBe('bad_pay_currency');
    expect(
      (await checkout(s, { subscriptionId: sub.id, provider: 'paystack', payCurrency: 'btc' }))
        .status,
    ).toBe(422);
    expect(
      (await checkout(s, { subscriptionId: sub.id, provider: 'paystack', amount: 1 })).status,
    ).toBe(422);
    await payByCard(s, sub);
    await cancelSubscription(sub.id, {});
    expect((await card(s, sub)).body.error.code).toBe('not_payable');
    expect((await request(app).post('/api/billing/checkout').send({})).status).toBe(401);
  });

  it('returns the customer to a settled payment through verify, and keeps others out', async () => {
    const { s, sub } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    const hook = getMockPayments().simulate(await Payment.findById(p.id), 'success'); // provider paid, webhook not yet delivered
    expect(hook).toBeTruthy();
    const other = await sessionFor();
    expect(
      (await request(app).post(`/api/billing/payments/${p.id}/verify`).set(bearer(other.token)))
        .status,
    ).toBe(404);
    const res = await request(app)
      .post(`/api/billing/payments/${p.id}/verify`)
      .set(bearer(s.token));
    expect(res.body.payment.status).toBe('succeeded');
    expect((await reload(sub.id)).status).toBe('active');
  });

  it('refuses a checkout the provider cannot create, with a plain message', async () => {
    const { s, sub } = await pendingSub();
    const { PaymentProviderError } = await import('../src/integrations/payments/errors.js');
    const spy = vi
      .spyOn(getMockPayments().paystack, 'createCheckout')
      .mockRejectedValueOnce(
        new PaymentProviderError('provider_unavailable', 'down', { transient: true }),
      );
    const res = await card(s, sub);
    expect(res.status).toBe(502);
    expect(res.body.error.message).toMatch(/try again/i);
    expect((await Payment.findOne({ subscription: sub.id })).status).toBe('failed');
    spy.mockRestore();
  });
});

describe('webhooks: signatures', () => {
  it('accepts a correctly signed webhook and settles the payment', async () => {
    const { s, sub } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    getMockPayments().simulate(await Payment.findById(p.id), 'success');
    const ref = (await Payment.findById(p.id)).reference;
    const { body, headers } = signedPaystack(ref);
    const res = await post('paystack', body, headers);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('processed');
    expect((await reload(sub.id)).status).toBe('active');
  });

  it('rejects missing, wrong and tampered signatures without touching anything', async () => {
    const { s, sub } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    getMockPayments().simulate(await Payment.findById(p.id), 'success');
    const ref = (await Payment.findById(p.id)).reference;
    const { body, headers } = signedPaystack(ref);

    expect((await post('paystack', body, {})).status).toBe(401);
    expect((await post('paystack', body, { 'x-paystack-signature': 'a'.repeat(128) })).status).toBe(
      401,
    );
    expect((await post('paystack', body, { 'x-paystack-signature': '' })).status).toBe(401);
    const tampered = body.replace('charge.success', 'charge.succes');
    expect((await post('paystack', tampered, headers)).status).toBe(401); // signature was for another body
    // Signed with the wrong secret
    const wrong = { 'x-paystack-signature': paystackSignature('some-other-secret', body) };
    expect((await post('paystack', body, wrong)).status).toBe(401);
    // Re-serialised JSON (spaces added) is a different byte string and must not verify
    const respaced = JSON.stringify(JSON.parse(body), null, 2);
    expect((await post('paystack', respaced, headers)).status).toBe(401);

    expect(await WebhookEvent.countDocuments()).toBe(0);
    expect((await Payment.findById(p.id)).status).toBe('pending');
    expect((await reload(sub.id)).status).toBe('pending_payment');
  });

  it('rejects malformed bodies, empty bodies and unknown providers', async () => {
    const bad = 'not json';
    const sig = { 'x-paystack-signature': paystackSignature(MOCK_PAYSTACK_SECRET, bad) };
    expect((await post('paystack', bad, sig)).status).toBe(400);
    expect((await request(app).post('/api/webhooks/paystack')).status).toBe(400);
    expect((await post('stripe', '{}', {})).status).toBe(404);
  });

  it('never credits money on the webhook alone: the provider is asked', async () => {
    const { s, sub } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    const ref = (await Payment.findById(p.id)).reference;
    // A perfectly signed "charge.success" for a payment the provider says is still unpaid.
    const { body, headers } = signedPaystack(ref);
    const res = await post('paystack', body, headers);
    expect(res.status).toBe(200);
    expect((await Payment.findById(p.id)).status).toBe('pending');
    expect((await reload(sub.id)).status).toBe('pending_payment');
  });

  it('answers 200 for a reference it does not know, so the provider stops retrying', async () => {
    const { body, headers } = signedPaystack('nv-unknown');
    const res = await post('paystack', body, headers);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ignored');
  });

  it('refuses a webhook for a reference that belongs to another provider', async () => {
    const { s, sub } = await pendingSub();
    const p = (await crypto(s, sub)).body.payment;
    const ref = (await Payment.findById(p.id)).reference;
    const { body, headers } = signedPaystack(ref);
    expect((await post('paystack', body, headers)).body.status).toBe('ignored');
  });
});

describe('webhooks: idempotency', () => {
  it('ignores an exact redelivery', async () => {
    const { s, sub, strategy } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    getMockPayments().simulate(await Payment.findById(p.id), 'success');
    const { body, headers } = signedPaystack((await Payment.findById(p.id)).reference);
    expect((await post('paystack', body, headers)).body.status).toBe('processed');
    expect((await post('paystack', body, headers)).body.status).toBe('duplicate');
    expect(await WebhookEvent.countDocuments()).toBe(1);
    expect((await Strategy.findById(strategy._id)).copiers).toBe(1);
    expect(await audits('payment.succeeded', p.id)).toBe(1);
    expect(await Notification.countDocuments({ type: 'payment.succeeded' })).toBe(1);
  });

  it('fulfils once when the same webhook arrives many times at once', async () => {
    const { s, sub, strategy } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    getMockPayments().simulate(await Payment.findById(p.id), 'success');
    const { body, headers } = signedPaystack((await Payment.findById(p.id)).reference);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => post('paystack', body, headers)),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect((await Strategy.findById(strategy._id)).copiers).toBe(1);
    expect(await audits('payment.succeeded', p.id)).toBe(1);
    expect(await Notification.countDocuments({ type: 'payment.succeeded' })).toBe(1);
    expect(await PaymentMethod.countDocuments()).toBe(1);
    const after = await reload(sub.id);
    expect(after.currentPeriodEnd - after.currentPeriodStart).toBe(30 * DAY);
  });

  it('does not extend the period when a different event for a settled payment arrives', async () => {
    const { s, sub } = await pendingSub();
    const id = await payByCard(s, sub);
    const end = (await reload(sub.id)).currentPeriodEnd;
    const ref = (await Payment.findById(id)).reference;
    // Different bytes, so it is not a plain duplicate, but the payment is already settled.
    const { body, headers } = signedPaystack(ref, 'charge.success.replayed');
    expect((await post('paystack', body, headers)).status).toBe(200);
    expect((await reload(sub.id)).currentPeriodEnd).toEqual(end);
    expect(await audits('payment.succeeded', id)).toBe(1);
  });

  it('removes its record on failure so the provider retry is processed', async () => {
    const { s, sub } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    getMockPayments().simulate(await Payment.findById(p.id), 'success');
    const { body, headers } = signedPaystack((await Payment.findById(p.id)).reference);
    const spy = vi
      .spyOn(getMockPayments().paystack, 'verify')
      .mockRejectedValueOnce(new Error('provider down'));
    expect((await post('paystack', body, headers)).status).toBe(500);
    expect(await WebhookEvent.countDocuments()).toBe(0);
    spy.mockRestore();
    expect((await post('paystack', body, headers)).body.status).toBe('processed');
    expect((await reload(sub.id)).status).toBe('active');
  });

  it('rejects a paid amount that differs from what was asked', async () => {
    const { s, sub } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    const stored = await Payment.findById(p.id);
    getMockPayments().simulate(stored, 'success');
    getMockPayments().state.get(stored.reference).amount = 100; // provider says only 1 naira was paid
    const { body, headers } = signedPaystack(stored.reference);
    await post('paystack', body, headers);
    const after = await Payment.findById(p.id);
    expect(after.status).toBe('failed');
    expect(after.failureReason).toBe('amount_mismatch');
    expect((await reload(sub.id)).status).toBe('pending_payment');
    expect(await audits('payment.amount_mismatch', p.id)).toBe(1);
  });
});

describe('crypto checkout (NOWPayments)', () => {
  it('shows an address, amount and QR, and activates when the IPN says finished', async () => {
    const { s, sub } = await pendingSub();
    const res = await crypto(s, sub);
    const p = res.body.payment;
    expect(p).toMatchObject({
      provider: 'nowpayments',
      currency: 'USD',
      amount: 2900,
      status: 'pending',
    });
    expect(p.crypto.payAddress).toMatch(/^mock-usdttrc20-address/);
    expect(p.crypto.payAmount).toBe('29.00000000');
    expect(p.crypto.qr).toMatch(/^data:image\/png;base64,/);
    expect(new Date(p.expiresAt) > new Date()).toBe(true);

    await complete(s, p.id, 'finished');
    expect((await reload(sub.id)).status).toBe('active');
    expect((await reload(sub.id)).billing.provider).toBe('nowpayments');
    expect(await PaymentMethod.countDocuments()).toBe(0); // crypto cannot be saved
  });

  it('verifies the IPN signature over the key-sorted body', async () => {
    const { s, sub } = await pendingSub();
    const p = (await crypto(s, sub)).body.payment;
    const stored = await Payment.findById(p.id);
    const hook = getMockPayments().simulate(stored, 'finished');
    expect((await post('nowpayments', hook.body, {})).status).toBe(401);
    expect(
      (await post('nowpayments', hook.body, { 'x-nowpayments-sig': 'f'.repeat(128) })).status,
    ).toBe(401);
    expect((await Payment.findById(p.id)).status).toBe('pending');
    // Key order in the body must not matter, only the content
    const reordered = JSON.stringify(
      Object.fromEntries(Object.entries(JSON.parse(hook.body)).reverse()),
    );
    const sig = nowpaymentsSignature(MOCK_IPN_SECRET, JSON.parse(reordered));
    expect(sig).toBe(hook.headers['x-nowpayments-sig']);
    expect((await post('nowpayments', reordered, { 'x-nowpayments-sig': sig })).status).toBe(200);
    expect((await Payment.findById(p.id)).status).toBe('succeeded');
  });

  it('holds a partial payment open, tells the user, then completes when the rest arrives', async () => {
    const { s, sub } = await pendingSub();
    const p = (await crypto(s, sub)).body.payment;
    const short = await complete(s, p.id, 'partially_paid');
    expect(short.body.payment.status).toBe('pending');
    expect(short.body.payment.crypto).toMatchObject({ partial: true, actuallyPaid: '14.5' });
    expect((await reload(sub.id)).status).toBe('pending_payment');
    expect(await Notification.countDocuments({ user: s.id, type: 'payment.partial' })).toBe(1);
    await complete(s, p.id, 'partially_paid'); // a second short notice does not nag
    expect(await Notification.countDocuments({ user: s.id, type: 'payment.partial' })).toBe(1);

    const done = await complete(s, p.id, 'finished');
    expect(done.body.payment.status).toBe('succeeded');
    expect((await reload(sub.id)).status).toBe('active');
  });

  it('accepts an overpayment, flags it, and activates', async () => {
    const { s, sub } = await pendingSub();
    const p = (await crypto(s, sub)).body.payment;
    const res = await complete(s, p.id, 'overpaid');
    expect(res.body.payment.status).toBe('succeeded');
    expect(res.body.payment.crypto.overpaid).toBe(true);
    expect((await reload(sub.id)).status).toBe('active');
    expect(
      (
        await AuditLog.findOne({
          action: 'payment.succeeded',
          'target.id': new mongoose.Types.ObjectId(p.id),
        })
      ).diff.after.overpaid,
    ).toBe(true);
  });

  it('expires and fails without activating, and a late status never undoes a success', async () => {
    const a = await pendingSub();
    const pa = (await crypto(a.s, a.sub)).body.payment;
    expect((await complete(a.s, pa.id, 'expired')).body.payment.status).toBe('expired');
    expect((await reload(a.sub.id)).status).toBe('pending_payment');
    const retry = await crypto(a.s, a.sub);
    expect(retry.body.payment.id).not.toBe(pa.id);

    const b = await pendingSub();
    const pb = (await crypto(b.s, b.sub)).body.payment;
    expect((await complete(b.s, pb.id, 'failed')).body.payment.status).toBe('failed');

    const c = await pendingSub();
    const pc = (await crypto(c.s, c.sub)).body.payment;
    await complete(c.s, pc.id, 'finished');
    const late = await complete(c.s, pc.id, 'expired'); // out-of-order delivery
    expect(late.body.payment.status).toBe('succeeded');
    expect((await reload(c.sub.id)).status).toBe('active');
  });

  it('creates a separate payment per chosen currency', async () => {
    const { s, sub } = await pendingSub();
    const a = (await crypto(s, sub, 'usdttrc20')).body.payment;
    const b = (await crypto(s, sub, 'btc')).body.payment;
    expect(a.id).not.toBe(b.id);
    expect(b.crypto.payCurrency).toBe('btc');
  });
});

describe('edge cases around a payment', () => {
  it('flags a payment that arrives for a subscription cancelled in the meantime', async () => {
    const { s, sub } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    await cancelSubscription(sub.id, { actor: s.id });
    await complete(s, p.id, 'success');
    expect((await Payment.findById(p.id)).status).toBe('succeeded');
    expect((await reload(sub.id)).status).toBe('cancelled');
    expect(await audits('payment.orphaned', p.id)).toBe(1);
    expect(await Notification.countDocuments({ user: s.id, type: 'payment.orphaned' })).toBe(1);
  });

  it('keeps a paid order safe when copying cannot start yet, and starts it on retry', async () => {
    const { s, sub, strategy } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    const spy = vi
      .spyOn(ctx.gw, 'subscribe')
      .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'timeout' }));
    await complete(s, p.id, 'success');
    expect((await Payment.findById(p.id)).status).toBe('succeeded');
    expect((await Payment.findById(p.id)).activationPending).toBe(true);
    expect((await reload(sub.id)).status).toBe('pending_payment');
    expect(
      await Notification.countDocuments({ user: s.id, type: 'payment.activation_delayed' }),
    ).toBe(1);

    expect(await retryPendingActivations()).toBe(1);
    expect((await reload(sub.id)).status).toBe('active');
    expect((await Payment.findById(p.id)).activationPending).toBe(false);
    expect((await Strategy.findById(strategy._id)).copiers).toBe(1);
    spy.mockRestore();
  });

  it('lets a card be paid for early without losing days', async () => {
    const { s, sub } = await pendingSub();
    await payByCard(s, sub);
    const first = await reload(sub.id);
    const early = await payByCard(s, sub);
    expect(early).toBeTruthy();
    const after = await reload(sub.id);
    expect(after.currentPeriodStart).toEqual(first.currentPeriodEnd);
    expect(after.currentPeriodEnd - first.currentPeriodEnd).toBe(30 * DAY);
    expect(after.status).toBe('active');
  });

  it('closes stale checkouts after their window, but not if the money did arrive', async () => {
    const a = await pendingSub();
    const pa = (await card(a.s, a.sub)).body.payment;
    const b = await pendingSub();
    const pb = (await card(b.s, b.sub)).body.payment;
    getMockPayments().simulate(await Payment.findById(pb.id), 'success'); // paid, no webhook yet
    await Payment.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    await runBillingSweep();
    expect((await Payment.findById(pa.id)).status).toBe('expired');
    expect((await Payment.findById(pb.id)).status).toBe('succeeded');
    expect((await reload(b.sub.id)).status).toBe('active');
  });
});

describe('renewals', () => {
  const sweepAt = (sub, offsetDays) =>
    reload(sub.id).then((x) =>
      runBillingSweep(new Date(x.currentPeriodEnd.getTime() + offsetDays * DAY)),
    );

  it('charges the saved card before the period ends, once, and moves the period on', async () => {
    const { s, sub } = await pendingSub();
    await payByCard(s, sub);
    const first = await reload(sub.id);

    expect((await sweepAt(sub, -10)).renewed).toBe(0); // too early
    expect(await Payment.countDocuments({ kind: 'renewal' })).toBe(0);

    expect((await sweepAt(sub, -2)).renewed).toBe(1);
    const r = await Payment.findOne({ kind: 'renewal' });
    expect(r).toMatchObject({
      status: 'succeeded',
      provider: 'paystack',
      currency: 'NGN',
      amount: 2900 * 1600,
    });
    const after = await reload(sub.id);
    expect(after.currentPeriodStart).toEqual(first.currentPeriodEnd);
    expect(after.currentPeriodEnd - first.currentPeriodEnd).toBe(30 * DAY);

    await runBillingSweep(new Date(first.currentPeriodEnd.getTime() - 2 * DAY)); // run again: nothing to do
    expect(await Payment.countDocuments({ kind: 'renewal' })).toBe(1);
  });

  it('goes past due, retries, pauses after the grace period, and restarts when paid', async () => {
    const { s, sub, account } = await pendingSub();
    await payByCard(s, sub, 'success_card_declines');
    const end = (await reload(sub.id)).currentPeriodEnd;
    const gwId = (await import('../src/models/TradingAccount.js')).TradingAccount.findById(
      account.id,
    ).then((a) => a.metaApiAccountId);

    await sweepAt(sub, -2); // card declined before the end
    expect(await Notification.countDocuments({ user: s.id, type: 'payment.card_failed' })).toBe(1);
    expect(
      await Notification.countDocuments({ user: s.id, type: 'subscription.renewal_due' }),
    ).toBe(1);
    const failed = await Payment.findOne({ kind: 'renewal' });
    expect(failed.status).toBe('failed');
    expect((await reload(sub.id)).status).toBe('active');

    await sweepAt(sub, -1.5); // same window: no second attempt
    expect(await Payment.countDocuments({ kind: 'renewal' })).toBe(1);

    expect((await sweepAt(sub, 0.01)).pastDue).toBe(1);
    let cur = await reload(sub.id);
    expect(cur.status).toBe('past_due');
    expect(cur.billing.pastDueSince).toBeTruthy();
    expect(await Notification.countDocuments({ user: s.id, type: 'subscription.past_due' })).toBe(
      1,
    );
    expect(ctx.raw.inspectSubscriptions(await gwId)).toHaveLength(1); // still copying during grace

    // Retry days are 1 and 2 after the failure
    const since = cur.billing.pastDueSince.getTime();
    await runBillingSweep(new Date(since + 1.01 * DAY));
    await runBillingSweep(new Date(since + 2.01 * DAY));
    cur = await reload(sub.id);
    expect(cur.billing.retriesDone).toBe(2);
    expect(await Payment.countDocuments({ kind: 'renewal', status: 'failed' })).toBe(3);
    await runBillingSweep(new Date(since + 2.5 * DAY)); // no further retries
    expect(await Payment.countDocuments({ kind: 'renewal' })).toBe(3);

    // Grace (3 days) is over: copying pauses until paid.
    const sw = await runBillingSweep(new Date(since + 3.01 * DAY));
    expect(sw.paused).toBe(1);
    cur = await reload(sub.id);
    expect(cur).toMatchObject({ status: 'paused', pauseReason: 'unpaid_fee' });
    expect(ctx.raw.inspectSubscriptions(await gwId)).toHaveLength(0);
    expect(
      await Notification.countDocuments({ user: s.id, type: 'subscription.paused_unpaid' }),
    ).toBe(1);
    // The user cannot resume it by hand
    const resume = await request(app)
      .post(`/api/subscriptions/${sub.id}/resume`)
      .set(bearer(s.token));
    expect(resume.body.error.code).toBe('cannot_resume');

    // Paying (a good card this time) brings it back
    const p = (await card(s, sub)).body.payment;
    expect(p.kind).toBe('renewal');
    await complete(s, p.id, 'success');
    cur = await reload(sub.id);
    expect(cur.status).toBe('active');
    expect(cur.copyFactory.synced).toBe(true);
    expect(cur.billing.pastDueSince).toBeUndefined();
    expect(cur.billing.retriesDone).toBe(0);
    expect(cur.currentPeriodEnd > new Date(end)).toBe(true);
    expect(ctx.raw.inspectSubscriptions(await gwId)).toHaveLength(1);
    expect(new Date(cur.currentPeriodEnd) - new Date(cur.currentPeriodStart)).toBe(30 * DAY);
  });

  it('pays a past-due subscription straight away with the saved card', async () => {
    const { s, sub } = await pendingSub();
    await payByCard(s, sub);
    const end = (await reload(sub.id)).currentPeriodEnd;
    await Subscription.updateOne(
      { _id: sub.id },
      { status: 'past_due', 'billing.pastDueSince': end },
    );
    const res = await request(app)
      .post(`/api/billing/subscriptions/${sub.id}/pay-saved`)
      .set(bearer(s.token));
    expect(res.status).toBe(200);
    expect(res.body.payment.status).toBe('succeeded');
    expect((await reload(sub.id)).status).toBe('active');
  });

  it('says so plainly when there is no saved card or the card is declined', async () => {
    const a = await pendingSub();
    await Subscription.updateOne({ _id: a.sub.id }, { status: 'past_due' });
    const none = await request(app)
      .post(`/api/billing/subscriptions/${a.sub.id}/pay-saved`)
      .set(bearer(a.s.token));
    expect(none.body.error.code).toBe('no_saved_card');

    const b = await pendingSub();
    await payByCard(b.s, b.sub, 'success_card_declines');
    const declined = await request(app)
      .post(`/api/billing/subscriptions/${b.sub.id}/pay-saved`)
      .set(bearer(b.s.token));
    expect(declined.status).toBe(402);
    expect(declined.body.error.code).toBe('card_declined');
  });

  it('stops trying a card after repeated failures', async () => {
    const { s, sub } = await pendingSub();
    await payByCard(s, sub, 'success_card_declines');
    for (let i = 0; i < 4; i++)
      await request(app)
        .post(`/api/billing/subscriptions/${sub.id}/pay-saved`)
        .set(bearer(s.token));
    expect((await PaymentMethod.findOne({ user: s.id })).failures).toBe(3);
    expect(await Payment.countDocuments({ kind: 'renewal' })).toBe(3);
  });

  it('sends crypto customers an invoice ahead of renewal, once, and credits it from the old end', async () => {
    const { s, sub } = await pendingSub();
    const p = (await crypto(s, sub)).body.payment;
    await complete(s, p.id, 'finished');
    const first = await reload(sub.id);

    const out = await sweepAt(sub, -2);
    expect(out.invoiced).toBe(1);
    const invoice = await Payment.findOne({ kind: 'renewal', provider: 'nowpayments' });
    expect(invoice.status).toBe('pending');
    expect(invoice.checkoutUrl).toContain('mock-checkout');
    expect(
      await Notification.countDocuments({ user: s.id, type: 'subscription.renewal_due' }),
    ).toBe(1);
    await sweepAt(sub, -1.9);
    expect(await Payment.countDocuments({ kind: 'renewal' })).toBe(1);
    expect(
      await Notification.countDocuments({ user: s.id, type: 'subscription.renewal_due' }),
    ).toBe(1);

    await complete(s, String(invoice._id), 'finished');
    const after = await reload(sub.id);
    expect(after.currentPeriodStart).toEqual(first.currentPeriodEnd);
    expect(after.currentPeriodEnd - first.currentPeriodEnd).toBe(30 * DAY);
  });

  it('lets a subscription run out when auto-renew is off', async () => {
    const { s, sub, account } = await pendingSub();
    await payByCard(s, sub);
    const off = await request(app)
      .post(`/api/subscriptions/${sub.id}/auto-renew`)
      .set(bearer(s.token))
      .send({ enabled: false });
    expect(off.body.subscription.autoRenew).toBe(false);
    expect((await sweepAt(sub, -2)).renewed).toBe(0); // not charged
    expect(await Payment.countDocuments({ kind: 'renewal' })).toBe(0);
    expect((await reload(sub.id)).status).toBe('active'); // still paid up until the end
    const out = await sweepAt(sub, 0.01);
    expect(out.expired).toBe(1);
    expect((await reload(sub.id)).status).toBe('expired');
    expect(
      ctx.raw.inspectSubscriptions(
        (
          await (
            await import('../src/models/TradingAccount.js')
          ).TradingAccount.findById(account.id)
        ).metaApiAccountId,
      ),
    ).toHaveLength(0);
    expect((await Strategy.findOne()).copiers).toBe(0);
  });

  it('expires a subscription that stays paused for non-payment too long', async () => {
    const { s, sub } = await pendingSub();
    await payByCard(s, sub);
    const cur = await reload(sub.id);
    const t = new Date(cur.currentPeriodEnd.getTime() + 5 * DAY);
    await Subscription.updateOne(
      { _id: sub.id },
      { status: 'paused', pauseReason: 'unpaid_fee', 'billing.pausedAt': t },
    );
    await runBillingSweep(new Date(t.getTime() + 29 * DAY));
    expect((await reload(sub.id)).status).toBe('paused');
    expect((await runBillingSweep(new Date(t.getTime() + 31 * DAY))).expired).toBe(1);
    expect((await reload(sub.id)).status).toBe('expired');
  });

  it('honours changed billing settings', async () => {
    const { s, sub } = await pendingSub();
    await payByCard(s, sub, 'success_card_declines');
    await updateSettings(s.id, { graceDays: 0, retryDays: [] }, null);
    await sweepAt(sub, 0.01);
    const sw = await sweepAt(sub, 0.02);
    expect((await reload(sub.id)).status).toBe('paused');
    expect(sw).toBeTruthy();
  });

  it('keeps one broken subscription from stopping the rest', async () => {
    const a = await pendingSub();
    await payByCard(a.s, a.sub);
    const b = await pendingSub();
    await payByCard(b.s, b.sub);
    await Strategy.updateMany({}, { plans: [] }); // price lookups now fail for both
    const out = await runBillingSweep(new Date(Date.now() + 29 * DAY));
    expect(out).toBeTruthy(); // did not throw
  });
});

describe('cards and the billing page', () => {
  it('lists, sets a default for, and removes saved cards', async () => {
    const { s, sub } = await pendingSub();
    await payByCard(s, sub);
    // A second card, as a different Paystack signature
    await PaymentMethod.create({
      user: s.id,
      authorizationCodeEnc: 'v1:x:y:z',
      signature: 'second',
      brand: 'mastercard',
      last4: '1111',
      isDefault: false,
    });
    const list = (await request(app).get('/api/billing/summary').set(bearer(s.token))).body;
    expect(list.methods).toHaveLength(2);
    expect(list.methods[0].isDefault).toBe(true);
    const second = list.methods.find((m) => m.last4 === '1111');
    const set = await request(app)
      .post(`/api/billing/methods/${second.id}/default`)
      .set(bearer(s.token));
    expect(set.body.methods.find((m) => m.id === second.id).isDefault).toBe(true);
    expect(set.body.methods.filter((m) => m.isDefault)).toHaveLength(1);

    const other = await sessionFor();
    expect(
      (await request(app).delete(`/api/billing/methods/${second.id}`).set(bearer(other.token)))
        .status,
    ).toBe(404);
    expect(
      (await request(app).delete(`/api/billing/methods/${second.id}`).set(bearer(s.token))).status,
    ).toBe(204);
    const after = (await request(app).get('/api/billing/summary').set(bearer(s.token))).body;
    expect(after.methods).toHaveLength(1);
    expect(after.methods[0].isDefault).toBe(true); // the default moved to the remaining card
  });

  it('shows only the signed-in user their own payments', async () => {
    const a = await pendingSub();
    await payByCard(a.s, a.sub);
    const b = await sessionFor();
    const mine = (await request(app).get('/api/billing/summary').set(bearer(a.s.token))).body;
    const theirs = (await request(app).get('/api/billing/summary').set(bearer(b.token))).body;
    expect(mine.payments).toHaveLength(1);
    expect(theirs.payments).toHaveLength(0);
    expect(mine.usdNgnRate).toBe(1600);
    expect(mine.payCurrencies).toContain('usdttrc20');
    expect(
      (await request(app).get(`/api/billing/payments/${mine.payments[0].id}`).set(bearer(b.token)))
        .status,
    ).toBe(404);
  });

  it('keeps the removed card out of renewals', async () => {
    const { s, sub } = await pendingSub();
    await payByCard(s, sub);
    const m = await PaymentMethod.findOne({ user: s.id });
    await request(app).delete(`/api/billing/methods/${m._id}`).set(bearer(s.token));
    const reloaded = await reload(sub.id);
    const out = await runBillingSweep(new Date(reloaded.currentPeriodEnd.getTime() - 2 * DAY));
    expect(out.renewed).toBe(0);
    expect(await Payment.countDocuments({ kind: 'renewal', provider: 'paystack' })).toBe(0);
  });
});

describe('admin settings and payments', () => {
  it('lets only a super admin change settings, validates them, and audits the change', async () => {
    const { adminSession } = await import('./helpers/trading.js');
    const admin = await adminSession();
    const plain = await sessionFor();
    const get = await request(app).get('/api/admin/settings').set(bearer(admin.token));
    expect(get.body.settings).toMatchObject({ usdNgnRate: 1600, graceDays: 3 });
    expect(
      (
        await request(app)
          .patch('/api/admin/settings')
          .set(bearer(plain.token))
          .send({ usdNgnRate: 1 })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch('/api/admin/settings')
          .set(bearer(admin.token))
          .send({ usdNgnRate: -5 })
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app)
          .patch('/api/admin/settings')
          .set(bearer(admin.token))
          .send({ nonsense: 1 })
      ).status,
    ).toBe(422);
    const ok = await request(app)
      .patch('/api/admin/settings')
      .set(bearer(admin.token))
      .send({ usdNgnRate: 1650, graceDays: 5 });
    expect(ok.body.settings).toMatchObject({ usdNgnRate: 1650, graceDays: 5 });
    const log = await AuditLog.findOne({ action: 'settings.updated', actor: admin.id });
    expect(log.diff.before.usdNgnRate).toBe(1600);
    expect(log.diff.after.usdNgnRate).toBe(1650);
    expect(await Setting.countDocuments()).toBe(2);
  });

  it('lists payments for admins and can recheck a stuck one', async () => {
    const { adminSession } = await import('./helpers/trading.js');
    const admin = await adminSession();
    const { s, sub } = await pendingSub();
    const p = (await card(s, sub)).body.payment;
    getMockPayments().simulate(await Payment.findById(p.id), 'success'); // webhook never arrived
    const list = await request(app)
      .get('/api/admin/payments?status=pending')
      .set(bearer(admin.token));
    expect(list.body.payments.map((x) => x.id)).toContain(p.id);
    expect((await request(app).get('/api/admin/payments').set(bearer(s.token))).status).toBe(403);
    const re = await request(app)
      .post(`/api/admin/payments/${p.id}/recheck`)
      .set(bearer(admin.token));
    expect(re.body.payment.status).toBe('succeeded');
    expect((await reload(sub.id)).status).toBe('active');
  });
});

describe('handleWebhook directly', () => {
  it('rejects an unknown provider', async () => {
    await expect(handleWebhook('stripe', Buffer.from('{}'), {})).rejects.toThrow();
  });
});
