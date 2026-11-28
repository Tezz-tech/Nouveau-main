import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { createPaystack } from '../src/integrations/payments/paystack.js';
import { createNowPayments, mapPayment } from '../src/integrations/payments/nowpayments.js';
import { sortKeys, nowpaymentsSignature } from '../src/integrations/payments/signing.js';
import { WebhookRejected, PaymentProviderError } from '../src/integrations/payments/errors.js';

/** A fake fetch that records requests and replies with queued responses. */
function fakeFetch(...replies) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, ...init, json: init.body ? JSON.parse(init.body) : undefined });
    const r = replies.shift() ?? { status: 200, body: {} };
    if (r instanceof Error) throw r;
    return { ok: r.status < 400, status: r.status, json: async () => r.body };
  };
  fn.calls = calls;
  return fn;
}

const payment = {
  _id: 'pid1',
  amount: 4_640_000,
  currency: 'NGN',
  usdCents: 2900,
  reference: 'nvabc',
  plan: 'monthly',
  purpose: 'subscription',
};

describe('Paystack live adapter (call shapes from the OpenAPI spec)', () => {
  it('initialises a transaction in kobo with our reference', async () => {
    const f = fakeFetch({
      status: 200,
      body: {
        status: true,
        data: {
          authorization_url: 'https://checkout.paystack.com/x',
          access_code: 'ac1',
          reference: 'nvabc',
        },
      },
    });
    const ps = createPaystack({ secret: 'sk_test_x', fetch: f });
    const out = await ps.createCheckout(payment, {
      email: 'a@b.co',
      callbackUrl: 'https://app/return',
    });
    const c = f.calls[0];
    expect(c.url).toBe('https://api.paystack.co/transaction/initialize');
    expect(c.method).toBe('POST');
    expect(c.headers.Authorization).toBe('Bearer sk_test_x');
    expect(c.json).toMatchObject({
      email: 'a@b.co',
      amount: 4_640_000,
      currency: 'NGN',
      reference: 'nvabc',
      callback_url: 'https://app/return',
    });
    expect(Number.isInteger(c.json.amount)).toBe(true);
    expect(out).toEqual({ providerRef: 'ac1', checkoutUrl: 'https://checkout.paystack.com/x' });
  });

  it('verifies by reference and reads the reusable authorization', async () => {
    const f = fakeFetch({
      status: 200,
      body: {
        status: true,
        data: {
          status: 'success',
          reference: 'nvabc',
          amount: 4_640_000,
          currency: 'NGN',
          authorization: {
            authorization_code: 'AUTH_x',
            signature: 'SIG_1',
            brand: 'visa',
            last4: '4081',
            exp_month: '12',
            exp_year: '2030',
            bank: 'B',
            reusable: true,
          },
        },
      },
    });
    const r = await createPaystack({ secret: 's', fetch: f }).verify(payment);
    expect(f.calls[0].url).toBe('https://api.paystack.co/transaction/verify/nvabc');
    expect(f.calls[0].method).toBe('GET');
    expect(r).toMatchObject({ status: 'succeeded', amount: 4_640_000, currency: 'NGN' });
    expect(r.authorization).toMatchObject({
      code: 'AUTH_x',
      signature: 'SIG_1',
      last4: '4081',
      reusable: true,
    });
  });

  it('maps statuses, treating "abandoned" as still waiting', async () => {
    for (const [status, expected] of [
      ['failed', 'failed'],
      ['abandoned', 'pending'],
      ['reversed', 'refunded'],
      ['ongoing', 'pending'],
    ]) {
      const f = fakeFetch({
        status: 200,
        body: { status: true, data: { status, reference: 'nvabc' } },
      });
      expect((await createPaystack({ secret: 's', fetch: f }).verify(payment)).status).toBe(
        expected,
      );
    }
  });

  it('charges a saved authorization', async () => {
    const f = fakeFetch({
      status: 200,
      body: {
        status: true,
        data: { status: 'success', amount: 4_640_000, currency: 'NGN', reference: 'nvabc' },
      },
    });
    const r = await createPaystack({ secret: 's', fetch: f }).chargeSaved(payment, {
      email: 'a@b.co',
      authorizationCode: 'AUTH_x',
    });
    expect(f.calls[0].url).toBe('https://api.paystack.co/transaction/charge_authorization');
    expect(f.calls[0].json).toMatchObject({
      authorization_code: 'AUTH_x',
      email: 'a@b.co',
      amount: 4_640_000,
      currency: 'NGN',
      reference: 'nvabc',
    });
    expect(r.status).toBe('succeeded');
  });

  it('classifies failures and retries only reads', async () => {
    const down = fakeFetch(
      { status: 503, body: { message: 'x' } },
      { status: 200, body: { status: true, data: { status: 'success', reference: 'nvabc' } } },
    );
    expect((await createPaystack({ secret: 's', fetch: down }).verify(payment)).status).toBe(
      'succeeded',
    ); // retried once
    expect(down.calls).toHaveLength(2);

    const init = fakeFetch({ status: 503, body: {} }, { status: 200, body: {} });
    await expect(
      createPaystack({ secret: 's', fetch: init }).createCheckout(payment, { email: 'a@b.co' }),
    ).rejects.toMatchObject({ code: 'provider_unavailable', transient: true });
    expect(init.calls).toHaveLength(1); // not retried: a second initialize could double-charge

    const bad = fakeFetch({ status: 400, body: { status: false, message: 'Invalid key' } });
    await expect(createPaystack({ secret: 's', fetch: bad }).verify(payment)).rejects.toMatchObject(
      { code: 'provider_rejected', transient: false },
    );

    const net = fakeFetch(new Error('ECONNRESET'));
    await expect(
      createPaystack({ secret: 's', fetch: net }).chargeSaved(payment, {
        email: 'a',
        authorizationCode: 'x',
      }),
    ).rejects.toBeInstanceOf(PaymentProviderError);
  });

  it('checks the webhook signature against the raw body (HMAC-SHA512 of the secret key)', () => {
    const ps = createPaystack({ secret: 'sk_test_secret', fetch: fakeFetch() });
    const raw = Buffer.from('{"event":"charge.success","data":{"reference":"nvabc"}}');
    const sig = createHmac('sha512', 'sk_test_secret').update(raw).digest('hex'); // computed independently
    expect(ps.parseWebhook(raw, { 'x-paystack-signature': sig })).toEqual({
      type: 'charge.success',
      reference: 'nvabc',
    });
    expect(() => ps.parseWebhook(raw, {})).toThrow(WebhookRejected);
    expect(() => ps.parseWebhook(raw, { 'x-paystack-signature': sig.replace(/.$/, '0') })).toThrow(
      WebhookRejected,
    );
    expect(() =>
      ps.parseWebhook(Buffer.from(raw.toString() + ' '), { 'x-paystack-signature': sig }),
    ).toThrow(WebhookRejected);
  });
});

