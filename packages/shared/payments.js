import { z } from 'zod';
import { objectId } from './trading.js';

export const PAYMENT_PROVIDERS = Object.freeze(['paystack', 'nowpayments']);
export const PAYMENT_STATUSES = Object.freeze([
  'initialized',
  'pending',
  'succeeded',
  'failed',
  'expired',
  'refunded',
]);
export const PAYMENT_KINDS = Object.freeze(['initial', 'renewal']);

/** Days of copying one plan buys. Quarterly is three 30-day months. */
export const PLAN_DAYS = Object.freeze({ monthly: 30, quarterly: 90 });

/**
 * USD cents -> NGN kobo at a USD/NGN rate (naira per dollar).
 * 1 cent = rate/100 naira = rate kobo, so kobo = cents x rate. Rounded to a whole kobo.
 * The rate is stored on every payment so the charge can always be explained.
 */
export function usdCentsToKobo(usdCents, rate) {
  if (!Number.isInteger(usdCents) || usdCents < 0)
    throw new RangeError('usdCents must be a non-negative integer');
  if (!(rate > 0)) throw new RangeError('rate must be positive');
  return Math.round(usdCents * rate);
}

/** Format minor units for display, e.g. (290000, 'NGN') -> "₦2,900.00". */
export function formatMinor(minor, currency) {
  const symbol = { NGN: '₦', USD: '$' }[currency] ?? `${currency} `;
  return `${symbol}${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const checkoutSchema = z
  .object({
    subscriptionId: objectId,
    provider: z.enum(PAYMENT_PROVIDERS),
    /** Crypto asset code, only for nowpayments (for example "usdttrc20"). */
    payCurrency: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]{2,20}$/)
      .optional(),
  })
  .strict();

export const mockOutcomeSchema = z
  .object({
    outcome: z.enum([
      'success',
      'success_card_declines',
      'failed',
      'finished',
      'partially_paid',
      'overpaid',
      'expired',
    ]),
  })
  .strict();

export const settingsPatchSchema = z
  .object({
    usdNgnRate: z.number().min(1).max(100000),
    graceDays: z.number().int().min(0).max(60),
    renewDaysBefore: z.number().int().min(0).max(30),
    retryDays: z.array(z.number().int().min(0).max(30)).max(6),
    expireAfterPausedDays: z.number().int().min(1).max(365),
    paymentWindowMinutes: z.number().int().min(10).max(10080),
  })
  .partial()
  .strict();

export const autoRenewSchema = z.object({ enabled: z.boolean() }).strict();
