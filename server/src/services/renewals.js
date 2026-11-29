import { randomBytes } from 'node:crypto';
import { logger } from '../lib/logger.js';
import { env } from '../config/env.js';
import { Subscription } from '../models/Subscription.js';
import { Payment } from '../models/Payment.js';
import { notify } from './notify.js';
import { getSettings } from './settings.js';
import { pauseSubscription, expireSubscription, markPastDue } from './subscriptions.js';
import { chargeSavedCard, retryPendingActivations, expireStalePayments } from './billing.js';
import { getProvider, webhookUrl } from '../integrations/payments/index.js';
import { Strategy } from '../models/Strategy.js';

const DAY = 86_400_000;
const OPEN = ['initialized', 'pending'];

/**
 * The billing sweep. Runs every few minutes and walks every subscription through the renewal rules:
 *
 *  1. A few days before the period ends: charge the saved card, or send an invoice / reminder.
 *  2. Period ends unpaid: `past_due`. Copying carries on through the grace period.
 *  3. Past due: retry the card on the configured days.
 *  4. Grace period over: pause copying (`unpaid_fee`).
 *  5. Paused for non-payment for too long: expire.
 *  6. Renewal switched off: expire when the period ends.
 *
 * Each subscription is handled on its own, so one failure never blocks the rest, and every rule
 * re-reads the subscription first so running the sweep twice is harmless.
 * @param {Date} [now] injectable for tests
 */
export async function runBillingSweep(now = new Date()) {
  const settings = await getSettings();
  const summary = { renewed: 0, invoiced: 0, pastDue: 0, retried: 0, paused: 0, expired: 0 };

  const subs = await Subscription.find({
    status: { $in: ['active', 'past_due', 'paused'] },
    currentPeriodEnd: { $exists: true },
  }).select('_id');

  for (const { _id } of subs) {
    try {
      await sweepOne(_id, now, settings, summary);
    } catch (err) {
      logger.error(
        { err: err.message, subscriptionId: String(_id) },
        'Billing sweep failed for one subscription',
      );
    }
  }
  summary.activations = await retryPendingActivations();
  summary.stalePayments = await expireStalePayments(now);
  return summary;
}

async function sweepOne(id, now, settings, summary) {
  let sub = await Subscription.findById(id);
  if (!sub) return;
  const end = sub.currentPeriodEnd;

  // 6. Renewal is off: let it run out.
  if (sub.status === 'active' && !sub.autoRenew && end <= now) {
    await expireSubscription(sub._id, { reason: 'period_ended' });
    summary.expired++;
    return;
  }

  // 1. Renewal window: try to collect before the period runs out.
  if (
    sub.status === 'active' &&
    sub.autoRenew &&
    now >= new Date(end - settings.renewDaysBefore * DAY)
  ) {
    const attemptedThisWindow =
      sub.billing?.lastAttemptAt &&
      sub.billing.lastAttemptAt >= new Date(end - settings.renewDaysBefore * DAY);
    const hasOpenPayment = await Payment.exists({
      subscription: sub._id,
      status: { $in: OPEN },
      kind: 'renewal',
      expiresAt: { $gt: now },
    });
    if (!attemptedThisWindow && !hasOpenPayment) {
      await Subscription.updateOne({ _id: sub._id }, { 'billing.lastAttemptAt': now });
      const out = await chargeSavedCard(sub, { now });
      if (out.ok) summary.renewed++;
      else {
        if (out.reason !== 'no_card') await announceCardFailure(sub, end);
        await sendRenewalInvoice(sub, now, summary);
      }
      sub = await Subscription.findById(id);
    }
  }

  // 2. The period has ended without payment.
  if (sub.status === 'active' && sub.autoRenew && sub.currentPeriodEnd <= now) {
    await markPastDue(sub._id, { now });
    summary.pastDue++;
    await notify(sub.user, {
      type: 'subscription.past_due',
      title: 'Your subscription payment is overdue',
      body: `Copying continues for ${settings.graceDays} more day${settings.graceDays === 1 ? '' : 's'}. Pay now to avoid it pausing.`,
      data: { subscriptionId: String(sub._id) },
      email: true,
    });
    sub = await Subscription.findById(id);
  }

  if (sub.status === 'past_due') {
    const since = sub.billing?.pastDueSince ?? sub.currentPeriodEnd;
    // 3. Retry the card on the configured days after the failure.
    const done = sub.billing?.retriesDone ?? 0;
    const dueDay = settings.retryDays[done];
    if (dueDay !== undefined && now >= new Date(since.getTime() + dueDay * DAY)) {
      await Subscription.updateOne(
        { _id: sub._id },
        { 'billing.retriesDone': done + 1, 'billing.lastAttemptAt': now },
      );
      sub.set('billing.retriesDone', done + 1);
      const out = await chargeSavedCard(sub, { now });
      summary.retried++;
      if (!out.ok)
        await announceCardFailure(sub, new Date(since.getTime() + settings.graceDays * DAY));
      sub = await Subscription.findById(id);
    }
    // 4. Grace is over: stop copying until it is paid.
    if (sub.status === 'past_due' && now >= new Date(since.getTime() + settings.graceDays * DAY)) {
      await pauseSubscription(sub._id, 'unpaid_fee');
      await Subscription.updateOne(
        { _id: sub._id },
        { 'billing.pausedAt': now, 'billing.pausedFor': 'subscription' },
      );
      summary.paused++;
      await notify(sub.user, {
        type: 'subscription.paused_unpaid',
        title: 'Copying is paused until you pay',
        body: 'Your payment is overdue, so we paused copying. Pay and it restarts automatically.',
        data: { subscriptionId: String(sub._id) },
        email: true,
      });
    }
    return;
  }

  // 5. Paused for non-payment for too long.
  if (sub.status === 'paused' && sub.pauseReason === 'unpaid_fee') {
    const pausedAt = sub.billing?.pausedAt ?? sub.updatedAt;
    if (now >= new Date(pausedAt.getTime() + settings.expireAfterPausedDays * DAY)) {
      await expireSubscription(sub._id, { reason: 'unpaid' });
      summary.expired++;
    }
  }
}

