import { KYC_MAX_BYTES } from '@nouveau/shared/admin';
import { AppError } from '../lib/errors.js';
import { encrypt, decrypt } from '../lib/crypto.js';
import { KycSubmission } from '../models/KycSubmission.js';
import { User } from '../models/User.js';
import { emitToAdmins } from '../realtime/index.js';
import { audit } from './audit.js';
import { notify } from './notify.js';

/** The first bytes of each allowed file type, so a renamed file is refused. */
const MAGIC = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'application/pdf': [0x25, 0x50, 0x44, 0x46],
};

/**
 * Identity review is manual in v1. A provider (Smile ID, Dojah, Sumsub and so on) can replace this
 * by implementing the same two calls; nothing else in the app knows who decides.
 */
export const manualKycProvider = {
  name: 'manual',
  /** A submission is stored and waits for a person. */
  async submit() {
    return { status: 'pending', providerRef: undefined };
  },
};

export async function submitKyc(userId, { idType, files }, req) {
  if (await KycSubmission.exists({ user: userId, status: 'pending' }))
    throw new AppError(409, 'kyc_pending', 'Your documents are already being reviewed.');
  const user = await User.findById(userId).select('kycStatus');
  if (user.kycStatus === 'verified')
    throw new AppError(409, 'kyc_verified', 'You are already verified.');

  const stored = files.map((f) => {
    const bytes = Buffer.from(f.data, 'base64');
    if (bytes.length > KYC_MAX_BYTES || bytes.length < 50)
      throw new AppError(422, 'bad_file', `${f.name} must be under 2 MB.`);
    const magic = MAGIC[f.mime];
    if (!magic.every((b, i) => bytes[i] === b))
      throw new AppError(422, 'bad_file', `${f.name} is not a real ${f.mime.split('/')[1]} file.`);
    return { name: f.name, mime: f.mime, size: bytes.length, dataEnc: encrypt(f.data) };
  });
  const result = await manualKycProvider.submit({ userId, idType });
  const sub = await KycSubmission.create({
    user: userId,
    idType,
    files: stored,
    provider: manualKycProvider.name,
    providerRef: result.providerRef,
  });
  await User.updateOne({ _id: userId }, { kycStatus: 'pending' });
  await audit(req, {
    actor: userId,
    action: 'kyc.submitted',
    target: { kind: 'kyc', id: sub._id },
    after: { idType, files: stored.length },
  });
  emitToAdmins('kyc:new', { id: String(sub._id) });
  return sub;
}

export async function kycStatusFor(userId) {
  const [user, last] = await Promise.all([
    User.findById(userId).select('kycStatus'),
    KycSubmission.findOne({ user: userId }).sort({ createdAt: -1 }),
  ]);
  return {
    status: user.kycStatus,
    submittedAt: last?.createdAt,
    reason: last?.status === 'rejected' ? last.reason : undefined,
  };
}

export async function listKyc({ status = 'pending', limit = 50 } = {}) {
  const rows = await KycSubmission.find({ status })
    .sort({ createdAt: 1 })
    .limit(Math.min(limit, 100))
    .populate('user', 'name email country');
  return rows.map((s) => ({
    id: String(s._id),
    user: {
      id: String(s.user._id),
      name: s.user.name,
      email: s.user.email,
      country: s.user.country,
    },
    idType: s.idType,
    files: s.files.length,
    status: s.status,
    createdAt: s.createdAt,
    reviewedAt: s.reviewedAt,
    reason: s.reason,
  }));
}

/** Open a submission with its documents. Opening is audited because it is personal data. */
export async function openKyc(actor, id, req) {
  const s = await KycSubmission.findById(id)
    .select('+files.dataEnc')
    .populate('user', 'name email country');
  if (!s) throw new AppError(404, 'not_found', 'Submission not found.');
  await audit(req, { actor, action: 'kyc.viewed', target: { kind: 'kyc', id: s._id } });
  return {
    id: String(s._id),
    user: {
      id: String(s.user._id),
      name: s.user.name,
      email: s.user.email,
      country: s.user.country,
    },
    idType: s.idType,
    status: s.status,
    reason: s.reason,
    createdAt: s.createdAt,
    files: s.files.map((f) => ({
      id: String(f._id),
      name: f.name,
      mime: f.mime,
      size: f.size,
      dataUrl: `data:${f.mime};base64,${decrypt(f.dataEnc)}`,
    })),
  };
}

export async function reviewKyc(actor, id, { approve, reason }, req) {
  const s = await KycSubmission.findOneAndUpdate(
    { _id: id, status: 'pending' },
    {
      status: approve ? 'approved' : 'rejected',
      reason,
      reviewedBy: actor,
      reviewedAt: new Date(),
    },
    { new: true },
  );
  if (!s) throw new AppError(409, 'not_pending', 'This submission has already been reviewed.');
  await User.updateOne({ _id: s.user }, { kycStatus: approve ? 'verified' : 'rejected' });
  await audit(req, {
    actor,
    action: approve ? 'kyc.approved' : 'kyc.rejected',
    target: { kind: 'kyc', id: s._id },
    meta: { reason },
  });
  await notify(s.user, {
    type: 'security.kyc',
    title: approve ? 'Your identity is verified' : 'We could not verify your documents',
    body: approve
      ? 'Thank you. Nothing else is needed.'
      : `Reason: ${reason}. You can send them again.`,
    email: true,
  });
  return s;
}
