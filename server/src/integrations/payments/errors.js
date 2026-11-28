/** A payment provider failed or refused. `transient` means trying again later may work. */
export class PaymentProviderError extends Error {
  constructor(code, message, { transient = false, status } = {}) {
    super(message);
    this.name = 'PaymentProviderError';
    this.code = code;
    this.transient = transient;
    this.status = status;
  }
}

/** A webhook that failed signature checking or could not be understood. */
export class WebhookRejected extends Error {
  constructor(reason, status = 401) {
    super(reason);
    this.name = 'WebhookRejected';
    this.status = status;
  }
}

export const USER_MESSAGES = {
  provider_unavailable:
    'The payment provider is not responding. Please try again in a few minutes.',
  provider_rejected: 'The payment provider could not start this payment. Please try again.',
  card_declined: 'Your card was declined. Try another card or pay with crypto.',
  unsupported_currency: 'That crypto currency is not available right now. Choose another.',
  amount_too_small: 'This amount is below the provider minimum for that currency. Choose another.',
};
export const userMessage = (code) => USER_MESSAGES[code] ?? USER_MESSAGES.provider_rejected;

/**
 * The shape every provider returns from verify/charge, so the rest of the app never reads
 * provider-specific fields.
 * @typedef {object} PaymentResult
 * @property {'succeeded'|'pending'|'failed'|'expired'|'refunded'|'partial'} status
 * @property {number} [amount] minor units the provider says were charged (fiat)
 * @property {string} [currency]
 * @property {string} [providerRef]
 * @property {{code:string, signature:string, brand?:string, last4?:string, expMonth?:string, expYear?:string, bank?:string, reusable:boolean}} [authorization]
 * @property {{actuallyPaid?:string, payAmount?:string, payCurrency?:string, providerPaymentId?:string, overpaid?:boolean}} [crypto]
 * @property {string} [note] short sanitised explanation
 */
