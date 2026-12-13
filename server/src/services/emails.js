import { env } from '../config/env.js';
import { sendMail } from '../lib/mailer.js';

const link = (path, token) => `${env.clientUrl}${path}?token=${encodeURIComponent(token)}`;

/** Minimal branded wrapper. Richer React Email/MJML templates arrive with the notifications phase. */
function wrap(title, bodyHtml) {
  return `<div style="background:#050B1A;padding:32px;font-family:Arial,sans-serif">
  <div style="max-width:480px;margin:auto;background:#0A1530;border:1px solid #1A2C5E;border-radius:12px;padding:32px;color:#EEF1F8">
    <h1 style="font-family:Georgia,serif;font-weight:400;color:#c89a4c;margin:0 0 16px">Nouveau Capital</h1>
    <h2 style="font-size:18px;margin:0 0 16px">${title}</h2>${bodyHtml}
    <p style="color:#9AA6C2;font-size:12px;margin-top:32px">Trading involves risk. Your money stays in your own broker account.</p>
  </div></div>`;
}

const button = (url, label) =>
  `<p><a href="${url}" style="display:inline-block;background:#c89a4c;color:#050B1A;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">${label}</a></p>
   <p style="color:#9AA6C2;font-size:12px">Or paste this link: ${url}</p>`;

function simple({ to, subject, intro, path, token, cta }) {
  const url = link(path, token);
  return sendMail({
    to,
    subject,
    text: `${intro}\n\n${url}\n`,
    html: wrap(subject, `<p>${intro}</p>${button(url, cta)}`),
  });
}

export const sendVerificationEmail = (to, token) =>
  simple({
    to,
    token,
    path: '/verify-email',
    subject: 'Verify your email',
    intro:
      'Confirm your email address to finish setting up Nouveau. This link expires in 24 hours.',
    cta: 'Verify email',
  });

export const sendPasswordResetEmail = (to, token) =>
  simple({
    to,
    token,
    path: '/reset-password',
    subject: 'Reset your password',
    intro:
      'Use this link to choose a new password. It expires in 1 hour. If you did not ask for this, you can ignore this email.',
    cta: 'Reset password',
  });

export const sendUnlockEmail = (to, token) =>
  simple({
    to,
    token,
    path: '/unlock',
    subject: 'Your account was locked',
    intro:
      'There were several failed sign-in attempts, so we locked your account. If this was you, unlock it now. If not, reset your password after unlocking.',
    cta: 'Unlock account',
  });

export const sendSecurityNotice = (to, subject, intro) =>
  sendMail({ to, subject, text: intro, html: wrap(subject, `<p>${intro}</p>`) });
