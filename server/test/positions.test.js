import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';
import {
  useTradingEnv,
  sessionFor,
  adminSession,
  createWorld,
  activeSubscription,
  bearer,
} from './helpers/trading.js';
import { usePredictionsEnv } from './helpers/phase7.js';
import { AgentTrade } from '../src/models/AgentTrade.js';
import { CopiedTrade } from '../src/models/CopiedTrade.js';
import { AiCall } from '../src/models/BotEngine.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { setAi, AI_NAME, getAi } from '../src/services/ai.js';
import { aiUsage } from '../src/services/botEngine.js';

useTestDb();
useTradingEnv();
usePredictionsEnv();

const admin = (token, method, path) => request(app)[method](`/api/admin${path}`).set(bearer(token));

async function customerWithTrade() {
  const ctx = await createWorld();
  const session = await sessionFor();
  const { account } = await activeSubscription(ctx, session, ctx.strategy);
  const sub = await (
    await import('../src/models/Subscription.js')
  ).Subscription.findOne({
    user: session.id,
  });
  await CopiedTrade.create({
    tradingAccount: account.id,
    user: session.id,
    strategy: ctx.strategy._id,
    subscription: sub._id,
    externalId: 'pos-1',
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 0.1,
    openPrice: 2000,
    openTime: new Date(),
    net: -2500,
    profit: -2500,
    currency: 'USD',
    status: 'open',
  });
  return session;
}

