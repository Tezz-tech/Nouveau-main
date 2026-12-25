import { env } from '../../config/env.js';
import { MasterAccount } from '../../models/MasterAccount.js';
import { Setting } from '../../models/Setting.js';
import { createMockPrices } from './mock.js';
import { createLivePrices } from './live.js';
import { getAgentBroker, resolveSymbol } from '../agentBroker.js';

let instance = null;

/** A connected master account, else the AI agent's own demo account, which can read prices too. */
export async function getAccountId() {
  const master = await MasterAccount.findOne({
    metaApiAccountId: { $exists: true },
    connectionState: 'connected',
  });
  if (master) return master.metaApiAccountId;
  const agent = await Setting.findOne({ key: { $in: ['aiAgent', 'aiAgent:micro'] } }).sort({
    key: 1,
  });
  return agent?.value?.accountId;
}

/** The price feed used to grade predictions: live through MetaApi, or a deterministic mock. */
export function getPrices() {
  if (instance) return instance;
  instance =
    env.METAAPI_MODE === 'live'
      ? createLivePrices({
          token: env.METAAPI_TOKEN,
          brokerSymbol: async (id, symbol) =>
            resolveSymbol(await getAgentBroker().symbols(id), symbol),
          getAccountId,
        })
      : createMockPrices();
  return instance;
}

/** Replace the feed (tests). Pass null to reset. */
export const setPrices = (p) => {
  instance = p;
};
