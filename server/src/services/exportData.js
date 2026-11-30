import { toCsv } from '../lib/csv.js';
import { User } from '../models/User.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { Subscription } from '../models/Subscription.js';
import { Strategy } from '../models/Strategy.js';
import { CopiedTrade } from '../models/CopiedTrade.js';
import { FeeStatement } from '../models/FeeStatement.js';
import { Payment } from '../models/Payment.js';
import { Notification } from '../models/Notification.js';
import { Watchlist } from '../models/Prediction.js';
import { KycSubmission } from '../models/KycSubmission.js';
import { audit } from './audit.js';

/** Everything we hold about a person, minus secrets (passwords, tokens, card codes, documents). */
export async function exportData(userId, req) {
  const [user, accounts, subs, payments, fees, notifications, watch, kyc] = await Promise.all([
    User.findById(userId),
    TradingAccount.find({ user: userId }),
    Subscription.find({ user: userId }).populate('strategy', 'name slug'),
    Payment.find({ user: userId }).select('-events'),
    FeeStatement.find({ user: userId }).select('-tradeIds'),
    Notification.find({ user: userId }).sort({ createdAt: -1 }).limit(500),
    Watchlist.findOne({ user: userId }),
    KycSubmission.find({ user: userId }).select('idType status reason createdAt reviewedAt'),
  ]);
  await audit(req, {
    actor: userId,
    action: 'user.data_exported',
    target: { kind: 'user', id: userId },
  });
  return {
    exportedAt: new Date(),
    profile: {
      name: user.name,
      email: user.email,
      phone: user.phone,
      country: user.country,
      userType: user.userType,
      experienceMode: user.experienceMode,
      kycStatus: user.kycStatus,
      referralCode: user.referralCode,
      onboarding: user.onboarding,
      acceptances: user.acceptances,
      prefs: user.prefs,
      predictionsPlanExpiresAt: user.predictions?.planExpiresAt,
      createdAt: user.createdAt,
    },
    brokerAccounts: accounts.map((a) => ({
      platform: a.platform,
      server: a.server,
      login: a.login,
      brokerName: a.brokerName,
      currency: a.currency,
      linkedAt: a.createdAt,
      removedAt: a.deletedAt,
    })),
    subscriptions: subs.map((s) => ({
      strategy: s.strategy?.name,
      plan: s.plan,
      status: s.status,
      pauseReason: s.pauseReason,
      startedAt: s.startedAt,
      cancelledAt: s.cancelledAt,
      risk: s.risk,
      highWaterMark: s.highWaterMark,
      cumulativeNetProfit: s.cumulativeNetProfit,
    })),
    payments: payments.map((p) => ({
      provider: p.provider,
      purpose: p.purpose,
      amount: p.amount,
      currency: p.currency,
      usdCents: p.usdCents,
      fxRate: p.fxRate,
      status: p.status,
      createdAt: p.createdAt,
      paidAt: p.paidAt,
    })),
    feeStatements: fees.map((f) => ({
      period: f.periodKey,
      currency: f.currency,
      periodNet: f.periodNet,
      fee: f.fee,
      status: f.status,
      dueAt: f.dueAt,
      paidAt: f.paidAt,
      trades: f.lines,
    })),
    watchlist: watch && { symbols: watch.symbols, alerts: watch.alerts },
    identityChecks: kyc,
    notifications: notifications.map((n) => ({
      at: n.createdAt,
      type: n.type,
      title: n.title,
      body: n.body,
    })),
  };
}

const TRADE_HEADER = [
  'Account',
  'Strategy',
  'Symbol',
  'Side',
  'Lots',
  'Opened',
  'Closed',
  'Open price',
  'Close price',
  'Profit',
  'Swap',
  'Commission',
  'Net',
  'Currency',
  'Status',
  'Fee statement',
];

/** Every copied trade, as CSV. Money is in the account's own currency, in major units. */
export async function exportTradesCsv(userId) {
  const trades = await CopiedTrade.find({ user: userId }).sort({ openTime: 1 }).lean();
  const [accounts, strategies] = await Promise.all([
    TradingAccount.find({ user: userId }).select('login'),
    Strategy.find({ _id: { $in: [...new Set(trades.map((t) => String(t.strategy)))] } }).select(
      'name',
    ),
  ]);
  const login = new Map(accounts.map((a) => [String(a._id), a.login]));
  const name = new Map(strategies.map((s) => [String(s._id), s.name]));
  const major = (n) => (n == null ? '' : (n / 100).toFixed(2));
  return toCsv(
    TRADE_HEADER,
    trades.map((t) => [
      login.get(String(t.tradingAccount)),
      name.get(String(t.strategy)),
      t.symbol,
      t.side,
      t.volume,
      t.openTime,
      t.closeTime,
      t.openPrice,
      t.closePrice,
      major(t.profit),
      major(t.swap),
      major(t.commission),
      major(t.net),
      t.currency,
      t.status,
      t.feeStatement ? String(t.feeStatement) : '',
    ]),
  );
}

export async function exportFeesCsv(userId) {
  const fees = await FeeStatement.find({ user: userId }).sort({ periodEnd: 1 });
  const major = (n) => (n == null ? '' : (n / 100).toFixed(2));
  return toCsv(
    [
      'Period',
      'Currency',
      'Net profit',
      'Cumulative',
      'Previous peak',
      'New peak',
      'Fee %',
      'Fee',
      'Amount due',
      'Status',
      'Due',
      'Paid',
    ],
    fees.map((f) => [
      f.periodKey,
      f.currency,
      major(f.periodNet),
      major(f.cumulativeAfter),
      major(f.hwmBefore),
      major(f.hwmAfter),
      f.feePct,
      major(f.fee),
      major(f.amountDue()),
      f.status,
      f.dueAt,
      f.paidAt,
    ]),
  );
}