describe('NOWPayments live adapter (call shapes from the Postman docs)', () => {
  const np = (f, extra = {}) =>
    createNowPayments({ apiKey: 'key1', ipnSecret: 'ipn-secret', fetch: f, ...extra });

  it('creates a payment with a chosen coin and returns address and amount', async () => {
    const f = fakeFetch({
      status: 200,
      body: {
        payment_id: '5745459419',
        payment_status: 'waiting',
        pay_address: 'TXYZ',
        pay_amount: 29.1,
        pay_currency: 'usdttrc20',
        network: 'trx',
        expiration_estimate_date: '2030-01-01T00:00:00.000Z',
      },
    });
    const out = await np(f).createCheckout(payment, {
      ipnUrl: 'https://api/x/ipn',
      payCurrency: 'usdttrc20',
    });
    const c = f.calls[0];
    expect(c.url).toBe('https://api.nowpayments.io/v1/payment');
    expect(c.headers['x-api-key']).toBe('key1');
    expect(c.json).toEqual({
      price_amount: 29,
      price_currency: 'usd',
      order_id: 'nvabc',
      order_description: 'Nouveau monthly subscription',
      ipn_callback_url: 'https://api/x/ipn',
      pay_currency: 'usdttrc20',
    });
    expect(out.crypto).toMatchObject({
      payAddress: 'TXYZ',
      payAmount: '29.1',
      payCurrency: 'usdttrc20',
      providerPaymentId: '5745459419',
    });
    expect(out.expiresAt).toEqual(new Date('2030-01-01T00:00:00.000Z'));
  });

  it('creates a hosted invoice when no coin is chosen', async () => {
    const f = fakeFetch({
      status: 200,
      body: { id: '4522625843', invoice_url: 'https://nowpayments.io/payment/?iid=4522625843' },
    });
    const out = await np(f).createCheckout(payment, {
      callbackUrl: 'https://app/return',
      ipnUrl: 'https://api/ipn',
    });
    expect(f.calls[0].url).toBe('https://api.nowpayments.io/v1/invoice');
    expect(f.calls[0].json).toMatchObject({
      price_amount: 29,
      success_url: 'https://app/return',
      cancel_url: 'https://app/return',
      order_id: 'nvabc',
    });
    expect(out).toEqual({
      providerRef: '4522625843',
      checkoutUrl: 'https://nowpayments.io/payment/?iid=4522625843',
    });
  });

  it('uses the sandbox host when asked', async () => {
    const f = fakeFetch({ status: 200, body: { id: '1', invoice_url: 'u' } });
    await np(f, { sandbox: true }).createCheckout(payment, {});
    expect(f.calls[0].url).toMatch(/^https:\/\/api-sandbox\.nowpayments\.io\/v1\/invoice$/);
  });

  it('reads payment status and refuses an order id that is not ours', async () => {
    const ok = fakeFetch({
      status: 200,
      body: {
        payment_id: 77,
        payment_status: 'finished',
        price_amount: 29,
        price_currency: 'usd',
        pay_amount: 29,
        actually_paid: 29,
        pay_currency: 'usdttrc20',
        order_id: 'nvabc',
      },
    });
    const r = await np(ok).verify(payment, { providerPaymentId: '77' });
    expect(ok.calls[0].url).toBe('https://api.nowpayments.io/v1/payment/77');
    expect(r).toMatchObject({ status: 'succeeded', amount: 2900, currency: 'USD' });
    const other = fakeFetch({
      status: 200,
      body: { payment_id: 77, payment_status: 'finished', order_id: 'someone-else' },
    });
    await expect(np(other).verify(payment, { providerPaymentId: '77' })).rejects.toThrow(
      /mismatch/,
    );
    expect((await np(fakeFetch()).verify(payment)).status).toBe('pending'); // invoice not paid yet: no payment id
  });

  it('maps every documented payment_status', () => {
    const s = (payment_status, extra = {}) =>
      mapPayment({ payment_status, pay_amount: 10, actually_paid: 10, ...extra }).status;
    expect(s('waiting')).toBe('pending');
    expect(s('confirming')).toBe('pending');
    expect(s('confirmed')).toBe('pending');
    expect(s('sending')).toBe('pending');
    expect(s('partially_paid', { actually_paid: 4 })).toBe('partial');
    expect(s('finished')).toBe('succeeded');
    expect(s('failed')).toBe('failed');
    expect(s('refunded')).toBe('refunded');
    expect(s('expired')).toBe('expired');
    expect(s('something_new')).toBe('pending');
    // "finished" but short is still short
    expect(s('finished', { actually_paid: 9 })).toBe('partial');
    expect(
      mapPayment({ payment_status: 'finished', pay_amount: 10, actually_paid: 12 }).crypto.overpaid,
    ).toBe(true);
  });

  it('classifies provider errors', async () => {
    const cur = fakeFetch({ status: 400, body: { message: 'Currency not supported' } });
    await expect(np(cur).createCheckout(payment, { payCurrency: 'x' })).rejects.toMatchObject({
      code: 'unsupported_currency',
    });
    const min = fakeFetch({ status: 400, body: { message: 'amount is less than minimal' } });
    await expect(np(min).createCheckout(payment, { payCurrency: 'btc' })).rejects.toMatchObject({
      code: 'amount_too_small',
    });
    const rate = fakeFetch({ status: 429, body: {} });
    await expect(np(rate).createCheckout(payment, {})).rejects.toMatchObject({ transient: true });
  });

  it('verifies the IPN signature: HMAC-SHA512 of the key-sorted JSON with the IPN secret', () => {
    const body = {
      payment_status: 'finished',
      payment_id: 5,
      order_id: 'nvabc',
      nested: { z: 1, a: 2 },
      actually_paid: 29,
    };
    // Independent implementation of the documented algorithm:
    const sorted = JSON.stringify(sortKeys(body));
    expect(sorted).toBe(
      '{"actually_paid":29,"nested":{"a":2,"z":1},"order_id":"nvabc","payment_id":5,"payment_status":"finished"}',
    );
    const sig = createHmac('sha512', 'ipn-secret').update(sorted).digest('hex');
    expect(nowpaymentsSignature('ipn-secret', body)).toBe(sig);
    const adapter = np(fakeFetch());
    const raw = Buffer.from(JSON.stringify(body));
    expect(adapter.parseWebhook(raw, { 'x-nowpayments-sig': sig })).toEqual({
      type: 'finished',
      reference: 'nvabc',
      providerPaymentId: '5',
    });
    expect(() => adapter.parseWebhook(raw, {})).toThrow(WebhookRejected);
    expect(() => adapter.parseWebhook(raw, { 'x-nowpayments-sig': 'ab' })).toThrow(WebhookRejected);
    expect(() => adapter.parseWebhook(Buffer.from('nope'), { 'x-nowpayments-sig': sig })).toThrow(
      /malformed/,
    );
    const forged = Buffer.from(JSON.stringify({ ...body, actually_paid: 9999 }));
    expect(() => adapter.parseWebhook(forged, { 'x-nowpayments-sig': sig })).toThrow(
      WebhookRejected,
    );
  });
});
