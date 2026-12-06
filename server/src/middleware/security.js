import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { AppError } from '../lib/errors.js';
import { env } from '../config/env.js';
import { getRedis } from '../lib/redis.js';
import { MongoRateLimitStore } from '../lib/mongoRateLimit.js';

/**
 * Strip Mongo operator injection from body and params: any key starting with "$" or containing ".".
 * (Query strings are validated by Zod, which rejects objects/arrays where strings are expected;
 * Express 5 exposes req.query read-only, so the classic mongo-sanitize middleware can't be used.)
 */
export function sanitizeInput(req, _res, next) {
  const clean = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const key of Object.keys(obj)) {
      if (key.startsWith('$') || key.includes('.')) delete obj[key];
      else clean(obj[key]);
    }
  };
  clean(req.body);
  clean(req.params);
  next();
}

/** Reject cross-origin browser requests to cookie-authenticated endpoints (CSRF defence in depth). */
export function originGuard(req, _res, next) {
  const origin = req.get('origin');
  if (origin && !env.clientOrigins.includes(origin)) {
    throw new AppError(403, 'bad_origin', 'Request origin not allowed.');
  }
  next();
}

/**
 * Build the rate limiters. Redis-backed in production (shared across instances), in-memory
 * otherwise. When disabled (tests) they pass through.
 */
export function createLimiters(enabled) {
  const passthrough = (_req, _res, next) => next();
  if (!enabled)
    return {
      global: passthrough,
      gateway: passthrough,
      auth: passthrough,
      sensitive: passthrough,
    };

  const make = (name, limit, windowMs) =>
    rateLimit({
      windowMs,
      limit,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (_req, _res, next) =>
        next(
          new AppError(
            429,
            'rate_limited',
            'Too many requests. Please wait a moment and try again.',
          ),
        ),
      // Shared across instances: MongoDB when serverless (no Redis needed), Redis on a long-running
      // production server, plain memory in development.
      // Without Redis (Vercel, or one free Render server) the shared store is MongoDB.
      ...(env.serverless || (env.NODE_ENV === 'production' && env.queueMode !== 'bullmq')
        ? { store: new MongoRateLimitStore({ prefix: name }) }
        : env.NODE_ENV === 'production'
          ? {
              store: new RedisStore({
                prefix: `rl:${name}:`,
                sendCommand: (...args) => getRedis().call(...args),
              }),
            }
          : {}),
    });

  return {
    global: make('global', 300, 15 * 60_000),
    // Bots poll often (heartbeat, rules, bars every few seconds), so they get their own, larger allowance
    // instead of eating the one people use.
    gateway: make('gateway', 3000, 15 * 60_000),
    auth: make('auth', 20, 15 * 60_000), // login, register, reset, etc.
    sensitive: make('sensitive', 10, 15 * 60_000), // account-linking and payment endpoints (later phases)
  };
}
