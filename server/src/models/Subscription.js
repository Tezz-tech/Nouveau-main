import mongoose from 'mongoose';
import { SUBSCRIPTION_STATUSES, PAUSE_REASONS } from '@nouveau/shared';

/** Statuses in which a user still "has" the subscription (used for the uniqueness rule). */
export const LIVE_STATUSES = ['pending_payment', 'active', 'past_due', 'paused'];

const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    strategy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Strategy',
      required: true,
      index: true,
    },
    tradingAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TradingAccount',
      required: true,
      index: true,
    },
    plan: { type: String, enum: ['monthly', 'quarterly'], required: true },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, default: 'pending_payment', index: true },
    pauseReason: { type: String, enum: PAUSE_REASONS },

    currentPeriodStart: Date,
    currentPeriodEnd: Date,
    autoRenew: { type: Boolean, default: true },

    risk: {
      multiplier: { type: Number, default: 1, min: 0.01, max: 100 },
      maxDrawdownPct: { type: Number, min: 1, max: 40 },
      maxRiskPerTradePct: { type: Number, min: 0.1, max: 50 },
      symbolFilter: [String], // empty = copy everything
    },
    /** Whether the CopyFactory side currently has this subscription. */
    copyFactory: { synced: { type: Boolean, default: false }, syncedAt: Date },

    /** Billing state (Phase 4). The renewal job is the only writer of most of this. */
    billing: {
      provider: { type: String, enum: ['paystack', 'nowpayments'] }, // what paid last
      pastDueSince: Date,
      retriesDone: { type: Number, default: 0 },
      lastAttemptAt: Date,
      invoiceSentAt: Date, // crypto renewal invoice or card reminder for the current period
      pausedAt: Date,
      /** Why an `unpaid_fee` pause happened: the subscription itself, or a performance fee. */
      pausedFor: { type: String, enum: ['subscription', 'fee'] },
    },

    // Performance-fee bookkeeping (used from Phase 5). Minor units of the account currency.
    highWaterMark: { type: Number, default: 0 },
    cumulativeNetProfit: { type: Number, default: 0 },

    startedAt: Date,
    cancelledAt: Date,
    /** When copying ended for good (cancelled or expired). The final fee statement closes here. */
    endedAt: Date,
    /** Set once the final fee statement has been issued. */
    feeFinalizedAt: Date,
    /** Fee periods up to this boundary have been closed (with or without a statement). */
    feeClosedThrough: Date,
  },
  { timestamps: true },
);

// A user can follow a strategy once per account while the subscription is alive.
schema.index(
  { tradingAccount: 1, strategy: 1 },
  { unique: true, partialFilterExpression: { status: { $in: LIVE_STATUSES } } },
);

export const Subscription = mongoose.models.Subscription || mongoose.model('Subscription', schema);
