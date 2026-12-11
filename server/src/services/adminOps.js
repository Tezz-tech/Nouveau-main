import { convertMinor } from '@nouveau/shared/experience';
import { AppError } from '../lib/errors.js';
import { User } from '../models/User.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { Subscription } from '../models/Subscription.js';
import { Strategy } from '../models/Strategy.js';
import { FeeStatement } from '../models/FeeStatement.js';
import { Payment } from '../models/Payment.js';
import { AuditLog } from '../models/AuditLog.js';
import { Setting } from '../models/Setting.js';
import { Bot } from '../models/Bot.js';
import { MasterAccount } from '../models/MasterAccount.js';
import { getMetaApi } from '../integrations/metaapi/index.js';
import { audit } from './audit.js';
import { getSettings } from './settings.js';
import { revokeAllSessions, signImpersonationToken } from './tokens.js';
import { metaApiStats } from './sync.js';

const DAY = 86_400_000;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- KPIs ----------

/**
 * The overview numbers. Money is converted to US dollars with the admin-set rates; anything in a
 * currency with no rate is left out and listed in `unconverted`, never guessed.
 */
export async function overview(now = new Date()) {
  const settings = await getSettings();
  const rates = { fxToUsd: settings.fxToUsd, usdNgnRate: settings.usdNgnRate };
  const missing = new Set();
  const usd = (minor, cur) => {
    const v = convertMinor(minor, cur, 'USD', rates);
    if (v === null) missing.add(cur);
    return v ?? 0;
  };
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const d30 = new Date(now.getTime() - 30 * DAY);

  const [active, strategies, accounts, fees, users, ended, churnBase, metaApi] = await Promise.all([
    Subscription.find({ status: { $in: ['active', 'past_due'] } }).select('strategy plan'),
    Strategy.find().select('plans'),
    TradingAccount.find({ deletedAt: { $exists: false }, connectionState: 'connected' }).select(
      'equity currency',
    ),
    FeeStatement.find({ createdAt: { $gte: monthStart }, status: { $ne: 'no_fee' } }).select(
      'fee adjustment status currency',
    ),
    User.aggregate([
      { $match: { status: 'active', role: 'user' } },
      {
        $group: {
          _id: { type: '$userType', mode: '$experienceMode' },
          users: { $sum: 1 },
          active30: { $sum: { $cond: [{ $gte: ['$lastLoginAt', d30] }, 1, 0] } },
        },
      },
    ]),
    Subscription.countDocuments({
      status: { $in: ['cancelled', 'expired'] },
      updatedAt: { $gte: d30 },
    }),
    Subscription.countDocuments({ startedAt: { $lt: d30 } }),
    metaApiStats().catch(() => null),
  ]);

  const price = new Map(strategies.map((s) => [String(s._id), s.plans]));
  const mrrCents = active.reduce((sum, s) => {
    const plan = price.get(String(s.strategy))?.find((p) => p.interval === s.plan);
    if (!plan) return sum;
    return sum + (s.plan === 'quarterly' ? plan.priceUsdCents / 3 : plan.priceUsdCents);
  }, 0);

  const owed = (f) => (f.status === 'waived' ? 0 : (f.adjustment?.to ?? f.fee));
  const issued = fees.reduce((a, f) => a + usd(f.fee, f.currency), 0);
  const collected = fees
    .filter((f) => f.status === 'paid')
    .reduce((a, f) => a + usd(owed(f), f.currency), 0);

  // Paying customers by the mode they signed up in, for the trader versus non-trader comparison.
  const payers = await Subscription.aggregate([
    { $match: { startedAt: { $exists: true } } },
    { $group: { _id: '$user' } },
    { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'u' } },
    { $unwind: '$u' },
    { $group: { _id: '$u.userType', payers: { $sum: 1 } } },
  ]);
  const payersBy = Object.fromEntries(payers.map((p) => [p._id, p.payers]));
  const split = {};
  for (const row of users) {
    const t = row._id.type;
    split[t] ??= { users: 0, active30: 0, payers: payersBy[t] ?? 0 };
    split[t].users += row.users;
    split[t].active30 += row.active30;
  }
  for (const v of Object.values(split)) {
    v.conversionPct = v.users ? Math.round((v.payers / v.users) * 1000) / 10 : null;
    v.retentionPct = v.users ? Math.round((v.active30 / v.users) * 1000) / 10 : null;
  }

  return {
    mrrUsdCents: Math.round(mrrCents),
    activeSubscriptions: active.length,
    aumUsdCents: accounts.reduce((a, x) => a + usd(x.equity, x.currency), 0),
    connectedAccounts: accounts.length,
    feesIssuedUsdCents: issued,
    feesCollectedUsdCents: collected,
    churn30dPct: churnBase ? Math.round((ended / churnBase) * 1000) / 10 : null,
    metaApi,
    userSplit: split,
    unconverted: [...missing],
    asOf: now,
  };
}

