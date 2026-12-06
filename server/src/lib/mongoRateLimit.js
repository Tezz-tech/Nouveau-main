import mongoose from 'mongoose';

/**
 * A rate-limit counter store kept in MongoDB, for serverless hosting. Each function instance is a
 * separate process, so counting in memory would let a caller get a full allowance from every
 * instance; counting in the shared database keeps one allowance per caller. One small document per
 * (limiter, caller): a single atomic update either adds one to the current window or starts a new
 * window. Expired counters are deleted by a TTL index.
 *
 * Implements express-rate-limit's Store interface.
 */
export class MongoRateLimitStore {
  /** @param {{prefix: string, collection?: string}} opts */
  constructor({ prefix, collection = 'ratelimits' }) {
    this.prefix = prefix;
    this.collectionName = collection;
    this.windowMs = 60_000;
    this.indexed = null;
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  get col() {
    return mongoose.connection.collection(this.collectionName);
  }

  id(key) {
    return `${this.prefix}:${key}`;
  }

  async ensureIndex() {
    // Counters vanish an hour after their window ended. Created once per instance; harmless if it exists.
    this.indexed ??= this.col
      .createIndex({ resetAt: 1 }, { expireAfterSeconds: 3600 })
      .catch(() => {});
    await this.indexed;
  }

  async increment(key) {
    await this.ensureIndex();
    const now = new Date();
    const next = new Date(now.getTime() + this.windowMs);
    const live = { $gt: ['$resetAt', now] }; // the stored window has not ended yet
    const doc = await this.col.findOneAndUpdate(
      { _id: this.id(key) },
      [
        {
          $set: {
            hits: { $cond: [live, { $add: [{ $ifNull: ['$hits', 0] }, 1] }, 1] },
            resetAt: { $cond: [live, '$resetAt', next] },
          },
        },
      ],
      { upsert: true, returnDocument: 'after' },
    );
    return { totalHits: doc.hits, resetTime: doc.resetAt };
  }

  async decrement(key) {
    await this.col.updateOne({ _id: this.id(key), hits: { $gt: 0 } }, { $inc: { hits: -1 } });
  }

  async resetKey(key) {
    await this.col.deleteOne({ _id: this.id(key) });
  }
}
