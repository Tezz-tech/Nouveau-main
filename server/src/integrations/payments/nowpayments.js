import { PaymentProviderError, WebhookRejected } from './errors.js';
import { nowpaymentsSignature, signatureMatches } from './signing.js';

const LIVE = 'https://api.nowpayments.io/v1';
const SANDBOX = 'https://api-sandbox.nowpayments.io/v1'; // per NOWPayments' sandbox docs: confirm before use

/** Map the documented payment_status values onto ours. */
export function mapPayment(p) {
  const status = {
    waiting: 'pending',
    confirming: 'pending',
    confirmed: 'pending',
    sending: 'pending',
    partially_paid: 'partial',
    finished: 'succeeded',
    failed: 'failed',
    refunded: 'refunded',
    expired: 'expired',
  }[p.payment_status];
  const paid = Number(p.actually_paid ?? 0);
  const owed = Number(p.pay_amount ?? 0);
  // "finished" with less than was asked for is still a short payment, whatever the label says.
  const short = status === 'succeeded' && owed > 0 && paid < owed;
  return {
    status: short ? 'partial' : (status ?? 'pending'),
    providerRef: String(p.payment_id ?? ''),
    // price_amount is in USD (we always price in USD), so it is not the amount in minor units
    // unless it matches; the caller compares it to the stored price.
    amount: p.price_amount != null ? Math.round(Number(p.price_amount) * 100) : undefined,
    currency: p.price_currency ? String(p.price_currency).toUpperCase() : undefined,
    crypto: {
      providerPaymentId: String(p.payment_id ?? ''),
      actuallyPaid: p.actually_paid != null ? String(p.actually_paid) : undefined,
      payAmount: p.pay_amount != null ? String(p.pay_amount) : undefined,
      payCurrency: p.pay_currency,
      overpaid: status === 'succeeded' && owed > 0 && paid > owed,
    },
    orderId: p.order_id,
    note: p.payment_status,
  };
}

/**
 * Live NOWPayments adapter, written against the official Postman documentation (endpoint names,
 * request fields, payment statuses, IPN signature). Never run against a real account.
 *
 * Two ways to take a payment:
 *  - with a chosen crypto asset: POST /payment gives an address and amount to show in our own UI;
 *  - without one: POST /invoice gives a hosted page (used for emailed renewal invoices).
 *
 * @param {{apiKey: string, ipnSecret: string, sandbox?: boolean, fetch?: typeof fetch, timeoutMs?: number}} opts
 */
export function createNowPayments({
  apiKey,
  ipnSecret,
  sandbox = false,
  fetch: fetchFn = globalThis.fetch,
  timeoutMs = 15_000,
}) {
  const base = sandbox ? SANDBOX : LIVE;

  async function call(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetchFn(base + path, {
        method,
        headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new PaymentProviderError(
        'provider_unavailable',
        `NOWPayments unreachable: ${err.message}`,
        { transient: true },
      );
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const transient = res.status >= 500 || res.status === 429;
      const text = String(json?.message ?? '');
      const code = transient
        ? 'provider_unavailable'
        : /currency/i.test(text)
          ? 'unsupported_currency'
          : /minimal|minimum|too small/i.test(text)
            ? 'amount_too_small'
            : 'provider_rejected';
      throw new PaymentProviderError(code, `NOWPayments ${res.status}: ${text || 'no message'}`, {
        transient,
        status: res.status,
      });
    }
    return json;
  }

  return {
    name: 'nowpayments',
    kind: 'live',

    async createCheckout(payment, { callbackUrl, ipnUrl, payCurrency }) {
      const common = {
        price_amount: payment.usdCents / 100,
        price_currency: 'usd',
        order_id: payment.reference,
        order_description:
          payment.purpose === 'performance_fee'
            ? 'Nouveau performance fee'
            : `Nouveau ${payment.plan ?? ''} subscription`.trim(),
        ipn_callback_url: ipnUrl,
      };
      if (payCurrency) {
        const p = await call('/payment', {
          method: 'POST',
          body: { ...common, pay_currency: payCurrency },
        });
        return {
          providerRef: String(p.payment_id),
          expiresAt: p.expiration_estimate_date ? new Date(p.expiration_estimate_date) : undefined,
          crypto: {
            providerPaymentId: String(p.payment_id),
            payAddress: p.pay_address,
            payAmount: String(p.pay_amount),
            payCurrency: p.pay_currency,
            network: p.network,
          },
        };
      }
      const inv = await call('/invoice', {
        method: 'POST',
        body: { ...common, success_url: callbackUrl, cancel_url: callbackUrl },
      });
      return { providerRef: String(inv.id), checkoutUrl: inv.invoice_url };
    },

    /**
     * GET /payment/:id. For an invoice there is no payment id until the customer picks an asset;
     * the IPN carries it, so `hint.providerPaymentId` is passed in from the webhook.
     */
    async verify(payment, hint = {}) {
      const id = hint.providerPaymentId ?? payment.crypto?.providerPaymentId;
      if (!id) return { status: 'pending' };
      const p = await call(`/payment/${encodeURIComponent(id)}`);
      if (p.order_id && p.order_id !== payment.reference) {
        throw new PaymentProviderError('provider_rejected', 'NOWPayments order_id mismatch');
      }
      return mapPayment(p);
    },

    /** Only for crypto: nothing is charged automatically. */
    chargeSaved: undefined,

    /** x-nowpayments-sig is HMAC-SHA512 of the key-sorted JSON body with the IPN secret. */
    parseWebhook(rawBody, headers) {
      let body;
      try {
        body = JSON.parse(rawBody.toString('utf8'));
      } catch {
        throw new WebhookRejected('malformed body', 400);
      }
      if (!signatureMatches(nowpaymentsSignature(ipnSecret, body), headers['x-nowpayments-sig'])) {
        throw new WebhookRejected('bad signature');
      }
      return {
        type: String(body.payment_status ?? ''),
        reference: body.order_id,
        providerPaymentId: body.payment_id != null ? String(body.payment_id) : undefined,
      };
    },
  };
}
