import { PLAN_DAYS as PERIOD_DAYS } from '@nouveau/shared/payments';
import { MAX_RISK_LEVEL } from '@nouveau/shared/experience';
import { currentVersions } from './disclosures.js';
import { AppError } from '../lib/errors.js';
import { getMetaApi } from '../integrations/metaapi/index.js';
import { userFacing } from '../integrations/metaapi/errors.js';
import { Subscription, LIVE_STATUSES } from '../models/Subscription.js';
import { Strategy } from '../models/Strategy.js';
import { User } from '../models/User.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { emitToUser } from '../realtime/index.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { ensureDeployed } from './deployment.js';
import { getSettings } from './settings.js';

const DAY = 86_400_000;

/** Allowed status changes. Anything else is a bug and is refused. */
const TRANSITIONS = {
  pending_payment: ['active', 'cancelled', 'expired'],
  active: ['paused', 'past_due', 'cancelled', 'expired'],
  past_due: ['active', 'paused', 'cancelled', 'expired'],
  paused: ['active', 'cancelled', 'expired'],
  cancelled: [],
  expired: [],
};

/** Pause reasons a user may undo themselves. The others are cleared by the system or an admin. */
const USER_RESUMABLE = ['user', 'risk_limit'];

/** One place for every status change: validates it, audits it, and pushes it to the user. */
async function transition(sub, to, { reason, actor, req, extra = {} } = {}) {
  if (!TRANSITIONS[sub.status].includes(to)) {
    throw new AppError(
      409,
      'invalid_transition',
      `A ${sub.status.replace('_', ' ')} subscription cannot become ${to.replace('_', ' ')}.`,
    );
  }
  const from = sub.status;
  sub.status = to;
  sub.pauseReason = to === 'paused' ? reason : undefined;
  if (to !== 'paused') sub.set('billing.pausedFor', undefined);
  for (const [path, value] of Object.entries(extra)) sub.set(path, value); // supports dotted paths
  await sub.save();
  await audit(req ?? null, {
    actor,
    action: `subscription.${to}`,
    target: { kind: 'subscription', id: sub._id },
    before: { status: from },
    after: { status: to },
    meta: reason ? { reason } : undefined,
  });
  emitToUser(sub.user, 'subscription:updated', publicSubscription(sub));
  return sub;
}

export function publicSubscription(s) {
  return {
    id: String(s._id),
    strategy: String(s.strategy?._id ?? s.strategy),
    tradingAccount: String(s.tradingAccount?._id ?? s.tradingAccount),
    plan: s.plan,
    status: s.status,
    pauseReason: s.pauseReason,
    pausedFor: s.billing?.pausedFor,
    risk: s.risk,
    currentPeriodStart: s.currentPeriodStart,
    currentPeriodEnd: s.currentPeriodEnd,
    autoRenew: s.autoRenew,
    startedAt: s.startedAt,
    cancelledAt: s.cancelledAt,
    createdAt: s.createdAt,
  };
}

/** Subscription risk settings in the form the MetaApi gateway wants. */
const gatewaySettings = (sub, strategy) => ({
  tradeSizing: strategy?.tradeSizing?.mode === 'fixedVolume' ? strategy.tradeSizing : undefined,
  multiplier: sub.risk.multiplier,
  maxDrawdownPct: sub.risk.maxDrawdownPct,
  maxRiskPerTradePct: sub.risk.maxRiskPerTradePct,
  symbolFilter: sub.risk.symbolFilter?.length ? sub.risk.symbolFilter : undefined,
  // Risk tracking restarts every time copying (re)starts, so a resumed subscription is not
  // immediately stopped out again by the same loss.
  startTime: new Date(),
});

function validateRisk(risk, strategy) {
  const { min, max } = strategy.recommendedMultiplier;
  if (risk.multiplier < min || risk.multiplier > max) {
    throw new AppError(
      422,
      'multiplier_out_of_range',
      `Choose a size between ${min} and ${max} for this strategy.`,
    );
  }
  const bad = (risk.symbolFilter ?? []).filter((s) => !strategy.markets.includes(s));
  if (bad.length)
    throw new AppError(
      422,
      'bad_symbol_filter',
      `This strategy does not trade: ${bad.join(', ')}.`,
    );
}

