import { Router } from 'express';
import { mongoState } from '../lib/db.js';
import { redisState } from '../lib/redis.js';
import { env } from '../config/env.js';

const router = Router();

router.get('/health', (_req, res) => {
  const mongo = mongoState();
  const redis = redisState();
  // Redis only matters when the job queue uses it (production). A local run without it is healthy.
  const ok = mongo === 'up' && (env.queueMode !== 'bullmq' || redis === 'up');
  res.status(ok || env.NODE_ENV !== 'production' ? 200 : 503).json({
    status: ok ? 'ok' : 'degraded',
    target: env.serverless ? 'serverless' : 'server',
    uptime: Math.round(process.uptime()),
    services: { mongo, redis },
    modes: {
      metaapi: env.METAAPI_MODE,
      paystack: env.PAYSTACK_MODE,
      nowpayments: env.NOWPAYMENTS_MODE,
      ai: env.AI_MODE,
      mail: env.MAIL_MODE,
    },
  });
});

export default router;
