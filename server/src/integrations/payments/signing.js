import { createHmac } from 'node:crypto';
import { safeEqual } from '../../lib/crypto.js';

/** HMAC-SHA512 hex digest. Both providers sign with this. */
export const hmacSha512 = (secret, data) => createHmac('sha512', secret).update(data).digest('hex');

/**
 * Paystack signs the raw request body with the secret key (header `x-paystack-signature`).
 * @param {Buffer|string} rawBody exact bytes received, not re-serialised JSON
 */
export const paystackSignature = (secret, rawBody) => hmacSha512(secret, rawBody);

/** Recursively sort object keys, as NOWPayments' documented example does. */
export function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((out, k) => ((out[k] = sortKeys(value[k])), out), {});
  }
  return value;
}

/**
 * NOWPayments signs JSON.stringify of the body with keys sorted at every level, using the IPN
 * secret (header `x-nowpayments-sig`).
 */
export const nowpaymentsSignature = (secret, body) =>
  hmacSha512(secret, JSON.stringify(sortKeys(body)));

/** Constant-time comparison of hex signatures; false for missing or wrong-length input. */
export const signatureMatches = (expected, received) =>
  typeof received === 'string' &&
  received.length > 0 &&
  safeEqual(expected, received.toLowerCase());