// ---------- users ----------

export async function listUsers(q) {
  const filter = {};
  if (q.q) {
    const re = new RegExp(escape(q.q), 'i');
    filter.$or = [{ email: re }, { name: re }];
  }
  if (q.mode) filter.experienceMode = q.mode;
  if (q.status) filter.status = q.status;
  if (q.kyc) filter.kycStatus = q.kyc;
  const [rows, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .select(
        'name email country role userType experienceMode status kycStatus emailVerified isSample createdAt lastLoginAt',
      ),
    User.countDocuments(filter),
  ]);
  return { total, page: q.page, users: rows.map(publicUserRow) };
}

const publicUserRow = (u) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  country: u.country,
  role: u.role,
  userType: u.userType,
  experienceMode: u.experienceMode,
  status: u.status,
  kycStatus: u.kycStatus,
  emailVerified: u.emailVerified,
  isSample: Boolean(u.isSample),
  createdAt: u.createdAt,
  lastLoginAt: u.lastLoginAt,
});

export async function userDetail(id) {
  const user = await User.findById(id);
  if (!user) throw new AppError(404, 'not_found', 'User not found.');
  const [accounts, subs, payments, fees] = await Promise.all([
    TradingAccount.find({ user: id }).select(
      'platform server login connectionState balance equity currency deletedAt',
    ),
    Subscription.find({ user: id }).populate('strategy', 'name').sort({ createdAt: -1 }),
    Payment.find({ user: id })
      .sort({ createdAt: -1 })
      .limit(20)
      .select('provider purpose kind amount currency status createdAt'),
    FeeStatement.find({ user: id })
      .sort({ periodEnd: -1 })
      .limit(12)
      .select('periodKey fee currency status dueAt'),
  ]);
  return {
    user: {
      ...publicUserRow(user),
      phone: user.phone,
      referralCode: user.referralCode,
      twoFactorEnabled: user.twoFactor?.enabled,
    },
    accounts: accounts.map((a) => ({
      id: String(a._id),
      platform: a.platform,
      server: a.server,
      login: a.login,
      state: a.connectionState,
      balance: a.balance,
      equity: a.equity,
      currency: a.currency,
      removed: Boolean(a.deletedAt),
    })),
    subscriptions: subs.map((s) => ({
      id: String(s._id),
      strategy: s.strategy?.name,
      plan: s.plan,
      status: s.status,
      pauseReason: s.pauseReason,
      currentPeriodEnd: s.currentPeriodEnd,
      highWaterMark: s.highWaterMark,
    })),
    payments: payments.map((p) => ({
      id: String(p._id),
      provider: p.provider,
      purpose: p.purpose,
      amount: p.amount,
      currency: p.currency,
      status: p.status,
      createdAt: p.createdAt,
    })),
    fees: fees.map((f) => ({
      id: String(f._id),
      period: f.periodKey,
      fee: f.fee,
      currency: f.currency,
      status: f.status,
      dueAt: f.dueAt,
    })),
  };
}

/** Suspend or restore a user. Suspending signs them out everywhere at once. */
export async function setSuspended(actor, id, { suspend, reason }, req) {
  const user = await User.findById(id);
  if (!user) throw new AppError(404, 'not_found', 'User not found.');
  if (user.role !== 'user')
    throw new AppError(403, 'forbidden', 'Staff accounts are managed by a super admin separately.');
  if (String(user._id) === String(actor))
    throw new AppError(403, 'forbidden', 'You cannot suspend yourself.');
  if (user.status === 'deleted') throw new AppError(409, 'deleted', 'This account is closed.');
  const before = user.status;
  user.status = suspend ? 'suspended' : 'active';
  await user.save();
  if (suspend) await revokeAllSessions(user._id);
  await audit(req, {
    actor,
    action: suspend ? 'user.suspended' : 'user.restored',
    target: { kind: 'user', id: user._id },
    before: { status: before },
    after: { status: user.status },
    meta: { reason },
  });
  return user;
}

/** A 15-minute, read-only view of what the user sees. Admins and staff cannot be impersonated. */
export async function impersonate(actor, sid, id, req) {
  const user = await User.findById(id);
  if (!user) throw new AppError(404, 'not_found', 'User not found.');
  if (user.role !== 'user' || user.status !== 'active')
    throw new AppError(403, 'forbidden', 'Only active customer accounts can be viewed this way.');
  await audit(req, {
    actor,
    action: 'admin.impersonation_started',
    target: { kind: 'user', id: user._id },
  });
  return signImpersonationToken(user, { adminId: actor, sid });
}

// ---------- lists for the admin screens ----------

