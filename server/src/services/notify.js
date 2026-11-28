import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { sendMail } from '../lib/mailer.js';
import { emitToUser } from '../realtime/index.js';
import { logger } from '../lib/logger.js';

/**
 * Notify a user: always an in-app notification (pushed live over Socket.io), optionally an email.
 * Channel adapters for WhatsApp/Telegram/SMS can be added here later without touching callers.
 * Never throws: a failed notification must not break the job that triggered it.
 * @param {*} userId
 * @param {{type: string, title: string, body?: string, data?: object, email?: boolean}} n
 */
export async function notify(userId, { type, title, body, data, email = false }) {
  try {
    const channels = ['in_app', ...(email ? ['email'] : [])];
    const doc = await Notification.create({ user: userId, type, title, body, data, channels });
    emitToUser(userId, 'notification:new', {
      id: String(doc._id),
      type,
      title,
      body,
      data,
      createdAt: doc.createdAt,
    });
    if (email) {
      const user = await User.findById(userId).select('email');
      if (user) await sendMail({ to: user.email, subject: title, text: `${body ?? title}\n` });
    }
    return doc;
  } catch (err) {
    logger.error({ err: err.message, type }, 'Failed to send notification');
    return null;
  }
}
