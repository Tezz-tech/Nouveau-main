import mongoose from 'mongoose';
import { PLATFORMS } from '@nouveau/shared';

/** A master account traded by one AI bot. Admin only. Never exposed to users. */
const schema = new mongoose.Schema(
  {
    label: { type: String, required: true },
    platform: { type: String, enum: PLATFORMS, required: true },
    broker: String,
    server: { type: String, required: true },
    metaApiAccountId: { type: String, required: true, unique: true },
    copyFactoryRole: { type: String, enum: ['PROVIDER'], default: 'PROVIDER' },
    strategy: { type: mongoose.Schema.Types.ObjectId, ref: 'Strategy' },
    connectionState: {
      type: String,
      enum: ['provisioning', 'deploying', 'connected', 'disconnected', 'error'],
      default: 'provisioning',
    },
    currency: String,
    balance: { type: Number, default: 0 }, // minor units
    equity: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const MasterAccount =
  mongoose.models.MasterAccount || mongoose.model('MasterAccount', schema);
