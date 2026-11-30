import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, useTestDb } from './helpers/index.js';
import {
  useTradingEnv,
  sessionFor,
  adminSession,
  createWorld,
  activeSubscription,
  bearer,
} from './helpers/trading.js';
import { usePredictionsEnv } from './helpers/phase7.js';
import { User } from '../src/models/User.js';
import { KycSubmission } from '../src/models/KycSubmission.js';
import { Notification } from '../src/models/Notification.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Setting } from '../src/models/Setting.js';
import { outbox } from '../src/lib/mailer.js';
import { updateSettings } from '../src/services/settings.js';
import { resetMaintenanceCache } from '../src/middleware/maintenance.js';
import { TradingAccount } from '../src/models/TradingAccount.js';

useTestDb();
useTradingEnv();
usePredictionsEnv();

const a = (admin, path) => request(app).get(`/api/admin${path}`).set(bearer(admin.token));
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200, 7)]).toString(
  'base64',
);
const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 9)]).toString('base64');

describe('access', () => {
  it('every new admin route refuses customers and signed-out callers', async () => {
    const s = await sessionFor();
    const paths = [
      '/overview',
      '/users',
      '/accounts',
      '/subscriptions',
      '/audit',
      '/kyc',
      '/bots',
      '/predictions',
    ];
    for (const p of paths) {
      expect((await a(s, p)).status).toBe(403);
      expect((await request(app).get(`/api/admin${p}`)).status).toBe(401);
    }
  });
  it('an admin without a 2FA-verified session is refused', async () => {
    const weak = await sessionFor({ role: 'admin' });
    const res = await a(weak, '/overview');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('two_factor_required');
  });
  it('the audit log is for super admins only', async () => {
    const admin = await adminSession();
    await User.updateOne({ _id: admin.id }, { role: 'admin' });
    expect((await a(admin, '/audit')).status).toBe(403);
    expect((await a(admin, '/users')).status).toBe(200);
  });
});

describe('overview', () => {
  it('works out MRR, subscribers, AUM and the trader versus non-trader split', async () => {
    const { strategy } = await createWorld();
    const admin = await adminSession();
    const t = await sessionFor({
      userType: 'trader',
      experienceMode: 'pro',
      lastLoginAt: new Date(),
    });
    const n = await sessionFor({ userType: 'non_trader', experienceMode: 'autopilot' });
    const { account } = await activeSubscription(null, t, strategy);
    await TradingAccount.updateOne(
      { _id: account.id },
      { equity: 200_000, balance: 200_000, currency: 'USD' },
    );
    const monthly = (await activeSubscription(null, n, strategy)).subscription;
    expect(monthly.status).toBe('active');
    const res = await a(admin, '/overview');
    expect(res.status).toBe(200);
    expect(res.body.activeSubscriptions).toBe(2);
    expect(res.body.mrrUsdCents).toBe(2 * 2900);
    expect(res.body.aumUsdCents).toBeGreaterThanOrEqual(200_000);
    expect(res.body.userSplit.trader.payers).toBe(1);
    expect(res.body.userSplit.non_trader.payers).toBe(1);
    expect(res.body.userSplit.trader.conversionPct).toBeGreaterThan(0);
    expect(res.body.unconverted).toEqual([]);
  });
  it('does not guess a rate for money it cannot convert', async () => {
    const { strategy } = await createWorld();
    const admin = await adminSession();
    const s = await sessionFor();
    const { account } = await activeSubscription(null, s, strategy);
    await TradingAccount.updateOne({ _id: account.id }, { equity: 5_000, currency: 'XTS' });
    const res = await a(admin, '/overview');
    expect(res.body.unconverted).toContain('XTS');
  });
});

