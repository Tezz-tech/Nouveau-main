import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { AgentTrade } from '../models/AgentTrade.js';
import { CopiedTrade } from '../models/CopiedTrade.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { User } from '../models/User.js';
import { adviseOnTrades } from './ai.js';
import { audit } from './audit.js';
import { snapshotAccountEquity, syncAccountTrades } from './sync.js';

const major = (minor) => Math.round(minor ?? 0) / 100;

const row = (t) => ({
  id: String(t._id),
  account: String(t.tradingAccount),
  symbol: t.symbol,
  side: t.side,
  volume: t.volume,
  openPrice: t.openPrice,
  openTime: t.openTime,
  closeTime: t.closeTime,
  closePrice: t.closePrice,
  status: t.status,
  net: t.net,
  profit: t.profit,
  currency: t.currency,
});

/**
 * Profit and loss over every closed trade that matches, not just the page on screen: one row per
 * currency, in cents. `scale` turns a field kept in major units (the agent's dollars) into cents.
 */
async function profitAndLoss(Model, match, field, scale = 1) {
  const value = { $ifNull: [`$${field}`, 0] };
  const rows = await Model.aggregate([
    { $match: { status: 'closed', ...match } },
    {
      $group: {
        _id: { $ifNull: ['$currency', 'USD'] },
        trades: { $sum: 1 },
        wins: { $sum: { $cond: [{ $gt: [value, 0] }, 1, 0] } },
        profit: { $sum: { $max: [value, 0] } },
        loss: { $sum: { $min: [value, 0] } },
      },
    },
    { $sort: { _id: 1 } },
  ]);
  return rows.map((r) => {
    const profit = Math.round(r.profit * scale);
    const loss = Math.round(r.loss * scale);
    return {
      currency: r._id,
      trades: r.trades,
      wins: r.wins,
      profit,
      loss,
      net: profit + loss,
    };
  });
}

/** A customer's closed copied trades for the admin's customer detail page. */
export async function userTradeHistory(userId, { before, beforeId, limit = 30 } = {}) {
  const user = await User.findById(userId).select('_id');
  if (!user) throw new AppError(404, 'not_found', 'User not found.');

  const rows = await CopiedTrade.find({
    user: userId,
    status: 'closed',
    ...(before
      ? {
          $or: [{ openTime: { $lt: before } }, { openTime: before, _id: { $lt: beforeId } }],
        }
      : {}),
  })
    .sort({ openTime: -1, _id: -1 })
    .limit(limit + 1)
    .populate('strategy', 'name')
    .populate('tradingAccount', 'platform login');
  const page = rows.slice(0, limit);
  return {
    // Totals go with the first page only: they do not change as older trades are loaded.
    ...(before ? {} : { summary: await profitAndLoss(CopiedTrade, { user: user._id }, 'net') }),
    trades: page.map((t) => ({
      id: String(t._id),
      strategy: t.strategy?.name ?? 'Strategy',
      account: t.tradingAccount
        ? `${t.tradingAccount.platform.toUpperCase()} #${t.tradingAccount.login}`
        : 'Removed account',
      symbol: t.symbol,
      side: t.side,
      volume: t.volume,
      openTime: t.openTime,
      closeTime: t.closeTime,
      openPrice: t.openPrice,
      closePrice: t.closePrice,
      net: t.net,
      currency: t.currency,
    })),
    next:
      rows.length > limit ? { openTime: page.at(-1).openTime, id: String(page.at(-1)._id) } : null,
  };
}

/**
 * Every closed trade on the platform, newest first: the customers' copied trades, or the AI agent's
 * own demo trades. The cursor is the last row's close time and id.
 */
