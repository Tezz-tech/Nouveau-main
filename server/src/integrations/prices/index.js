import { env } from '../../config/env.js';
import { MasterAccount } from '../../models/MasterAccount.js';
import { createMockPrices } from './mock.js';
import { createLivePrices } from './live.js';
import { getAgentBroker, resolveSymbol } from '../agentBroker.js';

let instance = null;

/** The price feed used to grade predictions: live through MetaApi, or a deterministic mock. */
export function getPrices() {
  if (instance) return instance;
  instance =
    env.METAAPI_MODE === 'live'
      ? createLivePrices({
          token: env.METAAPI_TOKEN,
          brokerSymbol: async (id, symbol) =>
            resolveSymbol(await getAgentBroker().symbols(id), symbol),
          getAccountId: async () =>
            (
              await MasterAccount.findOne({
                metaApiAccountId: { $exists: true },
                connectionState: 'connected',
              })
            )?.metaApiAccountId,
        })
      : createMockPrices();
  return instance;
}

/** Replace the feed (tests). Pass null to reset. */
export const setPrices = (p) => {
  instance = p;
};
