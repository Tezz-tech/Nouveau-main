// Checks every real service the system needs, with real read-only calls, and says plainly what
// is missing or broken. Nothing is created, charged or sent. Keys are never printed.
//   npm run live:check
import 'dotenv/config';

const rows = [];
const add = (level, name, message) => rows.push({ level, name, message });
const val = (k) => (process.env[k] ?? '').trim();
const timeout = (ms = 20_000) => AbortSignal.timeout(ms);

async function http(url, init = {}) {
  try {
    const res = await fetch(url, { ...init, signal: timeout() });
    const body = await res.text();
    return { status: res.status, body };
  } catch (err) {
    return { error: err.name === 'TimeoutError' ? 'timed out' : err.message };
  }
}

// 1. The configuration itself
let env;
try {
  const { loadEnv } = await import('../config/env.js');
  env = loadEnv();
  add('ok', 'Configuration', 'Loads without errors.');
} catch (err) {
  add(
    'fail',
    'Configuration',
    err.message.replace('Invalid environment configuration:', '').trim(),
  );
}

// 2. MetaApi
if (!val('METAAPI_TOKEN')) add('fail', 'MetaApi', 'METAAPI_TOKEN is empty.');
else if (val('METAAPI_MODE') !== 'live') add('fail', 'MetaApi', 'METAAPI_MODE is not "live".');
else {
  const r = await http(
    'https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts',
    { headers: { 'auth-token': val('METAAPI_TOKEN') } },
  );
  if (r.error) add('fail', 'MetaApi', `Could not reach MetaApi: ${r.error}.`);
  else if (r.status === 200) {
    let n = '?';
    try {
      n = JSON.parse(r.body).length;
    } catch {
      /* keep ? */
    }
    add('ok', 'MetaApi', `Token accepted. ${n} trading account(s) on your MetaApi account.`);
  } else if (r.status === 401 || r.status === 403)
    add(
      'fail',
      'MetaApi',
      'MetaApi rejected the token. Generate a new one and replace METAAPI_TOKEN.',
    );
  else add('fail', 'MetaApi', `MetaApi answered ${r.status}.`);
}

// 3. Gemini
if (val('AI_MODE') !== 'live')
  add('warn', 'Gemini (AI)', 'AI_MODE is not "live": answers are placeholders.');
else if (!val('GEMINI_API_KEY')) add('fail', 'Gemini (AI)', 'GEMINI_API_KEY is empty.');
else if (env) {
  try {
    const { createGemini, verdictSchema } = await import('../services/ai.js');
    const started = Date.now();
    const out = await createGemini({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL }).call({
      system:
        'Review a trade signal. Decide take, reduce or skip with a short reason. Answer only with JSON.',
      prompt: '<signal>{"direction":"buy","symbol":"XAUUSD","timeframe":"H1"}</signal>',
      schema: verdictSchema,
    });
    verdictSchema.parse(JSON.parse(out.text));
    add(
      'ok',
      'Gemini (AI)',
      `${env.GEMINI_MODEL} answered correctly in ${Date.now() - started} ms.`,
    );
  } catch (err) {
    add('fail', 'Gemini (AI)', `${env.GEMINI_MODEL} failed: ${err.message.slice(0, 160)}`);
  }
}

// 4. Paystack
const ps = val('PAYSTACK_SECRET_KEY');
if (!ps)
  add(
    'warn',
    'Paystack (cards)',
    'No key: customers will see the test payment page, not a real card form.',
  );
else {
  const r = await http('https://api.paystack.co/balance', {
    headers: { authorization: `Bearer ${ps}` },
  });
  const kind = ps.startsWith('sk_live_')
    ? 'LIVE key'
    : ps.startsWith('sk_test_')
      ? 'TEST key (no real money)'
      : 'key';
  if (r.error) add('fail', 'Paystack (cards)', `Could not reach Paystack: ${r.error}.`);
  else if (r.status === 200)
    add(ps.startsWith('sk_test_') ? 'warn' : 'ok', 'Paystack (cards)', `Accepted (${kind}).`);
  else add('fail', 'Paystack (cards)', `Paystack answered ${r.status}: check the key.`);
}

