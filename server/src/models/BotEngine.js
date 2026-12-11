import mongoose from 'mongoose';

/**
 * A trading strategy written as data (see packages/shared/strategy.js). Only an `approved`
 * definition is ever sent to a bot. Editing an approved one puts it back to `draft` and bumps the
 * revision, so a bot never runs rules nobody has re-checked.
 */
const defSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    symbol: { type: String, required: true, index: true },
    timeframe: { type: String, required: true },
    def: { type: mongoose.Schema.Types.Mixed, required: true },
    status: { type: String, enum: ['draft', 'approved', 'retired'], default: 'draft', index: true },
    revision: { type: Number, default: 1 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    /** Where the rules came from: written by hand, or drafted by the AI and then reviewed. */
    origin: { type: String, enum: ['manual', 'ai_draft'], default: 'manual' },
    backtest: {
      at: Date,
      revision: Number, // the revision that was tested
      source: String,
      from: Number,
      to: Number,
      summary: mongoose.Schema.Types.Mixed,
    },
  },
  { timestamps: true },
);
export const StrategyDef = mongoose.models.StrategyDef || mongoose.model('StrategyDef', defSchema);

/** Every signal a bot saw, and what happened to it. The audit trail for "why did it trade (or not)". */
const signalSchema = new mongoose.Schema({
  bot: { type: mongoose.Schema.Types.ObjectId, ref: 'Bot', required: true, index: true },
  strategyDef: { type: mongoose.Schema.Types.ObjectId, ref: 'StrategyDef' },
  revision: Number,
  symbol: String,
  timeframe: String,
  barTime: { type: Number, required: true }, // open time of the bar that closed, ms
  direction: String,
  entryZone: { from: Number, to: Number },
  stopLoss: Number,
  takeProfits: [Number],
  met: [String],
  mode: String,
  verdict: {
    source: String, // 'ai' | 'rules_only' | 'blocked'
    decision: String, // take | reduce | skip
    sizeFactor: Number,
    confidence: Number,
    reason: String,
  },
  action: {
    type: String,
    enum: [
      'published',
      'skipped_ai',
      'skipped_news',
      'skipped_risk',
      'skipped_halt',
      'ordered',
      'order_failed',
    ],
  },
  note: String,
  prediction: { type: mongoose.Schema.Types.ObjectId, ref: 'Prediction' },
  at: { type: Date, default: Date.now, index: { expires: 180 * 86_400 } },
});
// A restart must never turn one signal into two trades.
signalSchema.index({ bot: 1, barTime: 1, direction: 1, revision: 1 }, { unique: true });
export const BotSignal = mongoose.models.BotSignal || mongoose.model('BotSignal', signalSchema);

/** Every call to the AI: what it cost, what it said, and whether it worked. */
const aiSchema = new mongoose.Schema({
  kind: {
    type: String,
    enum: ['verdict', 'draft', 'critique', 'advice', 'agent', 'review', 'plan', 'rank', 'manage'],
    required: true,
  },
  bot: { type: mongoose.Schema.Types.ObjectId, ref: 'Bot' },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  model: String,
  mode: String, // 'mock' | 'live'
  ok: Boolean,
  error: String,
  promptTokens: Number,
  outputTokens: Number,
  costUsd: { type: Number, default: 0 }, // an estimate from token counts and the prices in Settings
  summary: String, // what we asked, in a sentence (never customer data)
  output: mongoose.Schema.Types.Mixed,
  at: { type: Date, default: Date.now, index: { expires: 90 * 86_400 } },
});
aiSchema.index({ at: 1, kind: 1 });
export const AiCall = mongoose.models.AiCall || mongoose.model('AiCall', aiSchema);

/** High-impact news an admin has marked. Bots stop opening trades around these. */
const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    at: { type: Date, required: true, index: true },
    /** Currencies or symbols it affects, for example ["USD"] or ["XAUUSD"]. Empty means everything. */
    affects: { type: [String], default: [] },
    impact: { type: String, enum: ['low', 'medium', 'high'], default: 'high' },
    /** 'manual' (an admin typed it) or 'calendar' (pulled from the economic calendar feed). */
    source: { type: String, enum: ['manual', 'calendar'], default: 'manual' },
    key: { type: String, index: { unique: true, sparse: true } },
    forecast: String,
    previous: String,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
export const MarketEvent =
  mongoose.models.MarketEvent || mongoose.model('MarketEvent', eventSchema);
