import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { sendMail } from '../lib/mailer.js';
import { emitToUser } from '../realtime/index.js';
import { logger } from '../lib/logger.js';

const ESSENTIAL = /^(payment|fee|subscription|security|auth)./;

/**
 * Notify a user: always an in-app notification (pushed live over Socket.io), optionally an email.
 * Channel adapters for WhatsApp/Telegram/SMS can be added here later without touching callers.
 * Never throws: a failed notification must not break the job that triggered it.
 * @param {*} userId
 * @param {{type: string, title: string, body?: string, data?: object, email?: boolean}} n
 */
export async function notify(userId, { type, title, body, data, email = false }) {
  try {
    // Billing and security mail is transactional and always sent; the rest follows the user's choice.
    const user = email ? await User.findById(userId).select('email prefs') : null;
    const mailable = Boolean(
      user && (user.prefs?.emailNotifications !== false || ESSENTIAL.test(type)),
    );
    const channels = ['in_app', ...(mailable ? ['email'] : [])];
    const doc = await Notification.create({ user: userId, type, title, body, data, channels });
    emitToUser(userId, 'notification:new', {
      id: String(doc._id),
      type,
      title,
      body,
      data,
      createdAt: doc.createdAt,
    });
    if (mailable) {
      await sendMail({ to: user.email, subject: title, text: `${body ?? title}\n` });
    }
    return doc;
  } catch (err) {
    logger.error({ err: err.message, type }, 'Failed to send notification');
    return null;
  }
}
