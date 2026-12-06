import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { useTestDb, uniqueEmail } from './helpers/index.js';
import { errorHandler } from '../src/middleware/error.js';

useTestDb();

describe('rate limits (switched off in other tests, so checked here with them on)', () => {
  it('stop repeated sign-in attempts from one address, with a plain message', async () => {
    const app = createApp({ rateLimits: true });
    const attempt = () =>
      request(app)
        .post('/api/auth/login')
        .send({ email: uniqueEmail(), password: 'wrong-password-1' });
    const statuses = [];
    for (let i = 0; i < 22; i++) statuses.push((await attempt()).status);
    expect(statuses.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(20)).toEqual([429, 429]);
    const blocked = await attempt();
    expect(blocked.body.error.code).toBe('rate_limited');
    expect(blocked.headers['ratelimit']).toBeDefined();
  }, 90_000);

  it('are stricter on payments and account linking than on ordinary calls', async () => {
    const app = createApp({ rateLimits: true });
    // Not signed in, so these answer 401 until the limiter says 429. The limiter runs after
    // authentication on these routes, so count against a signed-in user instead.
    const { sessionFor, bearer } = await import('./helpers/trading.js');
    const s = await sessionFor();
    const seen = [];
    for (let i = 0; i < 12; i++)
      seen.push(
        (
          await request(app)
            .post('/api/billing/checkout')
            .set(bearer(s.token))
            .send({ subscriptionId: '507f1f77bcf86cd799439011', provider: 'paystack' })
        ).status,
      );
    expect(seen.filter((x) => x === 429).length).toBeGreaterThanOrEqual(2);
    // An ordinary read is nowhere near its limit after the same number of calls.
    for (let i = 0; i < 12; i++)
      expect((await request(app).get('/api/me').set(bearer(s.token))).status).toBe(200);
  });
});

describe('browser access', () => {
  const app = createApp();
  it('allows the configured site and no other origin', async () => {
    const ok = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const bad = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses to refresh a session when asked from another origin', async () => {
    const res = await request(app).post('/api/auth/refresh').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('bad_origin');
  });

  it('sends the standard protective headers and hides the framework', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toMatch(/default-src 'self'/);
  });

  it('turns mongo operator injection into nothing', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(422);
  });

  it('refuses an oversized body', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'a@b.co', password: 'x'.repeat(200_000) });
    expect(res.status).toBe(413);
  });
});

describe('errors in production', () => {
  async function respond(err, nodeEnv) {
    vi.resetModules();
    vi.doMock('../src/config/env.js', async (orig) => ({
      env: { ...(await orig()).env, NODE_ENV: nodeEnv },
    }));
    const { errorHandler: handler } = await import('../src/middleware/error.js');
    let out;
    const res = {
      status(code) {
        out = { code };
        return this;
      },
      json(body) {
        out.body = body;
      },
    };
    const { AppError: Fresh } = await import('../src/lib/errors.js');
    handler(
      typeof err === 'function' ? err(Fresh) : err,
      { id: 'req-1', log: { error() {} } },
      res,
      () => {},
    );
    vi.doUnmock('../src/config/env.js');
    return out;
  }

  it('never shows a stack trace or the real message of a server error', async () => {
    const boom = new Error('Cannot read secret of undefined at /srv/app/services/billing.js:88');
    const prod = await respond(boom, 'production');
    expect(prod.code).toBe(500);
    expect(JSON.stringify(prod.body)).not.toMatch(/billing\.js|stack|Cannot read/);
    expect(prod.body.error.message).toBe('Something went wrong');
    expect(prod.body.error.requestId).toBe('req-1');
  });

  it('still tells a customer why a request they got wrong was refused', async () => {
    const out = await respond(
      (E) => new E(409, 'not_payable', 'This does not need a payment.'),
      'production',
    );
    expect(out.body.error).toMatchObject({
      code: 'not_payable',
      message: 'This does not need a payment.',
    });
  });

  it('exports the handler (a sanity check that the module under test is the real one)', () => {
    expect(typeof errorHandler).toBe('function');
  });
});