describe('users', () => {
  it('searches by name or email, filters by mode, and pages', async () => {
    const admin = await adminSession();
    await sessionFor({
      name: 'Findable Person',
      email: 'findable@example.com',
      experienceMode: 'autopilot',
    });
    await sessionFor({ name: 'Someone Else', experienceMode: 'pro' });
    expect((await a(admin, '/users?q=findable')).body.users).toHaveLength(1);
    expect((await a(admin, '/users?q=Findable%20Person')).body.total).toBe(1);
    expect(
      (await a(admin, '/users?mode=autopilot')).body.users.every(
        (u) => u.experienceMode === 'autopilot',
      ),
    ).toBe(true);
    expect((await a(admin, '/users?limit=1&page=2')).body.users).toHaveLength(1);
    // Regex characters are matched as text, not as a pattern.
    expect((await a(admin, '/users?q=.*')).body.total).toBe(0);
    expect(JSON.stringify((await a(admin, '/users')).body)).not.toMatch(/passwordHash|secretEnc/);
  });

  it('shows one customer with accounts, subscriptions, payments and fees', async () => {
    const { strategy } = await createWorld();
    const admin = await adminSession();
    const s = await sessionFor();
    await activeSubscription(null, s, strategy);
    const res = await a(admin, `/users/${s.id}`);
    expect(res.body.user.email).toBe(s.user.email);
    expect(res.body.accounts).toHaveLength(1);
    expect(res.body.subscriptions[0]).toMatchObject({ strategy: 'Gold Steady', status: 'active' });
  });

  it('suspends with a reason, signs them out at once, and can restore them', async () => {
    const admin = await adminSession();
    const s = await sessionFor();
    const post = (body) =>
      request(app).post(`/api/admin/users/${s.id}/suspend`).set(bearer(admin.token)).send(body);
    expect((await post({ suspend: true, reason: 'x' })).status).toBe(422);
    expect((await post({ suspend: true, reason: 'Chargeback fraud suspected' })).status).toBe(200);
    expect((await request(app).get('/api/me').set(bearer(s.token))).status).toBe(401);
    const log = await AuditLog.findOne({ action: 'user.suspended', 'target.id': s.id });
    expect(log.meta.reason).toMatch(/Chargeback/);
    await post({ suspend: false, reason: 'Resolved with the customer' });
    expect((await User.findById(s.id)).status).toBe('active');
  });

  it('cannot suspend staff, or yourself', async () => {
    const admin = await adminSession();
    const other = await adminSession();
    const post = (id) =>
      request(app)
        .post(`/api/admin/users/${id}/suspend`)
        .set(bearer(admin.token))
        .send({ suspend: true, reason: 'Testing the guard' });
    expect((await post(other.id)).status).toBe(403);
    expect((await post(admin.id)).status).toBe(403);
  });
});

describe('read-only impersonation', () => {
  it('lets an admin see what the customer sees, and change nothing', async () => {
    const admin = await adminSession();
    const s = await sessionFor({ name: 'Ada Customer' });
    const res = await request(app)
      .post(`/api/admin/users/${s.id}/impersonate`)
      .set(bearer(admin.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ readOnly: true, expiresInSeconds: 900 });
    const view = bearer(res.body.accessToken);
    const me = await request(app).get('/api/me').set(view);
    expect(me.body.user.name).toBe('Ada Customer');
    const write = await request(app).patch('/api/me').set(view).send({ name: 'Changed' });
    expect(write.status).toBe(403);
    expect(write.body.error.code).toBe('read_only');
    expect(
      (
        await request(app)
          .post('/api/me/delete')
          .set(view)
          .send({ password: 'x', confirm: 'DELETE' })
      ).status,
    ).toBe(403);
    expect((await User.findById(s.id)).name).toBe('Ada Customer');
    // It is not an admin session either.
    expect((await request(app).get('/api/admin/users').set(view)).status).toBe(403);
    expect(
      await AuditLog.countDocuments({ action: 'admin.impersonation_started', 'target.id': s.id }),
    ).toBe(1);
  });

  it('refuses to view staff, suspended or closed accounts', async () => {
    const admin = await adminSession();
    const other = await adminSession();
    const gone = await sessionFor({ status: 'suspended' });
    for (const id of [other.id, gone.id])
      expect(
        (await request(app).post(`/api/admin/users/${id}/impersonate`).set(bearer(admin.token)))
          .status,
      ).toBe(403);
  });

  it('ends when the admin signs out', async () => {
    const admin = await adminSession();
    const s = await sessionFor();
    const { body } = await request(app)
      .post(`/api/admin/users/${s.id}/impersonate`)
      .set(bearer(admin.token));
    const { RefreshToken } = await import('../src/models/RefreshToken.js');
    await RefreshToken.updateMany({ user: admin.id }, { revokedAt: new Date() });
    expect((await request(app).get('/api/me').set(bearer(body.accessToken))).status).toBe(401);
  });
});

