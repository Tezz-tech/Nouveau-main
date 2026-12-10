/**
 * Clears what is tied to an OLD MetaApi key, so the demo can be rebuilt on a new one: the AI agent's
 * connection and plan, its copy-trading master account and its strategy, and any rehearsal customers
 * (customer-<number>@example.com). Real users, the admin and every other strategy are left alone.
 *
 *   MONGODB_URI=... node e2e/reset-live-demo.mjs          (shows what it would delete)
 *   MONGODB_URI=... node e2e/reset-live-demo.mjs --yes     (deletes it)
 *
 * It does not call MetaApi. Remove the old MetaApi accounts there yourself, or they stay behind.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mongoose = createRequire(path.join(root, 'server/package.json'))('mongoose');
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('Set MONGODB_URI');
const doIt = process.argv.includes('--yes');

await mongoose.connect(uri, { serverSelectionTimeoutMS: 20_000 });
const db = mongoose.connection.db;
const SLUG = 'isi-ai-gold';

const testUsers = await db
  .collection('users')
  .find({ email: /^customer-\d+@example\.com$/ })
  .project({ _id: 1 })
  .toArray();
const ids = testUsers.map((u) => u._id);
const strategy = await db.collection('strategies').findOne({ slug: SLUG });
const liveSubs = strategy
  ? await db.collection('subscriptions').countDocuments({
      strategy: strategy._id,
      user: { $nin: ids },
      status: { $in: ['active', 'trialing', 'past_due'] },
    })
  : 0;
if (liveSubs) {
  console.log(`Stopping: ${liveSubs} real customer(s) are subscribed to ${SLUG}.`);
  process.exit(1);
}

const plan = [
  [
    'settings (agent connection and plan)',
    'settings',
    { key: { $in: ['aiAgent', 'aiAgentPlan'] } },
  ],
  ['agent trades', 'agenttrades', {}],
  strategy && ['the ISI AI strategy', 'strategies', { slug: SLUG }],
  strategy?.masterAccount && [
    'its master account',
    'masteraccounts',
    { _id: strategy.masterAccount },
  ],
  ['rehearsal customers', 'users', { _id: { $in: ids } }],
  ['  their trading accounts', 'tradingaccounts', { user: { $in: ids } }],
  ['  their subscriptions', 'subscriptions', { user: { $in: ids } }],
  ['  their payments', 'payments', { user: { $in: ids } }],
  ['  their login tokens', 'refreshtokens', { user: { $in: ids } }],
  ['  their notifications', 'notifications', { user: { $in: ids } }],
  ['  their audit entries', 'auditlogs', { actor: { $in: ids } }],
].filter(Boolean);

for (const [label, col, filter] of plan) {
  const n = doIt
    ? (await db.collection(col).deleteMany(filter)).deletedCount
    : await db.collection(col).countDocuments(filter);
  console.log(`${doIt ? 'deleted' : 'would delete'} ${String(n).padStart(3)}  ${label}`);
}
if (!doIt) console.log('\nNothing changed. Run again with --yes to delete.');
process.exit(0);
