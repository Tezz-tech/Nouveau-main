import { describe, it, expect } from 'vitest';
import { generateSync } from 'otplib';
import request from 'supertest';
import { app, useTestDb, PASSWORD } from './helpers/index.js';
import { useTradingEnv, createWorld } from './helpers/trading.js';
import { User } from '../src/models/User.js';
import { Subscription } from '../src/models/Subscription.js';
import { FeeStatement } from '../src/models/FeeStatement.js';
import { hashPassword } from '../src/services/auth.js';
import { prepareDemoStory, DEMO_ADMIN_TOTP_SECRET } from '../src/services/demoStory.js';

useTestDb();
useTradingEnv();

describe('demo story', () => {
  it('gives the demo a running customer with a fee statement, and an admin who can sign in with the known code', async () => {
    await createWorld();
    await User.deleteMany({ email: { $in: ['admin@nouveau.local', 'investor@nouveau.local'] } });
    await User.create({
      name: 'Demo Admin',
      email: 'admin@nouveau.local',
      emailVerified: true,
      country: 'NG',
      passwordHash: await hashPassword(PASSWORD),
      role: 'super_admin',
      userType: 'trader',
      experienceMode: 'pro',
    });
    const out = await prepareDemoStory();
    expect(out.statements.length).toBeGreaterThan(0);
    const investor = await User.findOne({ email: 'investor@nouveau.local' });
    expect(await Subscription.countDocuments({ user: investor._id, status: 'active' })).toBe(1);
    expect(await FeeStatement.countDocuments({ user: investor._id })).toBeGreaterThan(0);
    // idempotent
    expect((await prepareDemoStory()).skipped).toBe('already prepared');

    const login = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'admin@nouveau.local',
        password: PASSWORD,
        totp: generateSync({ secret: DEMO_ADMIN_TOTP_SECRET }),
      });
    expect(login.status).toBe(200);
    expect(login.body.accessToken).toBeTruthy();
  });
});
