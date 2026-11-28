import mongoose from 'mongoose';
import { ROLES, USER_TYPES, EXPERIENCE_MODES } from '@nouveau/shared';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },
    phone: String,
    country: { type: String, required: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: 'user', index: true },
    userType: { type: String, enum: USER_TYPES, required: true },
    experienceMode: { type: String, enum: EXPERIENCE_MODES, required: true },
    status: { type: String, enum: ['active', 'suspended'], default: 'active' },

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