export async function tradeHistory({ source = 'customers', before, beforeId, limit = 50 } = {}) {
  const agent = source === 'agent';
  const Model = agent ? AgentTrade : CopiedTrade;
  const time = agent ? 'closedAt' : 'closeTime';
  const query = Model.find({
    status: 'closed',
    ...(before
      ? { $or: [{ [time]: { $lt: before } }, { [time]: before, _id: { $lt: beforeId } }] }
      : {}),
  })
    .sort({ [time]: -1, _id: -1 })
    .limit(limit + 1);
  if (!agent)
    query
      .populate('user', 'name email')
      .populate('strategy', 'name')
      .populate('tradingAccount', 'platform login');
  const rows = await query;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const summary = before
    ? undefined
    : await profitAndLoss(Model, {}, agent ? 'profit' : 'net', agent ? 100 : 1);
  return {
    summary,
    trades: page.map((t) => ({
      id: String(t._id),
      symbol: t.symbol,
      side: t.side,
      volume: agent ? t.lots : t.volume,
      openPrice: t.openPrice,
      closePrice: t.closePrice,
      openTime: agent ? t.openedAt : t.openTime,
      closeTime: t[time],
      net: agent ? t.profit : t.net,
      // The agent's money is in major units (dollars); customers' trades are stored in cents.
      currency: agent ? 'USD' : t.currency,
      ...(agent
        ? { tier: t.tier }
        : {
            userId: t.user ? String(t.user._id) : null,
            customer: t.user?.name || t.user?.email || 'Removed customer',
            strategy: t.strategy?.name ?? 'Strategy',
            account: t.tradingAccount
              ? `${t.tradingAccount.platform.toUpperCase()} #${t.tradingAccount.login}`
              : 'Removed account',
          }),
    })),
    next: rows.length > limit ? { closeTime: last[time], id: String(last._id) } : null,
  };
}

/**
 * One customer's broker accounts and positions, freshly read from MetaApi where the account is
 * linked (balance and equity, then a trade sync), and otherwise from what we stored last. A failed
 * refresh never hides the stored data: the answer says it is "stale" for that account.
 */
export async function userPositions(userId, { refresh = true } = {}) {
  const user = await User.findById(userId).select('_id');
  if (!user) throw new AppError(404, 'not_found', 'User not found.');
  const accounts = await TradingAccount.find({ user: userId, deletedAt: { $exists: false } });
  const live = new Map();
  if (refresh)
    await Promise.all(
      accounts
        .filter((a) => a.metaApiAccountId && a.deployed)
        .map(async (a) => {
          try {
            await syncAccountTrades(a);
            await snapshotAccountEquity(a);
            live.set(String(a._id), true);
          } catch (err) {
            logger.warn({ err: err.message, account: String(a._id) }, 'Position refresh failed');
            live.set(String(a._id), false);
          }
        }),
    );
  const [fresh, open, closed] = await Promise.all([
    TradingAccount.find({ user: userId, deletedAt: { $exists: false } }),
    CopiedTrade.find({ user: userId, status: 'open' }).sort({ openTime: -1 }).limit(100),
    CopiedTrade.find({ user: userId, status: 'closed' }).sort({ closeTime: -1 }).limit(20),
  ]);
  return {
    refreshedAt: new Date(),
    accounts: fresh.map((a) => ({
      id: String(a._id),
      platform: a.platform,
      login: a.login,
      state: a.connectionState,
      balance: a.balance,
      equity: a.equity,
      currency: a.currency,
      live: live.get(String(a._id)) ?? false,
    })),
    open: open.map(row),
    recentClosed: closed.map(row),
  };
}

/**
 * Ask the AI what to do about one customer's trades. It is shown numbers only (no name, email or
 * login). The answer is advice for the admin: nothing is closed, paused or changed by it.
 */
export async function adviseUser(actor, userId, req) {
  const data = await userPositions(userId);
  const snapshot = {
    accounts: data.accounts.map((a) => ({
      currency: a.currency,
      balance: major(a.balance),
      equity: major(a.equity),
      floatingPct: a.balance ? Math.round(((a.equity - a.balance) / a.balance) * 10_000) / 100 : 0,
      connected: a.state === 'connected',
    })),
    open: data.open.map((t) => ({
      symbol: t.symbol,
      side: t.side,
      lots: t.volume,
      openPrice: t.openPrice,
      openedAt: t.openTime,
      profit: major(t.net),
    })),
    recentClosed: data.recentClosed.map((t) => ({
      symbol: t.symbol,
      side: t.side,
      closedAt: t.closeTime,
      net: major(t.net),
    })),
  };
  if (!snapshot.accounts.length)
    throw new AppError(409, 'no_accounts', 'This customer has no linked broker account yet.');
  const advice = await adviseOnTrades({ user: actor, snapshot });
  await audit(req, {
    actor,
    action: 'user.ai_advice',
    target: { kind: 'user', id: userId },
    meta: { open: snapshot.open.length, status: advice.status },
  });
  return { advice, ...data, generatedAt: new Date() };
}
