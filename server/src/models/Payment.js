import mongoose from 'mongoose';
import { PAYMENT_PROVIDERS, PAYMENT_STATUSES, PAYMENT_KINDS } from '@nouveau/shared/payments';

/** A sanitised record of something a provider told us. No card data, no customer details. */
const eventSchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    source: { type: String, enum: ['webhook', 'verify', 'charge', 'system'] },
    type: String,
    status: String,
    note: String,
  },
  { _id: false },
);

const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: String, enum: PAYMENT_PROVIDERS, required: true },
    purpose: {
      type: String,
      enum: ['subscription', 'performance_fee', 'predictions', 'connection'],
      default: 'subscription',
    },
    kind: { type: String, enum: PAYMENT_KINDS, default: 'initial' },
    subscription: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', index: true },
    plan: { type: String, enum: ['monthly', 'quarterly'] },
    /** The performance-fee statement this pays (purpose `performance_fee`). */
    feeStatement: { type: mongoose.Schema.Types.ObjectId, ref: 'FeeStatement', index: true },

    /** What the provider charges, in minor units (kobo for NGN, cents for USD). */
    amount: { type: Number, required: true, min: 1 },
    currency: { type: String, required: true },
    /** The price in USD cents, and the NGN-per-USD rate used when the charge is in NGN. */
    usdCents: { type: Number, required: true },
    fxRate: Number,
    /** For fees: US dollars per unit of the account currency the fee was calculated in. */
    fxToUsd: Number,

    /** Our reference: unique, sent to the provider, and how webhooks find the payment. */
    reference: { type: String, required: true, unique: true },
    providerRef: String, // Paystack access code, or the NOWPayments invoice / payment id
    checkoutUrl: String,
    status: { type: String, enum: PAYMENT_STATUSES, default: 'initialized', index: true },
    failureReason: String,

    /** Crypto details. Amounts are strings so they are never rounded as floats. */
    crypto: {
      payCurrency: String,
      payAddress: String,
      payAmount: String,
      actuallyPaid: String,
      network: String,
      partial: Boolean,
      overpaid: Boolean,
      providerPaymentId: String,
    },

    /** The period this payment buys, set when it is settled. */
    periodStart: Date,
    periodEnd: Date,
    expiresAt: Date,
    paidAt: Date,
    /** Set when payment succeeded but copying could not start yet; a sweep retries. */
    activationPending: { type: Boolean, default: false },
    savedMethod: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentMethod' },
    attempt: { type: Number, default: 1 },
    events: { type: [eventSchema], default: [] },
  },
  { timestamps: true },
);

schema.index({ subscription: 1, status: 1, kind: 1 });
schema.index({ 'crypto.providerPaymentId': 1 }, { sparse: true });

export const Payment = mongoose.models.Payment || mongoose.model('Payment', schema);
