import { env } from '../config/env.js';
import { getMetaApi } from '../integrations/metaapi/index.js';
import { TradingAccount } from '../models/TradingAccount.js';

/**
 * Idle accounts are undeployed to save MetaApi cost. Before anything needs the account again
 * (activating or resuming a subscription), bring it back and wait for it to connect.
 */
export async function ensureDeployed(account) {
  if (account.deployed && account.connectionState === 'connected') return;
  const gw = getMetaApi();
  await gw.deployAccount(account.metaApiAccountId);
  await gw.waitConnected(account.metaApiAccountId, { timeoutSeconds: env.LINK_TIMEOUT_SECONDS });
  await TradingAccount.updateOne(
    { _id: account._id },
    {
      deployed: true,
      connectionState: 'connected',
      lastActivityAt: new Date(),
      $unset: { undeployedAt: 1, disconnectedSince: 1 },
    },
  );
  account.deployed = true;
  account.connectionState = 'connected';
}
