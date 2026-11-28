import { Router } from 'express';
import { mongoState } from '../lib/db.js';
import { redisState } from '../lib/redis.js';
import { env } from '../config/env.js';

const router = Router();

router.get('/health', (_req, res) => {
  const mongo = mongoState();
  const redis = redisState();
  const ok = mongo === 'up' && redis === 'up';
  res.status(ok || env.NODE_ENV !== 'production' ? 200 : 503).json({
    status: ok ? 'ok' : 'degraded',
    uptime: Math.round(process.uptime()),
    services: { mongo, redis },
    modes: {
      metaapi: env.METAAPI_MODE,
      paystack: env.PAYSTACK_MODE,
      nowpayments: env.NOWPAYMENTS_MODE,
    },
  });
});

export default router;
