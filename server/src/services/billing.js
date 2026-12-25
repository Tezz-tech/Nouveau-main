import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { usdCentsToKobo } from '@nouveau/shared/payments';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { encrypt, decrypt, sha256 } from '../lib/crypto.js';
import { getProvider, webhookUrl } from '../integrations/payments/index.js';
import { userMessage } from '../integrations/payments/errors.js';
import { Payment } from '../models/Payment.js';
import { PaymentMethod } from '../models/PaymentMethod.js';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { Subscription } from '../models/Subscription.js';
import { Strategy } from '../models/Strategy.js';
import { User } from '../models/User.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { emitToUser } from '../realtime/index.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { getSettings } from './settings.js';
import { activateSubscription, applyRenewal } from './subscriptions.js';

const MIN = 60_000;
/** Payment states that can still change. Everything else is final. */
const OPEN = ['initialized', 'pending'];

/** Letters and digits only: Paystack allows only alphanumerics, "-", "." and "=" in a reference. */
export const newReference = () => `nv${randomBytes(14).toString('hex')}`;

export async function publicPayment(p) {
  const out = {
    id: String(p._id),
    provider: p.provider,
    kind: p.kind,
    purpose: p.purpose,
    feeStatement: p.feeStatement ? String(p.feeStatement) : undefined,
    status: p.status,
    amount: p.amount,
    currency: p.currency,
    usdCents: p.usdCents,
    fxRate: p.fxRate,
    plan: p.plan,
    subscription: p.subscription ? String(p.subscription) : undefined,
    checkoutUrl: p.status === 'pending' || p.status === 'initialized' ? p.checkoutUrl : undefined,
    failureReason: p.failureReason,
    expiresAt: p.expiresAt,
    paidAt: p.paidAt,
    createdAt: p.createdAt,
  };
  if (p.provider === 'nowpayments' && p.crypto?.payAddress) {
    out.crypto = {
      payAddress: p.crypto.payAddress,
      payAmount: p.crypto.payAmount,
      payCurrency: p.crypto.payCurrency,
      network: p.crypto.network,
      actuallyPaid: p.crypto.actuallyPaid,
      partial: p.crypto.partial,
      overpaid: p.crypto.overpaid,
      // A scannable code of the address: amounts are not encoded, since wallets disagree on the format.
      qr:
        p.status === 'pending' || p.status === 'initialized'
          ? await QRCode.toDataURL(p.crypto.payAddress, { margin: 1, width: 240 })
          : undefined,
    };
  }
  return out;
}

export function publicMethod(m) {
  return {
    id: String(m._id),
    brand: m.brand,
    last4: m.last4,
    expMonth: m.expMonth,
    expYear: m.expYear,
    bank: m.bank,
    isDefault: m.isDefault,
    reusable: m.reusable,
    createdAt: m.createdAt,
  };
}

/** What a plan costs in USD cents, from the strategy's own price list. */
async function priceOf(sub) {
  const strategy = await Strategy.findById(sub.strategy);
  const plan = strategy?.plans.find((p) => p.interval === sub.plan);
  if (!plan) throw new AppError(409, 'no_price', 'This plan is no longer available.');
  return { strategy, usdCents: plan.priceUsdCents };
}

/** The charge for a provider: NGN kobo at the admin rate for Paystack, USD cents for crypto. */
export function chargeFor(provider, usdCents, rate) {
  return provider === 'paystack'
    ? { amount: usdCentsToKobo(usdCents, rate), currency: 'NGN', fxRate: rate }
    : { amount: usdCents, currency: 'USD', fxRate: undefined };
}

const push = (p) => emitToUser(p.user, 'payment:updated', { id: String(p._id), status: p.status });
const addEvent = (id, e) => Payment.updateOne({ _id: id }, { $push: { events: e } });

