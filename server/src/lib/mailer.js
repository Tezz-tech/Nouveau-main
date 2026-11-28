import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/** In-memory outbox used in tests and available for dev inspection. */
export const outbox = [];

let transport = null;

/**
 * Provider-agnostic mailer. `console` mode logs and stores to the outbox (no keys needed);
 * `smtp` mode sends via SMTP_URL (works with Resend's SMTP relay or any provider).
 * @param {{to: string, subject: string, text: string, html?: string}} msg
 */
export async function sendMail(msg) {
  if (env.MAIL_MODE === 'console') {
    outbox.push({ ...msg, at: new Date() });
    if (env.NODE_ENV !== 'test')
      logger.info({ to: msg.to, subject: msg.subject, text: msg.text }, 'MAIL (console mode)');
    return;
  }
  transport ??= nodemailer.createTransport(env.SMTP_URL);
  await transport.sendMail({ from: env.MAIL_FROM, ...msg });
}
