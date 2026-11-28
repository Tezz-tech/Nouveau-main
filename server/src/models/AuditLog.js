import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  action: { type: String, required: true, index: true },
  target: { kind: String, id: String },
  diff: { before: mongoose.Schema.Types.Mixed, after: mongoose.Schema.Types.Mixed },
  meta: mongoose.Schema.Types.Mixed,
  ip: String,
  userAgent: String,
  at: { type: Date, default: Date.now, index: true },
});
schema.index({ 'target.kind': 1, 'target.id': 1, at: -1 });

// Append-only: block updates and deletes from application code.
for (const op of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
]) {
  schema.pre(op, () => {
    throw new Error('AuditLog is append-only');
  });
}

export const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', schema);
