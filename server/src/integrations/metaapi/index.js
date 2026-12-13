import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { createLimiter, createCircuitBreaker, withRetry } from '../../lib/resilience.js';
import { isTransient } from './errors.js';
import { createMockMetaApi } from './mock.js';
import { createLiveMetaApi } from './live.js';
import { withCtrader } from '../ctrader/adapter.js';

/**
 * Wrap every adapter method in: a central limiter (MetaApi enforces rate limits per token), retry
 * with backoff for transient errors, and a circuit breaker so an outage fails fast instead of
 * queueing hundreds of doomed calls. Non-function properties and `raw` pass through untouched.
 */
export function withResilience(
  adapter,
  { maxConcurrent = 5, minIntervalMs = 0, retries = 3, baseMs = 500, sleep, now } = {},
) {
  const limiter = createLimiter({ maxConcurrent, minIntervalMs, sleep, now });
  const breaker = createCircuitBreaker({ now, isFailure: (e) => e?.code === 'unavailable' });
  const wrapped = { raw: adapter, breaker, limiter };
  for (const [key, value] of Object.entries(adapter)) {
    if (typeof value !== 'function' || /^(force|set|snapshot|tick|start|inspect|_)/.test(key)) {
      wrapped[key] = value; // simulation controls are not API calls
      continue;
    }
    wrapped[key] = (...args) =>
      limiter.run(() =>
        breaker.run(() =>
          withRetry(() => value(...args), {
            retries,
            baseMs,
            sleep,
            shouldRetry: isTransient,
          }),
        ),
      );
  }
  return wrapped;
}

let instance = null;

/** The process-wide MetaApi gateway (mock or live, chosen by METAAPI_MODE). */
export function getMetaApi() {
  if (instance) return instance;
  if (env.METAAPI_MODE === 'live') {
    instance = withResilience(
      createLiveMetaApi({
        token: env.METAAPI_TOKEN,
        region: env.METAAPI_REGION,
        reliability: env.METAAPI_RELIABILITY,
      }),
      { maxConcurrent: 5, minIntervalMs: 100 },
    );
    logger.info('MetaApi: live mode');
  } else {
    instance = withResilience(createMockMetaApi({ speed: env.MOCK_SPEED, chaos: env.MOCK_CHAOS }), {
      baseMs: env.MOCK_SPEED === 0 ? 1 : 500,
      sleep: env.MOCK_SPEED === 0 ? async () => {} : undefined,
    });
    logger.info('MetaApi: mock mode (no real accounts or trades)');
  }
  if (env.CTRADER_MODE !== 'off') instance = withCtrader(instance);
  return instance;
}

/** Replace the gateway (tests). Pass null to reset. */
export const setMetaApi = (gateway) => {
  instance = gateway;
};
