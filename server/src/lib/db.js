import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from './logger.js';

mongoose.set('strictQuery', true);

/**
 * Connection options. On Vercel every function instance opens its own pool, and many instances can
 * run at once, so each pool is kept small to stay inside Atlas's connection limit, idle sockets are
 * released, and indexes are NOT rebuilt on every cold start (run `npm run db:indexes -w server` once
 * per deploy instead). A long-running server keeps Mongoose's defaults.
 */
const options = () => ({
  serverSelectionTimeoutMS: env.serverless ? 8000 : 4000,
  ...(env.serverless
    ? { maxPoolSize: 5, minPoolSize: 0, maxIdleTimeMS: 30_000, autoIndex: false }
    : {}),
});

/** Connect to MongoDB. In development a missing DB is logged, not fatal, so the UI can still run. */
export async function connectMongo() {
  try {
    await mongoose.connect(env.MONGODB_URI, options());
    logger.info('MongoDB connected');
    return true;
  } catch (err) {
    if (env.NODE_ENV === 'production') throw err;
    logger.warn({ err: err.message }, 'MongoDB unavailable (start it with `docker compose up -d`)');
    return false;
  }
}

let connecting = null;
let indexesChecked = false;

/**
 * Serverless instances do not build indexes themselves, but the unique ones are what stop duplicate
 * accounts, a signal being claimed twice, or a replayed bot request. So once per deployment (the first
 * instance to start after a deploy) every model's indexes are created; later instances only read one
 * small marker document. `npm run db:indexes` does the same by hand.
 */
async function ensureIndexesOnce() {
  if (indexesChecked) return;
  const version =
    process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || 'unversioned';
  const meta = mongoose.connection.collection('appmeta');
  const row = await meta.findOne({ _id: 'indexes' });
  if (row?.version !== version) {
    await Promise.all(Object.values(mongoose.models).map((m) => m.createIndexes()));
    await meta.updateOne(
      { _id: 'indexes' },
      { $set: { version, at: new Date() } },
      { upsert: true },
    );
    logger.info({ version }, 'Database indexes ensured for this deployment');
  }
  indexesChecked = true;
}

/**
 * For serverless: make sure this instance is connected (and the indexes exist) before handling a
 * request. A warm instance reuses its open connection; concurrent requests on a cold one share a
 * single connect attempt.
 */
export async function ensureMongo() {
  if (mongoose.connection.readyState !== 1) {
    connecting ??= mongoose
      .connect(env.MONGODB_URI, options())
      .then(() => logger.info('MongoDB connected (serverless instance)'))
      .finally(() => {
        connecting = null;
      });
    await connecting;
  }
  await ensureIndexesOnce();
}

export const mongoState = () => (mongoose.connection.readyState === 1 ? 'up' : 'down');
export const disconnectMongo = () => mongoose.disconnect();
