import { describe, it, expect } from 'vitest';
import request from 'supertest';

// This file runs with admin two-step sign-in switched off. Settings are read at first import.
process.env.ADMIN_REQUIRE_2FA = 'off';

const { app, useTestDb } = await import('./helpers/index.js');
const { sessionFor, useTradingEnv, bearer } = await import('./helpers/trading.js');
const { preflight } = await import('../src/lib/preflight.js');
const { env } = await import('../src/config/env.js');

useTestDb();
useTradingEnv();

describe('admin sign-in without two-step (ADMIN_REQUIRE_2FA=off)', () => {
  it('an admin with a plain password session can use the admin area', async () => {
    const admin = await sessionFor({ role: 'admin' });
    const res = await request(app).get('/api/admin/ping').set(bearer(admin.token));
    expect(res.status).toBe(200);
  });

  it('customers and signed-out callers are still refused', async () => {
    const customer = await sessionFor();
    expect((await request(app).get('/api/admin/ping').set(bearer(customer.token))).status).toBe(
      403,
    );
    expect((await request(app).get('/api/admin/ping')).status).toBe(401);
  });

  it('the launch check says plainly that this is weaker', () => {
    const f = preflight({ ...env, NODE_ENV: 'production' });
    expect(f.find((x) => x.check === 'ADMIN_REQUIRE_2FA').level).toBe('warn');
  });
});
