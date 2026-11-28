/**
 * Resilience primitives for calling a rate-limited paid API (MetaApi): a concurrency + pacing
 * limiter, retry with exponential backoff, and a circuit breaker. All take injectable `sleep` and
 * `now` so they can be tested without waiting.
 */

export const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Allow at most `maxConcurrent` calls at once and at least `minIntervalMs` between starts. */
export function createLimiter({
  maxConcurrent = 5,
  minIntervalMs = 0,
  sleep = realSleep,
  now = Date.now,
} = {}) {
  let active = 0;
  let lastStart = -Infinity; // the first call never waits
  const queue = [];

  const pump = async () => {
    while (active < maxConcurrent && queue.length) {
      const job = queue.shift();
      active++;
      const wait = Math.max(0, lastStart + minIntervalMs - now());
      lastStart = now() + wait;
      (async () => {
        if (wait) await sleep(wait);
        try {
          job.resolve(await job.fn());
        } catch (err) {
          job.reject(err);
        } finally {
          active--;
          pump();
        }
      })();
    }
  };

  return {
    run: (fn) =>
      new Promise((resolve, reject) => {
        queue.push({ fn, resolve, reject });
        pump();
      }),
    get pending() {
      return queue.length;
    },
    get active() {
      return active;
    },
  };
}

/**
 * Retry `fn` while `shouldRetry(err)` is true, backing off exponentially with jitter. If the error
 * carries `retryAfterMs` (e.g. a 429 recommended retry time) that is honoured.
 */
export async function withRetry(
  fn,
  {
    retries = 3,
    baseMs = 500,
    maxMs = 15_000,
    shouldRetry = () => false,
    sleep = realSleep,
    random = Math.random,
  } = {},
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= retries || !shouldRetry(err)) throw err;
      const backoff = Math.min(maxMs, baseMs * 2 ** attempt);
      const delay = Math.max(err.retryAfterMs ?? 0, backoff * (0.5 + random() * 0.5));
      await sleep(Math.min(delay, Math.max(maxMs, err.retryAfterMs ?? 0)));
    }
  }
}

export class CircuitOpenError extends Error {
  constructor() {
    super('Circuit open: the service is failing, calls are paused briefly');
    this.name = 'CircuitOpenError';
    this.code = 'unavailable';
    this.retriable = false;
  }
}

/**
 * Opens after `failureThreshold` consecutive failures that count (`isFailure`), rejects calls fast
 * while open, then lets one probe through after `resetMs` (half-open).
 */
export function createCircuitBreaker({
  failureThreshold = 5,
  resetMs = 30_000,
  now = Date.now,
  isFailure = () => true,
} = {}) {
  let failures = 0;
  let openedAt = null;
  let probing = false;

  const state = () => {
    if (openedAt === null) return 'closed';
    return now() - openedAt >= resetMs ? 'half-open' : 'open';
  };

  return {
    get state() {
      return state();
    },
    async run(fn) {
      const s = state();
      if (s === 'open' || (s === 'half-open' && probing)) throw new CircuitOpenError();
      if (s === 'half-open') probing = true;
      try {
        const result = await fn();
        failures = 0;
        openedAt = null;
        return result;
      } catch (err) {
        if (isFailure(err)) {
          failures++;
          if (failures >= failureThreshold || s === 'half-open') openedAt = now();
        }
        throw err;
      } finally {
        probing = false;
      }
    },
  };
}
