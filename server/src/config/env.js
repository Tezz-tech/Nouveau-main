import 'dotenv/config';
import { z } from 'zod';

// Development-only fallbacks so the app boots without setup. Production must set real values.
const DEV_JWT_SECRET = 'dev-only-jwt-secret-change-me-0123456789abcdef';
const DEV_ENC_KEYS = '1:bm91dmVhdS1kZXYtb25seS1rZXktMDEyMzQ1Njc4OSE=';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  CLIENT_ORIGINS: z.string().default('http://localhost:5173'),
  MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/nouveau'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  // Integration adapters: every external service has a mock mode so the app runs without keys.
  METAAPI_MODE: z.enum(['mock', 'live']).default('mock'),
  PAYSTACK_MODE: z.enum(['mock', 'live']).default('mock'),
  NOWPAYMENTS_MODE: z.enum(['mock', 'live']).default('mock'),

  // Auth
  JWT_ACCESS_SECRET: z.string().min(32).optional(),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .default(15 * 60),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  MAX_FAILED_LOGINS: z.coerce.number().int().default(5),
  LOCKOUT_MINUTES: z.coerce.number().int().default(15),
  // Comma list of "version:base64key" (32 bytes each). The highest version encrypts new data.
  ENCRYPTION_KEYS: z.string().optional(),

  // Mail
  MAIL_MODE: z.enum(['console', 'smtp']).default('console'),
  MAIL_FROM: z.string().default('Nouveau <no-reply@nouveau.local>'),
  SMTP_URL: z.string().optional(),

  // Seeding
  SEED_ADMIN_EMAIL: z.string().email().optional(),
  SEED_ADMIN_PASSWORD: z.string().min(10).optional(),
});

/** Parse and freeze environment config. Throws with a readable message on invalid values. */
export function loadEnv(source = process.env) {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  const prod = env.NODE_ENV === 'production';
  if (prod && (!env.JWT_ACCESS_SECRET || !env.ENCRYPTION_KEYS)) {
    throw new Error(
      'Invalid environment configuration:\n  JWT_ACCESS_SECRET and ENCRYPTION_KEYS are required in production',
    );
  }
  if (prod && env.MAIL_MODE === 'smtp' && !env.SMTP_URL) {
    throw new Error(
      'Invalid environment configuration:\n  SMTP_URL is required when MAIL_MODE=smtp',
    );
  }
  return Object.freeze({
    ...env,
    JWT_ACCESS_SECRET: env.JWT_ACCESS_SECRET ?? DEV_JWT_SECRET,
    ENCRYPTION_KEYS: env.ENCRYPTION_KEYS ?? DEV_ENC_KEYS,
    clientOrigins: env.CLIENT_ORIGINS.split(',').map((s) => s.trim()),
    clientUrl: env.CLIENT_ORIGINS.split(',')[0].trim(),
  });
}

export const env = loadEnv();
