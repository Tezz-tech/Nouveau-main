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
    tier: { type: String, default: 'standard' },
    lots: Number,
    riskUsd: Number, // what the stop risked when the trade opened
    riskPct: Number, // that, as a percentage of the account (or of the micro tier's reference)
    initialRisk: Number, // the first stop distance, in price: the "R" that progress is measured in
    contractSize: Number,
    beSet: Boolean, // the stop has been moved to break-even or better
    reviewedAt: Date, // when the AI last asked whether this losing trade should be closed early
    added: Boolean, // this winner has already been added to once
    addedFrom: String, // for an add-on: the trade it was added to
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
schema.index({ status: 1, closedAt: -1, _id: -1 }); // admin trading history

export const AgentTrade = mongoose.models.AgentTrade || mongoose.model('AgentTrade', schema);
