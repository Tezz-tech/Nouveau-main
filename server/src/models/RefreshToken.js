import mongoose from 'mongoose';

/** One row per issued refresh token. Rows sharing a `family` are one login session. */
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    family: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    usedAt: Date, // set when rotated; presenting it again means theft
    revokedAt: Date,
    mfa: { type: Boolean, default: false }, // session was established with a TOTP code
    mfaAt: Date, // when that code was entered; it does not move when the token rotates
    userAgent: String,
    ip: String,
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshToken = mongoose.models.RefreshToken || mongoose.model('RefreshToken', schema);
