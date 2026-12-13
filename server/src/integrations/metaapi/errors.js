/**
 * Normalised MetaApi errors. Adapters (live and mock) throw `MetaApiError` with one of these codes,
 * so the rest of the app never depends on the SDK's own error classes.
 */
export class MetaApiError extends Error {
  /**
   * @param {keyof typeof USER_MESSAGES | 'unknown'} code
   * @param {string} [detail] technical detail for logs (never shown to users, never contains secrets)
   * @param {{retriable?: boolean, retryAfterMs?: number}} [opts]
   */
  constructor(code, detail = '', { retriable = false, retryAfterMs } = {}) {
    super(detail || code);
    this.name = 'MetaApiError';
    this.code = code;
    this.retriable = retriable;
    this.retryAfterMs = retryAfterMs;
  }
}

/** What we tell the user, and how to fix it. Keyed by error code. */
export const USER_MESSAGES = {
  invalid_credentials: {
    message: 'Your broker did not accept that login or password.',
    fix: 'Check the account number and the main trading password (not the read-only investor password), then try again.',
  },
  investor_password: {
    message: 'That is the read-only investor password. Trades cannot be placed with it.',
    fix: 'Use your main trading password. In MetaTrader you can change or view it under Tools > Options > Server, or ask your broker.',
  },
  server_not_found: {
    message: 'We could not find that broker server.',
    fix: 'Copy the server name exactly as shown in MetaTrader (for example "ICMarkets-Demo02"), or in the email your broker sent you.',
  },
  broker_unsupported: {
    message: 'This broker is not supported yet.',
    fix: 'Contact support and tell us your broker, or open an account with one of our recommended brokers.',
  },
  netting_account: {
    message:
      'This MetaTrader 5 account is a "netting" account, which copy trading does not support.',
    fix: 'Open a new MetaTrader 5 account of the "hedging" type with your broker (ask for "hedging" when you open it), then link that one.',
  },
  trading_disabled: {
    message: 'Trading is switched off on this account.',
    fix: 'Most often this means the read-only investor password was used. Link it again with the main trading password. If you did use the main password, ask your broker to enable trading on the account.',
  },
  timeout: {
    message: 'Connecting to your broker took too long.',
    fix: 'This is usually temporary. Try again in a few minutes. If it keeps happening, check that your broker server is online.',
  },
  rate_limited: {
    message: 'We are connecting a lot of accounts right now.',
    fix: 'Please wait a minute and try again.',
  },
  service_down: {
    message: 'MetaApi is currently down.',
    fix: 'Please wait for a while and try again.',
  },
  unavailable: {
    message: 'Our connection service is temporarily unavailable.',
    fix: 'Please try again in a few minutes.',
  },
  account_exists: {
    message: 'This broker account is already linked to a Nouveau account.',
    fix: 'If it is yours, sign in to the account it was linked with, or contact support.',
  },
  not_found: {
    message: 'We could not find that connection.',
    fix: 'Please try linking the account again.',
  },
  unknown: {
    message: 'Something went wrong while connecting your account.',
    fix: 'Please try again. If it keeps happening, contact support with the time it happened.',
  },
};

export const userFacing = (code) => USER_MESSAGES[code] ?? USER_MESSAGES.unknown;

/** Errors worth retrying automatically (transient). Credential and validation errors are not. */
export const isTransient = (err) =>
  !!err && (err.retriable === true || err.code === 'rate_limited' || err.code === 'unavailable');