export async function listAccounts({ state, limit = 100 } = {}) {
  const rows = await TradingAccount.find({
    deletedAt: { $exists: false },
    ...(state ? { connectionState: state } : {}),
  })
    .sort({ createdAt: -1 })
    .limit(Math.min(limit, 200))
    .populate('user', 'email');
  return rows.map((a) => ({
    id: String(a._id),
    user: a.user?.email,
    userId: String(a.user?._id),
    platform: a.platform,
    server: a.server,
    login: a.login,
    state: a.connectionState,
    balance: a.balance,
    equity: a.equity,
    currency: a.currency,
    deployed: a.deployed,
    lastSyncAt: a.lastSyncAt,
    error: a.lastError?.code,
  }));
}

export async function listSubscriptions({ status, limit = 100 } = {}) {
  const rows = await Subscription.find(status ? { status } : {})
    .sort({ createdAt: -1 })
    .limit(Math.min(limit, 200))
    .populate('user', 'email')
    .populate('strategy', 'name');
  return rows.map((s) => ({
    id: String(s._id),
    user: s.user?.email,
    userId: String(s.user?._id),
    strategy: s.strategy?.name,
    plan: s.plan,
    status: s.status,
    pauseReason: s.pauseReason,
    currentPeriodEnd: s.currentPeriodEnd,
    highWaterMark: s.highWaterMark,
    createdAt: s.createdAt,
  }));
}

// ---------- audit log ----------

export async function queryAudit(q) {
  const f = {};
  if (q.actor) f.actor = q.actor;
  if (q.action) f.action = new RegExp(`^${escape(q.action)}`);
  if (q.targetKind) f['target.kind'] = q.targetKind;
  if (q.targetId) f['target.id'] = q.targetId;
  const at = {};
  if (q.from) at.$gte = q.from;
  if (q.to) at.$lte = q.to;
  if (q.before) at.$lt = q.before;
  if (Object.keys(at).length) f.at = at;
  const rows = await AuditLog.find(f)
    .sort({ at: -1 })
    .limit(q.limit + 1)
    .populate('actor', 'email');
  const page = rows.slice(0, q.limit);
  return {
    entries: page.map((e) => ({
      id: String(e._id),
      at: e.createdAt,
      actor: e.actor?.email ?? null,
      action: e.action,
      target: e.target,
      diff: e.diff,
      meta: e.meta,
      ip: e.ip,
    })),
    next: rows.length > q.limit ? page.at(-1).at : null,
  };
}

// ---------- broadcast and content ----------

/** Send an in-app notice (and optionally email) to a group. Audited. */
export async function broadcast(actor, { title, body, audience, email }, req) {
  const { notify } = await import('./notify.js');
  const filter = { status: 'active', role: 'user' };
  if (audience !== 'all') filter.experienceMode = audience;
  const ids = (await User.find(filter).select('_id')).map((u) => u._id);
  for (const id of ids) await notify(id, { type: 'announcement', title, body, email });
  await audit(req, {
    actor,
    action: 'admin.broadcast',
    meta: { title, audience, email, recipients: ids.length },
  });
  return { recipients: ids.length };
}

export async function setContent(actor, doc, { markdown, reason }, req) {
  const before = await Setting.findOne({ key: `legal.${doc}` });
  await Setting.updateOne(
    { key: `legal.${doc}` },
    { value: { markdown, updatedAt: new Date() }, updatedBy: actor },
    { upsert: true },
  );
  await audit(req, {
    actor,
    action: 'content.updated',
    target: { kind: 'content', id: doc },
    meta: {
      reason,
      previousLength: before?.value?.markdown?.length ?? 0,
      newLength: markdown.length,
    },
  });
}

export async function getContent(doc) {
  const row = await Setting.findOne({ key: `legal.${doc}` });
  return row?.value ?? null;
}

export async function botsWithStrategies() {
  return Bot.find().populate('strategy', 'name masterAccount').sort({ createdAt: -1 });
}

/**
 * The master account behind a bot's strategy, read live from the broker connection: balance,
 * equity and what is floating. Null when there is no master, or the connection is down (the page
 * then says it could not be read, rather than showing a stale number).
 */
export async function masterSummary(bot) {
  const id = bot.strategy?.masterAccount;
  if (!id) return null;
  const master = await MasterAccount.findById(id);
  if (!master?.metaApiAccountId) return null;
  try {
    const info = await getMetaApi().getAccountInfo(master.metaApiAccountId);
    return {
      label: master.label,
      currency: info.currency,
      balance: info.balance,
      equity: info.equity,
      floating: Math.round((info.equity - info.balance) * 100) / 100,
      readAt: new Date(),
    };
  } catch {
    return { label: master.label, unavailable: true };
  }
}
