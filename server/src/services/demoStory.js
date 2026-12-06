import { CURRENT_DISCLOSURES } from '@nouveau/shared/experience';
import { env } from '../config/env.js';
import { encrypt } from '../lib/crypto.js';
import { getQueue } from '../queue/index.js';
import { Strategy } from '../models/Strategy.js';
import { TradingAccount } from '../models/TradingAccount.js';
import { User } from '../models/User.js';
import { hashPassword } from './auth.js';
import { startLinking } from './accounts.js';
import { activateSubscription, createSubscription } from './subscriptions.js';
import { simulateMonth } from './simulateMonth.js';

/** Fixed on purpose: a demo admin whose authenticator code anyone running the demo can produce. */
export const DEMO_ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
export const DEMO_INVESTOR = { email: 'investor@nouveau.local', password: 'demo-password-1' };

/**
 * Development and demo only. Gets the demo ready to show without any setup on stage:
 *  - the demo admin already has two-step sign-in on (secret above; `npm run demo:code` prints the
 *    current 6-digit code), so there is no authenticator app to set up in front of a client;
 *  - a long-standing customer, "Chidi Okeke", with a connected broker account, a running
 *    subscription, a finished month of trades and the fee statement for it, so the money story
 *    (what was made, what the fee is, how it is paid) is on screen from the first minute.
 * Everything is simulated. Refuses to run in production or against live services.
 */
export async function prepareDemoStory() {
  if (env.NODE_ENV === 'production' || env.METAAPI_MODE !== 'mock')
    throw new Error('The demo story only runs with simulated services.');

  const admin = await User.findOne({ email: 'admin@nouveau.local' });
  if (admin && !admin.twoFactor?.enabled) {
    admin.twoFactor = {
      enabled: true,
      secretEnc: encrypt(DEMO_ADMIN_TOTP_SECRET),
      recoveryCodes: [],
    };
    await admin.save();
  }

  let user = await User.findOne({ email: DEMO_INVESTOR.email });
  if (user) return { investor: DEMO_INVESTOR.email, skipped: 'already prepared' };
  user = await User.create({
    name: 'Chidi Okeke',
    email: DEMO_INVESTOR.email,
    emailVerified: true,
    country: 'NG',
    passwordHash: await hashPassword(DEMO_INVESTOR.password),
    userType: 'non_trader',
    experienceMode: 'autopilot',
    onboarding: {
      goal: 'steady',
      amount: 500000,
      amountCurrency: 'NGN',
      riskResult: 'medium',
      riskAt: new Date(),
      tourSeenAt: new Date(),
      completedAt: new Date(),
    },
    acceptances: Object.entries(CURRENT_DISCLOSURES).map(([doc, version]) => ({
      doc,
      version,
      at: new Date(),
    })),
  });

  const { account } = await startLinking(
    user,
    { platform: 'mt5', server: 'Demo-Broker-Live', login: '424242', password: 'demo-trading-pw' },
    null,
  );
  await (await getQueue()).idle();
  const linked = await TradingAccount.findById(account._id);
  const strategy =
    (await Strategy.findOne({ slug: 'gold-steady', status: 'live' })) ??
    (await Strategy.findOne({ status: 'live' }));
  if (!linked || !strategy) throw new Error('Seed the demo strategies first.');
  const subscription = await createSubscription(
    user,
    { strategyId: strategy._id, tradingAccountId: linked._id, plan: 'monthly' },
    null,
  );
  await activateSubscription(subscription._id, { actor: user._id });
  const month = await simulateMonth({ email: DEMO_INVESTOR.email });
  return { investor: DEMO_INVESTOR.email, statements: month.statements };
}
