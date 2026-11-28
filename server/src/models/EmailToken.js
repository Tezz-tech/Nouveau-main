import mongoose from 'mongoose';

/** Single-use tokens emailed to users. Only a hash is stored. */
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  purpose: { type: String, enum: ['verify_email', 'reset_password', 'unlock'], required: true },
  tokenHash: { type: String, required: true, unique: true },
  usedAt: Date,
  expiresAt: { type: Date, required: true },
});
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const EmailToken = mongoose.models.EmailToken || mongoose.model('EmailToken', schema);
