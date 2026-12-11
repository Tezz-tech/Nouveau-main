import mongoose from 'mongoose';

const planSchema = new mongoose.Schema(
  {
    interval: { type: String, enum: ['monthly', 'quarterly'], required: true },
    priceUsdCents: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const monthSchema = new mongoose.Schema(
  { year: Number, month: Number, pct: Number },
  { _id: false },
);

const schema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    slug: { type: String, required: true, unique: true, lowercase: true },
    tagline: String,
    description: String,
    whatItDoes: String,
    badMonth: String,
    riskLevel: { type: Number, min: 1, max: 5, required: true },
    markets: [String],
    timeframe: String,
    style: String,

    masterAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'MasterAccount' },
    copyFactoryStrategyId: String,
    botId: { type: mongoose.Schema.Types.ObjectId, ref: 'Bot' },

    status: {
      type: String,
      enum: ['draft', 'live', 'paused', 'retired'],
      default: 'draft',
      index: true,
    },
    visibility: { type: String, enum: ['public', 'hidden'], default: 'public' },
    /** What happens to a subscriber's open positions when copying is paused or cancelled. */
    onPause: { type: String, enum: ['leave_open', 'close_positions'], default: 'leave_open' },

    plans: [planSchema],
    performanceFeePct: { type: Number, min: 0, max: 100, default: 25 },
    minAccountBalanceUsdCents: { type: Number, default: 0 },
    /** How copies are sized. Unset = scaled by the customer's balance (the default). */
    tradeSizing: {
      mode: { type: String, enum: ['balance', 'fixedVolume'] },
      volume: Number,
    },
    recommendedMultiplier: {
      min: { type: Number, default: 0.1 },
      max: { type: Number, default: 2 },
      default: { type: Number, default: 1 },
    },
    maxSubscribers: Number,
    copiers: { type: Number, default: 0 },

    /** Cached by the hourly stats job from the master account's history. */
    stats: {
      totalReturnPct: Number,
      last12MonthsReturnPct: Number,
      maxDrawdownPct: Number,
      winRatePct: Number,
      profitFactor: Number,
      trades: Number,
      avgHoldMin: Number,
      profitableMonthsPct: Number,
      bestMonth: monthSchema,
      worstMonth: monthSchema,
      monthly: [monthSchema],
      equity: [{ _id: false, t: Number, v: Number }],
      /** The last closed trades (result as % of the account), shown on the public site after a delay. */
      recentTrades: [
        {
          _id: false,
          symbol: String,
          side: String,
          closedAt: Number, // seconds
          pnlPct: Number,
          holdMin: Number,
        },
      ],
      distribution: [{ _id: false, from: Number, to: Number, count: Number }],
      /** True only for the synthetic history written by the demo seed. The stats job clears it. */
      isSample: Boolean,
      updatedAt: Date,
    },
  },
  { timestamps: true },
);

export const Strategy = mongoose.models.Strategy || mongoose.model('Strategy', schema);
