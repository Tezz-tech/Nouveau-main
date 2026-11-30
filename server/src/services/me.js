import { RISK_QUESTIONS, scoreRisk, convertMinor } from '@nouveau/shared/experience';
import { AppError } from '../lib/errors.js';
import argon2 from 'argon2';
import { hashPassword } from './auth.js';
import { User } from '../models/User.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { Subscription, LIVE_STATUSES } from '../models/Subscription.js';
import { Strategy } from '../models/Strategy.js';
import { CopiedTrade } from '../models/CopiedTrade.js';
import { EquitySnapshot } from '../models/EquitySnapshot.js';
import { FeeStatement } from '../models/FeeStatement.js';
import { audit } from './audit.js';
import { currentVersions } from './disclosures.js';
import { getSettings } from './settings.js';
import { revokeAllSessions } from './tokens.js';
import { disconnectAccount } from './accounts.js';
import { randomBytes } from 'node:crypto';

const DAY = 86_400_000;
const RANGE_DAYS = { '7d': 7, '30d': 30, '90d': 90 };

// ---------- profile and settings ----------

export const defaultCurrency = (user) =>
  user.prefs?.displayCurrency ?? (user.country === 'NG' ? 'NGN' : 'USD');

/** What the app needs to know about the signed-in user, never secrets. */
export async function publicMe(user) {
  const versions = await currentVersions();
  const accepted = (doc) => user.acceptances?.find((a) => a.doc === doc)?.version ?? null;
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    phone: user.phone,
    country: user.country,
    role: user.role,
    userType: user.userType,
    experienceMode: user.experienceMode,
    twoFactorEnabled: Boolean(user.twoFactor?.enabled),
    displayCurrency: defaultCurrency(user),
    emailNotifications: user.prefs?.emailNotifications !== false,
    onboarding: {
      step: user.onboarding?.step,
      goal: user.onboarding?.goal,
      amount: user.onboarding?.amount,
      amountCurrency: user.onboarding?.amountCurrency,
      experience: user.onboarding?.experience,
      markets: user.onboarding?.markets ?? [],
      style: user.onboarding?.style,
      riskScore: user.onboarding?.riskScore,
      riskResult: user.onboarding?.riskResult,
      tourSeen: Boolean(user.onboarding?.tourSeenAt),
      completed: Boolean(user.onboarding?.completedAt),
    },
    disclosures: {
      risk: { accepted: accepted('risk'), current: versions.risk },
    },
    referralCode: user.referralCode,
    createdAt: user.createdAt,
  };
}

export async function updateProfile(userId, patch, req) {
  const user = await User.findById(userId);
  const before = { experienceMode: user.experienceMode };
  if (patch.name !== undefined) user.name = patch.name;
  if (patch.phone !== undefined) user.phone = patch.phone ?? undefined;
  if (patch.experienceMode !== undefined) user.experienceMode = patch.experienceMode;
  if (patch.displayCurrency !== undefined) user.set('prefs.displayCurrency', patch.displayCurrency);
  if (patch.emailNotifications !== undefined)
    user.set('prefs.emailNotifications', patch.emailNotifications);
  await user.save();
  if (patch.experienceMode && patch.experienceMode !== before.experienceMode)
    await audit(req, {
      actor: userId,
      action: 'user.mode_changed',
      target: { kind: 'user', id: userId },
      before,
      after: { experienceMode: user.experienceMode },
    });
  return user;
}

// ---------- onboarding ----------

export async function patchOnboarding(userId, patch, req) {
  const user = await User.findById(userId);
  const o = user.onboarding ?? {};
  for (const k of ['step', 'goal', 'amount', 'amountCurrency', 'experience', 'markets', 'style']) {
    if (patch[k] !== undefined) user.set(`onboarding.${k}`, patch[k]);
  }
  if (patch.tourSeen) user.set('onboarding.tourSeenAt', new Date());
  if (patch.complete) {
    const risk = user.acceptances.find((a) => a.doc === 'risk');
    if (!user.onboarding?.riskResult || risk?.version !== (await currentVersions()).risk)
      throw new AppError(
        409,
        'onboarding_incomplete',
        'Finish the risk questions and accept the risk disclosure first.',
      );
    if (!o.completedAt) {
      user.set('onboarding.completedAt', new Date());
      await audit(req, {
        actor: userId,
        action: 'user.onboarding_completed',
        target: { kind: 'user', id: userId },
      });
    }
  }
  await user.save();
  return user;
}

