import mongoose from 'mongoose';
import { PLATFORMS } from '@nouveau/shared';

/**
 * A user's own MT4/MT5 account, connected through MetaApi as a CopyFactory SUBSCRIBER.
 * The trading password is NEVER stored: it is passed to MetaApi once and discarded.
 * Money fields are integers in minor units of `currency`.
 */
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    platform: { type: String, enum: [...PLATFORMS, 'ctrader'], required: true },
    brokerName: String,
    server: { type: String, required: true },
    login: { type: String, required: true },
    accountType: { type: String, enum: ['hedging', 'netting', 'unknown'], default: 'unknown' },
    metaApiAccountId: { type: String, index: true }, // for cTrader: "ctrader:<account id>"
    /** cTrader only. Tokens are encrypted and never loaded unless asked for. */
    ctrader: {
      ctid: String,
      isLive: Boolean,
      accessToken: { type: String, select: false },
      refreshToken: { type: String, select: false },
      expiresAt: Date,
    },
    copyFactoryRole: { type: String, enum: ['SUBSCRIBER'], default: 'SUBSCRIBER' },

    connectionState: {
      type: String,
      enum: ['provisioning', 'deploying', 'connected', 'disconnected', 'error'],
      default: 'provisioning',
      index: true,
    },
    lastError: { code: String, message: String, at: Date },
    /** Where the linking job is, for the progress UI and for resuming after a reload. */
    link: {
      step: String,
      status: { type: String, enum: ['running', 'done', 'failed'] },
      strategySlug: String, // strategy the user is linking for (balance check)
    },
    disconnectedSince: Date,
    disconnectNotifiedAt: Date,

    balance: { type: Number, default: 0 }, // minor units
    equity: { type: Number, default: 0 },
    currency: String,
    leverage: Number,
    lastSyncAt: Date,
    lastTradeSyncAt: Date,
    lastActivityAt: { type: Date, default: Date.now }, // for the idle-undeploy job
    deployed: { type: Boolean, default: false },
    undeployedAt: Date,

    brokerPartner: String, // reserved for IB rebates (not tracked in v1)
    ibCode: String,
    isLinked: { type: Boolean, default: true },
    deletedAt: Date, // soft delete: trade history is needed for fee statements
  },
  { timestamps: true },
);

// One MetaTrader login can be linked once, by one user. Partial indexes cannot test for a missing
// field, so a boolean marks live records; it flips to false on soft delete.
schema.index(
  { platform: 1, server: 1, login: 1 },
  { unique: true, partialFilterExpression: { isLinked: true } },
);

export const TradingAccount =
  mongoose.models.TradingAccount || mongoose.model('TradingAccount', schema);