// 5. NOWPayments
const np = val('NOWPAYMENTS_API_KEY');
if (!np || !val('NOWPAYMENTS_IPN_SECRET'))
  add(
    'warn',
    'NOWPayments (crypto)',
    'Key or IPN secret missing: crypto payments use the test page.',
  );
else {
  const host =
    process.env.NOWPAYMENTS_SANDBOX === 'true'
      ? 'api-sandbox.nowpayments.io'
      : 'api.nowpayments.io';
  const r = await http(`https://${host}/v1/estimate?amount=10&currency_from=usd&currency_to=btc`, {
    headers: { 'x-api-key': np },
  });
  if (r.error) add('fail', 'NOWPayments (crypto)', `Could not reach NOWPayments: ${r.error}.`);
  else if (r.status === 200)
    add(
      host.includes('sandbox') ? 'warn' : 'ok',
      'NOWPayments (crypto)',
      `Accepted${host.includes('sandbox') ? ' (SANDBOX: no real crypto)' : ''}.`,
    );
  else add('fail', 'NOWPayments (crypto)', `NOWPayments answered ${r.status}: check the key.`);
}

// 6. Webhooks (payments confirm by webhook)
if ((ps || np) && !val('API_PUBLIC_URL'))
  add(
    'warn',
    'Payment webhooks',
    'API_PUBLIC_URL is not set. Paystack and NOWPayments confirm payments by calling a public address; on a laptop that needs a tunnel (see docs/GO_LIVE.md).',
  );
else if (val('API_PUBLIC_URL'))
  add('ok', 'Payment webhooks', `Providers will call ${val('API_PUBLIC_URL')}.`);

// 7. Email, secrets, first admin
add(
  'warn',
  'Email',
  'Paused on purpose (MAIL_MODE=off): accounts are verified at sign-up; passwords cannot be reset by email.',
);
if (val('JWT_ACCESS_SECRET') && val('ENCRYPTION_KEYS'))
  add(
    'ok',
    'Secrets',
    'Signing and encryption keys are set. Back up server/.env: losing ENCRYPTION_KEYS loses what it protects.',
  );
else add('fail', 'Secrets', 'JWT_ACCESS_SECRET or ENCRYPTION_KEYS is missing.');
if (val('SEED_ADMIN_EMAIL') && val('SEED_ADMIN_PASSWORD'))
  add('ok', 'First admin', `Will be created for ${val('SEED_ADMIN_EMAIL')}.`);
else
  add(
    'warn',
    'First admin',
    'SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set: unless an admin already exists you cannot sign in to the admin app.',
  );

// 8. Database
const uri = val('MONGODB_URI') || 'mongodb://127.0.0.1:27017/nouveau';
const local = /\/\/(127\.0\.0\.1|localhost)/.test(uri);
if (local)
  add(
    'ok',
    'Database',
    'Local: `npm run live` keeps it on disk in .live-data (use MongoDB Atlas for a hosted launch).',
  );
else {
  try {
    const { default: mongoose } = await import('mongoose');
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
    add('ok', 'Database', 'Connected.');
    await mongoose.disconnect();
  } catch (err) {
    add('fail', 'Database', `Could not connect: ${err.message.slice(0, 120)}`);
  }
}

const icon = { ok: 'OK  ', warn: 'WARN', fail: 'FAIL' };
console.log('\nLive readiness\n');
for (const r of rows) console.log(`  [${icon[r.level]}] ${r.name.padEnd(20)} ${r.message}`);
const fails = rows.filter((r) => r.level === 'fail').length;
const warns = rows.filter((r) => r.level === 'warn').length;
console.log(`\n  ${fails} to fix, ${warns} to know about.\n`);
process.exit(fails ? 1 : 0);
