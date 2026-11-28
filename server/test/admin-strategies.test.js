import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app, useTestDb } from './helpers/index.js';
import { useTradingEnv, sessionFor, adminSession, bearer, uniqueLogin } from './helpers/trading.js';
import { AuditLog } from '../src/models/AuditLog.js';

useTestDb();
const ctx = useTradingEnv();

const post = (s, path, body) =>
  request(app).post(`/api/admin${path}`).set(bearer(s.token)).send(body);
const master = (over = {}) => ({
  label: 'Gold master',
  platform: 'mt5',
  server: 'Master-Live',
  login: uniqueLogin(),
  password: 'master-secret-pw',
  ...over,
});
const strategyBody = (masterAccountId, over = {}) => ({
  name: 'Gold Steady',
  slug: `gold-${Math.random().toString(36).slice(2, 7)}`,
  riskLevel: 2,
  markets: ['XAUUSD'],
  plans: [{ interval: 'monthly', priceUsdCents: 2900 }],
  masterAccountId,
  ...over,
});

describe('admin: master accounts and strategies', () => {
  it('is closed to normal users and anonymous callers', async () => {
    const user = await sessionFor();
    expect((await post(user, '/master-accounts', master())).status).toBe(403);
    expect((await request(app).post('/api/admin/master-accounts').send(master())).status).toBe(401);
    expect(
      (await request(app).get('/api/admin/metaapi/stats').set(bearer(user.token))).status,
    ).toBe(403);
  });

  it('provisions a master without storing or returning its password, and audits it', async () => {
    const admin = await adminSession();
    const res = await post(admin, '/master-accounts', master({ password: 'MASTER-pw-Q7' }));
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toMatch(/MASTER-pw-Q7|metaApiAccountId/);
    const docs = [];
    for (const c of await mongoose.connection.db.collections())
      docs.push(...(await c.find().toArray()));
    expect(JSON.stringify(docs)).not.toContain('MASTER-pw-Q7');
    expect(await AuditLog.countDocuments({ action: 'master.created', actor: admin.user._id })).toBe(
      1,
    );
  });

  it('creates a strategy on a master, with validation and conflict handling', async () => {
    const admin = await adminSession();
    const m = (await post(admin, '/master-accounts', master())).body.master;
    const body = strategyBody(m.id);

    const ok = await post(admin, '/strategies', body);
    expect(ok.status).toBe(201);
    expect(ok.body.strategy).toMatchObject({ slug: body.slug, status: 'draft' });
    expect(ok.body.strategy.copyFactoryStrategyId).toBeTruthy();

    expect(
      (await post(admin, '/strategies', strategyBody(m.id, { slug: 'second' }))).body.error.code,
    ).toBe('master_in_use');
    const m2 = (await post(admin, '/master-accounts', master())).body.master;
    expect(
      (await post(admin, '/strategies', strategyBody(m2.id, { slug: body.slug }))).body.error.code,
    ).toBe('slug_taken');
    expect(
      (await post(admin, '/strategies', strategyBody(m2.id, { slug: 'Bad Slug!' }))).status,
    ).toBe(422);
    expect((await post(admin, '/strategies', strategyBody(m2.id, { riskLevel: 9 }))).status).toBe(
      422,
    );
    expect((await post(admin, '/strategies', strategyBody('a'.repeat(24)))).status).toBe(404);
  });

  it('publishes a strategy to the public catalogue without exposing internals', async () => {
    const admin = await adminSession();
    const m = (await post(admin, '/master-accounts', master())).body.master;
    const s = (await post(admin, '/strategies', strategyBody(m.id, { slug: 'visible-one' }))).body
      .strategy;

    expect((await request(app).get('/api/strategies')).body.strategies).toEqual([]); // drafts are hidden
    expect((await request(app).get('/api/strategies/visible-one')).status).toBe(404);

    expect((await post(admin, `/strategies/${s._id}/status`, { status: 'live' })).status).toBe(200);
    const list = (await request(app).get('/api/strategies')).body.strategies;
    expect(list).toHaveLength(1);
    expect(list[0].slug).toBe('visible-one');
    expect(JSON.stringify(list)).not.toMatch(/copyFactoryStrategyId|masterAccount|botId/);
    expect((await request(app).get('/api/strategies/visible-one')).status).toBe(200);
  });

  it('cannot publish a strategy that has no master', async () => {
    const admin = await adminSession();
    const Strategy = mongoose.model('Strategy');
    const orphan = await Strategy.create({
      name: 'Orphan',
      slug: 'orphan',
      riskLevel: 3,
      markets: ['EURUSD'],
    });
    const res = await post(admin, `/strategies/${orphan._id}/status`, { status: 'live' });
    expect(res.body.error.code).toBe('no_master');
  });

  it('renaming updates the gateway; status changes and edits are audited', async () => {
    const admin = await adminSession();
    const m = (await post(admin, '/master-accounts', master())).body.master;
    const s = (await post(admin, '/strategies', strategyBody(m.id))).body.strategy;
    const update = vi.spyOn(ctx.gw, 'updateStrategy');

    const res = await request(app)
      .patch(`/api/admin/strategies/${s._id}`)
      .set(bearer(admin.token))
      .send({ name: 'Gold Steady II', performanceFeePct: 20 });
    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith(
      s.copyFactoryStrategyId,
      expect.objectContaining({ name: 'Gold Steady II' }),
    );
    expect(
      (
        await request(app)
          .patch(`/api/admin/strategies/${s._id}`)
          .set(bearer(admin.token))
          .send({ slug: 'hack' })
      ).status,
    ).toBe(422); // slug is immutable

    const entry = await AuditLog.findOne({ action: 'strategy.updated' });
    expect(entry.diff.after).toMatchObject({ name: 'Gold Steady II' });
  });

  it('reports MetaApi usage', async () => {
    const admin = await adminSession();
    await post(admin, '/master-accounts', master());
    const res = await request(app).get('/api/admin/metaapi/stats').set(bearer(admin.token));
    expect(res.body).toMatchObject({
      mode: 'mock',
      masterAccounts: 1,
      subscriberAccounts: 0,
      activeAccounts: 1,
    });
  });
});