/** Crypto needs one of the offered coins; a coin means nothing for card payments. */
export function assertPayCurrency(provider, payCurrency) {
  if (provider === 'nowpayments') {
    if (!payCurrency || !env.payCurrencies.includes(payCurrency))
      throw new AppError(
        422,
        'bad_pay_currency',
        'Choose one of the available crypto currencies.',
        { options: env.payCurrencies },
      );
  } else if (payCurrency) {
    throw new AppError(
      422,
      'bad_pay_currency',
      'A crypto currency applies to crypto payments only.',
    );
  }
}

/**
 * Start a payment for a subscription. Re-uses a still-open checkout for the same choice, so
 * double-clicks and page reloads never create two charges.
 */
export async function startCheckout(user, { subscriptionId, provider, payCurrency }, req) {
  const sub = await Subscription.findOne({ _id: subscriptionId, user: user._id });
  if (!sub) throw new AppError(404, 'not_found', 'Subscription not found.');
  const payable =
    sub.status === 'pending_payment' ||
    sub.status === 'past_due' ||
    (sub.status === 'paused' &&
      sub.pauseReason === 'unpaid_fee' &&
      sub.billing?.pausedFor !== 'fee') ||
    (sub.status === 'active' && Boolean(sub.currentPeriodEnd)); // paying early
  if (sub.status === 'paused' && sub.billing?.pausedFor === 'fee')
    throw new AppError(
      409,
      'fee_unpaid',
      'Copying is paused because a performance fee is unpaid. Pay the fee and it restarts by itself.',
    );
  if (!payable)
    throw new AppError(409, 'not_payable', 'This subscription does not need a payment.');
  const kind = sub.status === 'pending_payment' ? 'initial' : 'renewal';

  assertPayCurrency(provider, payCurrency);

  const now = new Date();
  const existing = await Payment.findOne({
    subscription: sub._id,
    provider,
    kind,
    status: { $in: OPEN },
    expiresAt: { $gt: now },
    ...(provider === 'nowpayments' ? { 'crypto.payCurrency': payCurrency } : {}),
  });
  if (existing?.checkoutUrl || existing?.crypto?.payAddress) return existing;

  const [{ usdCents }, settings] = await Promise.all([priceOf(sub), getSettings()]);
  const charge = chargeFor(provider, usdCents, settings.usdNgnRate);
  const payment = await Payment.create({
    user: user._id,
    provider,
    kind,
    subscription: sub._id,
    plan: sub.plan,
    usdCents,
    ...charge,
    reference: newReference(),
    expiresAt: new Date(now.getTime() + settings.paymentWindowMinutes * MIN),
  });
  return openCheckout(payment, user, { payCurrency }, settings, req);
}

/**
 * The one-time fee for connecting a broker account. Nothing is due once it is paid, or for a
 * customer who had linked an account before the fee existed.
 */
export async function connectionFee(userId) {
  const [user, settings, linkedBefore] = await Promise.all([
    User.findById(userId).select('connectionFeePaidAt'),
    getSettings(),
    TradingAccount.exists({ user: userId }),
  ]);
  const usdCents = settings.connectionFeeUsdCents;
  return {
    due: usdCents > 0 && !user?.connectionFeePaidAt && !linkedBefore,
    usdCents,
    usdNgnRate: settings.usdNgnRate,
  };
}

/** Card checkout for that fee. A still-open checkout is reused, so it is never charged twice. */
export async function startConnectionCheckout(user, req) {
  const fee = await connectionFee(user._id);
  if (!fee.due)
    throw new AppError(409, 'not_payable', 'You do not need to pay the connection fee.');
  const now = new Date();
  const existing = await Payment.findOne({
    user: user._id,
    purpose: 'connection',
    status: { $in: OPEN },
    expiresAt: { $gt: now },
  });
  if (existing?.checkoutUrl) return existing;
  const settings = await getSettings();
  const payment = await Payment.create({
    user: user._id,
    provider: 'paystack',
    purpose: 'connection',
    kind: 'initial',
    usdCents: fee.usdCents,
    ...chargeFor('paystack', fee.usdCents, fee.usdNgnRate),
    reference: newReference(),
    expiresAt: new Date(now.getTime() + settings.paymentWindowMinutes * MIN),
  });
  return openCheckout(payment, user, {}, settings, req);
}

