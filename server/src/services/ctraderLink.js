/**
 * Linking a cTrader account. No password ever reaches us: the customer signs in on cTrader's own
 * page, which sends back a one-minute code that we exchange for tokens (stored encrypted).
 */
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { ctraderEnabled, getCtrader } from '../integrations/ctrader/index.js';
import { PREFIX } from '../integrations/ctrader/adapter.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { audit } from './audit.js';
import { toMinor } from './accounts.js';

const TICKET_MS = 10 * 60_000;
const redirectUri = () => `${env.clientUrl.replace(/\/$/, '')}/app/ctrader`;

const assertEnabled = () => {
  if (!ctraderEnabled())
    throw new AppError(404, 'ctrader_off', 'cTrader is not available on this site yet.');
};
const failed = (err) => {
  logger.warn({ err: err.message }, 'cTrader linking failed');
  return new AppError(
    422,
    'ctrader_failed',
    'cTrader did not accept the connection. Please connect again.',
  );
};
const again = () => new AppError(422, 'bad_ticket', 'Please connect with cTrader again.');

export function ctraderStatus() {
  return ctraderEnabled()
    ? { enabled: true, authUrl: getCtrader().authUrl(redirectUri()) }
    : { enabled: false };
}

/** Step 1: turn the code from cTrader into the list of accounts the customer can choose from. */
export async function ctraderAccounts(user, code) {
  assertEnabled();
  let tokens;
  let accounts;
  try {
    tokens = await getCtrader().exchange(code, redirectUri());
    accounts = await getCtrader().listAccounts(tokens.accessToken);
  } catch (err) {
    throw failed(err);
  }
  // Sent to the browser and back, so it is encrypted: the browser cannot read or alter it.
  const ticket = encrypt(
    JSON.stringify({ user: String(user._id), at: Date.now(), tokens, accounts }),
  );
  return { ticket, accounts };
}

/** Step 2: link the chosen account. */
export async function linkCtrader(user, { ticket, ctid }, req) {
  assertEnabled();
  let data;
  try {
    data = JSON.parse(decrypt(ticket));
  } catch {
    throw again();
  }
  const chosen = data.accounts?.find((a) => a.ctid === ctid);
  if (data.user !== String(user._id) || Date.now() - data.at > TICKET_MS || !chosen) throw again();

  const acc = { ctid, isLive: chosen.isLive, accessToken: data.tokens.accessToken };
  let info;
  try {
    info = await getCtrader().trader(acc);
  } catch (err) {
    throw failed(err);
  }
  if (!info.hedged)
    throw new AppError(
      422,
      'netting_account',
      'Copy trading needs a hedging account, not a netting one.',
    );
  if (!info.tradeAllowed)
    throw new AppError(422, 'trading_disabled', 'Trading is switched off on this account.');

  const key = `${PREFIX}${ctid}`;
  const holder = await TradingAccount.findOne({ metaApiAccountId: key, isLinked: true });
  if (holder && String(holder.user) !== String(user._id))
    throw new AppError(
      409,
      'account_exists',
      'This broker account is already linked to another user.',
    );
  if (!holder) {
    const count = await TradingAccount.countDocuments({
      user: user._id,
      deletedAt: { $exists: false },
    });
    if (count >= env.MAX_ACCOUNTS_PER_USER)
      throw new AppError(
        409,
        'too_many_accounts',
        `You can link up to ${env.MAX_ACCOUNTS_PER_USER} broker accounts.`,
      );
  }

  const account =
    holder ??
    new TradingAccount({
      user: user._id,
      platform: 'ctrader',
      server: `${chosen.broker ?? 'cTrader'} (${chosen.isLive ? 'live' : 'demo'})`,
      login: chosen.login,
      metaApiAccountId: key,
    });
  account.set({
    ctrader: {
      ctid,
      isLive: chosen.isLive,
      accessToken: encrypt(data.tokens.accessToken),
      refreshToken: encrypt(data.tokens.refreshToken),
      expiresAt: new Date(data.tokens.expiresAt),
    },
    brokerName: info.broker ?? chosen.broker,
    accountType: 'hedging',
    connectionState: 'connected',
    deployed: true,
    balance: toMinor(info.balance),
    equity: toMinor(info.equity),
    currency: info.currency,
    leverage: info.leverage,
    lastSyncAt: new Date(),
    lastError: undefined,
    disconnectedSince: undefined,
    link: { step: 'done', status: 'done' },
  });
  await account.save();
  await audit(req, {
    actor: user._id,
    action: 'account.ctrader_linked',
    target: { kind: 'trading_account', id: account._id },
    meta: { login: chosen.login, live: chosen.isLive },
  });
  return account;
}
