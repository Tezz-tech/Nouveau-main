import {
  computeFee,
  summariseTrades,
  dueBoundaries,
  periodStartFor,
  periodLabel,
  feeCharge,
  explainStatement,
  tradeNet,
} from '@nouveau/shared/fees';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { env } from '../config/env.js';
import { getProvider, webhookUrl } from '../integrations/payments/index.js';
import { userMessage } from '../integrations/payments/errors.js';
import { FeeStatement } from '../models/FeeStatement.js';
import { CopiedTrade } from '../models/CopiedTrade.js';
import { Subscription } from '../models/Subscription.js';
import { Strategy } from '../models/Strategy.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { Payment } from '../models/Payment.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { getSettings } from './settings.js';
import { activateSubscription, pauseSubscription } from './subscriptions.js';
import { assertPayCurrency, chargeSaved, newReference, openCheckout } from './billing.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const OPEN = ['initialized', 'pending'];
/** A period is closed a little after it ends, so trades that closed at the very end have synced. */
const CLOSE_DELAY_MS = 2 * HOUR;
/** Long enough for a card charge to answer; stops the sweep and a click charging twice. */
const CHARGE_LOCK_MS = 2 * 60_000;

// ---------- presenting ----------

/** What a customer sees. Trade lines are only included for the detail view. */
export function publicStatement(s, { lines = false, charge } = {}) {
  const out = {
    id: String(s._id),
    subscription: String(s.subscription),
    strategy: String(s.strategy),
    currency: s.currency,
    period: s.periodKey,
    periodStart: s.periodStart,
    periodEnd: s.periodEnd,
    final: s.final,
    feePct: s.feePct,
    status: s.status,
    tradeCount: s.tradeCount,
    wins: s.wins,
    profit: s.profit,
    swap: s.swap,
    commission: s.commission,
    cumulativeBefore: s.cumulativeBefore,
    periodNet: s.periodNet,
    cumulativeAfter: s.cumulativeAfter,
    hwmBefore: s.hwmBefore,
    hwmAfter: s.hwmAfter,
    feeBase: s.feeBase,
    fee: s.fee,
    amountDue: s.amountDue(),
    adjusted: Boolean(s.adjustment),
    adjustmentReason: s.adjustment?.reason,
    waivedReason: s.waiver?.reason,
    dueAt: s.dueAt,
    paidAt: s.paidAt,
    pausedAt: s.pausedAt,
    createdAt: s.createdAt,
    charge,
  };
  if (lines) {
    out.explanation = explainStatement({ ...out, periodNet: s.periodNet });
    out.lines = s.lines;
  }
  return out;
}

/** What the fee would be charged as right now, or undefined if no rate is set for the currency. */
function chargePreview(s, settings) {
  if (s.status !== 'due') return undefined;
  try {
    const c = feeCharge({
      feeMinor: s.amountDue(),
      currency: s.currency,
      toUsd: settings.fxToUsd?.[s.currency],
      usdNgnRate: settings.usdNgnRate,
    });
    return { usdCents: c.usdCents, kobo: c.kobo, usdNgnRate: c.usdNgnRate };
  } catch {
    return undefined;
  }
}

export async function listStatements(userId) {
  const [rows, settings] = await Promise.all([
    FeeStatement.find({ user: userId })
      .sort({ periodEnd: -1 })
      .limit(100)
      .select('-lines -tradeIds'),
    getSettings(),
  ]);
  return rows.map((s) => publicStatement(s, { charge: chargePreview(s, settings) }));
}

export async function getStatement(userId, id) {
  const s = await FeeStatement.findOne({ _id: id, user: userId });
  if (!s) throw new AppError(404, 'not_found', 'Statement not found.');
  return publicStatement(s, { lines: true, charge: chargePreview(s, await getSettings()) });
}

// ---------- closing a period ----------

