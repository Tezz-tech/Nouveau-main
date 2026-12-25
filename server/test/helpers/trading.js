import request from 'supertest';
import { beforeEach, afterEach } from 'vitest';
import { app, createUser } from './index.js';
import { setMetaApi, withResilience } from '../../src/integrations/metaapi/index.js';
import { createMockMetaApi } from '../../src/integrations/metaapi/mock.js';
import { setRealtimeSink } from '../../src/realtime/index.js';
import { registerJobs } from '../../src/jobs/index.js';
import { getQueue } from '../../src/queue/index.js';
import { issueSession } from '../../src/services/tokens.js';
import { createMaster, createStrategy, setStrategyStatus } from '../../src/services/strategies.js';
import { activateSubscription } from '../../src/services/subscriptions.js';
import { TradingAccount } from '../../src/models/TradingAccount.js';
import { MasterAccount } from '../../src/models/MasterAccount.js';
import { Strategy } from '../../src/models/Strategy.js';
import { Subscription } from '../../src/models/Subscription.js';
import { CopiedTrade } from '../../src/models/CopiedTrade.js';
import { EquitySnapshot } from '../../src/models/EquitySnapshot.js';
import { Notification } from '../../src/models/Notification.js';
import { Payment } from '../../src/models/Payment.js';
import { PaymentMethod } from '../../src/models/PaymentMethod.js';
import { WebhookEvent } from '../../src/models/WebhookEvent.js';
import { Setting } from '../../src/models/Setting.js';
import { FeeStatement } from '../../src/models/FeeStatement.js';
import { Bot, BotEvent, BotNonce } from '../../src/models/Bot.js';
import { Prediction, Watchlist } from '../../src/models/Prediction.js';
import { KycSubmission } from '../../src/models/KycSubmission.js';
import { setPayments } from '../../src/integrations/payments/index.js';
import { User } from '../../src/models/User.js';

export const bearer = (t) => ({ Authorization: `Bearer ${t}` });

/** Fresh mock MetaApi (instant) and a realtime event recorder for every test. */
export function useTradingEnv() {
  const ctx = { events: [], gw: null, raw: null, now: Date.now() };
  beforeEach(async () => {
    // Every test starts from an empty trading world (users and the append-only audit log stay).
    await Promise.all(
      [
        TradingAccount,
        MasterAccount,
        Strategy,
        Subscription,
        CopiedTrade,
        EquitySnapshot,
        Notification,
        Payment,
        PaymentMethod,
        WebhookEvent,
        Setting,
        FeeStatement,
        Bot,
        BotEvent,
        BotNonce,
        Prediction,
        Watchlist,
        KycSubmission,
      ].map((m) => m.deleteMany({})),
    );
    ctx.raw = createMockMetaApi({ speed: 0 });
    ctx.gw = withResilience(ctx.raw, { baseMs: 1, sleep: async () => {} });
    setMetaApi(ctx.gw);
    ctx.events.length = 0;
    setPayments(null); // a fresh mock payment provider every test
    setRealtimeSink((e) => ctx.events.push(e));
    await registerJobs();
  });
  afterEach(async () => {
    setMetaApi(null);
    setRealtimeSink(null);
    await (await getQueue()).idle();
  });
  /** All events of a type sent to a user. */
  ctx.eventsFor = (userId, event) =>
    ctx.events.filter((e) => e.room === String(userId) && e.event === event).map((e) => e.payload);
  return ctx;
}

/** A user straight in the database with a valid session (fast: no password hashing). */
export async function sessionFor(overrides = {}, { mfa = false } = {}) {
  const user = await createUser(overrides);
  const { accessToken } = await issueSession(user, { mfa });
  return { user, token: accessToken, id: String(user._id) };
}

export const adminSession = () =>
  sessionFor({ role: 'super_admin', twoFactor: { enabled: true } }, { mfa: true });

export const GOOD = {
  platform: 'mt5',
  server: 'Broker-Live01',
  login: '123456',
  password: 'S3cret-trading-pw',
};
let seq = 0;
export const uniqueLogin = () => String(500000 + ++seq);

/** Link an account through the real API and wait for the background job to finish. */
export async function linkAccount(session, overrides = {}) {
  // These tests are about linking, not about the one-time fee (connection-fee.test.js covers it).
  await User.updateOne({ _id: session.id }, { connectionFeePaidAt: new Date() });
  const res = await request(app)
    .post('/api/accounts')
    .set(bearer(session.token))
    .send({ ...GOOD, login: uniqueLogin(), ...overrides });
  await (await getQueue()).idle();
  return res;
}

/** A master account with one live strategy, created through the same services the admin API uses. */
export async function createWorld({
  slug = `gold-steady-${++seq}`,
  minBalanceCents = 30000,
  onPause = 'leave_open',
} = {}) {
  const admin = await createUser({ role: 'super_admin', twoFactor: { enabled: true } });
  const master = await createMaster(
    admin._id,
    {
      label: `Master ${slug}`,
      platform: 'mt5',
      server: 'Master-Server',
      login: uniqueLogin(),
      password: 'x-master',
    },
    null,
  );
  const strategy = await createStrategy(
    admin._id,
    {
      name: 'Gold Steady',
      slug,
      riskLevel: 2,
      markets: ['XAUUSD'],
      timeframe: 'H1',
      style: 'Swing',
      plans: [
        { interval: 'monthly', priceUsdCents: 2900 },
        { interval: 'quarterly', priceUsdCents: 7500 },
      ],
      minAccountBalanceUsdCents: minBalanceCents,
      onPause,
      recommendedMultiplier: { min: 0.1, max: 3, default: 1 },
      masterAccountId: String(master._id),
    },
    null,
  );
  await setStrategyStatus(admin._id, strategy._id, 'live', null);
  return { admin, master, strategy };
}

/** Link an account and subscribe (and activate) it to a strategy. Returns everything you need. */
export async function activeSubscription(ctx, session, strategy, { risk, account } = {}) {
  const linked = account ?? (await linkAccount(session)).body.account;
  const sub = await request(app)
    .post('/api/subscriptions')
    .set(bearer(session.token))
    .send({ strategyId: String(strategy._id), tradingAccountId: linked.id, plan: 'monthly', risk });
  // Payment has its own tests (billing.test.js); here copying is started directly.
  await activateSubscription(sub.body.subscription.id, { actor: session.id });
  const res = await request(app).get('/api/subscriptions').set(bearer(session.token));
  const subscription = res.body.subscriptions.find((x) => x.id === sub.body.subscription.id);
  return { account: linked, subscription, res };
}