/** Score the questionnaire and keep the answer's result (not the raw answers, which are not needed). */
export async function saveRiskProfile(userId, answers, req) {
  const { score, result } = scoreRisk(answers);
  const user = await User.findByIdAndUpdate(
    userId,
    {
      'onboarding.riskScore': score,
      'onboarding.riskResult': result,
      'onboarding.riskAt': new Date(),
    },
    { new: true },
  );
  await audit(req, {
    actor: userId,
    action: 'user.risk_profile',
    target: { kind: 'user', id: userId },
    after: { score, result },
  });
  return user;
}

/** Record acceptance of the current version of a document. An old version is refused. */
export async function acceptDisclosure(userId, { doc, version }, req) {
  if ((await currentVersions())[doc] !== version)
    throw new AppError(
      409,
      'disclosure_outdated',
      'This document has been updated. Reload the page to read the current version.',
    );
  const user = await User.findById(userId);
  user.acceptances = [
    ...user.acceptances.filter((a) => a.doc !== doc),
    { doc, version, at: new Date() },
  ];
  await user.save();
  await audit(req, {
    actor: userId,
    action: 'user.disclosure_accepted',
    target: { kind: 'user', id: userId },
    after: { doc, version },
  });
  return user;
}

export const riskQuestions = () => RISK_QUESTIONS;

// ---------- dashboard ----------

async function context(user, currency) {
  const settings = await getSettings();
  const cur = currency ?? defaultCurrency(user);
  const rates = { fxToUsd: settings.fxToUsd, usdNgnRate: settings.usdNgnRate };
  const missing = new Set();
  const conv = (minor, from) => {
    const v = convertMinor(minor, from, cur, rates);
    if (v === null) missing.add(from);
    return v ?? 0;
  };
  return { cur, conv, missing, settings };
}

const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/** Everything the home screens show, in one call. Money is in the display currency. */
export async function getSummary(user, { range = '30d', currency }) {
  const { cur, conv, missing } = await context(user, currency);
  const accounts = await TradingAccount.find({ user: user._id, deletedAt: { $exists: false } });
  const connected = accounts.filter((a) => a.connectionState === 'connected');
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rangeStart = range === 'all' ? null : new Date(now.getTime() - RANGE_DAYS[range] * DAY);

  const [subs, closedMonth, closedRange, open, lastTrade, due] = await Promise.all([
    Subscription.find({ user: user._id, status: { $in: [...LIVE_STATUSES] } }),
    CopiedTrade.find({ user: user._id, status: 'closed', closeTime: { $gte: monthStart } }).select(
      'net currency',
    ),
    CopiedTrade.find({
      user: user._id,
      status: 'closed',
      ...(rangeStart ? { closeTime: { $gte: rangeStart } } : {}),
    }).select('net currency'),
    CopiedTrade.find({ user: user._id, status: 'open' }).select('net currency'),
    CopiedTrade.findOne({ user: user._id }).sort({ updatedAt: -1 }).select('updatedAt'),
    FeeStatement.find({ user: user._id, status: 'due' }).select('dueAt periodKey'),
  ]);

  const net = (rows) => sum(rows.map((t) => conv(t.net, t.currency)));
  const balance = sum(accounts.map((a) => conv(a.balance, a.currency)));
  const equity = sum(accounts.map((a) => conv(a.equity, a.currency)));

  // One line for all accounts: each account's last known equity carried forward.
  const gran = range === '7d' ? 'hour' : 'day';
  const snaps = accounts.length
    ? await EquitySnapshot.find({
        tradingAccount: { $in: accounts.map((a) => a._id) },
        granularity: gran,
        ...(rangeStart ? { at: { $gte: rangeStart } } : {}),
      })
        .sort({ at: 1 })
        .lean()
    : [];
  const byTime = new Map();
  for (const s of snaps) {
    const k = s.at.getTime();
    if (!byTime.has(k)) byTime.set(k, []);
    byTime.get(k).push(s);
  }
  const last = new Map();
  const series = [];
  for (const [t, rows] of byTime) {
    for (const s of rows) last.set(String(s.tradingAccount), conv(s.equity, s.currency));
    series.push({ t: Math.floor(t / 1000), v: sum([...last.values()]) });
  }
  if (accounts.length) series.push({ t: Math.floor(now.getTime() / 1000), v: equity });

  const alerts = [];
  for (const a of accounts)
    if (a.connectionState !== 'connected' && a.connectionState !== 'provisioning')
      alerts.push({ type: 'account_disconnected', accountId: String(a._id), login: a.login });
  for (const s of subs) {
    if (s.status === 'past_due')
      alerts.push({ type: 'payment_overdue', subscriptionId: String(s._id) });
    if (s.status === 'paused' && s.pauseReason === 'unpaid_fee')
      alerts.push({
        type: s.billing?.pausedFor === 'fee' ? 'fee_paused' : 'payment_paused',
        subscriptionId: String(s._id),
      });
    if (s.status === 'paused' && s.pauseReason === 'risk_limit')
      alerts.push({ type: 'stop_out', subscriptionId: String(s._id) });
    if (s.status === 'pending_payment')
      alerts.push({ type: 'payment_needed', subscriptionId: String(s._id) });
  }
  for (const f of due) alerts.push({ type: 'fee_due', statementId: String(f._id), dueAt: f.dueAt });

  return {
    currency: cur,
    unconverted: [...missing],
    accounts: { total: accounts.length, connected: connected.length },
    balance,
    equity,
    monthPnl: net(closedMonth),
    rangePnl: net(closedRange),
    openPnl: net(open),
    openPositions: open.length,
    activeStrategies: subs.filter((s) => s.status === 'active').length,
    lastTradeAt: lastTrade?.updatedAt ?? null,
    series,
    alerts,
  };
}

