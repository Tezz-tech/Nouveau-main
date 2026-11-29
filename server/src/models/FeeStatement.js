import mongoose from 'mongoose';

/** One closed trade as it was billed. Copied in, so a statement never changes after the fact. */
const lineSchema = new mongoose.Schema(
  {
    externalId: String,
    symbol: String,
    side: String,
    volume: Number,
    openTime: Date,
    closeTime: Date,
    profit: Number,
    swap: Number,
    commission: Number,
    net: Number,
    /** Closed in an earlier period but reached us after that statement was issued. */
    late: Boolean,
  },
  { _id: false },
);

const adjustmentSchema = new mongoose.Schema(
  {
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: Date,
    reason: String,
    /** The calculated fee when the adjustment was made, and what it was changed to. */
    from: Number,
    to: Number,
  },
  { _id: false },
);

/**
 * A performance-fee statement for one subscription and one period. All money is minor units of
 * `currency` (the trading account's currency). The figures are the ledger: the next statement
 * starts from this one's `cumulativeAfter` and `hwmAfter`.
 *
 * Lifecycle: `no_fee` (nothing owed) | `due` -> `paid` | `waived` (admin, or amount adjusted to 0).
 */
const schema = new mongoose.Schema(
  {
    subscription: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subscription',
      required: true,
      index: true,
    },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    strategy: { type: mongoose.Schema.Types.ObjectId, ref: 'Strategy', required: true },
    tradingAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'TradingAccount' },
    currency: { type: String, required: true },

    periodKey: { type: String, required: true }, // "2026-03", or "2026-03-final" for a closing one
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    final: { type: Boolean, default: false },

    feePct: { type: Number, required: true },
    tradeCount: Number,
    wins: Number,
    profit: Number,
    swap: Number,
    commission: Number,

    cumulativeBefore: { type: Number, required: true },
    periodNet: { type: Number, required: true },
    cumulativeAfter: { type: Number, required: true },
    hwmBefore: { type: Number, required: true },
    hwmAfter: { type: Number, required: true },
    feeBase: { type: Number, required: true },
    /** What the formula gives. What is actually owed is `amountDue()`. */
    fee: { type: Number, required: true },
    adjustment: adjustmentSchema,
    waiver: { by: mongoose.Schema.Types.ObjectId, at: Date, reason: String },

    status: {
      type: String,
      enum: ['no_fee', 'due', 'paid', 'waived'],
      required: true,
      index: true,
    },
    dueAt: Date,
    paidAt: Date,
    paidPayment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment' },

    /** Collection bookkeeping, driven by the fee sweep. */
    collectionStartedAt: Date,
    retriesDone: { type: Number, default: 0 },
    lastAttemptAt: Date,
    reminderSentAt: Date,
    invoiceSentAt: Date,
    pausedAt: Date,
    /** Held while a charge is in flight, so the sweep and a click never charge twice. */
    chargeLockUntil: Date,
    /** Why the last automatic collection step did not work, for support. */
    collectionNote: String,

    tradeIds: [mongoose.Schema.Types.ObjectId],
    lines: { type: [lineSchema], default: [] },
  },
  { timestamps: true },
);

// One statement per subscription and period end: this is what makes closing a period idempotent.
schema.index({ subscription: 1, periodEnd: 1 }, { unique: true });
schema.index({ status: 1, dueAt: 1 });

/** What the customer actually owes, in account-currency minor units. */
schema.methods.amountDue = function amountDue() {
  if (this.status === 'waived' || this.status === 'no_fee') return 0;
  return this.adjustment ? this.adjustment.to : this.fee;
};

export const FeeStatement = mongoose.models.FeeStatement || mongoose.model('FeeStatement', schema);
