import Redis from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let client = null;
let warned = false;

/** Lazily create the shared Redis client. Retries quietly with capped backoff. */
export function getRedis() {
  if (client) return client;
  client = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: null, // required by BullMQ
    retryStrategy: (n) => Math.min(n * 500, 5000),
  });
  client.on('error', (err) => {
    if (warned) return;
    warned = true;
    logger.warn({ err: err.message }, 'Redis unavailable (start it with `docker compose up -d`)');
  });
  client.on('ready', () => {
    warned = false;
    logger.info('Redis connected');
  });
  return client;
}

export function connectRedis() {
  const r = getRedis();
  r.connect().catch(() => {});
  return r;
}

export const redisState = () => (client?.status === 'ready' ? 'up' : 'down');

export async function disconnectRedis() {
  if (client) await client.quit().catch(() => client.disconnect());
  client = null;
}
