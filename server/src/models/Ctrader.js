import mongoose from 'mongoose';

/** One cTrader account following one strategy. Our own counterpart of a CopyFactory subscription. */
const follow = new mongoose.Schema(
  {
    accountKey: { type: String, required: true }, // TradingAccount.metaApiAccountId, "ctrader:<id>"
    strategyId: { type: String, required: true }, // Strategy.copyFactoryStrategyId
    settings: { type: mongoose.Schema.Types.Mixed, default: {} },
    active: { type: Boolean, default: true },
    startedAt: { type: Date, default: Date.now }, // only trades the master opens after this are copied
    startEquity: Number, // the loss limit is measured from here
    stoppedAt: Date, // the loss limit was hit
    lastError: String,
  },
  { timestamps: true },
);
follow.index({ accountKey: 1, strategyId: 1 }, { unique: true });

/** One copied position. The unique index is what stops a trade ever being copied twice. */
const position = new mongoose.Schema(
  {
    accountKey: { type: String, required: true },
    strategyId: { type: String, required: true },
    masterPositionId: { type: String, required: true },
    positionId: String, // on the follower's account
    symbol: String,
    side: { type: String, enum: ['buy', 'sell'] },
    volume: Number, // lots
    protocolVolume: Number,
    stopLoss: Number,
    takeProfit: Number,
    status: { type: String, enum: ['opening', 'open', 'closed', 'skipped'], default: 'opening' },
    note: String,
    openTime: Date,
    closeTime: Date,
    openPrice: Number,
    closePrice: Number,
    profit: { type: Number, default: 0 },
    swap: { type: Number, default: 0 },
    commission: { type: Number, default: 0 },
  },
  { timestamps: true },
);
position.index({ accountKey: 1, strategyId: 1, masterPositionId: 1 }, { unique: true });

export const CtraderFollow =
  mongoose.models.CtraderFollow || mongoose.model('CtraderFollow', follow);
export const CtraderPosition =
  mongoose.models.CtraderPosition || mongoose.model('CtraderPosition', position);
