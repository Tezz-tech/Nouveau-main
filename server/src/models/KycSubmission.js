import mongoose from 'mongoose';

/**
 * Identity documents for manual review. Each file is encrypted at rest (AES-256-GCM) and only
 * decrypted when an admin opens the submission, which is itself written to the audit log.
 * A real KYC provider can replace the manual review behind `integrations/kyc`.
 */
const fileSchema = new mongoose.Schema(
  {
    name: String,
    mime: String,
    size: Number,
    dataEnc: { type: String, select: false },
  },
  { _id: true },
);

const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    idType: {
      type: String,
      enum: ['national_id', 'passport', 'drivers_licence', 'voters_card'],
      required: true,
    },
    files: { type: [fileSchema], default: [] },
    provider: { type: String, default: 'manual' },
    providerRef: String,
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
      index: true,
    },
    reason: String,
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
  },
  { timestamps: true },
);
schema.index({ status: 1, createdAt: 1 });

export const KycSubmission =
  mongoose.models.KycSubmission || mongoose.model('KycSubmission', schema);
