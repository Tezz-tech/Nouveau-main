/**
 * Launch checks on the parsed environment. Pure: give it an `env` and it returns findings, so it
 * can be tested and run in CI against a staging config. A `fail` is something that would make the
 * platform unsafe or broken in production; a `warn` is something you should have decided on.
 * `npm run preflight -w server` runs it against the real environment and also pings the database.
 * @param {Record<string, any>} env the parsed config (see config/env.js)
 * @returns {{level: 'ok'|'warn'|'fail', check: string, message: string}[]}
 */
export function preflight(env) {
  const out = [];
  const add = (level, check, message) => out.push({ level, check, message });
  const local = (u) => /(^|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])([:/]|$)/.test(u ?? '');
  const https = (u) => /^https:\/\//.test(u ?? '');

  env.NODE_ENV === 'production'
    ? add('ok', 'NODE_ENV', 'Running in production mode.')
    : add('fail', 'NODE_ENV', `NODE_ENV is "${env.NODE_ENV}". Set it to production.`);

  // Secrets that must not be the public development fallbacks.
  const devJwt = env.JWT_ACCESS_SECRET?.startsWith('dev-only');
  devJwt || !env.JWT_ACCESS_SECRET
    ? add(
        'fail',
        'JWT_ACCESS_SECRET',
        'Missing or the public development value. Generate 48+ random bytes.',
      )
    : add('ok', 'JWT_ACCESS_SECRET', 'Set.');
  env.ENCRYPTION_KEYS?.includes('bm91dmVhdS1kZXYtb25seS1rZXk')
    ? add(
        'fail',
        'ENCRYPTION_KEYS',
        'This is the public development key. Generate a new 32-byte key.',
      )
    : add(
        'ok',
        'ENCRYPTION_KEYS',
        'Set. Keep a copy somewhere safe: losing it makes saved cards and 2FA unreadable.',
      );

  // Where things live.
  const origins = env.clientOrigins ?? [];
  origins.length && origins.every((o) => https(o) && !local(o))
    ? add('ok', 'CLIENT_ORIGINS', 'All HTTPS and public.')
    : add(
        'fail',
        'CLIENT_ORIGINS',
        'Every origin must be an https:// address (no localhost). It is also the CORS allowlist.',
      );
  https(env.API_PUBLIC_URL)
    ? add('ok', 'API_PUBLIC_URL', 'HTTPS.')
    : add('fail', 'API_PUBLIC_URL', 'Required, https://. Payment providers send webhooks here.');
  local(env.MONGODB_URI)
    ? add('fail', 'MONGODB_URI', 'Points at a local database. Use MongoDB Atlas (a replica set).')
    : add('ok', 'MONGODB_URI', 'Not local.');
  if (env.serverless) {
    // Vercel: no Redis, no worker. Rate limits live in MongoDB and jobs are started by the cron route.
    add('ok', 'REDIS_URL', 'Not needed on Vercel: rate limits are kept in MongoDB.');
    env.CRON_SECRET && env.CRON_SECRET.length >= 16
      ? add('ok', 'CRON_SECRET', 'Set. Jobs run when Vercel calls /api/cron/tick with it.')
      : add(
          'fail',
          'CRON_SECRET',
          'Required on Vercel (16+ random characters): nothing runs in the background without it.',
        );
    if (process.env.VERCEL_SUPPORT_LARGE_REQUEST_BODY !== '1')
      add(
        'warn',
        'UPLOAD_SIZE',
        'Vercel limits a request to 4.5 MB, and identity-document uploads (up to 3 files of 2 MB) can exceed it. Set VERCEL_SUPPORT_LARGE_REQUEST_BODY=1, or keep identity checks switched off.',
      );
    if (!env.MONGODB_URI?.startsWith('mongodb+srv://'))
      add(
        'warn',
        'MONGODB_URI',
        'Not a mongodb+srv:// address. Atlas is the expected database for Vercel.',
      );
  } else if (env.queueMode === 'bullmq')
    local(env.REDIS_URL)
      ? add('fail', 'REDIS_URL', 'Needs a managed Redis (not local) for the BullMQ queue.')
      : add('ok', 'REDIS_URL', 'Managed Redis with the BullMQ queue.');
  else {
    // One server, no Redis (Render's free plan): jobs run inside the API and rate limits live in MongoDB.
    add(
      'warn',
      'QUEUE_MODE',
      'inline: background jobs run inside this one server and a restart drops queued ones. Fine for a single free instance; use Redis and bullmq before running several.',
    );
    if (env.keepAwakeUrl)
      add('ok', 'KEEP_AWAKE', `Pings ${env.keepAwakeUrl} so a free host does not sleep.`);
  }

  // Cookies.
  env.COOKIE_SAMESITE === 'none'
    ? add(
        'warn',
        'COOKIE_SAMESITE',
        'none works across sites but is the weakest. Prefer serving /api from the same domain (see docs/DEPLOY.md).',
      )
    : add('ok', 'COOKIE_SAMESITE', `${env.COOKIE_SAMESITE}.`);

  // Integrations: staged launches are fine, but say what is not live.
  for (const [name, mode] of [
    ['METAAPI_MODE', env.METAAPI_MODE],
    ['PAYSTACK_MODE', env.PAYSTACK_MODE],
    ['NOWPAYMENTS_MODE', env.NOWPAYMENTS_MODE],
  ])
    mode === 'live'
      ? add('ok', name, 'live.')
      : add(
          'warn',
          name,
          'mock. Nothing real will be copied or charged. Fine for staging, not for launch.',
        );
  if (env.PAYSTACK_MODE === 'live' && /^sk_test_/.test(env.PAYSTACK_SECRET_KEY ?? ''))
    add('warn', 'PAYSTACK_SECRET_KEY', 'This is a test key. Real cards will not be charged.');
  if (env.NOWPAYMENTS_MODE === 'live' && env.NOWPAYMENTS_SANDBOX)
    add('warn', 'NOWPAYMENTS_SANDBOX', 'Sandbox is on. Real crypto will not be taken.');

  // The AI layer. Mock answers are placeholders: fine to try the flow, never for real trading decisions.
  env.AI_MODE === 'live'
    ? add(
        'ok',
        'AI_MODE',
        `live (${env.GEMINI_MODEL}). Set the real AI prices and monthly cap in Admin > Settings.`,
      )
    : add(
        'warn',
        'AI_MODE',
        'mock. Bots run on their rules with placeholder AI answers. Set AI_MODE=live and GEMINI_API_KEY to use the AI.',
      );

  // Mail.
  if (env.MAIL_MODE === 'off')
    add(
      'warn',
      'MAIL_MODE',
      'off. Email is paused: accounts are verified at sign-up and nobody can reset a password by email. Fine for a controlled launch; turn email on (resend or smtp) before opening to the public.',
    );
  else
    (env.MAIL_MODE === 'smtp' && env.SMTP_URL) || (env.MAIL_MODE === 'resend' && env.RESEND_API_KEY)
      ? add(
          'ok',
          'MAIL_MODE',
          env.MAIL_MODE === 'resend' ? 'Resend configured.' : 'SMTP configured.',
        )
      : add(
          'fail',
          'MAIL_MODE',
          'Email goes to the console. Verification, resets and fee notices will never arrive.',
        );
  env.MAIL_MODE === 'off'
    ? add('ok', 'MAIL_FROM', 'Not used while email is paused.')
    : /nouveau\.local/.test(env.MAIL_FROM ?? '')
      ? add('fail', 'MAIL_FROM', 'Still the placeholder sender. Use an address on your own domain.')
      : add('ok', 'MAIL_FROM', 'Set.');

  // Admin sign-in.
  env.ADMIN_REQUIRE_2FA === 'off'
    ? add(
        'warn',
        'ADMIN_REQUIRE_2FA',
        'off. Admins sign in with a password alone. Anyone who learns it controls every customer and the money. Turn it on before real customers.',
      )
    : add('ok', 'ADMIN_REQUIRE_2FA', 'Admins must use two-step sign-in.');

  // Operations.
  env.LOG_LEVEL === 'debug' || env.LOG_LEVEL === 'trace'
    ? add('warn', 'LOG_LEVEL', 'Verbose logging in production is noisy and slower.')
    : add('ok', 'LOG_LEVEL', env.LOG_LEVEL);
  env.METAAPI_COST_PER_ACCOUNT_USD > 0
    ? add('ok', 'METAAPI_COST_PER_ACCOUNT_USD', 'Set, so the admin cost estimate works.')
    : add(
        'warn',
        'METAAPI_COST_PER_ACCOUNT_USD',
        'Not set: the admin MetaApi cost figure will read "not set".',
      );
  env.SEED_ADMIN_PASSWORD
    ? add(
        'warn',
        'SEED_ADMIN_PASSWORD',
        'Still set in the environment. Remove it after creating the first admin.',
      )
    : add('ok', 'SEED_ADMIN_PASSWORD', 'Not set.');
  return out;
}

export const summarise = (findings) => ({
  fail: findings.filter((f) => f.level === 'fail').length,
  warn: findings.filter((f) => f.level === 'warn').length,
  ok: findings.filter((f) => f.level === 'ok').length,
});
