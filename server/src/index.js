import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { connectMongo, disconnectMongo } from './lib/db.js';
import { connectRedis, disconnectRedis } from './lib/redis.js';
import { initRealtime, closeRealtime } from './realtime/index.js';
import { startBackgroundWork } from './jobs/index.js';
import { getQueue } from './queue/index.js';
import { startKeepAwake } from './lib/keepAwake.js';

async function main() {
  const mongoUp = await connectMongo();
  if (env.queueMode === 'bullmq') connectRedis();

  const server = createServer(createApp());
  initRealtime(server);
  server.listen(env.PORT, () => logger.info(`API listening on :${env.PORT}`));
  if (env.keepAwakeUrl) startKeepAwake({ url: env.keepAwakeUrl });

  // Background jobs need the database. In development without Mongo the API still starts.
  if (mongoUp) await startBackgroundWork();
  else logger.warn('Background jobs not started: MongoDB is unavailable');

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutting down');
    server.close();
    await closeRealtime();
    await (await getQueue()).close().catch(() => {});
    await Promise.allSettled([disconnectMongo(), disconnectRedis()]);
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
