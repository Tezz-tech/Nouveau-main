import mongoose from 'mongoose';

/** A saved Paystack card. The authorization code is the key to charge it, so it is encrypted. */
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: String, enum: ['paystack'], default: 'paystack' },
    authorizationCodeEnc: { type: String, required: true },
    /** Paystack's card fingerprint: the same card saved twice is one method. */
    signature: { type: String, required: true },
    brand: String,
    last4: String,
    expMonth: String,
    expYear: String,
    bank: String,
    reusable: { type: Boolean, default: true },
    isDefault: { type: Boolean, default: false },
    /** Consecutive failed charges. A card that keeps failing is not tried again. */
    failures: { type: Number, default: 0 },
    /** False once removed. (MongoDB partial indexes cannot test for a missing field, so a flag.) */
    isLive: { type: Boolean, default: true },
    deletedAt: Date,
  },
  { timestamps: true },
);

// One live method per card per user.
schema.index(
  { user: 1, signature: 1 },
  { unique: true, partialFilterExpression: { isLive: true } },
);

export const PaymentMethod =
  mongoose.models.PaymentMethod || mongoose.model('PaymentMethod', schema);
