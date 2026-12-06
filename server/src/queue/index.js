import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { getRedis } from '../lib/redis.js';

/**
 * Job queue with two interchangeable backends:
 *  - `inline`: runs jobs in this process (no Redis). Used in tests and in development without Redis.
 *  - `bullmq`: durable, retried and shared across instances through Redis. Used in production.
 * Handlers are registered by name; `enqueue` returns a job id. Job payloads must never contain
 * secrets: with BullMQ they are stored in Redis.
 *
 * @typedef {{registerHandler: (name: string, fn: (data: any, ctx: {jobId: string}) => Promise<any>) => void,
 *   enqueue: (name: string, data: any, opts?: {delayMs?: number, attempts?: number}) => Promise<string>,
 *   schedule: (name: string, everyMs: number, data?: any) => Promise<void>,
 *   idle: () => Promise<void>, close: () => Promise<void>, kind: string}} JobQueue
 */

/**
 * On serverless hosting a function is frozen as soon as it has answered, which would kill a job that
 * is still running (linking a broker account takes up to a minute). The serverless entry installs
 * Vercel's `waitUntil` here, and every inline job is handed to it so the instance stays alive until
 * the job finishes. Elsewhere this stays unset and does nothing.
 */
let keepAlive = null;
export const setKeepAlive = (fn) => {
  keepAlive = fn;
};

/** In-process queue. `idle()` resolves when all queued and running jobs (and their retries) finish. */
export function createInlineQueue() {
  const handlers = new Map();
  const timers = [];
  let running = 0;
  let seq = 0;
  let waiters = [];

  const settle = () => {
    if (running === 0) {
      waiters.forEach((w) => w());
      waiters = [];
    }
  };

  async function run(name, data, attempts, jobId) {
    const fn = handlers.get(name);
    if (!fn) throw new Error(`No handler registered for job "${name}"`);
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn(data, { jobId, attempt });
      } catch (err) {
        if (attempt >= attempts) {
          logger.error({ err, job: name, jobId }, 'Job failed');
          return undefined;
        }
        await new Promise((r) => setTimeout(r, Math.min(2000, 100 * 2 ** attempt)));
      }
    }
  }

  return {
    kind: 'inline',
    registerHandler: (name, fn) => handlers.set(name, fn),
    async enqueue(name, data, { delayMs = 0, attempts = 1 } = {}) {
      const jobId = String(++seq);
      running++;
      const go = async () => {
        try {
          await run(name, data, attempts, jobId);
        } finally {
          running--;
          settle();
        }
      };
      const done = new Promise((resolve) => {
        const start = () => go().then(resolve, resolve);
        if (delayMs > 0) setTimeout(start, delayMs).unref?.();
        else setImmediate(start);
      });
      keepAlive?.(done);
      return jobId;
    },
    async schedule(name, everyMs, data = {}) {
      const t = setInterval(() => {
        run(name, data, 1, `sched-${name}`).catch(() => {});
      }, everyMs);
      t.unref?.();
      timers.push(t);
    },
    idle: () => (running === 0 ? Promise.resolve() : new Promise((r) => waiters.push(r))),
    async close() {
      timers.forEach(clearInterval);
    },
  };
}

/** BullMQ backend. Written against bullmq 6.x (Queue, Worker, upsertJobScheduler). Needs Redis. */
export async function createBullQueue({ name = 'nouveau' } = {}) {
  const { Queue, Worker } = await import('bullmq');
  const connection = getRedis(); // maxRetriesPerRequest: null as BullMQ requires
  const queue = new Queue(name, { connection });
  const handlers = new Map();
  const worker = new Worker(
    name,
    async (job) => {
      const fn = handlers.get(job.name);
      if (!fn) throw new Error(`No handler registered for job "${job.name}"`);
      return fn(job.data, { jobId: job.id, attempt: job.attemptsMade + 1 });
    },
    { connection, concurrency: 5 },
  );
  worker.on('failed', (job, err) =>
    logger.error({ err, job: job?.name, jobId: job?.id }, 'Job failed'),
  );

  return {
    kind: 'bullmq',
    registerHandler: (n, fn) => handlers.set(n, fn),
    async enqueue(n, data, { delayMs = 0, attempts = 1 } = {}) {
      const job = await queue.add(n, data, {
        delay: delayMs,
        attempts,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
      return String(job.id);
    },
    async schedule(n, everyMs, data = {}) {
      await queue.upsertJobScheduler(`sched-${n}`, { every: everyMs }, { name: n, data });
    },
    idle: async () => {},
    async close() {
      await worker.close();
      await queue.close();
    },
  };
}

let queue = null;
let pending = null;

/** The process-wide queue (created on first use). */
export async function getQueue() {
  if (queue) return queue;
  pending ??= (
    env.queueMode === 'bullmq' ? createBullQueue() : Promise.resolve(createInlineQueue())
  ).then((q) => (queue = q));
  return pending;
}

/** Replace the queue (tests). Pass null to reset. */
export const setQueue = (q) => {
  queue = q;
  pending = q ? Promise.resolve(q) : null;
};
