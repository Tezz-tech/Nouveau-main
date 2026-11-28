import { env } from '../../config/env.js';
import { createPaystack } from './paystack.js';
import { createNowPayments } from './nowpayments.js';
import { createMockPayments } from './mock.js';

let mock;
let overrides = {};

/** Process-wide mock state, shared by both mock providers and the simulate helper. */
export function getMockPayments() {
  mock ??= createMockPayments({ clientUrl: env.clientUrl });
  return mock;
}

/** Tests inject a fresh mock or a fake live adapter. */
export function setPayments(next) {
  if (next === null) {
    mock = undefined;
    overrides = {};
    return;
  }
  if (next.mock) mock = next.mock;
  overrides = { ...overrides, ...next.providers };
}

let live = {};

/** The adapter for a provider name, chosen by PAYSTACK_MODE / NOWPAYMENTS_MODE. */
export function getProvider(name) {
  if (overrides[name]) return overrides[name];
  if (name === 'paystack') {
    if (env.PAYSTACK_MODE === 'mock') return getMockPayments().paystack;
    return (live.paystack ??= createPaystack({ secret: env.PAYSTACK_SECRET_KEY }));
  }
  if (name === 'nowpayments') {
    if (env.NOWPAYMENTS_MODE === 'mock') return getMockPayments().nowpayments;
    return (live.nowpayments ??= createNowPayments({
      apiKey: env.NOWPAYMENTS_API_KEY,
      ipnSecret: env.NOWPAYMENTS_IPN_SECRET,
      sandbox: env.NOWPAYMENTS_SANDBOX,
    }));
  }
  throw new Error(`Unknown payment provider: ${name}`);
}

/** Webhook URLs to register in each provider's dashboard. */
export const webhookUrl = (name) =>
  `${env.API_PUBLIC_URL ?? `http://localhost:${env.PORT}`}/api/webhooks/${name}`;
