import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { app, useTestDb, bearer } from './helpers/index.js';
import { useTradingEnv, sessionFor, createWorld } from './helpers/trading.js';
import { setCtrader } from '../src/integrations/ctrader/index.js';
import { createMockCtrader } from '../src/integrations/ctrader/mock.js';
import { withCtrader } from '../src/integrations/ctrader/adapter.js';
import { getMetaApi, setMetaApi } from '../src/integrations/metaapi/index.js';
import { createMockBroker, setAgentBroker } from '../src/integrations/agentBroker.js';
import { activateSubscription, pauseSubscription } from '../src/services/subscriptions.js';
import { runCopier } from '../src/services/ctraderCopier.js';
import { syncAccountTrades } from '../src/services/sync.js';
import { TradingAccount } from '../src/models/TradingAccount.js';
import { Strategy } from '../src/models/Strategy.js';
import { MasterAccount } from '../src/models/MasterAccount.js';
import { CopiedTrade } from '../src/models/CopiedTrade.js';
import { CtraderFollow, CtraderPosition } from '../src/models/Ctrader.js';

useTestDb();
useTradingEnv();

let ct;
let master;
afterAll(() => {
  setCtrader(null);
  setAgentBroker(null);
});

const api = (s, method, path, body) =>
  request(app)[method](`/api/accounts${path}`).set(bearer(s.token)).send(body);

async function follower({ risk } = {}) {
  setMetaApi(withCtrader(getMetaApi()));
  setAgentBroker((master = createMockBroker()));
  setCtrader((ct = createMockCtrader()));
  await TradingAccount.deleteMany({});
  await CtraderFollow.deleteMany({});
  await CtraderPosition.deleteMany({});
  await CopiedTrade.deleteMany({});
  const { strategy } = await createWorld();
  if (!strategy.masterAccount) {
    const m = await MasterAccount.create({
      label: 'm',
      platform: 'mt5',
      server: 's',
      metaApiAccountId: `master-${strategy._id}`,
    });
    await Strategy.updateOne({ _id: strategy._id }, { masterAccount: m._id });
  }
  const s = await sessionFor();
  const { body: list } = await api(s, 'post', '/ctrader/accounts', { code: 'mock-code' });
  const linked = await api(s, 'post', '/ctrader/link', { ticket: list.ticket, ctid: '900001' });
  expect(linked.status).toBe(201);
  const created = await request(app)
    .post('/api/subscriptions')
    .set(bearer(s.token))
    .send({
      strategyId: String(strategy._id),
      tradingAccountId: linked.body.account.id,
      plan: 'monthly',
      ...(risk ? { risk } : {}),
    });
  expect(created.status).toBe(201);
  await activateSubscription(created.body.subscription.id);
  return { s, account: linked.body.account, subId: created.body.subscription.id };
}

const trade = (extra = {}) =>
  master.order('m', { side: 'buy', symbol: 'EURUSDm', lots: 0.1, stopLoss: 1.08, ...extra });
const held = () => [...ct.book('900001').positions.values()];

describe('cTrader linking', () => {
  it('never exposes tokens and refuses another user’s ticket', async () => {
    const { account } = await follower();
    expect(JSON.stringify(account)).not.toContain('mock-access');
    const stored = await TradingAccount.findById(account.id).select('+ctrader.accessToken');
    expect(stored.ctrader.accessToken.startsWith('v')).toBe(true);
    expect(stored.ctrader.accessToken).not.toContain('mock-access');

    const thief = await sessionFor();
    const mine = await sessionFor();
    const { body } = await api(mine, 'post', '/ctrader/accounts', { code: 'mock-code' });
    const res = await api(thief, 'post', '/ctrader/link', { ticket: body.ticket, ctid: '900001' });
    expect(res.status).toBe(422);
  });
});

describe('cTrader copying', () => {
  it('copies a new trade with its stop, moves the stop, then closes and records it', async () => {
    const { account } = await follower();
    const { positionId } = await trade();
    await runCopier();
    await runCopier();
    expect(held()).toHaveLength(1);
    expect(held()[0]).toMatchObject({ side: 'buy', stopLoss: 1.08, volume: 1_000_000 }); // 0.1 lots

    await master.modifyStop('m', positionId, { stopLoss: 1.085 });
    await runCopier();
    expect(held()[0].stopLoss).toBe(1.085);

    await master.close('m', positionId);
    await runCopier();
    expect(held()).toHaveLength(0);
    const doc = await TradingAccount.findById(account.id);
    await syncAccountTrades(doc);
    const [row] = await CopiedTrade.find({ tradingAccount: doc._id });
    expect(row).toMatchObject({ status: 'closed', net: 500, symbol: 'EURUSD' });
  });

  it('keeps each trade inside the customer’s per-trade limit', async () => {
    await follower({ risk: { maxRiskPerTradePct: 0.1 } });
    await trade();
    await runCopier();
    // $10 at risk over 0.005 of price is 2,000 units.
    expect(held()[0].volume).toBe(200_000);
  });

  it('never leaves a trade without its stop', async () => {
    await follower();
    ct.failAmend = true;
    await trade();
    await runCopier();
    expect(held()).toHaveLength(0);
  });

  it('keeps hold of a trade whose confirmation was lost', async () => {
    await follower();
    ct.loseReply = true;
    await trade();
    await runCopier();
    await runCopier();
    expect(held()).toHaveLength(1);
    expect(held()[0].stopLoss).toBe(1.08);
    expect((await CtraderPosition.findOne()).status).toBe('open');
  });

  it('closes everything and stops at the loss limit', async () => {
    await follower({ risk: { maxDrawdownPct: 20 } });
    await trade();
    await runCopier();
    ct.book('900001').floating = -2500;
    await runCopier();
    expect(held()).toHaveLength(0);
    await trade({ symbol: 'GBPUSDm', stopLoss: 1.26 });
    await runCopier();
    expect(held()).toHaveLength(0);
    expect((await CtraderFollow.findOne()).stoppedAt).toBeInstanceOf(Date);
  });

  it('stops copying when the customer pauses', async () => {
    const { subId } = await follower();
    await pauseSubscription(subId, 'user');
    await trade();
    await runCopier();
    expect(held()).toHaveLength(0);
  });
});
