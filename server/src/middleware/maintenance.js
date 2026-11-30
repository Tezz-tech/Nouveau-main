import mongoose from 'mongoose';
import { getSettings } from '../services/settings.js';

let cache = { at: 0, on: false };

/** Forget the cached maintenance flag (after a settings change, and in tests). */
export const resetMaintenanceCache = () => {
  cache = { at: 0, on: false };
};

/**
 * While maintenance mode is on, customer routes answer 503. Sign-in, health, public text, the bot
 * gateway, webhooks and everything under /admin keep working, so admins can sign in to turn it off
 * and a payment that is already in flight is never lost.
 */
export async function maintenanceGate(req, res, next) {
  // Never let a database hiccup turn into an outage of its own: if we cannot tell, stay open.
  if (Date.now() - cache.at > 5000) {
    let on = false;
    if (mongoose.connection.readyState === 1)
      on = Boolean(
        await getSettings().then(
          (s) => s.maintenanceMode,
          () => false,
        ),
      );
    cache = { at: Date.now(), on };
  }
  const open = /^\/api\/(auth|admin|health|public|webhooks|bot)\b/.test(req.originalUrl);
  if (!cache.on || open) return next();
  res.status(503).json({
    error: {
      code: 'maintenance',
      message:
        'Nouveau is being updated and will be back shortly. Your money is safe in your broker account.',
      requestId: req.id,
    },
  });
}
