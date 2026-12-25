import mongoose from 'mongoose';
import { ROLES, USER_TYPES, EXPERIENCE_MODES } from '@nouveau/shared';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },
    /** A demo/sample customer made for presentations. Shown with a "Sample" tag in the admin. */
    isSample: { type: Boolean, default: false },
    phone: String,
    country: { type: String, required: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: 'user', index: true },
    userType: { type: String, enum: USER_TYPES, required: true },
    experienceMode: { type: String, enum: EXPERIENCE_MODES, required: true },
    status: { type: String, enum: ['active', 'suspended', 'deleted'], default: 'active' },

    twoFactor: {
      enabled: { type: Boolean, default: false },
      secretEnc: { type: String, select: false }, // AES-256-GCM
      pendingSecretEnc: { type: String, select: false },
      lastStep: { type: Number, select: false }, // last accepted TOTP time step (replay guard)
      // Single-use backup codes, stored as SHA-256 hashes (codes carry 50 bits of randomness).
      recoveryCodes: {
        type: [{ _id: false, hash: String, usedAt: Date }],
        select: false,
      },
    },

    failedLogins: { type: Number, default: 0 },
    lockedUntil: Date,
    lastLoginAt: Date,

    /** Where the person is in setting up, and what they told us. Amounts are minor units. */
    onboarding: {
      step: String,
      goal: { type: String, enum: ['steady', 'faster', 'unsure'] },
      amount: Number,
      amountCurrency: { type: String, enum: ['NGN', 'USD'] },
      experience: { type: String, enum: ['new', 'some', 'experienced'] },
      markets: [String],
      style: String,
      riskScore: Number,
      riskResult: { type: String, enum: ['low', 'medium', 'high'] },
      riskAt: Date,
      tourSeenAt: Date,
      completedAt: Date,
    },
    /** Versioned documents the user has accepted. A new version needs a new acceptance. */
    acceptances: {
      type: [{ _id: false, doc: String, version: String, at: Date }],
      default: [],
    },
    prefs: {
      displayCurrency: { type: String, enum: ['NGN', 'USD'] }, // default by country
      /** Off: only billing and security emails. In-app notifications are unaffected. */
      emailNotifications: { type: Boolean, default: true },
    },

    /** Legacy prediction-plan expiry, retained for records created before predictions became free. */
    predictions: {
      planExpiresAt: Date,
    },

    /** When the one-time account connection fee was paid. */
    connectionFeePaidAt: Date,

    kycStatus: { type: String, enum: ['none', 'pending', 'verified', 'rejected'], default: 'none' },
    referralCode: { type: String, unique: true, sparse: true },
    referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

userSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.passwordHash;
    delete ret.twoFactor?.secretEnc;
    delete ret.twoFactor?.pendingSecretEnc;
    delete ret.twoFactor?.lastStep;
    delete ret.twoFactor?.recoveryCodes;
    delete ret.__v;
    return ret;
  },
});

export const User = mongoose.models.User || mongoose.model('User', userSchema);
