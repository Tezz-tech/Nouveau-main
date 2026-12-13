import 'dotenv/config';
import { z } from 'zod';

// Development-only fallbacks so the app boots without setup. Production must set real values.
const DEV_JWT_SECRET = 'dev-only-jwt-secret-change-me-0123456789abcdef';
const DEV_ENC_KEYS = '1:bm91dmVhdS1kZXYtb25seS1rZXktMDEyMzQ1Njc4OSE=';

/** A blank line in .env (`NAME=`) means "not set", not an invalid empty value. */
const blankIsUnset = (inner) => z.preprocess((v) => (v === '' ? undefined : v), inner);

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
  /** Admin sessions must have entered a 2FA code this recently, or sign in again. */
  ADMIN_MFA_MAX_AGE_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  /** 'off' lets admins in with just their password. Weaker: only for a controlled launch or a demo. */
  ADMIN_REQUIRE_2FA: z.enum(['on', 'off']).default('on'),
  // Comma list of "version:base64key" (32 bytes each). The highest version encrypts new data.
  ENCRYPTION_KEYS: z.string().optional(),

  // Mail
  MAIL_MODE: z.enum(['console', 'smtp', 'resend', 'off']).default('console'),
  RESEND_API_KEY: z.string().optional(),
  // Rate limits protect the API from floods. `off` is for local demos and recordings only.
  RATE_LIMITS: z.enum(['on', 'off']).default('on'),
  // Where this runs. Vercel sets VERCEL itself. Serverless means: no permanent process, so no live
  // sockets, no in-process scheduler and no separate bot process. Jobs run from a cron route instead.
  VERCEL: z.string().optional(),
  DEPLOY_TARGET: blankIsUnset(z.enum(['server', 'vercel']).optional()),
  // Shared secret for /api/cron/*. Vercel sends it as "Authorization: Bearer <secret>" to its own crons.
  CRON_SECRET: blankIsUnset(z.string().min(16).optional()),
  // One-server hosting (Render free plan): the API also serves the website, runs the bots itself, and
  // pings its own address so the free instance does not sleep.
  SERVE_CLIENT: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  RUN_BOTS_IN_API: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  KEEP_AWAKE: z.enum(['on', 'off']).default('on'),
  KEEP_AWAKE_URL: blankIsUnset(z.string().url().optional()),
  RENDER_EXTERNAL_URL: blankIsUnset(z.string().url().optional()), // set by Render itself
  MAIL_FROM: z.string().default('Nouveau <no-reply@nouveau.local>'),
  SMTP_URL: z.string().optional(),

  // MetaApi (live mode only; mock mode needs none of these)
  METAAPI_TOKEN: z.string().optional(),
  METAAPI_REGION: z.string().optional(), // e.g. london, new-york, singapore
  METAAPI_RELIABILITY: z.enum(['regular', 'high']).default('regular'),
  METAAPI_COST_PER_ACCOUNT_USD: z.coerce.number().min(0).default(0), // for the admin cost estimate
  // cTrader Open API, offered alongside MetaApi. 'off' hides it.
  CTRADER_MODE: z.enum(['off', 'mock', 'live']).default('off'),
  CTRADER_CLIENT_ID: blankIsUnset(z.string().optional()),
  CTRADER_CLIENT_SECRET: blankIsUnset(z.string().optional()),
  CTRADER_COPY_SECONDS: z.coerce.number().int().min(2).default(10),
  // Account linking and monitoring
  LINK_TIMEOUT_SECONDS: z.coerce.number().int().default(600),
  MAX_ACCOUNTS_PER_USER: z.coerce.number().int().default(5),
  ACCOUNT_DISCONNECT_GRACE_MINUTES: z.coerce.number().int().default(60),
  IDLE_UNDEPLOY_DAYS: z.coerce.number().int().default(7),
  // Background work. `inline` runs jobs in-process (no Redis needed); `bullmq` uses Redis.
  QUEUE_MODE: z.enum(['inline', 'bullmq']).optional(),
  SCHEDULER_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  // Mock MetaApi behaviour
  MOCK_SPEED: z.coerce.number().min(0).default(1), // 0 = instant (tests); 1 = realistic delays
  MOCK_TICK_MS: z.coerce.number().int().min(100).default(15_000), // simulation step (dev); trades sync a bit slower
  MOCK_CHAOS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'), // random disconnections and stop-outs in dev

  // Payments (live mode only; mock mode needs none of these)
  API_PUBLIC_URL: z.string().url().optional(), // where providers reach this server, for webhook URLs
  PAYSTACK_SECRET_KEY: z.string().optional(),
  NOWPAYMENTS_API_KEY: z.string().optional(),
  NOWPAYMENTS_IPN_SECRET: z.string().optional(),
  NOWPAYMENTS_SANDBOX: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Crypto assets offered at checkout (NOWPayments codes, lowercase). Confirm against GET /v1/currencies.
  NOWPAYMENTS_PAY_CURRENCIES: z.string().default('usdttrc20,btc,eth'),
  // Used only until a super-admin sets the rate in Settings.
  DEFAULT_USD_NGN_RATE: z.coerce.number().positive().default(1600),
  BILLING_SCHEDULE_MINUTES: z.coerce.number().int().min(1).default(30),

  // The AI layer: Google Gemini. Mock mode needs no key and gives deterministic, clearly fake answers.
  AI_MODE: z.enum(['mock', 'live']).default('mock'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  // Comma-separated RSS/Atom feed URLs whose headlines are shown to the AI as context (optional).
  NEWS_FEEDS: z.string().default(''),
  // Economic calendar (this week's events, JSON, no key). Empty switches it off.
  CALENDAR_FEED_URL: z.string().default('https://nfs.faireconomy.media/ff_calendar_thisweek.json'),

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
  if (env.METAAPI_MODE === 'live' && !env.METAAPI_TOKEN) {
    throw new Error(
      'Invalid environment configuration:\n  METAAPI_TOKEN is required when METAAPI_MODE=live',
    );
  }
  if (env.AI_MODE === 'live' && !env.GEMINI_API_KEY)
    throw new Error(
      'Invalid environment configuration:\n  GEMINI_API_KEY is required when AI_MODE=live',
    );
  const clientOriginList = (e) =>
    (e.CLIENT_ORIGINS === 'http://localhost:5173' && e.RENDER_EXTERNAL_URL
      ? e.RENDER_EXTERNAL_URL.replace(/\/+$/, '')
      : e.CLIENT_ORIGINS
    ).split(',');
  const need = (cond, msg) => {
    if (cond) throw new Error(`Invalid environment configuration:\n  ${msg}`);
  };
  need(
    env.PAYSTACK_MODE === 'live' && !env.PAYSTACK_SECRET_KEY,
    'PAYSTACK_SECRET_KEY is required when PAYSTACK_MODE=live',
  );
  need(
    env.NOWPAYMENTS_MODE === 'live' && (!env.NOWPAYMENTS_API_KEY || !env.NOWPAYMENTS_IPN_SECRET),
    'NOWPAYMENTS_API_KEY and NOWPAYMENTS_IPN_SECRET are required when NOWPAYMENTS_MODE=live',
  );
  need(
    (env.PAYSTACK_MODE === 'live' || env.NOWPAYMENTS_MODE === 'live') && !env.API_PUBLIC_URL,
    'API_PUBLIC_URL is required when a payment provider is live (it is used in webhook URLs)',
  );
  if (prod && env.MAIL_MODE === 'smtp' && !env.SMTP_URL) {
    throw new Error(
      'Invalid environment configuration:\n  SMTP_URL is required when MAIL_MODE=smtp',
    );
  }
  if (env.CTRADER_MODE === 'live' && !(env.CTRADER_CLIENT_ID && env.CTRADER_CLIENT_SECRET))
    throw new Error(
      'Invalid environment configuration:\n  CTRADER_CLIENT_ID and CTRADER_CLIENT_SECRET are required when CTRADER_MODE=live',
    );
  const serverless = Boolean(env.VERCEL) || env.DEPLOY_TARGET === 'vercel';
  if (prod && serverless && !env.CRON_SECRET)
    throw new Error(
      'Invalid environment configuration:\n  CRON_SECRET (16+ characters) is required when running on Vercel: background jobs are started by it',
    );
  if (prod && env.RATE_LIMITS === 'off')
    throw new Error(
      'Invalid environment configuration:\n  RATE_LIMITS=off is not allowed in production',
    );
  if (prod && env.MAIL_MODE === 'resend' && !env.RESEND_API_KEY) {
    throw new Error(
      'Invalid environment configuration:\n  RESEND_API_KEY is required when MAIL_MODE=resend',
    );
  }
  return Object.freeze({
    ...env,
    JWT_ACCESS_SECRET: env.JWT_ACCESS_SECRET ?? DEV_JWT_SECRET,
    ENCRYPTION_KEYS: env.ENCRYPTION_KEYS ?? DEV_ENC_KEYS,
    // Left at the localhost default on Render, the site's own address is the right one (one service
    // serves both the API and the pages), so checkout and return links do not point at localhost.
    clientOrigins: clientOriginList(env).map((s) => s.trim()),
    clientUrl: clientOriginList(env)[0].trim(),
    newsFeeds: env.NEWS_FEEDS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    payCurrencies: env.NOWPAYMENTS_PAY_CURRENCIES.split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    serverless,
    // Where to ping to stay awake: an explicit address, else the one Render provides. Never on Vercel.
    keepAwakeUrl:
      serverless || env.KEEP_AWAKE === 'off'
        ? undefined
        : (env.KEEP_AWAKE_URL ?? env.RENDER_EXTERNAL_URL),
    // Serverless has no Redis worker to run jobs, so work runs inside the request (kept alive with waitUntil).
    queueMode: env.QUEUE_MODE ?? (prod && !serverless ? 'bullmq' : 'inline'),
    // The in-process scheduler needs a permanent process. Serverless uses /api/cron/tick instead.
    schedulerEnabled: serverless ? false : (env.SCHEDULER_ENABLED ?? env.NODE_ENV !== 'test'),
  });
}

export const env = loadEnv();
