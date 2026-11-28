import { PaymentProviderError, WebhookRejected } from './errors.js';
import { mapPayment } from './nowpayments.js';
import { paystackSignature, nowpaymentsSignature, signatureMatches } from './signing.js';

export const MOCK_PAYSTACK_SECRET = 'mock-paystack-secret';
export const MOCK_IPN_SECRET = 'mock-nowpayments-ipn-secret';

/** Rough USD prices used to turn a USD amount into a crypto amount in the mock. */
const MOCK_USD_PRICE = { btc: 65000, eth: 3200, usdttrc20: 1, usdterc20: 1 };

/**
 * Mock payment providers. They keep their state in memory and implement the same interface as the
 * live adapters, including real signature checking, so the webhook route is exercised exactly as in
 * production. `simulate` plays the part of the provider: it changes the payment's state and returns
 * the signed webhook request the provider would send.
 *
 * Mock Paystack cards: a successful checkout saves a card. `success_card_declines` saves a card that
 * is declined when charged again (to test past-due handling).
 * @param {{clientUrl: string}} opts
 */
export function createMockPayments({ clientUrl }) {
  const state = new Map(); // reference -> provider-side record
  let seq = 0;
  const next = () => ++seq;

  const paystack = {
    name: 'paystack',
    kind: 'mock',

    async createCheckout(payment) {
      state.set(payment.reference, {
        provider: 'paystack',
        status: 'pending',
        amount: payment.amount,
        currency: payment.currency,
      });
      return {
        providerRef: `mock_access_${next()}`,
        checkoutUrl: `${clientUrl}/app/billing/mock-checkout?paymentId=${payment._id}`,
      };
    },

    async verify(payment) {
      const s = state.get(payment.reference);
      if (!s) return { status: 'pending' };
      const out = { amount: s.amount, currency: s.currency, providerRef: payment.reference };
      if (s.status === 'success')
        return { ...out, status: 'succeeded', authorization: s.authorization };
      if (s.status === 'failed') return { ...out, status: 'failed', note: s.note ?? 'Declined' };
      return { status: 'pending' };
    },

    async chargeSaved(payment, { authorizationCode }) {
      const declined = authorizationCode.includes('declines');
      state.set(payment.reference, {
        provider: 'paystack',
        status: declined ? 'failed' : 'success',
        amount: payment.amount,
        currency: payment.currency,
        note: declined ? 'Insufficient funds' : undefined,
      });
      return declined
        ? {
            status: 'failed',
            amount: payment.amount,
            currency: payment.currency,
            note: 'Insufficient funds',
          }
        : {
            status: 'succeeded',
            amount: payment.amount,
            currency: payment.currency,
            providerRef: payment.reference,
          };
    },

    parseWebhook(rawBody, headers) {
      if (
        !signatureMatches(
          paystackSignature(MOCK_PAYSTACK_SECRET, rawBody),
          headers['x-paystack-signature'],
        )
      )
        throw new WebhookRejected('bad signature');
      let event;
      try {
        event = JSON.parse(rawBody.toString('utf8'));
      } catch {
        throw new WebhookRejected('malformed body', 400);
      }
      return { type: String(event.event), reference: event.data?.reference };
    },
  };

  const nowpayments = {
    name: 'nowpayments',
    kind: 'mock',

    async createCheckout(payment, { payCurrency }) {
      const asset = payCurrency ?? undefined;
      if (asset && !(asset in MOCK_USD_PRICE))
        throw new PaymentProviderError('unsupported_currency', `mock: unsupported ${asset}`);
      const id = `mockpay_${next()}`;
      const record = {
        provider: 'nowpayments',
        status: 'waiting',
        usd: payment.usdCents / 100,
        payCurrency: asset,
        id: asset ? id : undefined,
        invoiceId: id,
        payAmount: asset ? (payment.usdCents / 100 / MOCK_USD_PRICE[asset]).toFixed(8) : undefined,
        actuallyPaid: 0,
        orderId: payment.reference,
      };
      state.set(payment.reference, record);
      if (!asset) {
        return {
          providerRef: id,
          checkoutUrl: `${clientUrl}/app/billing/mock-checkout?paymentId=${payment._id}`,
        };
      }
      return {
        providerRef: id,
        expiresAt: new Date(Date.now() + 60 * 60_000),
        crypto: {
          providerPaymentId: id,
          payAddress: `mock-${asset}-address-${id}`,
          payAmount: record.payAmount,
          payCurrency: asset,
          network: asset,
        },
      };
    },

    async verify(payment) {
      const s = state.get(payment.reference);
      if (!s || s.status === 'waiting') return { status: 'pending' };
      return mapPayment(toRaw(s));
    },

    chargeSaved: undefined,

    parseWebhook(rawBody, headers) {
      let body;
      try {
        body = JSON.parse(rawBody.toString('utf8'));
      } catch {
        throw new WebhookRejected('malformed body', 400);
      }
      if (
        !signatureMatches(nowpaymentsSignature(MOCK_IPN_SECRET, body), headers['x-nowpayments-sig'])
      )
        throw new WebhookRejected('bad signature');
      return {
        type: String(body.payment_status),
        reference: body.order_id,
        providerPaymentId: String(body.payment_id),
      };
    },
  };

  /** A record as NOWPayments' GET /payment/:id would return it. */
  function toRaw(s) {
    return {
      payment_id: s.id ?? s.invoiceId,
      payment_status: s.status,
      price_amount: s.usd,
      price_currency: 'usd',
      pay_amount: s.payAmount != null ? Number(s.payAmount) : undefined,
      actually_paid: s.actuallyPaid,
      pay_currency: s.payCurrency,
      order_id: s.orderId,
    };
  }

  /**
   * Play the provider: apply an outcome to a payment and return the webhook it would send.
   * @returns {{provider: string, body: Buffer, headers: object}}
   */
  function simulate(payment, outcome) {
    const s = state.get(payment.reference);
    if (!s) throw new PaymentProviderError('provider_rejected', 'mock: unknown reference');
    if (payment.provider === 'paystack') {
      if (outcome === 'failed') Object.assign(s, { status: 'failed', note: 'Declined' });
      else {
        const declines = outcome === 'success_card_declines';
        Object.assign(s, {
          status: 'success',
          authorization: {
            code: `AUTH_mock_${declines ? 'declines_' : ''}${next()}`,
            signature: `SIG_mock_${payment.user}_${declines ? 'bad' : 'good'}`,
            brand: 'visa',
            last4: '4081',
            expMonth: '12',
            expYear: '2030',
            bank: 'TEST BANK',
            reusable: true,
          },
        });
      }
      const body = Buffer.from(
        JSON.stringify({
          event: s.status === 'success' ? 'charge.success' : 'charge.failed',
          data: { reference: payment.reference, status: s.status },
        }),
      );
      return {
        provider: 'paystack',
        body,
        headers: { 'x-paystack-signature': paystackSignature(MOCK_PAYSTACK_SECRET, body) },
      };
    }
    // nowpayments
    s.payCurrency ??= 'usdttrc20';
    s.payAmount ??= (s.usd / MOCK_USD_PRICE[s.payCurrency]).toFixed(8);
    s.id ??= s.invoiceId;
    const owed = Number(s.payAmount);
    const map = {
      finished: ['finished', owed],
      success: ['finished', owed],
      partially_paid: ['partially_paid', owed / 2],
      overpaid: ['finished', owed * 1.2],
      expired: ['expired', 0],
      failed: ['failed', 0],
    };
    const [status, paid] = map[outcome] ?? map.finished;
    Object.assign(s, { status, actuallyPaid: paid });
    const raw = toRaw(s);
    const body = Buffer.from(JSON.stringify(raw));
    return {
      provider: 'nowpayments',
      body,
      headers: { 'x-nowpayments-sig': nowpaymentsSignature(MOCK_IPN_SECRET, raw) },
    };
  }

  return { paystack, nowpayments, simulate, state };
}