/** Ask the provider for a checkout. On failure the payment is marked failed and the user told why. */
export async function openCheckout(payment, user, { payCurrency }, settings, req) {
  const adapter = getProvider(payment.provider);
  try {
    const out = await adapter.createCheckout(payment, {
      email: user.email,
      callbackUrl: `${env.clientUrl}/app/billing/return?paymentId=${payment._id}`,
      ipnUrl: webhookUrl('nowpayments'),
      payCurrency,
    });
    payment.providerRef = out.providerRef;
    payment.checkoutUrl = out.checkoutUrl;
    if (out.expiresAt) payment.expiresAt = out.expiresAt;
    if (out.crypto) payment.crypto = out.crypto;
    payment.status = 'pending';
    payment.events.push({ source: 'system', type: 'checkout.created', status: 'pending' });
    await payment.save();
  } catch (err) {
    payment.status = 'failed';
    payment.failureReason = err.code ?? 'provider_error';
    payment.events.push({ source: 'system', type: 'checkout.failed', note: err.code });
    await payment.save();
    logger.error({ err: err.message, provider: payment.provider }, 'Could not create checkout');
    throw new AppError(502, err.code ?? 'provider_error', userMessage(err.code));
  }
  await audit(req, {
    actor: user._id,
    action: 'payment.initialized',
    target: { kind: 'payment', id: payment._id },
    after: {
      provider: payment.provider,
      amount: payment.amount,
      currency: payment.currency,
      usdCents: payment.usdCents,
      fxRate: payment.fxRate,
    },
  });
  return payment;
}

/**
 * Apply what a provider says about a payment. This is the only place a payment changes state, and
 * it is safe to call any number of times, from a webhook, the client return page or a sweep: the
 * move to `succeeded` is one atomic update, and only the caller that wins it fulfils the order.
 * @param {*} paymentId
 * @param {import('../integrations/payments/errors.js').PaymentResult} result
 * @param {'webhook'|'verify'|'charge'|'system'} source
 */