/** Trades across all accounts, newest first, for the activity feed. */
export async function getActivity(user, { before, limit = 30, currency }) {
  const { cur, conv, missing } = await context(user, currency);
  const rows = await CopiedTrade.aggregate([
    { $match: { user: user._id } },
    { $addFields: { eventAt: { $ifNull: ['$closeTime', '$openTime'] } } },
    ...(before ? [{ $match: { eventAt: { $lt: before } } }] : []),
    { $sort: { eventAt: -1, _id: -1 } },
    { $limit: limit + 1 },
  ]);
  const page = rows.slice(0, limit);
  const strategies = new Map(
    (await Strategy.find({ _id: { $in: page.map((t) => t.strategy) } }).select('name slug')).map(
      (s) => [String(s._id), s],
    ),
  );
  const items = page.map((t) => ({
    id: String(t._id),
    strategy: { id: String(t.strategy), name: strategies.get(String(t.strategy))?.name },
    account: String(t.tradingAccount),
    symbol: t.symbol,
    side: t.side,
    volume: t.volume,
    openTime: t.openTime,
    closeTime: t.closeTime,
    openPrice: t.openPrice,
    closePrice: t.closePrice,
    status: t.status,
    net: t.net,
    currency: t.currency,
    netDisplay: conv(t.net, t.currency),
    eventAt: t.eventAt,
  }));

  let weekly;
  if (!before) {
    const since = new Date(Date.now() - 7 * DAY);
    const week = await CopiedTrade.find({
      user: user._id,
      status: 'closed',
      closeTime: { $gte: since },
    }).select('net currency');
    const nets = week.map((t) => conv(t.net, t.currency));
    weekly = {
      trades: week.length,
      wins: nets.filter((n) => n > 0).length,
      net: sum(nets),
      best: nets.length ? Math.max(...nets) : null,
    };
  }
  return {
    currency: cur,
    unconverted: [...missing],
    items,
    next: rows.length > limit ? page.at(-1).eventAt : null,
    weekly,
  };
}

