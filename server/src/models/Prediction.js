import mongoose from 'mongoose';
import { DIRECTIONS, PREDICTION_STATUSES, TIMEFRAMES } from '@nouveau/shared/predictions';

const frozen = (type, extra = {}) => ({ type, required: true, immutable: true, ...extra });

/**
 * A published prediction. What the bot published is immutable: the schema refuses changes to it.
 * Only platform-managed fields (status, outcome and the grading bookkeeping) move, and a bot can
 * only add an invalidation while the prediction is still pending.
 */
const schema = new mongoose.Schema(
  {
    bot: frozen(mongoose.Schema.Types.ObjectId, { ref: 'Bot', index: true }),
    strategy: { type: mongoose.Schema.Types.ObjectId, ref: 'Strategy', immutable: true },
    symbol: frozen(String, { index: true }),
    timeframe: frozen(String, { enum: TIMEFRAMES }),
    direction: frozen(String, { enum: DIRECTIONS }),
    entryZone: {
      from: frozen(Number),
      to: frozen(Number),
    },
    stopLoss: frozen(Number),
    takeProfits: frozen([Number]),
    confidence: frozen(Number), // the model's confidence, never a probability of profit
    rationale: frozen(String),
    chartAnnotations: { type: [{ _id: false, label: String, price: Number }], immutable: true },
    publishedAt: frozen(Date, { default: Date.now, index: true }),
    validUntil: frozen(Date),
    evaluationSource: { type: String, default: 'platform', immutable: true },

    status: { type: String, enum: PREDICTION_STATUSES, default: 'pending', index: true },
    resolved: { type: Boolean, default: false, index: true },
    reached: { type: Number, default: 0 },
    triggeredAt: Date,
    lastEvaluatedAt: Date,
    outcome: {
      resolvedAt: Date,
      resultPips: Number,
      resultR: Number,
      hitLevel: String,
    },
    invalidation: { at: Date, reason: String, by: { type: String, enum: ['bot', 'admin'] } },
    /** A super admin's manual correction: kept beside the platform's own grade, never replacing the record of it. */
    override: {
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      at: Date,
      reason: String,
      from: String,
    },
  },
  { timestamps: true },
);

schema.index({ resolved: 1, publishedAt: -1 });
schema.index({ symbol: 1, publishedAt: -1 });
schema.index({ bot: 1, publishedAt: -1 });

export const Prediction = mongoose.models.Prediction || mongoose.model('Prediction', schema);

/** A Pro user's symbols and what to be told about them. */
const watchSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    symbols: { type: [String], default: [] },
    alerts: {
      newPredictions: { type: Boolean, default: true },
      statusChanges: { type: Boolean, default: true },
      minConfidence: { type: Number, default: 0 },
      email: { type: Boolean, default: false },
    },
  },
  { timestamps: true },
);
watchSchema.index({ symbols: 1 });
export const Watchlist = mongoose.models.Watchlist || mongoose.model('Watchlist', watchSchema);
