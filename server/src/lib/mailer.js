import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/** In-memory outbox used in tests and available for dev inspection. */
export const outbox = [];

let transport = null;

/** Resend's HTTPS API (https://resend.com/docs/api-reference/emails/send-email). `fetchImpl` is for tests. */
export async function sendWithResend(msg, { fetchImpl = fetch, key = env.RESEND_API_KEY } = {}) {
  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [msg.to],
      subject: msg.subject,
      text: msg.text,
      ...(msg.html ? { html: msg.html } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    // The provider's reason helps the operator (an unverified domain is the usual one); never the key.
    throw new Error(`Resend refused the email (${res.status}): ${body.slice(0, 200)}`);
  }
}

/**
 * Provider-agnostic mailer. `console` mode logs and stores to the outbox (no keys needed);
 * `resend` sends through Resend's HTTPS API (RESEND_API_KEY); `smtp` sends via SMTP_URL (any provider).
 * @param {{to: string, subject: string, text: string, html?: string}} msg
 */
export async function sendMail(msg) {
  if (env.MAIL_MODE === 'off') {
    // Email is paused on purpose (see docs/DEPLOY.md). Nothing is sent and nothing is stored.
    logger.debug({ subject: msg.subject }, 'Email paused: not sent');
    return;
  }
  if (env.MAIL_MODE === 'console') {
    outbox.push({ ...msg, at: new Date() });
    if (env.NODE_ENV !== 'test')
      logger.info({ to: msg.to, subject: msg.subject, text: msg.text }, 'MAIL (console mode)');
    return;
  }
  if (env.MAIL_MODE === 'resend') return sendWithResend(msg);
  transport ??= nodemailer.createTransport(env.SMTP_URL);
  await transport.sendMail({ from: env.MAIL_FROM, ...msg });
}
