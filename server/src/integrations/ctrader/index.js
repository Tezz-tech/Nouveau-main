import { env } from '../../config/env.js';
import { createLiveCtrader } from './live.js';
import { createMockCtrader } from './mock.js';

let instance = null;

export const ctraderEnabled = () => env.CTRADER_MODE !== 'off' || instance !== null;

/** The process-wide cTrader client (mock or live, chosen by CTRADER_MODE). */
export function getCtrader() {
  instance ??=
    env.CTRADER_MODE === 'live'
      ? createLiveCtrader({
          clientId: env.CTRADER_CLIENT_ID,
          clientSecret: env.CTRADER_CLIENT_SECRET,
        })
      : createMockCtrader();
  return instance;
}

/** Replace the client (tests). Pass null to reset. */
export const setCtrader = (client) => {
  instance = client;
};
