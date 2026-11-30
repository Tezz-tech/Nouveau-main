/** Request shapes for the signed-in experience (zod). Kept apart from experience.js so the app can
 * use the pure helpers there without shipping the validation library. */
import { z } from 'zod';
import { EXPERIENCE_MODES } from './index.js';
import {
  DISCLOSURE_DOCS,
  EXPERIENCE_LEVELS,
  GOALS,
  RISK_QUESTIONS,
  TRADER_MARKETS,
  TRADER_STYLES,
} from './experience.js';

// ---------- API shapes ----------

const arr = (values, max) => z.array(z.enum(values)).max(max);

export const onboardingPatchSchema = z
  .object({
    step: z.string().trim().max(40),
    goal: z.enum(GOALS),
    /** The amount they plan to invest, in minor units of `amountCurrency`. */
    amount: z.number().int().min(0).max(100_000_000_000),
    amountCurrency: z.enum(['NGN', 'USD']),
    experience: z.enum(EXPERIENCE_LEVELS),
    markets: arr(TRADER_MARKETS, 4),
    style: z.enum(TRADER_STYLES),
    tourSeen: z.boolean(),
    complete: z.boolean(),
  })
  .partial()
  .strict();

export const riskAnswersSchema = z
  .object({
    answers: z.object(
      Object.fromEntries(RISK_QUESTIONS.map((q) => [q.id, z.number().int().min(0).max(3)])),
    ),
  })
  .strict();

export const acceptDisclosureSchema = z
  .object({
    doc: z.enum(DISCLOSURE_DOCS),
    version: z.string().min(1).max(20),
  })
  .strict();

export const profilePatchSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    phone: z.string().trim().max(24).nullable(),
    experienceMode: z.enum(EXPERIENCE_MODES),
    displayCurrency: z.enum(['NGN', 'USD']),
    emailNotifications: z.boolean(),
  })
  .partial()
  .strict();

export const deleteAccountSchema = z
  .object({ password: z.string().min(1).max(128), confirm: z.literal('DELETE') })
  .strict();

export const activityQuerySchema = z.object({
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  currency: z.enum(['NGN', 'USD']).optional(),
});
export const summaryQuerySchema = z.object({
  range: z.enum(['7d', '30d', '90d', 'all']).default('30d'),
  currency: z.enum(['NGN', 'USD']).optional(),
});
