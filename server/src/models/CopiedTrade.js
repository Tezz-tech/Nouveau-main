import mongoose from 'mongoose';

/**
 * A trade copied onto a subscriber's account (one row per position). Upserted idempotently by the
 * sync job, keyed on (tradingAccount, externalId). Money fields are integer minor units.
 */
const schema = new mongoose.Schema(
  {
    tradingAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'TradingAccount', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    strategy: { type: mongoose.Schema.Types.ObjectId, ref: 'Strategy', required: true },
    subscription: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', index: true },
    externalId: { type: String, required: true }, // CopyFactory/MetaApi position id on the subscriber
    symbol: String,
    side: { type: String, enum: ['buy', 'sell'] },
    volume: Number, // lots
    openTime: Date,
    closeTime: Date,
    openPrice: Number,
    closePrice: Number,
    profit: { type: Number, default: 0 },
    swap: { type: Number, default: 0 },
    commission: { type: Number, default: 0 },
    net: { type: Number, default: 0 }, // profit + swap + commission
    currency: String,
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
    /** The performance-fee statement this closed trade was billed on (set once, never changed). */
    feeStatement: { type: mongoose.Schema.Types.ObjectId, ref: 'FeeStatement' },
  },
  { timestamps: true },
);

schema.index({ tradingAccount: 1, externalId: 1 }, { unique: true });
schema.index({ status: 1, closeTime: -1, _id: -1 }); // admin trading history
schema.index({ subscription: 1, status: 1, feeStatement: 1, closeTime: 1 }); // unbilled trades
schema.index({ tradingAccount: 1, openTime: -1, _id: -1 }); // account trade history
schema.index({ user: 1, status: 1, openTime: -1, _id: -1 }); // admin customer trade history

export const CopiedTrade = mongoose.models.CopiedTrade || mongoose.model('CopiedTrade', schema);
