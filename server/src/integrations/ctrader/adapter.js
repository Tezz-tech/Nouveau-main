/**
 * The part of the MetaApi gateway that works on a subscriber's account, done for cTrader. The
 * router below sends a call here when the account id starts with "ctrader:", so subscriptions,
 * syncing, stop-outs and fees run unchanged for both.
 */
import { MetaApiError } from '../metaapi/errors.js';
import { decrypt, encrypt } from '../../lib/crypto.js';
import { TradingAccount } from '../../models/TradingAccount.js';
import { CtraderFollow, CtraderPosition } from '../../models/Ctrader.js';
import { getCtrader } from './index.js';

export const PREFIX = 'ctrader:';
export const isCtraderId = (id) => typeof id === 'string' && id.startsWith(PREFIX);
const DAY = 86_400_000;

/** The account's id and a working access token (renewed when it has less than a day left). */
export async function credentials(accountKey) {
  const account = await TradingAccount.findOne({
    metaApiAccountId: accountKey,
    deletedAt: { $exists: false },
  }).select('+ctrader.accessToken +ctrader.refreshToken');
  const c = account?.ctrader;
  if (!c?.accessToken) throw new MetaApiError('not_found', 'cTrader account not linked');
  let accessToken = decrypt(c.accessToken);
  if (c.expiresAt && c.expiresAt.getTime() - Date.now() < DAY) {
    const fresh = await getCtrader().refresh(decrypt(c.refreshToken));
    accessToken = fresh.accessToken;
    await TradingAccount.updateOne(
      { _id: account._id },
      {
        'ctrader.accessToken': encrypt(fresh.accessToken),
        'ctrader.refreshToken': encrypt(fresh.refreshToken),
        'ctrader.expiresAt': fresh.expiresAt,
      },
    );
  }
  return { ctid: c.ctid, isLive: c.isLive, accessToken };
}

/** Close every copied position still open for this follow. */
export async function closeCopies(accountKey, strategyId, acc) {
  const ct = getCtrader();
  const rows = await CtraderPosition.find({ accountKey, strategyId, status: 'open' });
  if (!rows.length) return;
  const open = new Map((await ct.positions(acc)).map((p) => [p.positionId, p]));
  for (const row of rows) {
    const live = open.get(row.positionId);
    if (live) await ct.close(acc, { positionId: row.positionId, volume: live.volume });
  }
}

export const ctraderGateway = {
  async subscribe({ subscriberAccountId, strategyId, settings }) {
    const acc = await credentials(subscriberAccountId);
    const { equity } = await getCtrader().trader(acc);
    const existing = await CtraderFollow.findOne({ accountKey: subscriberAccountId, strategyId });
    await CtraderFollow.updateOne(
      { accountKey: subscriberAccountId, strategyId },
      {
        $set: {
          settings,
          active: true,
          startEquity: equity,
          ...(existing?.active && !existing.stoppedAt ? {} : { startedAt: new Date() }),
        },
        $unset: { stoppedAt: 1, lastError: 1 },
      },
      { upsert: true },
    );
  },

  async unsubscribe({ subscriberAccountId, strategyId, closePositions }) {
    await CtraderFollow.updateOne(
      { accountKey: subscriberAccountId, strategyId },
      { active: false },
    );
    if (closePositions)
      await closeCopies(subscriberAccountId, strategyId, await credentials(subscriberAccountId));
  },

  async getSubscriberTrades({ subscriberAccountId, from, till, strategyIds }) {
    const rows = await CtraderPosition.find({
      accountKey: subscriberAccountId,
      strategyId: { $in: strategyIds },
      status: { $in: ['open', 'closed'] },
      $or: [{ status: 'open' }, { closeTime: { $gte: from } }],
      openTime: { $lte: till },
    });
    return rows.map((r) => ({
      externalId: r.positionId,
      strategyId: r.strategyId,
      symbol: r.symbol,
      side: r.side,
      volume: r.volume,
      openTime: r.openTime,
      closeTime: r.closeTime ?? null,
      openPrice: r.openPrice,
      closePrice: r.closePrice,
      profit: r.profit,
      swap: r.swap,
      commission: r.commission,
    }));
  },

  async getAccountInfo(id) {
    const info = await getCtrader().trader(await credentials(id));
    return { ...info, broker: info.broker ?? 'cTrader' };
  },

  async getAccountState(id) {
    try {
      await getCtrader().trader(await credentials(id));
      return { state: 'DEPLOYED', connectionStatus: 'CONNECTED' };
    } catch {
      return { state: 'DEPLOYED', connectionStatus: 'DISCONNECTED' };
    }
  },

  async getStopouts(id) {
    const stopped = await CtraderFollow.find({ accountKey: id, stoppedAt: { $exists: true } });
    return stopped.map((f) => ({
      strategyId: f.strategyId,
      stoppedAt: f.stoppedAt,
      stoppedTill: new Date(Date.now() + 365 * DAY),
      description: 'Open copied trades were closed.',
    }));
  },

  // cTrader accounts are not hosted by anyone we pay, so there is nothing to deploy.
  deployAccount: async () => {},
  undeployAccount: async () => {},
  async waitConnected(id) {
    await getCtrader().trader(await credentials(id));
  },
  async removeAccount(id) {
    await CtraderFollow.updateMany({ accountKey: id }, { active: false });
    await TradingAccount.updateMany({ metaApiAccountId: id }, { $unset: { ctrader: 1 } });
  },
};

const BY_ID = [
  'getAccountInfo',
  'getAccountState',
  'getStopouts',
  'deployAccount',
  'undeployAccount',
  'waitConnected',
  'removeAccount',
];
const BY_SUBSCRIBER = ['subscribe', 'unsubscribe', 'getSubscriberTrades'];

/** A MetaApi gateway that hands cTrader accounts to the code above. */
export function withCtrader(gateway) {
  const routed = { ...gateway };
  for (const key of BY_ID)
    routed[key] = (id, ...rest) =>
      isCtraderId(id) ? ctraderGateway[key](id, ...rest) : gateway[key](id, ...rest);
  for (const key of BY_SUBSCRIBER)
    routed[key] = (args) =>
      isCtraderId(args.subscriberAccountId) ? ctraderGateway[key](args) : gateway[key](args);
  return routed;
}
