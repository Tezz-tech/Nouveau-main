import mongoose from 'mongoose';
import { logger } from '../lib/logger.js';
import { HANDLERS, SCHEDULE } from '../jobs/index.js';
import { runBots } from './botRunner.js';

/**
 * Recurring work for serverless hosting. A permanent process would run these on timers; Vercel
 * instead calls one route (/api/cron/tick) on a schedule. Each call runs whichever jobs are due, using
 * a small record per job in MongoDB:
 *   - `lastStartedAt` says when it last ran, so a job that should run every 3 minutes does, even
 *     though the tick comes every minute (a job due more often than the tick runs on every tick);
 *   - `lockedUntil` stops two overlapping ticks (or two instances) from running the same job at once,
 *     and expires by itself if a run dies halfway.
 * The bot runner has no interval: it runs on every tick.
 */
const SLACK_MS = 8_000; // a tick may arrive a few seconds early or late
const LOCK_MS = 5 * 60_000;

const JOBS = [
  ...SCHEDULE.map(([name, everyMs]) => ({ name, everyMs, run: () => HANDLERS[name]({}) })),
  { name: 'bot-runner', everyMs: 0, run: () => runBots() },
];
export const CRON_JOB_NAMES = JOBS.map((j) => j.name);

const state = () => mongoose.connection.collection('cronstate');

/** Take the right to run `job` now, or return null (not due yet, or someone else is running it). */
async function claim(job, now) {
  const dueBefore = new Date(now.getTime() - job.everyMs + SLACK_MS);
  try {
    return await state().findOneAndUpdate(
      {
        _id: job.name,
        $and: [
          { $or: [{ lastStartedAt: { $exists: false } }, { lastStartedAt: { $lte: dueBefore } }] },
          { $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lte: now } }] },
        ],
      },
      { $set: { lastStartedAt: now, lockedUntil: new Date(now.getTime() + LOCK_MS) } },
      { upsert: true, returnDocument: 'after' },
    );
  } catch (err) {
    if (err.code === 11000) return null; // the record exists and the filter said "not now"
    throw err;
  }
}

/**
 * Run every job that is due. Never throws: a failing job is recorded and reported, and the others still run.
 * @returns {Promise<Record<string, {status: 'ran'|'skipped'|'failed', ms?: number, error?: string, result?: any}>>}
 */
export async function runDueJobs({ now = new Date() } = {}) {
  const report = {};
  await Promise.all(
    JOBS.map(async (job) => {
      if (!(await claim(job, now))) return void (report[job.name] = { status: 'skipped' });
      const started = Date.now();
      try {
        const result = await job.run();
        report[job.name] = { status: 'ran', ms: Date.now() - started, result: summarise(result) };
        await state().updateOne(
          { _id: job.name },
          { $set: { lastFinishedAt: new Date(), lastError: null }, $unset: { lockedUntil: 1 } },
        );
      } catch (err) {
        logger.error({ err: err.message, job: job.name }, 'Cron job failed');
        report[job.name] = { status: 'failed', ms: Date.now() - started, error: err.message };
        await state()
          .updateOne(
            { _id: job.name },
            {
              $set: { lastFinishedAt: new Date(), lastError: err.message.slice(0, 300) },
              $unset: { lockedUntil: 1 },
            },
          )
          .catch(() => {});
      }
    }),
  );
  return report;
}

/** Keep the response small and free of anything sensitive: counts and statuses only. */
function summarise(result) {
  if (result == null) return undefined;
  if (typeof result === 'number') return result;
  if (Array.isArray(result)) return result.map((r) => r?.status ?? r).slice(0, 20);
  if (typeof result === 'object')
    return Object.fromEntries(
      Object.entries(result).filter(([, v]) => ['number', 'string', 'boolean'].includes(typeof v)),
    );
  return undefined;
}

/** For the admin and the preflight: when each job last ran. */
export async function cronStatus() {
  const rows = await state().find({}).toArray();
  return rows.map((r) => ({
    job: r._id,
    lastStartedAt: r.lastStartedAt,
    lastFinishedAt: r.lastFinishedAt,
    lastError: r.lastError ?? null,
  }));
}
