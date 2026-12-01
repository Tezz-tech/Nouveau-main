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
export const PAYMENT_KINDS = Object.freeze(['initial', 'renewal', 'fee', 'predictions']);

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
    feeDueDays: z.number().int().min(0).max(60),
    regulatorText: z.string().trim().max(400),
    maintenanceMode: z.boolean(),
    allowedCountries: z.array(z.string().length(2).toUpperCase()).max(250),
    kycRequired: z.boolean(),
    botMaxRiskPct: z.number().min(0.1).max(5),
    publicTradesDelayHours: z.number().int().min(0).max(720),
    recommendedBrokerName: z.string().trim().max(60),
    recommendedBrokerUrl: z.union([
      z.literal(''),
      z.string().trim().url().max(300).startsWith('https://'),
    ]),
    aiMonthlyCapUsd: z.number().min(0).max(100_000),
    aiPriceInPerMillionUsd: z.number().min(0).max(1000),
    aiPriceOutPerMillionUsd: z.number().min(0).max(1000),
    riskToleranceMode: z.enum(['off', 'warn', 'hide']),
    predictionsEnabled: z.boolean(),
    predictionsBlockedCountries: z.array(z.string().length(2).toUpperCase()).max(250),
    predictionsIncludedWithSubscription: z.boolean(),
    predictionsMonthlyUsdCents: z.number().int().min(0).max(1_000_000),
    predictionsPreviewDelayMinutes: z.number().int().min(0).max(10_080),
    predictionsSymbols: z
      .array(
        z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9._-]{3,15}$/),
      )
      .min(1)
      .max(40),
    predictionsTimeframes: z.array(z.enum(['M15', 'H1', 'H4', 'D1'])).min(1),
    feePeriodMonths: z
      .number()
      .int()
      .refine((n) => [1, 2, 3, 6, 12].includes(n)),
    /** US dollars per one unit of each account currency (NGN comes from usdNgnRate). */
    fxToUsd: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive().max(1000)),
  })
  .partial()
  .strict();

export const autoRenewSchema = z.object({ enabled: z.boolean() }).strict();

/** Pay a performance-fee statement by card page or crypto. */
export const feeCheckoutSchema = checkoutSchema.omit({ subscriptionId: true });

const reason = z.string().trim().min(5, 'Give a reason of at least a few words').max(500);
export const feeWaiveSchema = z.object({ reason }).strict();
/** The new amount due in the statement's own currency, in minor units (cents). */
export const feeAdjustSchema = z
  .object({ amount: z.number().int().min(0).max(1_000_000_000), reason })
  .strict();