async function loadOwned(userId, id) {
  const sub = await Subscription.findOne({ _id: id, user: userId });
  if (!sub) throw new AppError(404, 'not_found', 'Subscription not found.');
  return sub;
}

/** Create a subscription awaiting payment. Nothing is copied until it is activated. */
export async function createSubscription(
  user,
  { strategyId, tradingAccountId, plan, risk = {} },
  req,
) {
  const [strategy, account] = await Promise.all([
    Strategy.findOne({ _id: strategyId, status: 'live', visibility: 'public' }),
    TradingAccount.findOne({
      _id: tradingAccountId,
      user: user._id,
      deletedAt: { $exists: false },
    }),
  ]);
  if (!strategy) throw new AppError(404, 'not_found', 'Strategy not found.');
  if (!account) throw new AppError(404, 'not_found', 'Account not found.');
  if (account.connectionState !== 'connected')
    throw new AppError(409, 'account_not_connected', 'Connect your broker account first.');
  if (account.accountType === 'netting')
    throw new AppError(409, 'netting_account', userFacing('netting_account').message);
  if (!strategy.plans.some((p) => p.interval === plan))
    throw new AppError(422, 'bad_plan', 'That plan is not available for this strategy.');
  if (account.currency === 'USD' && account.balance < strategy.minAccountBalanceUsdCents) {
    throw new AppError(
      422,
      'balance_too_low',
      `This strategy needs at least $${strategy.minAccountBalanceUsdCents / 100} in your broker account.`,
    );
  }
  if (strategy.maxSubscribers && strategy.copiers >= strategy.maxSubscribers) {
    throw new AppError(
      409,
      'strategy_full',
      'This strategy is not accepting new subscribers right now.',
    );
  }

  const { acceptances, kycStatus, onboarding } = await User.findById(user._id).select(
    'acceptances kycStatus onboarding.riskResult',
  );
  if ((await getSettings()).kycRequired && kycStatus !== 'verified')
    throw new AppError(
      409,
      'kyc_required',
      'We need to verify your identity before you can subscribe. You can do it from your profile.',
    );
  // A customer who said they are not comfortable with big swings is not sold a bold strategy
  // when the operator has chosen to hide those.
  if (
    (await getSettings()).riskToleranceMode === 'hide' &&
    onboarding?.riskResult &&
    strategy.riskLevel > (MAX_RISK_LEVEL[onboarding.riskResult] ?? 5)
  )
    throw new AppError(
      409,
      'strategy_too_risky',
      'This strategy is riskier than you said you are comfortable with. Retake the risk questions if that has changed.',
    );
  const accepted = acceptances?.find((a) => a.doc === 'risk');
  if (accepted?.version !== (await currentVersions()).risk)
    throw new AppError(
      409,
      'disclosure_required',
      'Please read and accept the current risk disclosure before you subscribe.',
    );
  // Loaded here because the fee service itself imports this file.
  if (await (await import('./fees.js')).hasOverdueFee(user._id))
    throw new AppError(
      409,
      'fees_unpaid',
      'You have an overdue performance fee. Pay it from your billing page before starting another strategy.',
    );

  const merged = { multiplier: strategy.recommendedMultiplier.default, ...risk };
  validateRisk(merged, strategy);

  let sub;
  try {
    sub = await Subscription.create({
      user: user._id,
      strategy: strategy._id,
      tradingAccount: account._id,
      plan,
      risk: merged,
    });
  } catch (err) {
    if (err.code === 11000)
      throw new AppError(
        409,
        'already_subscribed',
        'You already follow this strategy on that account.',
      );
    throw err;
  }
  await audit(req, {
    actor: user._id,
    action: 'subscription.created',
    target: { kind: 'subscription', id: sub._id },
    after: { status: sub.status, plan },
  });
  return sub;
}

