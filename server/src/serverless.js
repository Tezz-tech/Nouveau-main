import { waitUntil } from '@vercel/functions';
import { createApp } from './app.js';
import { ensureMongo } from './lib/db.js';
import { logger } from './lib/logger.js';
import { registerJobs } from './jobs/index.js';
import { setKeepAlive } from './queue/index.js';

/**
 * The Vercel entry point (re-exported by /api/index.js). One function serves the whole API.
 *
 * What differs from a normal server (server/src/index.js):
 *  - no listening port, no live sockets, no in-process scheduler (see /api/cron/tick);
 *  - the database connection is reused while the instance stays warm;
 *  - work that continues after the answer is sent (linking a broker account) is kept alive with
 *    Vercel's waitUntil instead of being frozen mid-way.
 */
setKeepAlive((promise) => waitUntil(promise));
const app = createApp();

let ready = null;
const boot = () =>
  (ready ??= (async () => {
    await ensureMongo();
    await registerJobs();
  })().catch((err) => {
    ready = null; // try again on the next request instead of staying broken
    throw err;
  }));

export default async function handler(req, res) {
  try {
    await boot();
  } catch (err) {
    logger.error({ err: err.message }, 'Serverless start-up failed');
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        error: {
          code: 'unavailable',
          message: 'The service is starting. Please try again in a moment.',
        },
      }),
    );
    return;
  }
  return app(req, res);
}
