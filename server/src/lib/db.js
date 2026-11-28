import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from './logger.js';

mongoose.set('strictQuery', true);

/** Connect to MongoDB. In development a missing DB is logged, not fatal, so the UI can still run. */
export async function connectMongo() {
  try {
    await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 4000 });
    logger.info('MongoDB connected');
    return true;
  } catch (err) {
    if (env.NODE_ENV === 'production') throw err;
    logger.warn({ err: err.message }, 'MongoDB unavailable (start it with `docker compose up -d`)');
    return false;
  }
}

export const mongoState = () => (mongoose.connection.readyState === 1 ? 'up' : 'down');
export const disconnectMongo = () => mongoose.disconnect();