/**
 * Start (or restart) copying. Creates the CopyFactory subscription with the user's risk settings.
 * Called after payment succeeds (Phase 4), when a paused subscription is resumed, and by the dev
 * activation route in non-production environments.
 */
export async function activateSubscription(id, { actor, req } = {}) {
  const sub = await Subscription.findById(id);
  if (!sub) throw new AppError(404, 'not_found', 'Subscription not found.');
  const [strategy, account] = await Promise.all([
    Strategy.findById(sub.strategy),
    TradingAccount.findById(sub.tradingAccount),
  ]);
  if (!strategy?.copyFactoryStrategyId)
    throw new AppError(409, 'strategy_unavailable', 'This strategy is not ready yet.');
  if (!account || account.deletedAt)
    throw new AppError(409, 'account_gone', 'The broker account is no longer linked.');

  const fresh = sub.status === 'pending_payment';
  const now = new Date();
  if (fresh) sub.startedAt = now;
  try {
    await ensureDeployed(account);
    await getMetaApi().subscribe({
      subscriberAccountId: account.metaApiAccountId,
      strategyId: strategy.copyFactoryStrategyId,
      name: `nouveau-${account._id}`,
      settings: gatewaySettings(sub, strategy),
    });
  } catch (err) {
    throw new AppError(502, err.code ?? 'unknown', userFacing(err.code).message, {
      fix: userFacing(err.code).fix,
    });
  }

  await transition(sub, 'active', {
    actor,
    req,
    extra: {
      'copyFactory.synced': true,
      'copyFactory.syncedAt': now,
      ...(fresh
        ? {
            currentPeriodStart: now,
            currentPeriodEnd: new Date(now.getTime() + PERIOD_DAYS[sub.plan] * DAY),
          }
        : {}),
    },
  });
  await Promise.all([
    fresh ? Strategy.updateOne({ _id: strategy._id }, { $inc: { copiers: 1 } }) : null,
    TradingAccount.updateOne({ _id: account._id }, { lastActivityAt: now }),
  ]);
  await notify(sub.user, {
    type: 'subscription.activated',
    title: `${strategy.name} is now copying to your account`,
    body: 'Trades from this strategy will appear on your broker account. You can pause at any time.',
    data: { subscriptionId: String(sub._id) },
  });
  return sub;
}

/** Stop copying but keep the subscription. `reason` is one of PAUSE_REASONS. */
export async function pauseSubscription(id, reason, { actor, req } = {}) {
  const sub = await Subscription.findById(id);
  if (!sub) throw new AppError(404, 'not_found', 'Subscription not found.');
  const [strategy, account] = await Promise.all([
    Strategy.findById(sub.strategy),
    TradingAccount.findById(sub.tradingAccount),
  ]);
  await stopCopying(sub, strategy, account);
  await transition(sub, 'paused', { reason, actor, req, extra: { 'copyFactory.synced': false } });
  return sub;
}

export async function resumeSubscription(user, id, req) {
  const sub = await loadOwned(user._id, id);
  if (sub.status !== 'paused')
    throw new AppError(409, 'not_paused', 'This subscription is not paused.');
  if (sub.pauseReason === 'unpaid_fee' && sub.billing?.pausedFor === 'fee')
    throw new AppError(
      409,
      'fee_unpaid',
      'Copying restarts by itself as soon as your performance fee is paid.',
    );
  if (!USER_RESUMABLE.includes(sub.pauseReason)) {
    throw new AppError(
      409,
      'cannot_resume',
      'This subscription was paused by Nouveau and will restart on its own once the cause is cleared.',
    );
  }
  return activateSubscription(sub._id, { actor: user._id, req });
}