export async function applyResult(paymentId, result, source) {
  const payment = await Payment.findById(paymentId);
  if (!payment) return null;
  if (!OPEN.includes(payment.status)) {
    await addEvent(payment._id, {
      source,
      type: 'ignored',
      status: result.status,
      note: `already ${payment.status}`,
    });
    return payment;
  }
  const event = { source, type: 'result', status: result.status, note: result.note };

  if (result.status === 'pending') {
    await addEvent(payment._id, event);
    return payment;
  }

  if (result.status === 'partial') {
    const first = !payment.crypto?.partial;
    await Payment.updateOne(
      { _id: payment._id, status: { $in: OPEN } },
      {
        'crypto.partial': true,
        'crypto.actuallyPaid': result.crypto?.actuallyPaid,
        'crypto.providerPaymentId':
          result.crypto?.providerPaymentId ?? payment.crypto?.providerPaymentId,
        $push: { events: event },
      },
    );
    if (first) {
      await notify(payment.user, {
        type: 'payment.partial',
        title: 'Your crypto payment was short',
        body: `We received ${result.crypto?.actuallyPaid} ${result.crypto?.payCurrency?.toUpperCase() ?? ''} but needed ${payment.crypto?.payAmount}. Send the remaining amount to the same address before the payment expires.`,
        data: { paymentId: String(payment._id) },
        email: true,
      });
      await audit(null, {
        action: 'payment.partial',
        target: { kind: 'payment', id: payment._id },
        after: { actuallyPaid: result.crypto?.actuallyPaid },
      });
    }
    push(payment);
    return Payment.findById(payment._id);
  }

  if (result.status === 'succeeded') {
    // Never take the provider's word for a different amount than we asked for.
    const mismatch =
      (result.amount != null &&
        result.amount !== (payment.provider === 'paystack' ? payment.amount : payment.usdCents)) ||
      (result.currency != null &&
        result.currency.toUpperCase() !==
          (payment.provider === 'paystack' ? payment.currency : 'USD'));
    if (mismatch) {
      await Payment.updateOne(
        { _id: payment._id, status: { $in: OPEN } },
        {
          status: 'failed',
          failureReason: 'amount_mismatch',
          $push: {
            events: { ...event, note: `amount_mismatch (${result.amount} ${result.currency})` },
          },
        },
      );
      await audit(null, {
        action: 'payment.amount_mismatch',
        target: { kind: 'payment', id: payment._id },
        after: { expected: payment.amount, got: result.amount },
      });
      logger.error({ paymentId: String(payment._id) }, 'Payment amount mismatch');
      push(payment);
      return Payment.findById(payment._id);
    }
    const won = await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $in: OPEN } },
      {
        status: 'succeeded',
        paidAt: new Date(),
        ...(result.crypto && {
          'crypto.actuallyPaid': result.crypto.actuallyPaid,
          'crypto.overpaid': Boolean(result.crypto.overpaid),
          'crypto.partial': false,
        }),
        $push: { events: event },
      },
      { new: true },
    );
    if (!won) return Payment.findById(payment._id); // another delivery got there first
    await fulfil(won, result);
    return Payment.findById(payment._id);
  }

  // failed | expired | refunded
  const to = result.status;
  const moved = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $in: OPEN } },
    { status: to, failureReason: result.note ?? to, $push: { events: event } },
    { new: true },
  );
  if (moved) {
    await audit(null, {
      action: `payment.${to}`,
      target: { kind: 'payment', id: payment._id },
      after: { reason: result.note },
    });
    if (source !== 'charge') {
      await notify(payment.user, {
        type: `payment.${to}`,
        title: to === 'expired' ? 'Your payment window closed' : 'Your payment did not go through',
        body:
          to === 'expired'
            ? 'Nothing was charged. Start again from your billing page.'
            : 'Nothing was charged. You can try again or pick another way to pay.',
        data: { paymentId: String(payment._id) },
      });
    }
    push(moved);
  }
  return moved ?? Payment.findById(payment._id);
}