const announceCardFailure = (sub, deadline) =>
  notify(sub.user, {
    type: 'payment.card_failed',
    title: 'We could not charge your card',
    body: `Update your payment method or pay another way before ${deadline.toDateString()} to keep copying.`,
    data: { subscriptionId: String(sub._id) },
    email: true,
  });

/**
 * Crypto cannot be charged automatically, so ahead of renewal we send the invoice. Customers who
 * paid in crypto get a hosted NOWPayments invoice; card customers without a usable card get a
 * reminder pointing at the billing page.
 */
async function sendRenewalInvoice(sub, now, summary) {
  if (
    sub.billing?.invoiceSentAt &&
    sub.billing.invoiceSentAt >= new Date(sub.currentPeriodEnd - 14 * DAY)
  )
    return;
  const usesCrypto = sub.billing?.provider === 'nowpayments';
  let link = `${env.clientUrl}/app/billing?pay=${sub._id}`;
  let body =
    'Your subscription renews soon. Pay from your billing page to keep copying without a break.';

  if (usesCrypto) {
    const strategy = await Strategy.findById(sub.strategy);
    const price = strategy?.plans.find((p) => p.interval === sub.plan)?.priceUsdCents;
    if (price) {
      const payment = await Payment.create({
        user: sub.user,
        provider: 'nowpayments',
        kind: 'renewal',
        subscription: sub._id,
        plan: sub.plan,
        usdCents: price,
        amount: price,
        currency: 'USD',
        reference: `nv${randomBytes(14).toString('hex')}`,
        expiresAt: new Date(now.getTime() + 7 * DAY),
      });
      try {
        const out = await getProvider('nowpayments').createCheckout(payment, {
          callbackUrl: `${env.clientUrl}/app/billing/return?paymentId=${payment._id}`,
          ipnUrl: webhookUrl('nowpayments'),
        });
        Object.assign(payment, {
          providerRef: out.providerRef,
          checkoutUrl: out.checkoutUrl,
          status: 'pending',
        });
        await payment.save();
        link = out.checkoutUrl ?? link;
        body = 'Your crypto subscription renews soon. This invoice stays open for 7 days.';
      } catch (err) {
        payment.status = 'failed';
        payment.failureReason = err.code ?? 'provider_error';
        await payment.save();
        logger.error({ err: err.message }, 'Could not create renewal invoice');
      }
    }
  }
  await Subscription.updateOne({ _id: sub._id }, { 'billing.invoiceSentAt': now });
  summary.invoiced++;
  await notify(sub.user, {
    type: 'subscription.renewal_due',
    title: 'Your subscription renews soon',
    body: `${body}\n${link}`,
    data: { subscriptionId: String(sub._id), link },
    email: true,
  });
}
