import pino from 'pino';
import { env } from '../config/env.js';

/** Paths whose values must never reach logs. Extended as features add secrets. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.tradingPassword',
  '*.token',
  '*.refreshToken',
  '*.secret',
  '*.apiKey',
  '*.authorization_code',
  '*.authorizationCode',
  '*.authorizationCodeEnc',
  '*.GEMINI_API_KEY',
  '*.geminiApiKey',
  '*.signingSecret',
  '*.signingSecretEnc',
  '*.keyHash',
  '*.dataEnc',
  '*.totp',
  '*.recoveryCode',
  '*.secretEnc',
  'req.headers["x-bot-key"]',
  'req.headers["x-signature"]',
  'req.headers["x-paystack-signature"]',
  'req.headers["x-nowpayments-sig"]',
];

export function createLogger(opts = {}) {
  return pino({
    level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
    ...opts,
  });
}

export const logger = createLogger();