/** Everything that follows a successful payment. Runs exactly once per payment. */
async function fulfil(payment, result) {
  if (result.authorization?.reusable) {
    const method = await saveCard(payment.user, result.authorization).catch((err) => {
      logger.error({ err: err.message }, 'Could not save card');
    });
    if (method) await Payment.updateOne({ _id: payment._id }, { savedMethod: method._id });
  }
  await audit(null, {
    action: 'payment.succeeded',
    target: { kind: 'payment', id: payment._id },
    after: {
      provider: payment.provider,
      amount: payment.amount,
      currency: payment.currency,
      usdCents: payment.usdCents,
      kind: payment.kind,
      overpaid: payment.crypto?.overpaid || undefined,
    },
  });

  if (payment.purpose === 'performance_fee') {
    // Loaded here, not at the top, because the fee service itself imports this file.
    const { fulfilFeePayment } = await import('./fees.js');
    await fulfilFeePayment(payment);
    push(await Payment.findById(payment._id));
    return;
  }

  if (payment.purpose === 'connection') {
    await User.updateOne({ _id: payment.user }, { connectionFeePaidAt: new Date() });
    await notify(payment.user, {
      type: 'payment.succeeded',
      title: 'Connection fee paid',
      body: 'You can now connect your broker account from Accounts.',
      data: { paymentId: String(payment._id) },
      email: true,
    });
    push(await Payment.findById(payment._id));
    return;
  }

  if (payment.purpose === 'predictions') {
    const { fulfilPredictionsPayment } = await import('./predictions.js');
    await fulfilPredictionsPayment(payment);
    push(await Payment.findById(payment._id));
    return;
  }

  const sub = payment.subscription ? await Subscription.findById(payment.subscription) : null;
  if (!sub || ['cancelled', 'expired'].includes(sub.status)) {
    // Paid for something that no longer exists. Money has moved, so a person must look at it.
    await audit(null, { action: 'payment.orphaned', target: { kind: 'payment', id: payment._id } });
    logger.error({ paymentId: String(payment._id) }, 'Payment succeeded for an ended subscription');
    await notify(payment.user, {
      type: 'payment.orphaned',
      title: 'We received your payment but the subscription had ended',
      body: 'Contact support and we will refund it.',
      email: true,
    });
    push(payment);
    return;
  }

  try {
    if (payment.kind === 'initial' && sub.status === 'pending_payment') {
      sub.set('billing.provider', payment.provider);
      await sub.save();
      await activateSubscription(sub._id, {});
      const fresh = await Subscription.findById(sub._id);
      await Payment.updateOne(
        { _id: payment._id },
        { periodStart: fresh.currentPeriodStart, periodEnd: fresh.currentPeriodEnd },
      );
    } else {
      const after = await applyRenewal(sub._id, { provider: payment.provider });
      await Payment.updateOne(
        { _id: payment._id },
        { periodStart: after.currentPeriodStart, periodEnd: after.currentPeriodEnd },
      );
    }
  } catch (err) {
    // The money is in but copying could not start (for example the broker is unreachable).
    // Keep the payment, flag it, and let the sweep try again.
    await Payment.updateOne(
      { _id: payment._id },
      {
        activationPending: true,
        $push: {
          events: { source: 'system', type: 'activation.failed', note: err.code ?? err.message },
        },
      },
    );
    logger.error(
      { err: err.message, paymentId: String(payment._id) },
      'Activation after payment failed',
    );
    await notify(payment.user, {
      type: 'payment.activation_delayed',
      title: 'Payment received. Copying is starting shortly.',
      body: 'We could not start copying immediately. We will keep trying and let you know.',
      data: { subscriptionId: String(sub._id) },
      email: true,
    });
  }

  if (!(await Payment.findById(payment._id)).activationPending) {
    await notify(payment.user, {
      type: 'payment.succeeded',
      title: 'Payment received',
      body: payment.crypto?.overpaid
        ? 'Thank you. You sent slightly more than needed; contact support if you would like the difference returned.'
        : 'Thank you. Your subscription is active.',
      data: { paymentId: String(payment._id), subscriptionId: String(sub._id) },
      email: true,
    });
  }
  push(await Payment.findById(payment._id));
}

/** Retry starting copying for payments that succeeded while activation failed. */
export async function retryPendingActivations() {
  const pending = await Payment.find({ activationPending: true, status: 'succeeded' }).limit(50);
  for (const p of pending) {
    try {
      const sub = await Subscription.findById(p.subscription);
      if (!sub) continue;
      if (sub.status === 'pending_payment') await activateSubscription(sub._id, {});
      else await applyRenewal(sub._id, { provider: p.provider });
      await Payment.updateOne({ _id: p._id }, { activationPending: false });
      await notify(p.user, {
        type: 'payment.succeeded',
        title: 'Copying has started',
        body: 'Your payment was received and your subscription is now active.',
        data: { subscriptionId: String(sub._id) },
      });
    } catch (err) {
      logger.warn({ err: err.message, paymentId: String(p._id) }, 'Activation retry failed');
    }
  }
  return pending.length;
}

/** The client came back from the checkout (or polled): ask the provider, never trust the browser. */
export async function verifyPayment(user, paymentId) {
  const payment = await Payment.findOne({ _id: paymentId, user: user._id });
  if (!payment) throw new AppError(404, 'not_found', 'Payment not found.');
  if (OPEN.includes(payment.status)) {
    try {
      const result = await getProvider(payment.provider).verify(payment);
      await applyResult(payment._id, result, 'verify');
    } catch (err) {
      logger.warn({ err: err.message, paymentId }, 'Verify failed; the webhook will settle it');
    }
  }
  return Payment.findById(payment._id);
}

