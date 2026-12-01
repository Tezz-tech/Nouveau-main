import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';

useTestDb();

/**
 * Every route the server registers, found by walking the router (not from a hand-kept list), so a
 * new route cannot be added without this test noticing. Each one is called with no credentials:
 * it must be refused, unless it is on the short list of deliberately public routes below.
 */
function collect(stack, prefix = '') {
  const out = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods))
        out.push({
          method: method.toUpperCase(),
          path: (prefix + layer.route.path).replace(/(.)\/$/, '$1'),
        });
    } else if (layer.handle?.stack) {
      out.push(
        ...collect(
          layer.handle.stack,
          prefix + (layer.rawPath && layer.rawPath !== '/' ? layer.rawPath : ''),
        ),
      );
    }
  }
  return out;
}
const routes = collect(app.router.stack);

/**
 * Routes anyone may call, each with the reason. Anything else must answer 401 or 403 when called
 * without credentials. Adding a line here is a security decision: say why.
 */
const PUBLIC = {
  'GET /api/health': 'liveness for the host',
  'POST /api/auth/register': 'sign-up',
  'POST /api/auth/login': 'sign-in',
  'POST /api/auth/refresh': 'uses the httpOnly refresh cookie',
  'POST /api/auth/logout': 'uses the refresh cookie, always succeeds',
  'POST /api/auth/verify-email': 'emailed one-time token',
  'POST /api/auth/forgot-password': 'always answers the same',
  'POST /api/auth/reset-password': 'emailed one-time token',
  'POST /api/auth/unlock': 'emailed one-time token',
  'GET /api/strategies': 'public marketplace (stats only)',
  'GET /api/strategies/showcase': 'public site: real track records, closed trades delayed',
  'GET /api/strategies/:slug': 'public strategy page',
  'GET /api/public': 'footer text, maintenance flag, allowed countries',
  'GET /api/public/content/:doc': 'legal pages',
  'GET /api/public/track-record': 'public prediction track record (settled calls only)',
  'POST /api/webhooks/:provider': 'authenticated by the provider signature over the raw body',
};

const fill = (p) =>
  p.replace(/:[A-Za-z]+/g, (m) =>
    m === ':provider'
      ? 'paystack'
      : m === ':slug'
        ? 'gold'
        : m === ':doc'
          ? 'terms'
          : '507f1f77bcf86cd799439011',
  );
/** Call a route as the test would, optionally signed in. */
function call(r, token) {
  const start = request(app)[r.method.toLowerCase()](fill(r.path));
  const withAuth = token ? start.set('Authorization', `Bearer ${token}`) : start;
  return r.method === 'GET' ? withAuth : withAuth.send({});
}
const label = (r) => `${r.method} ${r.path}`;

describe('route inventory', () => {
  it('finds the routes (a walk that finds nothing would pass every check)', () => {
    expect(routes.length).toBeGreaterThan(120);
    expect(routes.map(label)).toContain('POST /api/admin/kill-switch');
    expect(routes.map(label)).toContain('POST /api/bot/v1/predictions');
    expect(routes.map(label)).toContain('GET /api/me/export/trades.csv');
  });

  it('every public route on the list really exists (no stale entries)', () => {
    const have = new Set(routes.map(label));
    for (const k of Object.keys(PUBLIC)) expect(have.has(k), k).toBe(true);
  });

  const protectedRoutes = routes.filter((r) => !(label(r) in PUBLIC));

  it.each(protectedRoutes.map((r) => [label(r), r]))(
    '%s refuses callers with no credentials',
    async (_name, r) => {
      const res = await call(r);
      expect([401, 403], `${label(r)} answered ${res.status}`).toContain(res.status);
    },
  );

  it('admin routes also refuse a signed-in customer', async () => {
    const { sessionFor } = await import('./helpers/trading.js');
    const s = await sessionFor();
    const admin = routes.filter((r) => r.path.startsWith('/api/admin'));
    expect(admin.length).toBeGreaterThan(40);
    for (const r of admin) {
      const res = await call(r, s.token);
      expect(res.status, label(r)).toBe(403);
    }
  });
});