export async function cancelSubscription(id, { actor, reason, req } = {}) {
  const sub = await Subscription.findById(id);
  if (!sub) throw new AppError(404, 'not_found', 'Subscription not found.');
  if (!TRANSITIONS[sub.status].includes('cancelled')) return sub; // already finished
  const wasCopying = ['active', 'past_due', 'paused'].includes(sub.status) && sub.startedAt;
  if (wasCopying) {
    const [strategy, account] = await Promise.all([
      Strategy.findById(sub.strategy),
      TradingAccount.findById(sub.tradingAccount),
    ]);
    await stopCopying(sub, strategy, account);
    await Strategy.updateOne({ _id: strategy._id, copiers: { $gt: 0 } }, { $inc: { copiers: -1 } });
  }
  await transition(sub, 'cancelled', {
    actor,
    req,
    reason,
    extra: {
      cancelledAt: new Date(),
      endedAt: new Date(),
      autoRenew: false,
      'copyFactory.synced': false,
    },
  });
  return sub;
}

/** Remove the strategy from the account's CopyFactory subscriptions, per the strategy's policy. */
async function stopCopying(sub, strategy, account) {
  if (!sub.copyFactory?.synced || !account?.metaApiAccountId || !strategy?.copyFactoryStrategyId)
    return;
  try {
    await getMetaApi().unsubscribe({
      subscriberAccountId: account.metaApiAccountId,
      strategyId: strategy.copyFactoryStrategyId,
      closePositions: strategy.onPause === 'close_positions',
    });
  } catch (err) {
    // The account may already be gone remotely; the local state change must still go through.
    if (err.code !== 'not_found')
      throw new AppError(502, err.code ?? 'unknown', userFacing(err.code).message);
  }
}

export async function updateRisk(user, id, risk, req) {
  const sub = await loadOwned(user._id, id);
  if (!LIVE_STATUSES.includes(sub.status))
    throw new AppError(409, 'not_editable', 'This subscription has ended.');
  const strategy = await Strategy.findById(sub.strategy);
  const merged = { ...sub.risk.toObject(), ...risk };
  validateRisk(merged, strategy);
  const before = sub.risk.toObject();
  sub.risk = merged;
  await sub.save();
  if (sub.status === 'active') {
    const account = await TradingAccount.findById(sub.tradingAccount);
    await getMetaApi()
      .subscribe({
        subscriberAccountId: account.metaApiAccountId,
        strategyId: strategy.copyFactoryStrategyId,
        name: `nouveau-${account._id}`,
        settings: gatewaySettings(sub, strategy),
      })
      .catch((err) => {
        throw new AppError(502, err.code ?? 'unknown', userFacing(err.code).message);
      });
  }
  await audit(req, {
    actor: user._id,
    action: 'subscription.risk_updated',
    target: { kind: 'subscription', id: sub._id },
    before,
    after: merged,
  });
  emitToUser(sub.user, 'subscription:updated', publicSubscription(sub));
  return sub;
}

export const pauseOwned = async (user, id, req) => {
  const sub = await loadOwned(user._id, id);
  if (!['active', 'past_due'].includes(sub.status))
    throw new AppError(409, 'not_active', 'This subscription is not active.');
  return pauseSubscription(sub._id, 'user', { actor: user._id, req });
};
export const cancelOwned = async (user, id, req) =>
  cancelSubscription((await loadOwned(user._id, id))._id, { actor: user._id, req });

/** Stop copying for good because the paid period ended or payment never came. */
export async function expireSubscription(id, { reason, actor, req } = {}) {
  const sub = await Subscription.findById(id);
  if (!sub) throw new AppError(404, 'not_found', 'Subscription not found.');
  if (!TRANSITIONS[sub.status].includes('expired')) return sub;
  if (sub.startedAt) {
    const [strategy, account] = await Promise.all([
      Strategy.findById(sub.strategy),
      TradingAccount.findById(sub.tradingAccount),
    ]);
    await stopCopying(sub, strategy, account);
    await Strategy.updateOne({ _id: strategy._id, copiers: { $gt: 0 } }, { $inc: { copiers: -1 } });
  }
  await transition(sub, 'expired', {
    actor,
    req,
    reason,
    extra: { autoRenew: false, endedAt: new Date(), 'copyFactory.synced': false },
  });
  await notify(sub.user, {
    type: 'subscription.expired',
    title: 'Your subscription has ended',
    body: 'Copying has stopped. Subscribe again any time to restart it.',
    data: { subscriptionId: String(sub._id) },
    email: true,
  });
  return sub;
}

