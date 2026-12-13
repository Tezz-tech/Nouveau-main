import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { getMetaApi } from '../integrations/metaapi/index.js';
import { MetaApiError, userFacing } from '../integrations/metaapi/errors.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { Subscription, LIVE_STATUSES } from '../models/Subscription.js';
import { Strategy } from '../models/Strategy.js';
import { getQueue } from '../queue/index.js';
import { emitToUser } from '../realtime/index.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { cancelSubscription } from './subscriptions.js';

/**
 * Failures the customer can put right. The MetaApi account is kept (switched off) so that trying
 * again does not pay the charge for adding a new one. Anything else is removed.
 */
const RETRYABLE = new Set([
  'invalid_credentials',
  'investor_password',
  'trading_disabled',
  'timeout',
  'rate_limited',
  'unavailable',
  'service_down',
  'unknown',
]);

export const toMinor = (major) => Math.round(Number(major) * 100);

/** What the API returns for an account. Never includes the MetaApi id or any credential. */
export function publicAccount(a) {
  return {
    id: String(a._id),
    platform: a.platform,
    server: a.server,
    login: a.login,
    brokerName: a.brokerName,
    accountType: a.accountType,
    connectionState: a.connectionState,
    deployed: a.deployed,
    lastError: a.lastError?.code
      ? {
          code: a.lastError.code,
          message: a.lastError.message,
          fix: userFacing(a.lastError.code).fix,
        }
      : undefined,
    link: a.link ? { step: a.link.step, status: a.link.status } : undefined,
    balance: a.balance,
    equity: a.equity,
    currency: a.currency,
    leverage: a.leverage,
    lastSyncAt: a.lastSyncAt,
    createdAt: a.createdAt,
  };
}

function progress(account, step, status, extra = {}) {
  const payload = { accountId: String(account._id), step, status, ...extra };
  emitToUser(account.user, 'account:link', payload);
  return TradingAccount.updateOne(
    { _id: account._id },
    { 'link.step': step, 'link.status': status },
  );
}

/**
 * Step 1 of linking, run inside the HTTP request: create the MetaApi account. This is the ONLY
 * place the trading password exists. It goes straight to MetaApi and is not stored, not logged,
 * and not put in the job payload (BullMQ keeps payloads in Redis). The slow steps run in a job.
 * @param {{_id: any}} user
 * @param {{platform: 'mt4'|'mt5', server: string, login: string, password: string, strategySlug?: string}} input
 */
export async function startLinking(user, { platform, server, login, password, strategySlug }, req) {
  // Filling the form again after a failure is a retry of the same account, not a new one.
  const earlier = await TradingAccount.findOne({
    user: user._id,
    platform,
    server,
    login: String(login),
    connectionState: 'error',
    deletedAt: { $exists: false },
  });
  if (earlier) {
    earlier.link = { step: 'created', status: 'running', strategySlug };
    await earlier.save();
    return reconnectAccount(user, earlier._id, password, req);
  }

  const count = await TradingAccount.countDocuments({
    user: user._id,
    deletedAt: { $exists: false },
  });
  if (count >= env.MAX_ACCOUNTS_PER_USER) {
    throw new AppError(
      409,
      'too_many_accounts',
      `You can link up to ${env.MAX_ACCOUNTS_PER_USER} broker accounts.`,
    );
  }

  let account;
  try {
    account = await TradingAccount.create({
      user: user._id,
      platform,
      server,
      login: String(login),
      connectionState: 'provisioning',
      link: { step: 'created', status: 'running', strategySlug },
    });
  } catch (err) {
    if (err.code === 11000) throw accountError('account_exists');
    throw err;
  }

  try {
    const { metaApiAccountId } = await getMetaApi().provisionSubscriberAccount({
      name: `nouveau-${account._id}`,
      platform,
      server,
      login: String(login),
      password,
    });
    account.metaApiAccountId = metaApiAccountId;
    account.connectionState = 'deploying';
    await account.save();
  } catch (err) {
    await markFailed(account, err, { removeRemote: false });
    throw accountError(err.code ?? 'unknown');
  }

  await audit(req, {
    actor: user._id,
    action: 'account.link_started',
    target: { kind: 'trading_account', id: account._id },
    meta: { platform, server, login },
  });
  const queue = await getQueue();
  const jobId = await queue.enqueue('link-account', { accountId: String(account._id) });
  return { account, jobId };
}