/**
 * Handle a webhook. Throws WebhookRejected for a bad signature (the route answers 401). A genuine
 * delivery is recorded first, so a repeat is a no-op; if processing fails the record is removed
 * and an error is thrown, so the provider's retry gets a second go.
 * @returns {Promise<{status: 'processed'|'duplicate'|'ignored'}>}
 */
export async function handleWebhook(providerName, rawBody, headers) {
  const adapter = getProvider(providerName);
  const info = adapter.parseWebhook(rawBody, headers);
  const key = sha256(rawBody);
  let record;
  try {
    record = await WebhookEvent.create({
      provider: providerName,
      key,
      reference: info.reference,
      type: info.type,
    });
  } catch (err) {
    if (err.code === 11000) return { status: 'duplicate' };
    throw err;
  }
  try {
    const payment = info.reference ? await Payment.findOne({ reference: info.reference }) : null;
    if (!payment || payment.provider !== providerName) {
      await WebhookEvent.updateOne({ _id: record._id }, { processedAt: new Date() });
      return { status: 'ignored' };
    }
    if (info.providerPaymentId && !payment.crypto?.providerPaymentId) {
      await Payment.updateOne(
        { _id: payment._id },
        { 'crypto.providerPaymentId': info.providerPaymentId },
      );
      payment.set('crypto.providerPaymentId', info.providerPaymentId);
    }
    await addEvent(payment._id, { source: 'webhook', type: info.type });
    const result = await adapter.verify(payment, { providerPaymentId: info.providerPaymentId });
    await applyResult(payment._id, result, 'webhook');
    await WebhookEvent.updateOne({ _id: record._id }, { processedAt: new Date() });
    return { status: 'processed' };
  } catch (err) {
    await WebhookEvent.deleteOne({ _id: record._id });
    throw err;
  }
}

// ---------- saved cards ----------

async function saveCard(userId, auth) {
  const existing = await PaymentMethod.findOne({
    user: userId,
    signature: auth.signature,
    isLive: true,
  });
  const fields = {
    authorizationCodeEnc: encrypt(auth.code),
    brand: auth.brand,
    last4: auth.last4,
    expMonth: auth.expMonth,
    expYear: auth.expYear,
    bank: auth.bank,
    reusable: auth.reusable,
    failures: 0,
  };
  if (existing) return PaymentMethod.findByIdAndUpdate(existing._id, fields, { new: true });
  const hasDefault = await PaymentMethod.exists({ user: userId, isLive: true, isDefault: true });
  return PaymentMethod.create({
    user: userId,
    signature: auth.signature,
    isDefault: !hasDefault,
    ...fields,
  });
}

export const listMethods = async (userId) =>
  (
    await PaymentMethod.find({ user: userId, isLive: true }).sort({ isDefault: -1, createdAt: -1 })
  ).map(publicMethod);

export async function removeMethod(user, id, req) {
  const m = await PaymentMethod.findOneAndUpdate(
    { _id: id, user: user._id, isLive: true },
    { isLive: false, isDefault: false, deletedAt: new Date() },
  );
  if (!m) throw new AppError(404, 'not_found', 'Card not found.');
  const next = await PaymentMethod.findOne({ user: user._id, isLive: true }).sort({
    createdAt: -1,
  });
  if (m.isDefault && next) await PaymentMethod.updateOne({ _id: next._id }, { isDefault: true });
  await audit(req, {
    actor: user._id,
    action: 'payment_method.removed',
    target: { kind: 'payment_method', id: m._id },
  });
}

export async function setDefaultMethod(user, id, req) {
  const m = await PaymentMethod.findOne({ _id: id, user: user._id, isLive: true });
  if (!m) throw new AppError(404, 'not_found', 'Card not found.');
  await PaymentMethod.updateMany({ user: user._id }, { isDefault: false });
  await PaymentMethod.updateOne({ _id: m._id }, { isDefault: true });
  await audit(req, {
    actor: user._id,
    action: 'payment_method.default',
    target: { kind: 'payment_method', id: m._id },
  });
}

