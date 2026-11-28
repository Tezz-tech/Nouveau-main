import { describe, it, expect } from 'vitest';
import {
  createLimiter,
  createCircuitBreaker,
  withRetry,
  CircuitOpenError,
} from '../src/lib/resilience.js';
import { createInlineQueue } from '../src/queue/index.js';
import { withResilience } from '../src/integrations/metaapi/index.js';
import { MetaApiError, isTransient } from '../src/integrations/metaapi/errors.js';

const noSleep = async () => {};

describe('limiter', () => {
  it('never runs more than maxConcurrent calls at once', async () => {
    const limiter = createLimiter({ maxConcurrent: 2 });
    let active = 0;
    let peak = 0;
    const task = async () => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    };
    await Promise.all(Array.from({ length: 8 }, () => limiter.run(task)));
    expect(peak).toBe(2);
  });

  it('spaces call starts by minIntervalMs', async () => {
    let clock = 0;
    const waits = [];
    const limiter = createLimiter({
      maxConcurrent: 1,
      minIntervalMs: 100,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    await Promise.all([
      limiter.run(async () => 1),
      limiter.run(async () => 2),
      limiter.run(async () => 3),
    ]);
    expect(waits.filter(Boolean)).toEqual([100, 100]);
  });

  it('propagates failures without blocking the queue', async () => {
    const limiter = createLimiter({ maxConcurrent: 1 });
    await expect(
      limiter.run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await limiter.run(async () => 'ok')).toBe('ok');
  });
});

describe('retry', () => {
  it('retries transient errors with growing backoff, then succeeds', async () => {
    const delays = [];
    let calls = 0;
    const result = await withRetry(
      async () => {
        if (++calls < 3) throw new MetaApiError('unavailable', 'x', { retriable: true });
        return 'done';
      },
      {
        shouldRetry: isTransient,
        baseMs: 100,
        random: () => 1,
        sleep: async (ms) => delays.push(ms),
      },
    );
    expect(result).toBe('done');
    expect(calls).toBe(3);
    expect(delays).toEqual([100, 200]);
  });

  it('does not retry credential errors', async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw new MetaApiError('invalid_credentials');
        },
        { shouldRetry: isTransient, sleep: noSleep },
      ),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });

  it('honours the retry-after time of a rate limit and gives up after the retry budget', async () => {
    const delays = [];
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw new MetaApiError('rate_limited', '', { retriable: true, retryAfterMs: 4000 });
        },
        {
          retries: 2,
          shouldRetry: isTransient,
          baseMs: 10,
          random: () => 0,
          sleep: async (ms) => delays.push(ms),
        },
      ),
    ).rejects.toMatchObject({ code: 'rate_limited' });
    expect(calls).toBe(3);
    expect(delays.every((d) => d >= 4000)).toBe(true);
  });
});

describe('circuit breaker', () => {
  it('opens after repeated failures, fails fast, then recovers after a successful probe', async () => {
    let clock = 0;
    const breaker = createCircuitBreaker({ failureThreshold: 3, resetMs: 1000, now: () => clock });
    const fail = () =>
      breaker.run(async () => {
        throw new Error('down');
      });
    for (let i = 0; i < 3; i++) await expect(fail()).rejects.toThrow('down');
    expect(breaker.state).toBe('open');

    let called = false;
    await expect(
      breaker.run(async () => {
        called = true;
      }),
    ).rejects.toBeInstanceOf(CircuitOpenError);
    expect(called).toBe(false); // failed fast, never reached the service

    clock += 1000;
    expect(breaker.state).toBe('half-open');
    await expect(breaker.run(async () => 'ok')).resolves.toBe('ok');
    expect(breaker.state).toBe('closed');
  });

  it('only counts the failures it is told to count', async () => {
    const breaker = createCircuitBreaker({
      failureThreshold: 2,
      isFailure: (e) => e.code === 'unavailable',
    });
    for (let i = 0; i < 5; i++)
      await expect(
        breaker.run(async () => {
          throw new MetaApiError('invalid_credentials');
        }),
      ).rejects.toThrow();
    expect(breaker.state).toBe('closed');
  });
});

describe('gateway wrapper', () => {
  it('wraps API calls but leaves simulation controls untouched', async () => {
    let calls = 0;
    const adapter = {
      kind: 'x',
      getAccountState: async () => {
        if (++calls < 2) throw new MetaApiError('unavailable', '', { retriable: true });
        return 'ok';
      },
      forceDisconnect: () => 'raw',
    };
    const gw = withResilience(adapter, { baseMs: 1, sleep: noSleep });
    expect(await gw.getAccountState('a')).toBe('ok');
    expect(calls).toBe(2);
    expect(gw.forceDisconnect()).toBe('raw');
    expect(gw.raw).toBe(adapter);
  });
});

describe('inline queue', () => {
  it('runs jobs, supports idle(), and retries failures up to `attempts`', async () => {
    const q = createInlineQueue();
    const seen = [];
    let tries = 0;
    q.registerHandler('a', async (d) => {
      seen.push(d.n);
    });
    q.registerHandler('flaky', async () => {
      if (++tries < 2) throw new Error('once');
      seen.push('flaky-ok');
    });
    await q.enqueue('a', { n: 1 });
    await q.enqueue('a', { n: 2 });
    await q.enqueue('flaky', {}, { attempts: 3 });
    await q.idle();
    expect(seen).toEqual(expect.arrayContaining([1, 2, 'flaky-ok']));
  });

  it('does not throw out of a job that keeps failing', async () => {
    const q = createInlineQueue();
    q.registerHandler('bad', async () => {
      throw new Error('always');
    });
    await q.enqueue('bad', {});
    await expect(q.idle()).resolves.toBeUndefined();
  });
});
