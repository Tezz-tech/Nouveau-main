import { z } from 'zod';
import { PLATFORMS } from './index.js';

export const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
export const idParams = z.object({ id: objectId });

/** Linking a broker account. The password is used once and never stored. */
export const linkAccountSchema = z.object({
  platform: z.enum(PLATFORMS),
  server: z.string().trim().min(2).max(100),
  login: z
    .string()
    .trim()
    .regex(/^\d{3,12}$/, 'The account number is digits only'),
  password: z.string().min(1).max(128),
  strategySlug: z.string().trim().max(60).optional(),
});
export const reconnectSchema = z.object({ password: z.string().min(1).max(128) });

export const riskSchema = z
  .object({
    multiplier: z.number().min(0.01).max(100),
    maxDrawdownPct: z.number().min(1).max(40), // the account stop: never more than 40%
    maxRiskPerTradePct: z.number().min(0.1).max(50),
    symbolFilter: z.array(z.string().trim().max(20)).max(20),
  })
  .partial()
  .strict();

export const createSubscriptionSchema = z.object({
  strategyId: objectId,
  tradingAccountId: objectId,
  plan: z.enum(['monthly', 'quarterly']),
  risk: riskSchema.optional(),
});

// ---------- admin ----------
const planSchema = z.object({
  interval: z.enum(['monthly', 'quarterly']),
  priceUsdCents: z.number().int().min(0),
});

export const createMasterSchema = z.object({
  label: z.string().trim().min(2).max(80),
  platform: z.enum(PLATFORMS),
  server: z.string().trim().min(2).max(100),
  login: z
    .string()
    .trim()
    .regex(/^\d{3,12}$/),
  password: z.string().min(1).max(128),
  broker: z.string().trim().max(80).optional(),
});

const strategyFields = {
  name: z.string().trim().min(2).max(80),
  tagline: z.string().trim().max(200),
  description: z.string().max(5000),
  whatItDoes: z.string().max(2000),
  badMonth: z.string().max(2000),
  riskLevel: z.number().int().min(1).max(5),
  markets: z.array(z.string().trim().max(20)).min(1).max(20),
  timeframe: z.string().max(10),
  style: z.string().max(100),
  plans: z.array(planSchema).min(1).max(2),
  performanceFeePct: z.number().min(0).max(100),
  minAccountBalanceUsdCents: z.number().int().min(0),
  recommendedMultiplier: z.object({
    min: z.number().positive(),
    max: z.number().positive(),
    default: z.number().positive(),
  }),
  onPause: z.enum(['leave_open', 'close_positions']),
  maxSubscribers: z.number().int().positive(),
  visibility: z.enum(['public', 'hidden']),
};

export const createStrategySchema = z
  .object({
    ...strategyFields,
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .max(60),
    masterAccountId: objectId,
  })
  .partial({
    tagline: true,
    description: true,
    whatItDoes: true,
    badMonth: true,
    timeframe: true,
    style: true,
    performanceFeePct: true,
    minAccountBalanceUsdCents: true,
    recommendedMultiplier: true,
    onPause: true,
    maxSubscribers: true,
    visibility: true,
  });

export const updateStrategySchema = z.object(strategyFields).partial().strict();
export const strategyStatusSchema = z.object({
  status: z.enum(['draft', 'live', 'paused', 'retired']),
});