/**
 * Charge a user's default saved card. `build(settings)` returns the payment fields (purpose,
 * amounts, subscription...). Shared by renewals and performance fees.
 * @returns {Promise<{ok: boolean, payment?: object, reason?: string}>}
 */
export async function chargeSaved(userId, { now = new Date(), build }) {
  const method = await PaymentMethod.findOne({
    user: userId,
    isLive: true,
    isDefault: true,
    reusable: true,
  });
  if (!method) return { ok: false, reason: 'no_card' };
  if (method.failures >= 3) return { ok: false, reason: 'card_failing' };
  const [user, settings] = await Promise.all([User.findById(userId), getSettings()]);
  const fields = await build(settings);
  const adapter = getProvider('paystack');
  const payment = await Payment.create({
    user: userId,
    provider: 'paystack',
    reference: newReference(),
    status: 'pending',
    savedMethod: method._id,
    expiresAt: new Date(now.getTime() + settings.paymentWindowMinutes * MIN),
    ...fields,
  });
  let result;
  try {
    result = await adapter.chargeSaved(payment, {
      email: user.email,
      authorizationCode: decrypt(method.authorizationCodeEnc),
    });
  } catch (err) {
    // Provider trouble is not the card's fault: do not count it against the card.
    await applyResult(
      payment._id,
      { status: 'failed', note: err.code ?? 'provider_unavailable' },
      'charge',
    );
    return { ok: false, reason: 'provider_error', payment: await Payment.findById(payment._id) };
  }
  const after = await applyResult(payment._id, result, 'charge');
  if (after.status === 'succeeded') return { ok: true, payment: after };
  if (after.status === 'failed')
    await PaymentMethod.updateOne({ _id: method._id }, { $inc: { failures: 1 } });
  return { ok: after.status === 'pending', payment: after, reason: after.failureReason };
}

/** Charge the default saved card for a subscription's next period. */
export const chargeSavedCard = (sub, { now = new Date() } = {}) =>
  chargeSaved(sub.user, {
    now,
    build: async (settings) => {
      const { usdCents } = await priceOf(sub);
      return {
        kind: 'renewal',
        subscription: sub._id,
        plan: sub.plan,
        usdCents,
        ...chargeFor('paystack', usdCents, settings.usdNgnRate),
        attempt: (sub.billing?.retriesDone ?? 0) + 1,
      };
    },
  });

/** Pay now with the saved card (for a past-due or paused subscription, or paying early). */
export async function paySavedNow(user, subscriptionId) {
  const sub = await Subscription.findOne({ _id: subscriptionId, user: user._id });
  if (!sub) throw new AppError(404, 'not_found', 'Subscription not found.');
  if (
    !['active', 'past_due', 'paused'].includes(sub.status) ||
    (sub.status === 'paused' && sub.pauseReason !== 'unpaid_fee') ||
    (sub.status === 'paused' && sub.billing?.pausedFor === 'fee')
  )
    throw new AppError(409, 'not_payable', 'This subscription does not need a payment.');
  const out = await chargeSavedCard(sub);
  if (!out.ok && out.reason === 'no_card')
    throw new AppError(409, 'no_saved_card', 'Add a card first by paying once with Paystack.');
  if (!out.ok) throw new AppError(402, 'card_declined', userMessage('card_declined'));
  return out.payment;
}

/** Close payments whose window has passed. A last check first, in case the money did arrive. */
export async function expireStalePayments(now = new Date()) {
  const stale = await Payment.find({ status: { $in: OPEN }, expiresAt: { $lt: now } }).limit(100);
  for (const p of stale) {
    try {
      const result = await getProvider(p.provider).verify(p);
      if (result.status === 'pending')
        await applyResult(p._id, { status: 'expired', note: 'window_closed' }, 'system');
      else await applyResult(p._id, result, 'system');
    } catch (err) {
      logger.warn({ err: err.message, paymentId: String(p._id) }, 'Could not expire payment');
    }
  }
  return stale.length;
}