describe('a customer’s open trades, for the admin', () => {
  beforeEach(() => setAi(null));

  it('shows paginated closed trade history only to admins', async () => {
    const customer = await customerWithTrade();
    const open = await CopiedTrade.findOne({ user: customer.id, status: 'open' });
    const base = open.toObject();
    delete base._id;
    delete base.createdAt;
    delete base.updatedAt;
    const now = Date.now();
    await CopiedTrade.insertMany(
      Array.from({ length: 3 }, (_, i) => {
        const closeTime = new Date(now - i * 60_000);
        return {
          ...base,
          externalId: `closed-${i}`,
          openTime: new Date(closeTime.getTime() - 3_600_000),
          closeTime,
          closePrice: 2010 + i,
          status: 'closed',
          net: 500 - i * 100,
        };
      }),
    );

    const boss = await adminSession();
    const first = await admin(boss.token, 'get', `/users/${customer.id}/trades?limit=2`);
    expect(first.status).toBe(200);
    expect(first.body.trades).toHaveLength(2);
    expect(first.body.trades[0]).toMatchObject({
      strategy: expect.any(String),
      account: expect.stringContaining('#'),
      symbol: 'XAUUSD',
      closePrice: expect.any(Number),
    });
    expect(first.body.next).toBeTruthy();

    const { openTime, id } = first.body.next;
    const second = await admin(
      boss.token,
      'get',
      `/users/${customer.id}/trades?limit=2&before=${encodeURIComponent(openTime)}&beforeId=${id}`,
    );
    expect(second.body.trades).toHaveLength(1);
    expect(new Set([...first.body.trades, ...second.body.trades].map((t) => t.id)).size).toBe(3);

    expect(
      (await request(app).get(`/api/admin/users/${customer.id}/trades`).set(bearer(customer.token)))
        .status,
    ).toBe(403);
  });

  it('lists every closed trade for the admin, customers and AI agent apart', async () => {
    const customer = await customerWithTrade();
    await CopiedTrade.updateOne(
      { user: customer.id },
      { status: 'closed', closeTime: new Date(), closePrice: 1990 },
    );
    await AgentTrade.create({
      symbol: 'EURUSD',
      side: 'sell',
      status: 'closed',
      lots: 0.2,
      closedAt: new Date(),
      profit: 12.5,
    });
    const boss = await adminSession();
    const copied = await admin(boss.token, 'get', '/trades');
    expect(copied.body.trades).toHaveLength(1);
    expect(copied.body.trades[0]).toMatchObject({
      userId: customer.id,
      symbol: 'XAUUSD',
      net: -2500,
    });
    const own = await admin(boss.token, 'get', '/trades?source=agent');
    expect(own.body.trades).toMatchObject([{ symbol: 'EURUSD', volume: 0.2, net: 12.5 }]);
    expect(copied.body.summary).toEqual([
      { currency: 'USD', trades: 1, wins: 0, profit: 0, loss: -2500, net: -2500 },
    ]);
    expect(own.body.summary).toMatchObject([{ wins: 1, profit: 1250, net: 1250 }]);
    expect((await admin(customer.token, 'get', '/trades')).status).toBe(403);
  });

  it("gives a customer their own closed trades and nobody else's", async () => {
    const customer = await customerWithTrade();
    await CopiedTrade.updateOne(
      { user: customer.id },
      { status: 'closed', closeTime: new Date(), closePrice: 1990 },
    );
    const mine = await request(app).get('/api/me/trades').set(bearer(customer.token));
    expect(mine.body.trades).toMatchObject([{ symbol: 'XAUUSD', net: -2500 }]);
    const other = await sessionFor();
    const theirs = await request(app).get('/api/me/trades').set(bearer(other.token));
    expect(theirs.body.trades).toEqual([]);
    expect(mine.body.summary).toMatchObject([{ trades: 1, net: -2500 }]);
    expect(theirs.body.summary).toEqual([]);
    expect((await request(app).get('/api/me/trades')).status).toBe(401);
  });

  it('shows the accounts and open positions, and customers cannot call it', async () => {
    const customer = await customerWithTrade();
    const boss = await adminSession();
    const res = await admin(boss.token, 'get', `/users/${customer.id}/positions`);
    expect(res.status).toBe(200);
    expect(res.body.accounts).toHaveLength(1);
    expect(res.body.open.map((t) => t.symbol)).toContain('XAUUSD');
    expect(
      (
        await request(app)
          .get(`/api/admin/users/${customer.id}/positions`)
          .set(bearer(customer.token))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/admin/users/${customer.id}/advice`)
          .set(bearer(customer.token))
      ).status,
    ).toBe(403);
  });

  it('asks the AI, sends it numbers only, logs the call and the audit entry', async () => {
    const customer = await customerWithTrade();
    const boss = await adminSession();
    let prompt = '';
    setAi({
      kind: 'mock',
      model: 'mock',
      call: async (a) => {
        prompt = a.prompt;
        return {
          data: {
            headline: 'One gold trade is down a little.',
            status: 'watch',
            suggestions: [{ action: 'hold', detail: 'Within normal range.', symbol: 'XAUUSD' }],
            risks: [],
          },
          usage: { prompt: 10, output: 10 },
        };
      },
    });
    const res = await admin(boss.token, 'post', `/users/${customer.id}/advice`);
    expect(res.status).toBe(200);
    expect(res.body.advice.status).toBe('watch');
    expect(prompt).toContain('XAUUSD');
    const me = await (await import('../src/models/User.js')).User.findById(customer.id);
    expect(prompt).not.toContain(me.email);
    expect(prompt).not.toContain(me.name);
    expect(await AiCall.countDocuments({ kind: 'advice', ok: true })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'user.ai_advice' })).toBe(1);
  });

  it('works in mock mode too, and a customer with no account gets a clear answer', async () => {
    const customer = await customerWithTrade();
    const boss = await adminSession();
    const ok = await admin(boss.token, 'post', `/users/${customer.id}/advice`);
    expect(ok.status).toBe(200);
    expect(ok.body.advice.suggestions.length).toBeGreaterThan(0);
    const empty = await sessionFor();
    const none = await admin(boss.token, 'post', `/users/${empty.id}/advice`);
    expect(none.status).toBe(409);
    expect(none.body.error.code).toBe('no_accounts');
  });

  it('when the AI fails, the admin sees a plain message that never names the provider', async () => {
    const customer = await customerWithTrade();
    const boss = await adminSession();
    setAi({
      kind: 'live',
      model: 'gemini-2.5-flash',
      call: async () => {
        throw new Error('models/gemini-2.5-flash is overloaded (Google AI)');
      },
    });
    const res = await admin(boss.token, 'post', `/users/${customer.id}/advice`);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.body).toLowerCase()).not.toContain('gemini');
    const logged = await AiCall.findOne({ ok: false });
    expect(logged.error.toLowerCase()).not.toMatch(/gemini|google/);
    const usage = await aiUsage();
    expect(usage.name).toBe(AI_NAME);
    expect(JSON.stringify(usage).toLowerCase()).not.toContain('gemini');
    expect(getAi().kind).toBe('live');
  });
});
