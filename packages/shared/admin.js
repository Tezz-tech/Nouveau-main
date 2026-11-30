import { z } from 'zod';

const reason = z.string().trim().min(5).max(500);

export const KYC_ID_TYPES = Object.freeze([
  'national_id',
  'passport',
  'drivers_licence',
  'voters_card',
]);
export const KYC_MAX_FILES = 3;
export const KYC_MAX_BYTES = 2 * 1024 * 1024;
export const KYC_MIME = Object.freeze(['image/jpeg', 'image/png', 'application/pdf']);

/** Identity documents sent as base64 so the request stays a plain JSON call. */
export const kycSubmitSchema = z
  .object({
    idType: z.enum(KYC_ID_TYPES),
    files: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(120),
            mime: z.enum(KYC_MIME),
            data: z
              .string()
              .min(100)
              .max(Math.ceil((KYC_MAX_BYTES * 4) / 3) + 8),
          })
          .strict(),
      )
      .min(1)
      .max(KYC_MAX_FILES),
  })
  .strict();

export const kycReviewSchema = z
  .object({ approve: z.boolean(), reason: reason.optional() })
  .strict()
  .refine((v) => v.approve || v.reason, {
    message: 'Give a reason when rejecting',
    path: ['reason'],
  });

export const suspendSchema = z.object({ suspend: z.boolean(), reason }).strict();

export const broadcastSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    body: z.string().trim().min(3).max(1000),
    audience: z.enum(['all', 'autopilot', 'pro']),
    email: z.boolean().default(false),
  })
  .strict();

export const LEGAL_DOCS = Object.freeze([
  'terms',
  'privacy',
  'refunds',
  'risk-disclosure',
  'predictions-disclaimer',
]);

/** Publish a new version of a document people must accept. */
export const publishDisclosureSchema = z
  .object({
    version: z
      .string()
      .trim()
      .min(3)
      .max(20)
      .regex(/^[A-Za-z0-9._-]+$/),
    markdown: z.string().min(50).max(60_000),
    reason,
  })
  .strict();
export const contentSchema = z.object({ markdown: z.string().max(60_000), reason }).strict();

export const auditQuerySchema = z.object({
  actor: z
    .string()
    .regex(/^[a-f0-9]{24}$/i)
    .optional(),
  action: z.string().max(80).optional(),
  targetKind: z.string().max(40).optional(),
  targetId: z.string().max(40).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const usersQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  mode: z.enum(['autopilot', 'pro']).optional(),
  status: z.enum(['active', 'suspended', 'deleted']).optional(),
  kyc: z.enum(['none', 'pending', 'verified', 'rejected']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
