import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';
import { useTradingEnv, sessionFor, bearer } from './helpers/trading.js';

useTestDb();
useTradingEnv();

const DETAILS = { platform: 'mt5', server: 'Broker-Demo', login: '7001', password: 'pw-123456' };
const call = (s, method, path, body) =>
  request(app)[method](`/api${path}`).set(bearer(s.token)).send(body);

describe('the one-time connection fee', () => {
  it('blocks connecting until $10 is paid, then never asks again', async () => {
    const s = await sessionFor();
    expect((await call(s, 'get', '/billing/connection-fee')).body).toMatchObject({
      due: true,
      usdCents: 1000,
    });
    const refused = await call(s, 'post', '/accounts', DETAILS);
    expect(refused.status).toBe(402);
    expect(refused.body.error.code).toBe('connection_fee_required');

    const checkout = await call(s, 'post', '/billing/connection-fee');
    expect(checkout.status).toBe(201);
    expect(checkout.body.payment).toMatchObject({ purpose: 'connection', usdCents: 1000 });
    const again = await call(s, 'post', '/billing/connection-fee');
    expect(again.body.payment.id).toBe(checkout.body.payment.id);

    await call(s, 'post', `/billing/mock/${checkout.body.payment.id}/complete`, {
      outcome: 'success',
    });
    expect((await call(s, 'get', '/billing/connection-fee')).body.due).toBe(false);
    expect((await call(s, 'post', '/accounts', DETAILS)).status).toBe(202);
    expect((await call(s, 'post', '/billing/connection-fee')).status).toBe(409);
  });
});
