import { Router } from 'express';
import { env } from '../config/env.js';
import { safeEqual } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { runDueJobs } from '../services/cron.js';

/**
 * The entry point for background work on serverless hosting. Vercel calls it on a schedule and sends
 * `Authorization: Bearer <CRON_SECRET>`; any other scheduler can do the same. Without the right
 * secret nothing runs, and with no secret configured the route is closed.
 */
export function cronRouter() {
  const r = Router();

  r.use((req, _res, next) => {
    const secret = env.CRON_SECRET;
    const given = req.get('authorization') ?? '';
    if (!secret || !safeEqual(given, `Bearer ${secret}`))
      throw new AppError(401, 'cron_unauthenticated', 'Not allowed.');
    next();
  });

  // GET because Vercel's cron makes GET requests; POST for other schedulers.
  const tick = async (_req, res) => res.json({ ranAt: new Date(), jobs: await runDueJobs() });
  r.get('/tick', tick);
  r.post('/tick', tick);
  return r;
}
