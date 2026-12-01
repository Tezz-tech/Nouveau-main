import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { CopiedTrade } from '../models/CopiedTrade.js';
import { FeeStatement } from '../models/FeeStatement.js';
import { Subscription } from '../models/Subscription.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { User } from '../models/User.js';
import { closeDuePeriods } from './fees.js';

/**
 * Development only. Gives a subscriber one finished month of closed trades (a mix of wins and
 * losses that ends in profit) and runs the fee close, so a performance-fee statement exists to
 * look at, pay and dispute. The trades are written straight to the database as if they had been
 * copied; no broker is involved. Refuses to run in production or against live services.
 *
 * It moves the subscription's start back to the first day of last month, so run it on a
 * subscription you do not mind changing. Running it twice does nothing the second time.
 */
export async function simulateMonth({ email, now = new Date() } = {}) {
  if (env.NODE_ENV === 'production' || env.METAAPI_MODE !== 'mock')
    throw new AppError(403, 'not_allowed', 'This only runs with simulated services.');
  const user = await User.findOne({ email: String(email).toLowerCase() });
  if (!user) throw new AppError(404, 'not_found', `No user with email ${email}.`);
  const sub = await Subscription.findOne({
    user: user._id,
    status: { $in: ['active', 'past_due', 'paused'] },
  }).sort({ createdAt: -1 });
  if (!sub) throw new AppError(404, 'no_subscription', 'That user has no running subscription.');
  const account = await TradingAccount.findById(sub.tradingAccount);

  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const key = `sim-${start.toISOString().slice(0, 7)}`;
  if (await CopiedTrade.exists({ subscription: sub._id, externalId: new RegExp(`^${key}`) }))
    return { skipped: 'already simulated', statements: await statementsFor(sub._id) };

  await Subscription.updateOne(
    { _id: sub._id },
    { startedAt: start, $unset: { feeClosedThrough: 1 } },
  );
  // 12 trades over the month: 8 wins of +150.00 and 4 losses of -80.00 (minor units), so +880.00.
  const span = end.getTime() - start.getTime();
  const rows = Array.from({ length: 12 }, (_, i) => {
    const win = i % 3 !== 2;
    const profit = win ? 15000 : -8000;
    const closeTime = new Date(start.getTime() + ((i + 1) / 13) * span);
    return {
      tradingAccount: sub.tradingAccount,
      user: sub.user,
      strategy: sub.strategy,
      subscription: sub._id,
      externalId: `${key}-${i}`,
      symbol: 'XAUUSD',
      side: i % 2 ? 'sell' : 'buy',
      volume: 0.1,
      openTime: new Date(closeTime.getTime() - 3_600_000),
      closeTime,
      profit,
      net: profit,
      currency: account?.currency ?? 'USD',
      status: 'closed',
    };
  });
  await CopiedTrade.insertMany(rows);
  const closed = await closeDuePeriods(now);
  return { closed, statements: await statementsFor(sub._id) };
}

const statementsFor = async (subscription) =>
  (await FeeStatement.find({ subscription }).sort({ periodStart: 1 })).map((s) => ({
    id: String(s._id),
    period: s.periodKey,
    status: s.status,
    tradeCount: s.tradeCount,
    feePct: s.feePct,
  }));
