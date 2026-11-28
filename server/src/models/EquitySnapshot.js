import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  tradingAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'TradingAccount', required: true },
  granularity: { type: String, enum: ['hour', 'day'], required: true },
  at: { type: Date, required: true }, // start of the hour or day (UTC)
  balance: { type: Number, required: true }, // minor units
  equity: { type: Number, required: true },
  currency: String,
});

schema.index({ tradingAccount: 1, granularity: 1, at: 1 }, { unique: true });

export const EquitySnapshot =
  mongoose.models.EquitySnapshot || mongoose.model('EquitySnapshot', schema);
