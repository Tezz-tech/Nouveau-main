import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app, useTestDb } from './helpers/index.js';
import {
  useTradingEnv,
  sessionFor,
  linkAccount,
  createWorld,
  activeSubscription,
  bearer,
  GOOD,
} from './helpers/trading.js';
import { getQueue } from '../src/queue/index.js';
import { outbox } from '../src/lib/mailer.js';
import { Notification } from '../src/models/Notification.js';
import { TradingAccount } from '../src/models/TradingAccount.js';
import { Subscription } from '../src/models/Subscription.js';
import { env } from '../src/config/env.js';
import { undeployIdleAccounts } from '../src/services/sync.js';

useTestDb();
const ctx = useTradingEnv();

const getAccount = async (s, id) =>
  (await request(app).get(`/api/accounts/${id}`).set(bearer(s.token))).body.account;

describe('linking a broker account', () => {
  it('connects through the job, reports each step live, and saves balances as integer minor units', async () => {
    const s = await sessionFor();
    const res = await linkAccount(s);
    expect(res.status).toBe(202);
    expect(res.body.jobId).toBeTruthy();

    const acc = await getAccount(s, res.body.account.id);
    expect(acc).toMatchObject({
      connectionState: 'connected',
      accountType: 'hedging',
      currency: 'USD',
      brokerName: 'Mock Broker Ltd',
      balance: 1_000_000,
      equity: 1_000_000,
      deployed: true,
    });
    expect(Number.isInteger(acc.balance)).toBe(true);
    expect(acc.metaApiAccountId).toBeUndefined(); // internal ids are never exposed

    const steps = ctx.eventsFor(s.id, 'account:link').map((e) => `${e.step}:${e.status}`);
    expect(steps).toEqual([
      'deploying:running',
      'connecting:running',
      'verifying:running',
      'saving:running',
      'done:done',
    ]);
    expect(ctx.eventsFor(s.id, 'account:updated').at(-1).connectionState).toBe('connected');
    expect(await Notification.countDocuments({ user: s.user._id, type: 'account.connected' })).toBe(
      1,
    );
  });

  it('never stores, queues, logs or emits the trading password', async () => {
    const secret = 'Sup3r-Secret-PW-ZQX-9181';
    const s = await sessionFor();
    const queue = await getQueue();
    const enqueue = vi.spyOn(queue, 'enqueue');

    const res = await linkAccount(s, { password: secret });
    expect(res.status).toBe(202);

    const everywhere = [];
    for (const c of await mongoose.connection.db.collections())
      everywhere.push(...(await c.find().toArray()));
    expect(JSON.stringify(everywhere)).not.toContain(secret);
    expect(JSON.stringify(ctx.events)).not.toContain(secret);
    expect(JSON.stringify(outbox)).not.toContain(secret);
    expect(JSON.stringify(enqueue.mock.calls)).not.toContain(secret);
    expect(JSON.stringify(res.body)).not.toContain(secret);
    expect(Object.keys(TradingAccount.schema.paths).join()).not.toMatch(/password/i);
  });

  it.each([
    ['wrong password', { password: 'wrong-password' }, 'invalid_credentials'],
    ['unknown server', { server: 'Broker-Unknown01' }, 'server_not_found'],
    ['unsupported broker', { server: 'Broker-Unsupported01' }, 'broker_unsupported'],
    ['investor (read-only) password', { password: 'investor-password' }, 'investor_password'],
    ['MT5 netting account', { server: 'Broker-Netting01' }, 'netting_account'],
    ['connection timeout', { login: '12349999' }, 'timeout'],
  ])('%s: clear message with a fix, nothing left running', async (_name, body, code) => {
    const s = await sessionFor();
    const res = await linkAccount(s, body);
    const acc = await getAccount(s, res.body.account.id);
    expect(acc.connectionState).toBe('error');
    expect(acc.lastError.code).toBe(code);

    const failed = ctx.eventsFor(s.id, 'account:link').find((e) => e.status === 'failed');
    expect(failed.code).toBe(code);
    expect(failed.message.length).toBeGreaterThan(10);
    expect(failed.fix.length).toBeGreaterThan(10);
    // Kept but switched off when the customer can fix it (no second adding charge), else removed.
    const fixable = ['invalid_credentials', 'investor_password', 'timeout'].includes(code);
    const mine = [...ctx.raw._accounts.values()].filter((a) => a.role === 'SUBSCRIBER');
    expect(mine.map((a) => a.state)).toEqual(fixable ? ['UNDEPLOYED'] : []);
  });

  it('only treats netting as a problem on MT5 (MT4 is always hedging)', async () => {
    const s = await sessionFor();
    const res = await linkAccount(s, { platform: 'mt4', server: 'Broker-Netting01' });
    expect((await getAccount(s, res.body.account.id)).connectionState).toBe('connected');
  });

  it('rejects an account that is already linked, by anyone', async () => {
    const a = await sessionFor();
    const b = await sessionFor();
    await linkAccount(a, { login: '777001' });
    expect((await linkAccount(b, { login: '777001' })).status).toBe(409);
    expect((await linkAccount(a, { login: '777001' })).status).toBe(409);
  });

  it('requires a verified email and valid input', async () => {
    const unverified = await sessionFor({ emailVerified: false });
    expect((await linkAccount(unverified)).status).toBe(403);
    const s = await sessionFor();
    expect((await linkAccount(s, { login: 'abc' })).status).toBe(422);
    expect((await linkAccount(s, { platform: 'mt6' })).status).toBe(422);
  });

  it('caps the number of linked accounts per user', async () => {
    const s = await sessionFor();
    for (let i = 0; i < env.MAX_ACCOUNTS_PER_USER; i++)
      expect((await linkAccount(s)).status).toBe(202);
    const over = await linkAccount(s);
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('too_many_accounts');
  });

  it('warns when the balance is below the minimum of the strategy being linked for', async () => {
    const { strategy } = await createWorld({ minBalanceCents: 30000 });
    const s = await sessionFor();
    await linkAccount(s, { server: 'Broker-Small01', strategySlug: strategy.slug });
    const done = ctx.eventsFor(s.id, 'account:link').find((e) => e.step === 'done');
    expect(done.balanceWarning).toMatchObject({
      requiredMinor: 30000,
      balanceMinor: 15000,
      currency: 'USD',
    });
  });

  it('lets the user re-enter the password after a failure', async () => {
    const s = await sessionFor();
    const failed = await linkAccount(s, { password: 'wrong-password' });
    const id = failed.body.account.id;
    expect((await getAccount(s, id)).connectionState).toBe('error');

    const retry = await request(app)
      .post(`/api/accounts/${id}/reconnect`)
      .set(bearer(s.token))
      .send({ password: 'the-right-password' });
    expect(retry.status).toBe(202);
    await (await getQueue()).idle();
    expect((await getAccount(s, id)).connectionState).toBe('connected');
    expect(
      (
        await request(app)
          .post(`/api/accounts/${id}/reconnect`)
          .set(bearer(s.token))
          .send({ password: 'x' })
      ).status,
    ).toBe(409); // already connected
  });

  it('retries on the same MetaApi account, so it is not paid for twice', async () => {
    const subscribers = () =>
      [...ctx.raw._accounts.entries()].filter(([, a]) => a.role === 'SUBSCRIBER');
    const s = await sessionFor();
    const before = subscribers().length;
    const first = await linkAccount(s, { login: '7770001', password: 'wrong-password' });
    expect((await getAccount(s, first.body.account.id)).connectionState).toBe('error');
    expect(subscribers()).toHaveLength(before + 1);
    const [id, remote] = subscribers().at(-1);
    expect(remote.state).toBe('UNDEPLOYED');

    // The whole form again, not just the password box.
    const again = await linkAccount(s, { login: '7770001' });
    expect(again.status).toBe(202);
    expect(again.body.account.id).toBe(first.body.account.id);
    expect((await getAccount(s, first.body.account.id)).connectionState).toBe('connected');
    expect(subscribers()).toHaveLength(before + 1);
    expect(subscribers().at(-1)[0]).toBe(id);
  });

  it('keeps accounts private to their owner', async () => {
    const a = await sessionFor();
    const b = await sessionFor();
    const { body } = await linkAccount(a);
    const id = body.account.id;
    expect((await request(app).get(`/api/accounts/${id}`).set(bearer(b.token))).status).toBe(404);
    expect((await request(app).delete(`/api/accounts/${id}`).set(bearer(b.token))).status).toBe(
      404,
    );
    expect((await request(app).get('/api/accounts').set(bearer(b.token))).body.accounts).toEqual(
      [],
    );
  });

  it('disconnecting cancels subscriptions, removes the remote account and keeps history', async () => {
    const { strategy } = await createWorld();
    const s = await sessionFor();
    const { account, subscription } = await activeSubscription(ctx, s, strategy);
    expect(subscription.status).toBe('active');

    const res = await request(app).delete(`/api/accounts/${account.id}`).set(bearer(s.token));
    expect(res.body.cancelledSubscriptions).toBe(1);
    expect((await Subscription.findById(subscription.id)).status).toBe('cancelled');
    expect([...ctx.raw._accounts.values()].filter((a) => a.role === 'SUBSCRIBER')).toHaveLength(0);
    const kept = await TradingAccount.findById(account.id);
    expect(kept.deletedAt).toBeTruthy(); // soft delete: fee statements still need the trades
    expect((await request(app).get('/api/accounts').set(bearer(s.token))).body.accounts).toEqual(
      [],
    );
    // The same broker login can be linked again afterwards.
    expect((await linkAccount(s, { login: kept.login, server: kept.server })).status).toBe(202);
  });
});

describe('MetaApi gateway selection', () => {
  it('uses the mock in tests', () => {
    expect(GOOD.server).toBeTruthy();
    expect(ctx.gw.raw.kind).toBe('mock');
  });
});

describe('a failed link nobody comes back to', () => {
  it('is removed from MetaApi after the idle period', async () => {
    const s = await sessionFor();
    const res = await linkAccount(s, { login: '8880001', password: 'wrong-password' });
    expect((await undeployIdleAccounts()).removed).toBe(0);
    const later = new Date(Date.now() + (env.IDLE_UNDEPLOY_DAYS + 1) * 86_400_000);
    expect((await undeployIdleAccounts({ now: later })).removed).toBe(1);
    expect((await TradingAccount.findById(res.body.account.id)).metaApiAccountId).toBeUndefined();
  });
});
