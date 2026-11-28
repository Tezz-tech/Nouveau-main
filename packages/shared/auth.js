import { z } from 'zod';
import { USER_TYPES } from './index.js';

export const email = z.string().trim().toLowerCase().email().max(254);

/** Length-based policy (NIST style): long enough, bounded to avoid hashing-DoS. */
export const password = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128)
  .refine((v) => /[a-zA-Z]/.test(v) && /[0-9]/.test(v), 'Include letters and numbers');

const totpCode = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code');
const token = z.string().min(20).max(200);

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email,
  password,
  country: z.string().trim().length(2).toUpperCase(), // ISO 3166-1 alpha-2
  phone: z.string().trim().max(24).optional(),
  userType: z.enum(USER_TYPES),
  referralCode: z.string().trim().max(32).optional(),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
  totp: totpCode.optional(),
  /** One of the single-use backup codes, used instead of `totp` when the phone is lost. */
  recoveryCode: z
    .string()
    .trim()
    .min(8)
    .max(24)
    .regex(/^[a-zA-Z0-9-]+$/)
    .optional(),
});

export const tokenSchema = z.object({ token });
export const emailOnlySchema = z.object({ email });
export const resetPasswordSchema = z.object({ token, password });
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
});
export const totpCodeSchema = z.object({ code: totpCode });
export const disable2faSchema = z.object({ password: z.string().min(1).max(128), code: totpCode });
