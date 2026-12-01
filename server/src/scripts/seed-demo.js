// Seeds demo data for development: the four sample strategies (with their sample history as the
// cached stats), a mock master account for each, and a verified demo user.
// Safe to re-run. Refuses to run in production or against the live MetaApi.
// Usage: npm run seed:demo -w server
import { generateStrategies } from '@nouveau/shared/seed';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { connectMongo, disconnectMongo } from '../lib/db.js';
import { User } from '../models/User.js';
import { Strategy } from '../models/Strategy.js';
import { hashPassword } from '../services/auth.js';
import { createMaster, createStrategy, setStrategyStatus } from '../services/strategies.js';

if (env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data in production');
if (env.METAAPI_MODE !== 'mock')
  throw new Error(
    'Refusing to seed demo data with METAAPI_MODE=live (it would create real MetaApi accounts)',
  );
if (!(await connectMongo())) process.exit(1);

const DEMO_EMAIL = 'demo@nouveau.local';
const DEMO_PASSWORD = 'demo-password-1';

let admin = await User.findOne({ role: 'super_admin' });
if (!admin) {
  admin = await User.create({
    name: 'Demo Admin',
    email: 'admin@nouveau.local',
    emailVerified: true,
    country: 'NG',
    passwordHash: await hashPassword('admin-password-1'),
    role: 'super_admin',
    userType: 'trader',
    experienceMode: 'pro',
  });
  logger.info('Created demo admin admin@nouveau.local (set up 2FA before using admin routes)');
}

for (const sample of generateStrategies()) {
  if (await Strategy.exists({ slug: sample.slug })) {
    logger.info({ slug: sample.slug }, 'Strategy exists, skipping');
    continue;
  }
  const master = await createMaster(admin._id, {
    label: `${sample.name} master`,
    platform: 'mt5',
    server: 'Nouveau-Master-Demo',
    login: String(900000 + Math.floor(Math.random() * 99999)),
    password: 'demo-master',
  });
  const strategy = await createStrategy(admin._id, {
    name: sample.name,
    slug: sample.slug,
    tagline: sample.tagline,
    description: sample.tagline,
    whatItDoes: sample.whatItDoes,
    badMonth: sample.badMonth,
    riskLevel: sample.riskLevel,
    markets: sample.markets,
    timeframe: sample.timeframe,
    style: sample.style,
    plans: sample.plans,
    performanceFeePct: sample.performanceFeePct,
    minAccountBalanceUsdCents: sample.minBalanceUsd * 100,
    masterAccountId: String(master._id),
  });
  const step = Math.max(1, Math.floor(sample.equity.length / 400));
  strategy.copiers = sample.copiers;
  strategy.stats = {
    ...sample.stats,
    isSample: true,
    monthly: sample.monthly,
    recentTrades: sample.recentTrades.map((t) => ({ ...t })),
    distribution: sample.distribution,
    equity: sample.equity.filter((_, i) => i % step === 0).map((p) => ({ t: p.t, v: p.v })),
    updatedAt: new Date(),
  };
  await strategy.save();
  await setStrategyStatus(admin._id, strategy._id, 'live');
  logger.info({ slug: sample.slug }, 'Strategy created and published');
}

if (!(await User.exists({ email: DEMO_EMAIL }))) {
  await User.create({
    name: 'Demo User',
    email: DEMO_EMAIL,
    emailVerified: true,
    country: 'NG',
    passwordHash: await hashPassword(DEMO_PASSWORD),
    userType: 'non_trader',
    experienceMode: 'autopilot',
  });
  logger.info(`Created demo user ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}
await disconnectMongo();
