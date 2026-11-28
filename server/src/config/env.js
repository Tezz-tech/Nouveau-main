import 'dotenv/config';
import { z } from 'zod';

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
});

/** Parse and freeze environment config. Throws with a readable message on invalid values. */
export function loadEnv(source = process.env) {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  return Object.freeze({
    ...env,
    clientOrigins: env.CLIENT_ORIGINS.split(',').map((s) => s.trim()),
  });
}

export const env = loadEnv();