describe('identity review', () => {
  const submit = (s, body) => request(app).post('/api/kyc').set(bearer(s.token)).send(body);

  it('takes documents, keeps them encrypted, and shows them to an admin only when opened', async () => {
    const admin = await adminSession();
    const s = await sessionFor();
    const res = await submit(s, {
      idType: 'passport',
      files: [
        { name: 'front.png', mime: 'image/png', data: png },
        { name: 'scan.pdf', mime: 'application/pdf', data: pdf },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('pending');
    const raw = JSON.stringify(await KycSubmission.find().select('+files.dataEnc').lean());
    expect(raw).not.toContain(png);
    expect(raw).toMatch(/v\d+:/);

    const queue = await a(admin, '/kyc');
    expect(queue.body.submissions).toHaveLength(1);
    expect(JSON.stringify(queue.body)).not.toContain('dataUrl');
    const open = await a(admin, `/kyc/${queue.body.submissions[0].id}`);
    expect(open.body.submission.files[0].dataUrl).toBe(`data:image/png;base64,${png}`);
    expect(await AuditLog.countDocuments({ action: 'kyc.viewed' })).toBeGreaterThanOrEqual(1);
  });

  it('approves, or rejects with a reason, and tells the customer', async () => {
    const admin = await adminSession();
    const s = await sessionFor();
    await submit(s, {
      idType: 'national_id',
      files: [{ name: 'a.png', mime: 'image/png', data: png }],
    });
    const id = (await a(admin, '/kyc')).body.submissions.find((x) => x.user.id === s.id).id;
    const review = (body) =>
      request(app).post(`/api/admin/kyc/${id}/review`).set(bearer(admin.token)).send(body);
    expect((await review({ approve: false })).status).toBe(422);
    expect((await review({ approve: false, reason: 'The photo is blurry' })).status).toBe(200);
    expect((await User.findById(s.id)).kycStatus).toBe('rejected');
    expect(await Notification.countDocuments({ user: s.id, type: 'security.kyc' })).toBe(1);
    expect((await review({ approve: true })).status).toBe(409); // already reviewed
    expect((await request(app).get('/api/kyc').set(bearer(s.token))).body.reason).toMatch(/blurry/);
    // They can send them again, and this time it is approved.
    await submit(s, {
      idType: 'national_id',
      files: [{ name: 'b.png', mime: 'image/png', data: png }],
    });
    const again = (await a(admin, '/kyc')).body.submissions.find((x) => x.user.id === s.id).id;
    await request(app)
      .post(`/api/admin/kyc/${again}/review`)
      .set(bearer(admin.token))
      .send({ approve: true });
    expect((await User.findById(s.id)).kycStatus).toBe('verified');
  });

  it.each([
    ['a file that is not what it says it is', [{ name: 'fake.png', mime: 'image/png', data: pdf }]],
    [
      'too many files',
      Array.from({ length: 4 }, (_, i) => ({ name: `${i}.png`, mime: 'image/png', data: png })),
    ],
    [
      'a type that is not allowed',
      [{ name: 'x.exe', mime: 'application/x-msdownload', data: png }],
    ],
    ['no files', []],
  ])('refuses %s', async (_n, files) => {
    const s = await sessionFor();
    const res = await submit(s, { idType: 'passport', files });
    expect([422, 400]).toContain(res.status);
    expect(await KycSubmission.countDocuments()).toBe(0);
  });

  it('accepts a normal-sized scan even though the general limit is smaller', async () => {
    const s = await sessionFor();
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(600_000, 3)]).toString(
      'base64',
    );
    expect(
      (
        await submit(s, {
          idType: 'passport',
          files: [{ name: 'p.jpg', mime: 'image/jpeg', data: big }],
        })
      ).status,
    ).toBe(201);
  });

  it('allows one pending submission, and refuses the already verified', async () => {
    const s = await sessionFor();
    const body = { idType: 'passport', files: [{ name: 'a.png', mime: 'image/png', data: png }] };
    await submit(s, body);
    expect((await submit(s, body)).status).toBe(409);
    const v = await sessionFor({ kycStatus: 'verified' });
    expect((await submit(v, body)).status).toBe(409);
  });

  it('can be made a requirement for subscribing', async () => {
    const { strategy } = await createWorld();
    const admin = await adminSession();
    const s = await sessionFor();
    const { linkAccount } = await import('./helpers/trading.js');
    const account = (await linkAccount(s)).body.account;
    const body = {
      strategyId: String(strategy._id),
      tradingAccountId: account.id,
      plan: 'monthly',
    };
    await updateSettings(admin.id, { kycRequired: true }, null);
    const blocked = await request(app).post('/api/subscriptions').set(bearer(s.token)).send(body);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('kyc_required');
    await User.updateOne({ _id: s.id }, { kycStatus: 'verified' });
    expect(
      (await request(app).post('/api/subscriptions').set(bearer(s.token)).send(body)).status,
    ).toBe(201);
  });
});

describe('audit log viewer', () => {
  it('filters by action, target and time, and pages', async () => {
    const admin = await adminSession();
    const s = await sessionFor();
    await request(app)
      .post(`/api/admin/users/${s.id}/suspend`)
      .set(bearer(admin.token))
      .send({ suspend: true, reason: 'Audit test reason' });
    await request(app)
      .post(`/api/admin/users/${s.id}/suspend`)
      .set(bearer(admin.token))
      .send({ suspend: false, reason: 'Audit test restore' });
    const res = await a(admin, `/audit?action=user.&targetKind=user&targetId=${s.id}`);
    expect(res.body.entries.map((e) => e.action).sort()).toEqual([
      'user.restored',
      'user.suspended',
    ]);
    expect(res.body.entries[0].actor).toBe(admin.user.email);
    const page = await a(admin, `/audit?targetId=${s.id}&limit=1`);
    console.log(JSON.stringify(page.body).slice(0, 300));
    expect(page.body.entries).toHaveLength(1);
    expect(page.body.next).toBeTruthy();
    expect((await a(admin, '/audit?limit=9999')).status).toBe(422);
    const future = await a(
      admin,
      `/audit?from=${encodeURIComponent(new Date(Date.now() + 86_400_000).toISOString())}`,
    );
    expect(future.body.entries).toHaveLength(0);
  });
});

describe('broadcast', () => {
  it('reaches the chosen audience only, by email when asked, and is audited', async () => {
    const admin = await adminSession();
    const auto = await sessionFor({ experienceMode: 'autopilot' });
    const pro = await sessionFor({ experienceMode: 'pro' });
    const res = await request(app).post('/api/admin/broadcast').set(bearer(admin.token)).send({
      title: 'Scheduled maintenance',
      body: 'We will be offline briefly on Sunday.',
      audience: 'autopilot',
      email: true,
    });
    expect(res.status).toBe(200);
    expect(await Notification.countDocuments({ user: auto.id, type: 'announcement' })).toBe(1);
    expect(await Notification.countDocuments({ user: pro.id, type: 'announcement' })).toBe(0);
    expect(outbox.some((m) => m.to === auto.user.email)).toBe(true);
    expect(await AuditLog.countDocuments({ action: 'admin.broadcast' })).toBe(1);
  });
});

describe('legal pages and public settings', () => {
  it('serves an edited page, with a reason on record, and null for an unedited one', async () => {
    const admin = await adminSession();
    expect((await request(app).get('/api/public/content/terms')).body.markdown).toBeNull();
    const put = await request(app)
      .put('/api/admin/content/terms')
      .set(bearer(admin.token))
      .send({ markdown: '# New terms\n\nHello.', reason: 'Legal review update' });
    expect(put.status).toBe(200);
    expect((await request(app).get('/api/public/content/terms')).body.markdown).toBe(
      '# New terms\n\nHello.',
    );
    expect((await request(app).get('/api/public/content/secrets')).status).toBe(422);
    expect(await AuditLog.countDocuments({ action: 'content.updated', 'target.id': 'terms' })).toBe(
      1,
    );
    expect((await Setting.find({ key: 'legal.terms' })).length).toBe(1);
  });

  it('serves the footer text without signing in', async () => {
    const admin = await adminSession();
    await updateSettings(admin.id, { regulatorText: 'Registered with the SEC, No. 12345' }, null);
    const res = await request(app).get('/api/public');
    expect(res.body.regulatorText).toBe('Registered with the SEC, No. 12345');
  });
});

describe('maintenance mode', () => {
  it('turns customer routes into a friendly 503, while sign-in, admin and the public text keep working', async () => {
    const admin = await adminSession();
    const s = await sessionFor();
    await updateSettings(admin.id, { maintenanceMode: true }, null);
    resetMaintenanceCache();
    const blocked = await request(app).get('/api/me').set(bearer(s.token));
    expect(blocked.status).toBe(503);
    expect(blocked.body.error.code).toBe('maintenance');
    expect((await request(app).get('/api/public')).body.maintenanceMode).toBe(true);
    expect((await a(admin, '/overview')).status).toBe(200);
    expect((await request(app).get('/api/health')).status).toBe(200);
    await updateSettings(admin.id, { maintenanceMode: false }, null);
    resetMaintenanceCache();
    expect((await request(app).get('/api/me').set(bearer(s.token))).status).toBe(200);
  });
});

describe('settings', () => {
  it('validates and audits the new predictions and platform settings', async () => {
    const admin = await adminSession();
    const patch = (b) => request(app).patch('/api/admin/settings').set(bearer(admin.token)).send(b);
    expect((await patch({ predictionsSymbols: [] })).status).toBe(422);
    expect((await patch({ predictionsTimeframes: ['M1'] })).status).toBe(422);
    expect((await patch({ predictionsMonthlyUsdCents: -5 })).status).toBe(422);
    expect((await patch({ allowedCountries: ['NGA'] })).status).toBe(422);
    const ok = await patch({
      predictionsMonthlyUsdCents: 2500,
      predictionsPreviewDelayMinutes: 120,
      kycRequired: false,
      allowedCountries: ['ng', 'gh'],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.settings).toMatchObject({
      predictionsMonthlyUsdCents: 2500,
      predictionsPreviewDelayMinutes: 120,
    });
    expect(ok.body.settings.allowedCountries).toEqual(['NG', 'GH']);
  });
});
