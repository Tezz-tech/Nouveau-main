// Seeds the first super-admin from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD. Safe to re-run.
// Usage: npm run seed -w server
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { connectMongo, disconnectMongo } from '../lib/db.js';
import { User } from '../models/User.js';
import { hashPassword } from '../services/auth.js';
import { audit } from '../services/audit.js';

if (!env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD) {
  logger.error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (min 10 chars) first.');
  process.exit(1);
}
if (!(await connectMongo())) process.exit(1);

const existing = await User.findOne({ email: env.SEED_ADMIN_EMAIL.toLowerCase() });
if (existing) {
  logger.info(
    { email: existing.email, role: existing.role },
    'Admin already exists; nothing to do',
  );
} else {
  const admin = await User.create({
    name: 'Nouveau Admin',
    email: env.SEED_ADMIN_EMAIL,
    emailVerified: true,
    country: 'NG',
    passwordHash: await hashPassword(env.SEED_ADMIN_PASSWORD),
    role: 'super_admin',
    userType: 'trader',
    experienceMode: 'pro',
  });
  await audit(null, {
    actor: admin._id,
    action: 'admin.seeded',
    target: { kind: 'user', id: admin._id },
  });
  logger.info(
    { email: admin.email },
    'Super-admin created. Sign in, then enable 2FA (required for admin routes).',
  );
}
await disconnectMongo();