function accountError(code) {
  const { message, fix } = userFacing(code);
  return new AppError(code === 'account_exists' ? 409 : 422, code, message, { fix });
}

async function markFailed(account, err, { removeRemote = true } = {}) {
  const code = err instanceof MetaApiError ? err.code : 'unknown';
  const { message, fix } = userFacing(code);
  if (!(err instanceof MetaApiError))
    logger.error({ err: err.message, account: String(account._id) }, 'Unexpected link failure');
  const keep = removeRemote && account.metaApiAccountId && RETRYABLE.has(code);
  if (keep) {
    removeRemote = false;
    await getMetaApi()
      .undeployAccount(account.metaApiAccountId)
      .catch((e) => logger.warn({ err: e.message }, 'Could not switch off a failed account'));
  }
  if (removeRemote && account.metaApiAccountId) {
    // Don't keep paying for an account that never connected.
    await getMetaApi()
      .removeAccount(account.metaApiAccountId)
      .catch(() => {});
  }
  await TradingAccount.updateOne(
    { _id: account._id },
    {
      connectionState: 'error',
      deployed: false,
      lastError: { code, message, at: new Date() },
      'link.status': 'failed',
      ...(removeRemote ? { $unset: { metaApiAccountId: 1 } } : {}),
    },
  );
  emitToUser(account.user, 'account:link', {
    accountId: String(account._id),
    step: account.link?.step ?? 'created',
    status: 'failed',
    code,
    message,
    fix,
  });
}

/**
 * Steps 2 to 5, run by the job queue: deploy, wait for the connection, read the account, reject
 * unsuitable accounts, save what we learned. Progress is pushed to the user after every step.
 */
export async function linkAccountJob({ accountId }) {
  const account = await TradingAccount.findById(accountId);
  if (!account || account.deletedAt || account.connectionState === 'connected') return;
  const gw = getMetaApi();
  const id = account.metaApiAccountId;
  if (!id) return;

  try {
    await progress(account, 'deploying', 'running', { message: 'Setting up your connection' });
    await gw.deployAccount(id);

    await progress(account, 'connecting', 'running', { message: 'Signing in to your broker' });
    await gw.waitConnected(id, { timeoutSeconds: env.LINK_TIMEOUT_SECONDS });

    await progress(account, 'verifying', 'running', { message: 'Checking your account' });
    const info = await gw.getAccountInfo(id);
    if (info.investorMode) throw new MetaApiError('investor_password', 'investor mode');
    if (
      info.marginMode === 'ACCOUNT_MARGIN_MODE_RETAIL_NETTING' ||
      info.marginMode === 'ACCOUNT_MARGIN_MODE_EXCHANGE'
    ) {
      throw new MetaApiError('netting_account', info.marginMode);
    }
    if (info.tradeAllowed === false)
      throw new MetaApiError('trading_disabled', 'tradeAllowed=false');

    await progress(account, 'saving', 'running', { message: 'Saving your account' });
    const balanceWarning = await checkMinimumBalance(account, info);
    await TradingAccount.updateOne(
      { _id: account._id },
      {
        connectionState: 'connected',
        deployed: true,
        accountType: 'hedging',
        brokerName: info.broker,
        balance: toMinor(info.balance),
        equity: toMinor(info.equity),
        currency: info.currency,
        leverage: info.leverage,
        lastSyncAt: new Date(),
        lastActivityAt: new Date(),
        'link.step': 'done',
        'link.status': 'done',
        $unset: { lastError: 1, disconnectedSince: 1 },
      },
    );
    emitToUser(account.user, 'account:link', {
      accountId,
      step: 'done',
      status: 'done',
      balanceWarning,
    });
    const fresh = await TradingAccount.findById(accountId);
    emitToUser(account.user, 'account:updated', publicAccount(fresh));
    await notify(account.user, {
      type: 'account.connected',
      title: 'Your broker account is connected',
      body: `${info.broker ?? 'Your broker'} account ${account.login} is linked. Your money stays in your account.`,
      data: { accountId },
      email: true,
    });
  } catch (err) {
    await markFailed(account, err);
    const fresh = await TradingAccount.findById(accountId);
    emitToUser(account.user, 'account:updated', publicAccount(fresh));
  }
}

