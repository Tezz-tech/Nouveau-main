import mongoose from 'mongoose';

/**
 * One decision of the AI agent: a demo trade it opened (and later what it learned from it), or a
 * time it chose to wait. The lessons here are what the agent reads before its next decision.
 */
const schema = new mongoose.Schema(
  {
    symbol: { type: String, required: true },
    brokerSymbol: String,
    side: { type: String, enum: ['buy', 'sell', 'wait'] },
    status: { type: String, enum: ['open', 'closed', 'waited', 'failed'], required: true },
    lots: Number,
    openPrice: Number,
    stopLoss: Number,
    takeProfit: Number,
    positionId: String,
    openedAt: Date,
    closedAt: Date,
    closePrice: Number,
    profit: Number, // account currency
    confidence: Number,
    reasoning: String,
    note: String,
    forced: Boolean, // a practice trade: the AI had to choose a side
    events: [String],
    lessonsUsed: Number,
    market: mongoose.Schema.Types.Mixed,
    review: {
      outcome: String,
      whatHappened: String,
      lesson: String,
      at: Date,
    },
  },
  { timestamps: true },
);
schema.index({ status: 1, createdAt: -1 });

export const AgentTrade = mongoose.models.AgentTrade || mongoose.model('AgentTrade', schema);
