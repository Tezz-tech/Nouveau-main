import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import healthRouter from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { accountsRouter } from './routes/accounts.js';
import { billingRouter } from './routes/billing.js';
import { webhooksRouter } from './routes/webhooks.js';
import { feesRouter } from './routes/fees.js';
import { meRouter } from './routes/me.js';
import { botGatewayRouter } from './routes/botGateway.js';
import { kycRouter } from './routes/kyc.js';
import { cronRouter } from './routes/cron.js';
import { predictionsRouter } from './routes/predictions.js';
import { publicRouter } from './routes/publicApi.js';
import { maintenanceGate } from './middleware/maintenance.js';
import { subscriptionsRouter } from './routes/subscriptions.js';
import { strategiesRouter, notificationsRouter } from './routes/catalog.js';
import { createLimiters, sanitizeInput } from './middleware/security.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { clientSite } from './lib/staticClient.js';

/** @param {{rateLimits?: boolean}} [opts] rate limits default on, except under test */
export function createApp(opts = {}) {
  const limiters = createLimiters(
    opts.rateLimits ?? (env.NODE_ENV !== 'test' && env.RATE_LIMITS !== 'off'),
  );
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = req.headers['x-request-id']?.toString().slice(0, 64) || randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
    }),
  );
  // One-server hosting: the website comes first, so pages are not given the API's strict policy.
  if (env.SERVE_CLIENT) {
    const site = clientSite();
    if (site) app.use(site);
  }
  app.use(helmet());
  app.use(cors({ origin: env.clientOrigins, credentials: true }));
  // Webhooks need the raw bytes for signature checks, so they are mounted before the JSON parser.
  app.use('/api/webhooks', webhooksRouter());
  // The bot gateway signs the exact bytes it sends, and identity documents are large: both bring
  // their own body parsers, so they come before the general one.
  app.use('/api/bot/v1', limiters.gateway, botGatewayRouter());
  // Background work on serverless hosting: closed to everyone without the cron secret.
  app.use('/api/cron', cronRouter());
  app.use('/api/kyc', kycRouter(limiters));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(sanitizeInput);

  app.use('/api', limiters.global, healthRouter);
  app.use('/api/public', publicRouter());
  app.use(maintenanceGate);
  app.use('/api/auth', authRouter(limiters));
  app.use('/api/strategies', strategiesRouter());
  app.use('/api/accounts', accountsRouter(limiters));
  app.use('/api/subscriptions', subscriptionsRouter());
  app.use('/api/billing', billingRouter(limiters));
  app.use('/api/fees', feesRouter(limiters));
  app.use('/api/me', meRouter(limiters));
  app.use('/api/predictions', predictionsRouter(limiters));
  app.use('/api/notifications', notificationsRouter());
  app.use('/api/admin', adminRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
