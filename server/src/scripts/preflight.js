/**
 * Launch checklist against the real environment, plus live pings of MongoDB and Redis.
 *   NODE_ENV=production node src/scripts/preflight.js
 * Exits 1 if anything fails, so it can gate a deploy.
 */
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { preflight, summarise } from '../lib/preflight.js';

const findings = preflight(env);

async function ping(name, fn) {
  try {
    await fn();
    findings.push({ level: 'ok', check: name, message: 'Reachable.' });
  } catch (err) {
    findings.push({ level: 'fail', check: name, message: `Not reachable: ${err.message}` });
  }
}

await ping('MongoDB', async () => {
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName) throw new Error('not a replica set (Atlas clusters are)');
  await mongoose.disconnect();
});
// Vercel has no Redis: rate limits live in MongoDB and jobs are started by the cron route.
if (!env.serverless && env.queueMode === 'bullmq')
  await ping('Redis', async () => {
    const { default: IORedis } = await import('ioredis');
    const r = new IORedis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 5000,
    });
    await r.connect();
    const policy = (await r.config('GET', 'maxmemory-policy'))?.[1];
    await r.quit();
    if (policy && policy !== 'noeviction')
      throw new Error(
        `maxmemory-policy is "${policy}"; BullMQ needs "noeviction" or queued jobs can be lost`,
      );
  });

const icon = { ok: 'ok  ', warn: 'WARN', fail: 'FAIL' };
for (const f of findings) console.log(`${icon[f.level]}  ${f.check}: ${f.message}`);
const s = summarise(findings);
console.log(`\n${s.ok} ok, ${s.warn} to review, ${s.fail} failing`);
process.exit(s.fail ? 1 : 0);