/** Per-strategy results for Pro mode, from closed trades, in each account's own currency. */
export async function getAnalytics(user) {
  const subs = await Subscription.find({ user: user._id, startedAt: { $exists: true } }).sort({
    createdAt: -1,
  });
  const strategies = new Map(
    (await Strategy.find({ _id: { $in: subs.map((s) => s.strategy) } }).select('name slug')).map(
      (s) => [String(s._id), s],
    ),
  );
  const out = [];
  for (const sub of subs) {
    const trades = await CopiedTrade.find({
      subscription: sub._id,
      status: 'closed',
    })
      .sort({ closeTime: 1 })
      .select('net closeTime currency');
    const nets = trades.map((t) => t.net);
    const wins = nets.filter((n) => n > 0);
    const losses = nets.filter((n) => n < 0);
    const grossWin = sum(wins);
    const grossLoss = Math.abs(sum(losses));

    // Realised drawdown: the deepest fall from a peak of cumulative closed profit.
    let cum = 0;
    let peak = 0;
    let maxDd = 0;
    const daily = new Map();
    for (const t of trades) {
      cum += t.net;
      peak = Math.max(peak, cum);
      maxDd = Math.max(maxDd, peak - cum);
      const d = t.closeTime.toISOString().slice(0, 10);
      daily.set(d, (daily.get(d) ?? 0) + t.net);
    }
    const days = [...daily.values()];
    let sharpe = null;
    if (days.length >= 10) {
      const mean = sum(days) / days.length;
      const sd = Math.sqrt(sum(days.map((x) => (x - mean) ** 2)) / (days.length - 1));
      if (sd > 0) sharpe = Math.round((mean / sd) * Math.sqrt(252) * 100) / 100;
    }
    out.push({
      subscriptionId: String(sub._id),
      strategy: {
        id: String(sub.strategy),
        name: strategies.get(String(sub.strategy))?.name,
        slug: strategies.get(String(sub.strategy))?.slug,
      },
      status: sub.status,
      currency: trades[0]?.currency,
      trades: trades.length,
      winRatePct: trades.length ? Math.round((wins.length / trades.length) * 1000) / 10 : null,
      profitFactor: grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : null,
      net: sum(nets),
      avgTrade: trades.length ? Math.round(sum(nets) / trades.length) : null,
      best: nets.length ? Math.max(...nets) : null,
      worst: nets.length ? Math.min(...nets) : null,
      maxDrawdown: maxDd,
      sharpe,
      highWaterMark: sub.highWaterMark,
    });
  }
  return out;
}

// ---------- referrals ----------

export async function getReferrals(user) {
  const people = await User.find({ referredBy: user._id, status: { $ne: 'deleted' } })
    .sort({ createdAt: -1 })
    .limit(200)
    .select('name createdAt');
  const subbed = new Set(
    (
      await Subscription.find({
        user: { $in: people.map((p) => p._id) },
        startedAt: { $exists: true },
      }).select('user')
    ).map((s) => String(s.user)),
  );
  return {
    code: user.referralCode,
    referred: people.map((p) => ({
      // First name and an initial only: this is someone else's personal data.
      name: p.name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w, i) => (i ? `${w[0]}.` : w))
        .join(' '),
      joinedAt: p.createdAt,
      subscribed: subbed.has(String(p._id)),
    })),
  };
}

// ---------- delete account ----------

/**
 * Close an account. Refused while anything is still running or owed. Personal details are
 * removed; payments, statements and the audit log are kept because the law and our own records
 * need them, and they no longer point at a name.
 */
export async function deleteAccount(userId, { password }, req) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user || !(await argon2.verify(user.passwordHash, password).catch(() => false)))
    throw new AppError(401, 'invalid_credentials', 'That password is not right.');
  if (user.role !== 'user')
    throw new AppError(403, 'forbidden', 'Staff accounts are closed by a super admin.');

  const live = await Subscription.countDocuments({
    user: userId,
    status: { $in: ['active', 'past_due', 'paused'] },
  });
  if (live)
    throw new AppError(
      409,
      'subscriptions_active',
      'Cancel your subscriptions first. Then you can close your account.',
    );
  if (await FeeStatement.exists({ user: userId, status: 'due' }))
    throw new AppError(409, 'fees_due', 'Pay or settle your performance fees first.');

  const accounts = await TradingAccount.find({ user: userId, deletedAt: { $exists: false } });
  for (const a of accounts) await disconnectAccount({ _id: userId }, a._id, req);

  const tag = randomBytes(6).toString('hex');
  user.status = 'deleted';
  user.email = `deleted-${tag}@deleted.invalid`;
  user.name = 'Deleted user';
  user.phone = undefined;
  user.referralCode = undefined;
  user.twoFactor = { enabled: false };
  user.passwordHash = await hashPassword(randomBytes(24).toString('hex'));
  await user.save();
  await revokeAllSessions(userId);
  await audit(req, { actor: userId, action: 'user.deleted', target: { kind: 'user', id: userId } });
}
