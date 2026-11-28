import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, required: true }, // e.g. account.connected, subscription.paused
    title: { type: String, required: true },
    body: String,
    data: mongoose.Schema.Types.Mixed, // ids for deep links
    readAt: Date,
    channels: [{ type: String, enum: ['in_app', 'email'] }],
  },
  { timestamps: true },
);

schema.index({ user: 1, createdAt: -1 });
schema.index({ user: 1, readAt: 1 });

export const Notification = mongoose.models.Notification || mongoose.model('Notification', schema);
