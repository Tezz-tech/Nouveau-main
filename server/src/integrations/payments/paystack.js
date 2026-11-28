import { PaymentProviderError, WebhookRejected } from './errors.js';
import { paystackSignature, signatureMatches } from './signing.js';

const BASE = 'https://api.paystack.co';

/**
 * Live Paystack adapter. Written against Paystack's published OpenAPI spec
 * (github.com/PaystackOSS/openapi) for the transaction endpoints, and their sample backend for the
 * webhook signature. Never run against a real account: see docs/PAYMENTS.md for what is verified.
 *
 * Amounts are integers in the smallest unit (kobo for NGN), exactly as the API expects.
 * @param {{secret: string, fetch?: typeof fetch, timeoutMs?: number}} opts
 */
export function createPaystack({ secret, fetch: fetchFn = globalThis.fetch, timeoutMs = 15_000 }) {
  async function call(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetchFn(BASE + path, {
        method,
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new PaymentProviderError(
        'provider_unavailable',
        `Paystack unreachable: ${err.message}`,
        {
          transient: true,
        },
      );
    }
    const json = await res.json().catch(() => null);
    if (!res.ok || json?.status === false) {
      const transient = res.status >= 500 || res.status === 429;
      throw new PaymentProviderError(
        transient ? 'provider_unavailable' : 'provider_rejected',
        `Paystack ${res.status}: ${json?.message ?? 'no message'}`,
        { transient, status: res.status },
      );
    }
    return json.data;
  }

  /** verify() with one retry: it is read-only, so repeating it is safe. */
  async function callIdempotent(path) {
    try {
      return await call(path);
    } catch (err) {
      if (!err.transient) throw err;
      return call(path);
    }
  }

  function toResult(data) {
    // Verified statuses (transaction list filter): success, failed, abandoned, reversed. "abandoned"
    // means not paid yet, so it stays pending: our own payment window decides when to give up.
    const status =
      { success: 'succeeded', failed: 'failed', reversed: 'refunded' }[data.status] ?? 'pending';
    const a = data.authorization;
    return {
      status,
      amount: data.amount,
      currency: data.currency,
      providerRef: data.reference,
      note: data.gateway_response,
      authorization: a?.authorization_code
        ? {
            code: a.authorization_code,
            signature: a.signature ?? a.authorization_code,
            brand: a.brand ?? a.card_type,
            last4: a.last4,
            expMonth: a.exp_month,
            expYear: a.exp_year,
            bank: a.bank,
            reusable: a.reusable === true,
          }
        : undefined,
    };
  }

  return {
    name: 'paystack',
    kind: 'live',

    /** POST /transaction/initialize. The reference is ours, so retries and webhooks line up. */
    async createCheckout(payment, { email, callbackUrl }) {
      const data = await call('/transaction/initialize', {
        method: 'POST',
        body: {
          email,
          amount: payment.amount,
          currency: payment.currency,
          reference: payment.reference,
          callback_url: callbackUrl,
          channels: ['card'], // saved cards are what renewals and fees need
          metadata: { paymentId: String(payment._id), purpose: payment.purpose },
        },
      });
      return { providerRef: data.access_code, checkoutUrl: data.authorization_url };
    },

    /** GET /transaction/verify/:reference */
    async verify(payment) {
      return toResult(
        await callIdempotent(`/transaction/verify/${encodeURIComponent(payment.reference)}`),
      );
    },

    /** POST /transaction/charge_authorization: charge a saved card with no customer present. */
    async chargeSaved(payment, { email, authorizationCode }) {
      const data = await call('/transaction/charge_authorization', {
        method: 'POST',
        body: {
          email,
          amount: payment.amount,
          currency: payment.currency,
          authorization_code: authorizationCode,
          reference: payment.reference,
          metadata: JSON.stringify({ paymentId: String(payment._id), purpose: payment.purpose }),
        },
      });
      return toResult(data);
    },

    /**
     * Check the signature on the raw body and return what the webhook is about. The caller then
     * calls verify(): the webhook only says "look at this reference", it is never trusted for money.
     */
    parseWebhook(rawBody, headers) {
      if (!signatureMatches(paystackSignature(secret, rawBody), headers['x-paystack-signature'])) {
        throw new WebhookRejected('bad signature');
      }
      let event;
      try {
        event = JSON.parse(rawBody.toString('utf8'));
      } catch {
        throw new WebhookRejected('malformed body', 400);
      }
      return { type: String(event.event ?? ''), reference: event.data?.reference };
    },
  };
}
