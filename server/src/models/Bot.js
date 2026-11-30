import mongoose from 'mongoose';
import { BOT_MODES } from '@nouveau/shared/predictions';

/**
 * An AI bot that trades one strategy's master account and publishes predictions. Bots are
 * separate services that talk to the Bot Gateway (docs/BOT_CONTRACT.md).
 *
 * Credentials: the API key identifies the bot and is stored only as a hash. A second value, the
 * signing secret, is needed to check each request's HMAC, so it is stored encrypted (AES-256-GCM).
 * Both are shown once, when created or rotated.
 */
const schema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    strategy: { type: mongoose.Schema.Types.ObjectId, ref: 'Strategy', index: true },
    keyHash: { type: String, required: true, select: false },
    signingSecretEnc: { type: String, required: true, select: false },
    keyPrefix: String, // first characters of the key, so an admin can tell which one is in use

    enabled: { type: Boolean, default: true },
    /** Which symbols this bot may publish predictions for. Empty means the platform's list. */
    symbols: { type: [String], default: [] },
    /** The approved trading rules this bot follows (see StrategyDef). */
    strategyDef: { type: mongoose.Schema.Types.ObjectId, ref: 'StrategyDef' },
    /**
     * paper: publishes predictions only, places no orders.
     * demo / live: also places orders on the master account. Changing it needs a typed confirmation.
     */
    mode: { type: String, enum: ['paper', 'demo', 'live'], default: 'paper' },
    modeChangedAt: Date,
    modeChangedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    status: { type: String, enum: ['online', 'degraded', 'offline'], default: 'offline' },
    version: String,
    lastHeartbeatAt: Date,
    heartbeat: { openPositions: Number, equity: Number, message: String },
    offlineAlertedAt: Date,

    /** What the bot is told by GET /control, before the global switch is applied. */
    control: {
      mode: { type: String, enum: BOT_MODES, default: 'normal' },
      maxRiskPerTradePct: { type: Number, default: 1 },
      notes: String,
      changedAt: Date,
      changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    },
  },
  { timestamps: true },
);

export const Bot = mongoose.models.Bot || mongoose.model('Bot', schema);

/** Recent things a bot reported, for the admin activity feed. Expires on its own. */
const eventSchema = new mongoose.Schema({
  bot: { type: mongoose.Schema.Types.ObjectId, ref: 'Bot', required: true, index: true },
  type: { type: String, enum: ['trade_opened', 'trade_closed', 'error', 'info', 'system'] },
  payload: mongoose.Schema.Types.Mixed,
  at: { type: Date, default: Date.now, index: { expires: 30 * 86_400 } },
});
export const BotEvent = mongoose.models.BotEvent || mongoose.model('BotEvent', eventSchema);

/** Signatures already seen, so a captured request cannot be replayed inside the time window. */
const nonceSchema = new mongoose.Schema({
  sig: { type: String, required: true, unique: true },
  at: { type: Date, default: Date.now, index: { expires: 180 } },
});
export const BotNonce = mongoose.models.BotNonce || mongoose.model('BotNonce', nonceSchema);