/** If the user is linking for a particular strategy, warn when the balance is below its minimum. */
async function checkMinimumBalance(account, info) {
  const slug = account.link?.strategySlug;
  if (!slug || info.currency !== 'USD') return undefined; // other currencies need an FX rate: skipped
  const strategy = await Strategy.findOne({ slug }).select('name minAccountBalanceUsdCents');
  if (!strategy || toMinor(info.balance) >= strategy.minAccountBalanceUsdCents) return undefined;
  return {
    strategy: strategy.name,
    requiredMinor: strategy.minAccountBalanceUsdCents,
    balanceMinor: toMinor(info.balance),
    currency: 'USD',
  };
}

export async function getOwnedAccount(user, id) {
  const account = await TradingAccount.findOne({
    _id: id,
    user: user._id,
    deletedAt: { $exists: false },
  });
  if (!account) throw new AppError(404, 'not_found', 'Account not found.');
  return account;
}

/** Re-enter the password for an account that failed to link or lost its connection. */
export async function reconnectAccount(user, id, password, req) {
  const account = await getOwnedAccount(user, id);
  if (!['error', 'disconnected'].includes(account.connectionState)) {
    throw new AppError(409, 'not_disconnected', 'This account is already connected.');
  }
  const gw = getMetaApi();
  try {
    if (account.metaApiAccountId) {
      await gw.updateCredentials(account.metaApiAccountId, { password });
    } else {
      const { metaApiAccountId } = await gw.provisionSubscriberAccount({
        name: `nouveau-${account._id}`,
        platform: account.platform,
        server: account.server,
        login: account.login,
        password,
      });
      account.metaApiAccountId = metaApiAccountId;
    }
  } catch (err) {
    throw accountError(err.code ?? 'unknown');
  }
  account.connectionState = 'deploying';
  account.link = { ...(account.link?.toObject?.() ?? {}), step: 'created', status: 'running' };
  account.lastError = undefined;
  await account.save();
  await audit(req, {
    actor: user._id,
    action: 'account.reconnect_started',
    target: { kind: 'trading_account', id: account._id },
  });
  const jobId = await (
    await getQueue()
  ).enqueue('link-account', { accountId: String(account._id) });
  return { account, jobId };
}

/**
 * Disconnect: cancel the user's subscriptions on this account (following each strategy's
 * pause policy for open positions), remove the MetaApi account, and soft-delete the record so
 * trade history is kept for fee statements.
 */
export async function disconnectAccount(user, id, req) {
  const account = await getOwnedAccount(user, id);
  const subs = await Subscription.find({
    tradingAccount: account._id,
    status: { $in: LIVE_STATUSES },
  });
  for (const sub of subs) {
    await cancelSubscription(sub._id, { actor: user._id, reason: 'account_disconnected', req });
  }
  if (account.metaApiAccountId)
    await getMetaApi()
      .removeAccount(account.metaApiAccountId)
      .catch((e) => logger.warn({ err: e.message }, 'Remote account removal failed'));
  account.deletedAt = new Date();
  account.isLinked = false;
  account.deployed = false;
  account.connectionState = 'disconnected';
  account.metaApiAccountId = undefined;
  await account.save();
  await audit(req, {
    actor: user._id,
    action: 'account.disconnected',
    target: { kind: 'trading_account', id: account._id },
  });
  return { cancelledSubscriptions: subs.length };
}