/** Turn renewal on or off. Off means copying simply ends when the paid period does. */
export async function setAutoRenew(user, id, enabled, req) {
  const sub = await loadOwned(user._id, id);
  if (!['active', 'past_due', 'paused', 'pending_payment'].includes(sub.status))
    throw new AppError(409, 'not_editable', 'This subscription has ended.');
  const before = sub.autoRenew;
  sub.autoRenew = enabled;
  await sub.save();
  await audit(req, {
    actor: user._id,
    action: 'subscription.auto_renew',
    target: { kind: 'subscription', id: sub._id },
    before: { autoRenew: before },
    after: { autoRenew: enabled },
  });
  emitToUser(sub.user, 'subscription:updated', publicSubscription(sub));
  return sub;
}

/** Payment is late: copying continues through the grace period, but the user is told. */
export async function markPastDue(id, { now = new Date() } = {}) {
  const sub = await Subscription.findById(id);
  if (!sub || sub.status !== 'active') return sub;
  await transition(sub, 'past_due', {
    extra: { 'billing.pastDueSince': now, 'billing.retriesDone': 0 },
  });
  return sub;
}

/**
 * A renewal payment arrived: move the period forward and, if the subscription was past due or
 * paused for non-payment, bring it back to active. The new period starts where the old one ended
 * (or now, if that is in the past), so paying early never loses days.
 */
export async function applyRenewal(id, { provider, actor, now = new Date() } = {}) {
  const sub = await Subscription.findById(id);
  if (!sub) throw new AppError(404, 'not_found', 'Subscription not found.');
  if (!['active', 'past_due', 'paused'].includes(sub.status)) return sub;
  if (sub.status === 'paused' && sub.pauseReason !== 'unpaid_fee') return sub;
  const stillOwesFee = sub.status === 'paused' && sub.billing?.pausedFor === 'fee';

  const start = sub.currentPeriodEnd && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
  const dates = {
    currentPeriodStart: start,
    currentPeriodEnd: new Date(start.getTime() + PERIOD_DAYS[sub.plan] * DAY),
  };
  const cleared = {
    'billing.provider': provider ?? sub.billing?.provider,
    'billing.pastDueSince': undefined,
    'billing.retriesDone': 0,
    'billing.invoiceSentAt': undefined,
    'billing.pausedAt': undefined,
  };
  if (sub.status === 'active') {
    for (const [k, v] of Object.entries({ ...dates, ...cleared })) sub.set(k, v);
    await sub.save();
    await audit(null, {
      actor,
      action: 'subscription.renewed',
      target: { kind: 'subscription', id: sub._id },
      after: { currentPeriodEnd: dates.currentPeriodEnd },
    });
    emitToUser(sub.user, 'subscription:updated', publicSubscription(sub));
  } else if (sub.status === 'past_due') {
    await transition(sub, 'active', { actor, extra: { ...dates, ...cleared } });
  } else if (stillOwesFee) {
    // The subscription is paid, but copying stays paused until the performance fee is too.
    for (const [k, v] of Object.entries({
      ...dates,
      ...cleared,
      'billing.pausedAt': sub.billing.pausedAt,
    }))
      sub.set(k, v);
    await sub.save();
    emitToUser(sub.user, 'subscription:updated', publicSubscription(sub));
  } else {
    // Paused for non-payment: set the new period, then restart copying.
    for (const [k, v] of Object.entries({ ...dates, ...cleared })) sub.set(k, v);
    await sub.save();
    await activateSubscription(sub._id, { actor });
  }
  return Subscription.findById(id);
}
