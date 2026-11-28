import mongoose from 'mongoose';

/**
 * One row per distinct webhook delivery, keyed by a hash of the raw body. Inserting it first is
 * what makes redelivery harmless: the second insert fails on the unique key. Rows are removed
 * after 30 days. The body itself is not kept, only what is needed to trace a payment.
 */
const schema = new mongoose.Schema(
  {
    provider: { type: String, required: true },
    key: { type: String, required: true }, // sha256 of the raw body
    reference: String,
    type: String,
    processedAt: Date,
    receivedAt: { type: Date, default: Date.now, expires: 30 * 86400 },
  },
  { versionKey: false },
);

schema.index({ provider: 1, key: 1 }, { unique: true });

export const WebhookEvent = mongoose.models.WebhookEvent || mongoose.model('WebhookEvent', schema);