/**
 * Close one period for one subscription: take every closed trade not yet billed, apply the
 * high-water-mark rule to the running ledger and issue a statement. Safe to run any number of
 * times: a statement is unique per subscription and period end, and a half-finished earlier
 * attempt is completed rather than repeated. Returns null when the period had no trades.
 */
export async function closeStatement(
  subscriptionId,
  { periodEnd, final = false, now = new Date() },
) {
  const sub = await Subscription.findById(subscriptionId);
  if (!sub?.startedAt) return null;

  const existing = await FeeStatement.findOne({ subscription: sub._id, periodEnd });
  if (existing) return finishStatement(existing, now);

  const [strategy, account, settings] = await Promise.all([
    Strategy.findById(sub.strategy),
    TradingAccount.findById(sub.tradingAccount),
    getSettings(),
  ]);
  const trades = await CopiedTrade.find({
    subscription: sub._id,
    status: 'closed',
    closeTime: { $lt: periodEnd },
    feeStatement: null,
  }).sort({ closeTime: 1, _id: 1 });
  if (!trades.length) return null;

  const periodStart = periodStartFor(periodEnd, sub.startedAt, settings.feePeriodMonths);
  const last = await FeeStatement.findOne({ subscription: sub._id }).sort({ periodEnd: -1 });
  const sums = summariseTrades(trades);
  const calc = computeFee({
    cumulativeBefore: last?.cumulativeAfter ?? 0,
    hwmBefore: last?.hwmAfter ?? 0,
    periodNet: sums.net,
    feePct: strategy.performanceFeePct,
  });
  const key = periodLabel(periodEnd, settings.feePeriodMonths);

  let statement;
  try {
    statement = await FeeStatement.create({
      subscription: sub._id,
      user: sub.user,
      strategy: sub.strategy,
      tradingAccount: sub.tradingAccount,
      currency: trades[0].currency ?? account?.currency,
      periodKey: final ? `${key}-final` : key,
      periodStart,
      periodEnd,
      final,
      feePct: strategy.performanceFeePct,
      tradeCount: sums.count,
      wins: sums.wins,
      profit: sums.profit,
      swap: sums.swap,
      commission: sums.commission,
      ...calc,
      status: calc.fee > 0 ? 'due' : 'no_fee',
      dueAt: calc.fee > 0 ? new Date(now.getTime() + settings.feeDueDays * DAY) : undefined,
      tradeIds: trades.map((t) => t._id),
      lines: trades.map((t) => ({
        externalId: t.externalId,
        symbol: t.symbol,
        side: t.side,
        volume: t.volume,
        openTime: t.openTime,
        closeTime: t.closeTime,
        profit: t.profit,
        swap: t.swap,
        commission: t.commission,
        net: tradeNet(t),
        late: t.closeTime < periodStart || undefined,
      })),
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    // Another worker issued it between our check and our insert.
    return finishStatement(await FeeStatement.findOne({ subscription: sub._id, periodEnd }), now);
  }
  await audit(null, {
    action: 'fee_statement.issued',
    target: { kind: 'fee_statement', id: statement._id },
    after: {
      subscription: String(sub._id),
      period: statement.periodKey,
      currency: statement.currency,
      periodNet: calc.periodNet,
      cumulativeAfter: calc.cumulativeAfter,
      hwmBefore: calc.hwmBefore,
      hwmAfter: calc.hwmAfter,
      fee: calc.fee,
      feePct: statement.feePct,
    },
  });
  return finishStatement(statement, now);
}

/**
 * The steps that follow creating a statement. Each one is idempotent, so a crash part-way is
 * repaired the next time the statement is touched.
 */
async function finishStatement(st, now) {
  await CopiedTrade.updateMany(
    { _id: { $in: st.tradeIds }, feeStatement: null },
    { feeStatement: st._id },
  );
  const latest = await FeeStatement.findOne({ subscription: st.subscription }).sort({
    periodEnd: -1,
  });
  await Subscription.updateOne(
    { _id: st.subscription },
    { cumulativeNetProfit: latest.cumulativeAfter, highWaterMark: latest.hwmAfter },
  );
  if (st.status === 'due' && !st.collectionStartedAt) await startCollection(st._id, now);
  return FeeStatement.findById(st._id);
}

/**
 * Close every period that has ended, for live subscriptions, and the last period of ones that
 * have ended. Catches up after downtime by closing each missed period in order.
 */
export async function closeDuePeriods(now = new Date()) {
  const settings = await getSettings();
  const months = settings.feePeriodMonths;
  const ready = new Date(now.getTime() - CLOSE_DELAY_MS);
  let closed = 0;

  const subs = await Subscription.find({
    startedAt: { $exists: true },
    $or: [
      { status: { $in: ['active', 'past_due', 'paused'] } },
      { status: { $in: ['cancelled', 'expired'] }, feeFinalizedAt: null },
    ],
  }).select('_id status startedAt feeClosedThrough endedAt cancelledAt updatedAt');

  for (const sub of subs) {
    try {
      const ended = ['cancelled', 'expired'].includes(sub.status);
      const endedAt = ended ? (sub.endedAt ?? sub.cancelledAt ?? sub.updatedAt) : null;
      if (ended && endedAt > ready) continue; // let the last trades sync first
      const upTo = ended ? endedAt : ready;

      let since = sub.feeClosedThrough ?? sub.startedAt;
      for (const b of dueBoundaries(since, upTo, months)) {
        if (await closeStatement(sub._id, { periodEnd: b, now })) closed++;
        await Subscription.updateOne({ _id: sub._id }, { feeClosedThrough: b });
        since = b;
      }
      if (ended) {
        // Whatever closed between the last boundary and the end is billed as a final statement.
        if (
          endedAt > since &&
          (await closeStatement(sub._id, { periodEnd: endedAt, final: true, now }))
        )
          closed++;
        await Subscription.updateOne({ _id: sub._id }, { feeFinalizedAt: now });
      }
    } catch (err) {
      logger.error({ err: err.message, subscriptionId: String(sub._id) }, 'Fee close failed');
    }
  }
  return closed;
}

// ---------- collection ----------

/** The price of a statement in what the provider charges, from today's admin-set rates. */
function chargeOf(st, settings) {
  try {
    return feeCharge({
      feeMinor: st.amountDue(),
      currency: st.currency,
      toUsd: settings.fxToUsd?.[st.currency],
      usdNgnRate: settings.usdNgnRate,
    });
  } catch (err) {
    if (err instanceof RangeError)
      throw new AppError(
        409,
        'no_rate',
        'We cannot convert this fee yet. Support has been told and will sort it out shortly.',
      );
    throw err;
  }
}

const paymentFields = (st, c, provider, attempt = 1) => ({
  purpose: 'performance_fee',
  kind: 'fee',
  feeStatement: st._id,
  subscription: st.subscription,
  usdCents: c.usdCents,
  fxToUsd: c.toUsd,
  attempt,
  ...(provider === 'paystack'
    ? { amount: c.kobo, currency: 'NGN', fxRate: c.usdNgnRate }
    : { amount: c.usdCents, currency: 'USD' }),
});

const hasOpenPayment = (st, now) =>
  Payment.exists({ feeStatement: st._id, status: { $in: OPEN }, expiresAt: { $gt: now } });

/** Take the charge lock for a statement, or return null if someone else holds it. */
const lockForCharge = (id, now) =>
  FeeStatement.findOneAndUpdate(
    {
      _id: id,
      status: 'due',
      $or: [{ chargeLockUntil: null }, { chargeLockUntil: { $lt: now } }],
    },
    { chargeLockUntil: new Date(now.getTime() + CHARGE_LOCK_MS) },
    { new: true },
  );
const unlock = (id) => FeeStatement.updateOne({ _id: id }, { $unset: { chargeLockUntil: 1 } });

/**
 * Try the user's saved card for a due statement.
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
export async function chargeStatementSaved(statementId, { now = new Date(), retry = false } = {}) {
  const st = await lockForCharge(statementId, now);
  if (!st) return { ok: false, reason: 'busy' };
  try {
    if (await hasOpenPayment(st, now)) return { ok: false, reason: 'busy' };
    const settings = await getSettings();
    let c;
    try {
      c = chargeOf(st, settings);
    } catch (err) {
      await FeeStatement.updateOne({ _id: st._id }, { collectionNote: err.code });
      logger.error({ statementId: String(st._id), currency: st.currency }, 'No rate for fee');
      return { ok: false, reason: err.code };
    }
    if (c.usdCents < 1) return { ok: false, reason: 'too_small' };
    await FeeStatement.updateOne(
      { _id: st._id },
      { lastAttemptAt: now, ...(retry ? { $inc: { retriesDone: 1 } } : {}) },
    );
    const out = await chargeSaved(st.user, {
      now,
      build: async () => paymentFields(st, c, 'paystack', st.retriesDone + 1),
    });
    await FeeStatement.updateOne(
      { _id: st._id },
      { collectionNote: out.ok ? undefined : out.reason },
    );
    return { ok: out.ok, reason: out.reason };
  } finally {
    await unlock(st._id);
  }
}

/** A hosted crypto invoice for customers who pay in crypto, which cannot be charged by itself. */
async function sendFeeInvoice(st, now, settings) {
  const c = chargeOf(st, settings);
  if (c.usdCents < 1) return null;
  const payment = await Payment.create({
    user: st.user,
    provider: 'nowpayments',
    reference: newReference(),
    expiresAt: new Date((st.dueAt ?? now).getTime() + settings.graceDays * DAY),
    ...paymentFields(st, c, 'nowpayments'),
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
    await FeeStatement.updateOne({ _id: st._id }, { invoiceSentAt: now });
    return out.checkoutUrl;
  } catch (err) {
    payment.status = 'failed';
    payment.failureReason = err.code ?? 'provider_error';
    await payment.save();
    logger.error({ err: err.message }, 'Could not create fee invoice');
    return null;
  }
}

/**
 * A statement was issued: tell the customer and try to collect. Claimed with an atomic update
 * so it happens once however many workers see the statement.
 */
async function startCollection(id, now) {
  const st = await FeeStatement.findOneAndUpdate(
    { _id: id, status: 'due', collectionStartedAt: null },
    { collectionStartedAt: now },
    { new: true },
  );
  if (!st) return;
  const settings = await getSettings();
  const sub = await Subscription.findById(st.subscription);
  const link = `${env.clientUrl}/app/billing/fees/${st._id}`;
  const what = `${st.periodKey.replace('-final', '')}${st.final ? ' (final)' : ''}`;

  const card = await chargeStatementSaved(st._id, { now });
  if (card.ok) return; // the payment's own notification says it was paid

  let invoice = null;
  if (card.reason === 'no_card' && sub?.billing?.provider === 'nowpayments')
    invoice = await sendFeeInvoice(st, now, settings).catch(() => null);

  await notify(st.user, {
    type: 'fee.issued',
    title: `Your performance fee for ${what} is ready`,
    body:
      `The fee is ${(st.amountDue() / 100).toFixed(2)} ${st.currency}, due ${st.dueAt.toDateString()}.` +
      (card.reason && card.reason !== 'no_card' && card.reason !== 'busy'
        ? ' We could not charge your saved card.'
        : '') +
      `\n${invoice ?? link}`,
    data: { statementId: String(st._id), link: invoice ?? link },
    email: true,
  });
}

/** Start a checkout for a statement (card page or crypto address). Re-uses an open checkout. */
export async function startFeeCheckout(user, { statementId, provider, payCurrency }, req) {
  const st = await FeeStatement.findOne({ _id: statementId, user: user._id });
  if (!st) throw new AppError(404, 'not_found', 'Statement not found.');
  if (st.status !== 'due')
    throw new AppError(409, 'not_payable', 'This fee does not need a payment.');
  assertPayCurrency(provider, payCurrency);

  const now = new Date();
  if (st.chargeLockUntil && st.chargeLockUntil > now)
    throw new AppError(
      409,
      'collection_in_progress',
      'A payment is being processed. Try again in a minute.',
    );
  const existing = await Payment.findOne({
    feeStatement: st._id,
    provider,
    status: { $in: OPEN },
    expiresAt: { $gt: now },
    ...(provider === 'nowpayments' ? { 'crypto.payCurrency': payCurrency } : {}),
  });
  if (existing?.checkoutUrl || existing?.crypto?.payAddress) return existing;

  const settings = await getSettings();
  const c = chargeOf(st, settings);
  if (c.usdCents < 1) throw new AppError(409, 'too_small', 'This fee is too small to charge.');
  const payment = await Payment.create({
    user: user._id,
    provider,
    reference: newReference(),
    expiresAt: new Date(now.getTime() + settings.paymentWindowMinutes * 60_000),
    ...paymentFields(st, c, provider),
  });
  return openCheckout(payment, user, { payCurrency }, settings, req);
}

/** The customer asks to pay a statement with their saved card now. */
export async function payStatementSaved(user, statementId) {
  const st = await FeeStatement.findOne({ _id: statementId, user: user._id });
  if (!st) throw new AppError(404, 'not_found', 'Statement not found.');
  if (st.status !== 'due')
    throw new AppError(409, 'not_payable', 'This fee does not need a payment.');
  const out = await chargeStatementSaved(st._id);
  if (out.reason === 'no_card' || out.reason === 'card_failing')
    throw new AppError(409, 'no_saved_card', 'Pay once with a card or crypto first.');
  if (out.reason === 'busy')
    throw new AppError(
      409,
      'collection_in_progress',
      'A payment is being processed. Try again in a minute.',
    );
  if (out.reason === 'no_rate') throw new AppError(409, 'no_rate', userMessage('provider_error'));
  if (!out.ok) throw new AppError(402, 'card_declined', userMessage('card_declined'));
  return FeeStatement.findById(st._id);
}

/** Called by billing once a fee payment has succeeded. Runs once per payment. */
export async function fulfilFeePayment(payment) {
  const now = new Date();
  const st = await FeeStatement.findOneAndUpdate(
    { _id: payment.feeStatement, status: 'due' },
    { status: 'paid', paidAt: now, paidPayment: payment._id, collectionNote: undefined },
    { new: true },
  );
  if (!st) {
    // Paid twice, or the fee was waived while a payment was in flight. A person must refund it.
    await audit(null, { action: 'payment.orphaned', target: { kind: 'payment', id: payment._id } });
    logger.error({ paymentId: String(payment._id) }, 'Fee payment for a statement that is not due');
    await notify(payment.user, {
      type: 'payment.orphaned',
      title: 'We received a payment we did not need',
      body: 'That fee was already settled. Contact support and we will refund it.',
      email: true,
    });
    return;
  }
  await audit(null, {
    action: 'fee_statement.paid',
    target: { kind: 'fee_statement', id: st._id },
    after: { paymentId: String(payment._id), amount: payment.amount, currency: payment.currency },
  });
  await notify(payment.user, {
    type: 'fee.paid',
    title: 'Performance fee paid',
    body: `Thank you. Your fee for ${st.periodKey.replace('-final', '')} is settled.`,
    data: { statementId: String(st._id) },
    email: true,
  });
  await releaseFeePause(st.subscription);
}

/** Restart copying that was paused for an unpaid fee, once no overdue fee remains. */
export async function releaseFeePause(subscriptionId) {
  const sub = await Subscription.findById(subscriptionId);
  if (!sub || sub.status !== 'paused' || sub.pauseReason !== 'unpaid_fee') return false;
  if (sub.billing?.pausedFor !== 'fee') return false;
  if (await FeeStatement.exists({ subscription: sub._id, status: 'due', pausedAt: { $ne: null } }))
    return false;
  try {
    await Subscription.updateOne({ _id: sub._id }, { $unset: { 'billing.pausedAt': 1 } });
    await activateSubscription(sub._id, {});
    return true;
  } catch (err) {
    // Say the broker is unreachable: the sweep tries again.
    logger.warn({ err: err.message, subscriptionId: String(sub._id) }, 'Could not restart copying');
    return false;
  }
}

// ---------- the sweep ----------

/**
 * Fee sweep: close ended periods, collect, retry, remind, pause and release. Like the billing
 * sweep, every step re-reads state, so running it twice is harmless.
 * @param {Date} [now] injectable for tests
 */
export async function runFeeSweep(now = new Date()) {
  const summary = { closed: 0, retried: 0, reminded: 0, paused: 0, released: 0 };
  summary.closed = await closeDuePeriods(now);
  const settings = await getSettings();

  const due = await FeeStatement.find({ status: 'due' }).select('_id');
  for (const { _id } of due) {
    try {
      await sweepStatement(_id, now, settings, summary);
    } catch (err) {
      logger.error({ err: err.message, statementId: String(_id) }, 'Fee sweep failed for one');
    }
  }

  const stuck = await Subscription.find({
    status: 'paused',
    pauseReason: 'unpaid_fee',
    'billing.pausedFor': 'fee',
  }).select('_id');
  for (const { _id } of stuck) if (await releaseFeePause(_id)) summary.released++;
  return summary;
}

async function sweepStatement(id, now, settings, summary) {
  let st = await FeeStatement.findById(id);
  if (!st || st.status !== 'due') return;

  if (!st.collectionStartedAt) {
    await startCollection(st._id, now);
    return;
  }

  // Retry the saved card on the configured days after issue.
  const dayN = settings.retryDays[st.retriesDone];
  if (dayN !== undefined && now >= new Date(st.collectionStartedAt.getTime() + dayN * DAY)) {
    const out = await chargeStatementSaved(st._id, { now, retry: true });
    if (out.reason !== 'busy' && out.reason !== 'no_card') summary.retried++;
    st = await FeeStatement.findById(id);
    if (st.status !== 'due') return;
  }

  if (!st.reminderSentAt && now >= st.dueAt) {
    await FeeStatement.updateOne({ _id: st._id }, { reminderSentAt: now });
    summary.reminded++;
    await notify(st.user, {
      type: 'fee.overdue',
      title: 'Your performance fee is due',
      body: `Pay within ${settings.graceDays} day${settings.graceDays === 1 ? '' : 's'} to keep copying.\n${env.clientUrl}/app/billing/fees/${st._id}`,
      data: { statementId: String(st._id) },
      email: true,
    });
  }

  // Past the grace period: stop copying for this subscription until it is paid.
  if (!st.pausedAt && now >= new Date(st.dueAt.getTime() + settings.graceDays * DAY)) {
    const sub = await Subscription.findById(st.subscription);
    await FeeStatement.updateOne({ _id: st._id }, { pausedAt: now });
    if (sub && ['active', 'past_due'].includes(sub.status)) {
      await pauseSubscription(sub._id, 'unpaid_fee');
      await Subscription.updateOne(
        { _id: sub._id },
        { 'billing.pausedFor': 'fee', 'billing.pausedAt': now },
      );
      summary.paused++;
      await notify(st.user, {
        type: 'fee.paused',
        title: 'Copying is paused until your fee is paid',
        body: 'Your performance fee is overdue. Pay it and copying restarts automatically.',
        data: { statementId: String(st._id), subscriptionId: String(sub._id) },
        email: true,
      });
    }
  }
}

// ---------- admin ----------

async function adminChange(admin, id, { reason, to }, req) {
  const st = await FeeStatement.findById(id);
  if (!st) throw new AppError(404, 'not_found', 'Statement not found.');
  if (st.status !== 'due')
    throw new AppError(
      409,
      'not_changeable',
      'Only a statement that is due can be waived or adjusted.',
    );
  const now = new Date();
  if ((await hasOpenPayment(st, now)) || (st.chargeLockUntil && st.chargeLockUntil > now))
    throw new AppError(
      409,
      'payment_in_progress',
      'A payment for this statement is in progress. Wait for it to finish or expire.',
    );
  const before = { status: st.status, amountDue: st.amountDue() };
  const waive = to === 0;
  const updated = await FeeStatement.findOneAndUpdate(
    { _id: st._id, status: 'due' },
    waive
      ? { status: 'waived', waiver: { by: admin._id, at: now, reason } }
      : { adjustment: { by: admin._id, at: now, reason, from: st.fee, to } },
    { new: true },
  );
  if (!updated)
    throw new AppError(409, 'not_changeable', 'This statement just changed. Reload it.');
  await audit(req, {
    actor: admin._id,
    action: waive ? 'fee_statement.waived' : 'fee_statement.adjusted',
    target: { kind: 'fee_statement', id: st._id },
    before,
    after: { status: updated.status, amountDue: updated.amountDue() },
    meta: { reason },
  });
  await notify(st.user, {
    type: waive ? 'fee.waived' : 'fee.adjusted',
    title: waive ? 'Your performance fee was waived' : 'Your performance fee was adjusted',
    body: waive
      ? 'Nothing is owed for this statement.'
      : `The amount due is now ${(updated.amountDue() / 100).toFixed(2)} ${st.currency}.`,
    data: { statementId: String(st._id) },
    email: true,
  });
  if (waive) await releaseFeePause(st.subscription);
  return updated;
}

/** Waive a statement entirely. The high-water mark stays where the statement set it. */
export const waiveStatement = (admin, id, reason, req) =>
  adminChange(admin, id, { reason, to: 0 }, req);

/** Change the amount due (in the statement's currency, minor units). 0 is the same as waiving. */
export const adjustStatement = (admin, id, amount, reason, req) =>
  adminChange(admin, id, { reason, to: amount }, req);

export async function adminListStatements({ status, subscription, limit = 100 } = {}) {
  const q = {};
  if (status) q.status = status;
  if (subscription) q.subscription = subscription;
  const [rows, settings] = await Promise.all([
    FeeStatement.find(q)
      .sort({ createdAt: -1 })
      .limit(Math.min(limit, 200))
      .select('-lines -tradeIds'),
    getSettings(),
  ]);
  return rows.map((s) => ({
    ...publicStatement(s, { charge: chargePreview(s, settings) }),
    user: String(s.user),
    collectionNote: s.collectionNote,
    retriesDone: s.retriesDone,
  }));
}

export async function adminGetStatement(id) {
  const s = await FeeStatement.findById(id);
  if (!s) throw new AppError(404, 'not_found', 'Statement not found.');
  return {
    ...publicStatement(s, { lines: true, charge: chargePreview(s, await getSettings()) }),
    user: String(s.user),
    collectionNote: s.collectionNote,
    adjustment: s.adjustment,
    waiver: s.waiver,
  };
}

/** True when this user has a fee that is past its grace period (blocks new subscriptions). */
export async function hasOverdueFee(userId, now = new Date()) {
  const { graceDays } = await getSettings();
  return Boolean(
    await FeeStatement.exists({
      user: userId,
      status: 'due',
      dueAt: { $lt: new Date(now.getTime() - graceDays * DAY) },
    }),
  );
}
