import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, useTestDb, PASSWORD, uniqueEmail } from './helpers/index.js';
import {
  useTradingEnv,
  sessionFor,
  adminSession,
  createWorld,
  activeSubscription,
  linkAccount,
  bearer,
} from './helpers/trading.js';
import { usePredictionsEnv, botClient, goldBuy } from './helpers/phase7.js';
import { toCsv, csvCell } from '../src/lib/csv.js';
import { CopiedTrade } from '../src/models/CopiedTrade.js';
import { Subscription } from '../src/models/Subscription.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { User } from '../src/models/User.js';
import { Strategy } from '../src/models/Strategy.js';
import { updateSettings } from '../src/services/settings.js';

useTestDb();
useTradingEnv();
usePredictionsEnv();

const signup = (country, over = {}) =>
  request(app)
    .post('/api/auth/register')
    .send({
      name: 'New Person',
      email: uniqueEmail(),
      password: PASSWORD,
      country,
      userType: 'non_trader',
      ...over,
    });

describe('country allowlist', () => {
  it('is open to everyone until a list is set', async () => {
    expect((await signup('GB')).status).toBe(201);
  });

  it('blocks sign-up from other countries, politely, and allows listed ones', async () => {
    const admin = await adminSession();
    await updateSettings(admin.id, { allowedCountries: ['NG', 'GH'] }, null);
    const blocked = await signup('GB');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('country_blocked');
    expect(blocked.body.error.message).toMatch(/not available in your country/);
    expect((await signup('NG')).status).toBe(201);
    expect((await signup('gh')).status).toBe(201);
  });

  it('blocks sign-in for customers who are now outside the list, but never for staff', async () => {
    const admin = await adminSession();
    const email = uniqueEmail();
    expect((await signup('GB', { email })).status).toBe(201);
    await updateSettings(admin.id, { allowedCountries: ['NG'] }, null);
    const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('country_blocked');
    // A wrong password is still just a wrong password: the list does not reveal who has an account.
    const bad = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'wrong-password-1' });
    expect(bad.body.error.code).not.toBe('country_blocked');
    await User.updateOne({ _id: admin.id }, { country: 'GB' });
    const staff = await request(app)
      .post('/api/auth/login')
      .send({ email: admin.user.email, password: PASSWORD });
    expect(staff.body.error?.code).not.toBe('country_blocked');
  });

  it('is shown to the sign-up page', async () => {
    const admin = await adminSession();
    await updateSettings(admin.id, { allowedCountries: ['NG'] }, null);
    expect((await request(app).get('/api/public')).body.allowedCountries).toEqual(['NG']);
  });
});

describe('publishing a new risk disclosure', () => {
  const publish = (admin, doc, body) =>
    request(app)
      .put(`/api/admin/disclosures/${doc}`)
      .set(bearer(admin.token))
      .send({
        version: '2027-01',
        markdown: '# Risk disclosure\n\n' + 'Trading can lose money. '.repeat(10),
        reason: 'Legal review, new wording',
        ...body,
      });

  it('forces re-acceptance before the next subscription, and shows the new text', async () => {
    const { strategy } = await createWorld();
    const admin = await adminSession();
    const s = await sessionFor();
    const account = (await linkAccount(s)).body.account;
    const body = {
      strategyId: String(strategy._id),
      tradingAccountId: account.id,
      plan: 'monthly',
    };

    expect((await publish(admin, 'risk')).status).toBe(200);
    const blocked = await request(app).post('/api/subscriptions').set(bearer(s.token)).send(body);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('disclosure_required');

    const me = await request(app).get('/api/me').set(bearer(s.token));
    expect(me.body.user.disclosures.risk).toMatchObject({ current: '2027-01' });
    expect(me.body.user.disclosures.risk.accepted).not.toBe('2027-01');
    expect((await request(app).get('/api/public/content/risk-disclosure')).body.markdown).toMatch(
      /Trading can lose money/,
    );

    const old = await request(app)
      .post('/api/me/disclosures')
      .set(bearer(s.token))
      .send({ doc: 'risk', version: '2026-01' });
    expect(old.status).toBe(409);
    expect(
      (
        await request(app)
          .post('/api/me/disclosures')
          .set(bearer(s.token))
          .send({ doc: 'risk', version: '2027-01' })
      ).status,
    ).toBe(200);
    expect(
      (await request(app).post('/api/subscriptions').set(bearer(s.token)).send(body)).status,
    ).toBe(201);
    expect(
      await AuditLog.countDocuments({ action: 'disclosure.published', 'target.id': 'risk' }),
    ).toBeGreaterThanOrEqual(1);
  });

  it('needs a new version name, a super admin, and enough text', async () => {
    const admin = await adminSession();
    expect((await publish(admin, 'risk', { version: '2026-01' })).status).toBe(409);
    expect((await publish(admin, 'risk', { markdown: 'short' })).status).toBe(422);
    expect((await publish(admin, 'terms')).status).toBe(422); // only versioned documents
    const plain = await sessionFor();
    expect((await publish(plain, 'risk')).status).toBe(403);
  });

  it('a new predictions disclaimer sends Pro users back to the gate', async () => {
    const { strategy } = await createWorld();
    const admin = await adminSession();
    const bot = await botClient(admin, { strategyId: String(strategy._id) });
    await bot.post('/predictions', goldBuy());
    const s = await sessionFor({
      experienceMode: 'pro',
      predictions: { planExpiresAt: new Date(Date.now() + 86_400_000) },
      acceptances: [{ doc: 'predictions', version: '2026-01', at: new Date() }],
    });
    expect((await request(app).get('/api/predictions').set(bearer(s.token))).status).toBe(200);
    await publish(admin, 'predictions', { version: '2027-02' });
    const gated = await request(app).get('/api/predictions').set(bearer(s.token));
    expect(gated.status).toBe(403);
    expect(gated.body.error.details.version).toBe('2027-02');
  });
});

describe('risk tolerance', () => {
  async function lowToleranceUser() {
    const { strategy } = await createWorld();
    await Strategy.updateOne({ _id: strategy._id }, { riskLevel: 4 });
    const s = await sessionFor({ onboarding: { riskResult: 'low' } });
    const account = (await linkAccount(s)).body.account;
    return {
      s,
      body: { strategyId: String(strategy._id), tradingAccountId: account.id, plan: 'monthly' },
    };
  }

  it('warns by default and lets them proceed', async () => {
    const { s, body } = await lowToleranceUser();
    expect(
      (await request(app).post('/api/subscriptions').set(bearer(s.token)).send(body)).status,
    ).toBe(201);
    expect((await request(app).get('/api/public')).body.riskToleranceMode).toBe('warn');
  });

  it('can hide bold strategies from them, and refuses the subscription', async () => {
    const admin = await adminSession();
    await updateSettings(admin.id, { riskToleranceMode: 'hide' }, null);
    const { s, body } = await lowToleranceUser();
    const res = await request(app).post('/api/subscriptions').set(bearer(s.token)).send(body);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('strategy_too_risky');
    const calm = await sessionFor({ onboarding: { riskResult: 'high' } });
    const account = (await linkAccount(calm)).body.account;
    expect(
      (
        await request(app)
          .post('/api/subscriptions')
          .set(bearer(calm.token))
          .send({ ...body, tradingAccountId: account.id })
      ).status,
    ).toBe(201);
  });
});

describe('data export', () => {
  async function withHistory() {
    const { strategy } = await createWorld();
    const s = await sessionFor({ name: 'Export Person' });
    const { subscription, account } = await activeSubscription(null, s, strategy);
    const sub = await Subscription.findById(subscription.id);
    const base = {
      tradingAccount: account.id,
      user: s.id,
      strategy: strategy._id,
      subscription: sub._id,
      currency: 'USD',
      status: 'closed',
    };
    await CopiedTrade.create([
      {
        ...base,
        externalId: 'E1',
        symbol: 'XAUUSD',
        side: 'buy',
        volume: 0.1,
        openTime: new Date('2026-03-01T10:00:00Z'),
        closeTime: new Date('2026-03-01T12:00:00Z'),
        profit: 12_345,
        net: 12_345,
      },
      {
        ...base,
        externalId: 'E2',
        symbol: '=HYPERLINK("http://evil")',
        side: 'sell',
        volume: 0.2,
        openTime: new Date('2026-03-02T10:00:00Z'),
        closeTime: new Date('2026-03-02T12:00:00Z'),
        profit: -500,
        net: -500,
      },
    ]);
    return { s, strategy };
  }

  it('gives trades as a spreadsheet in major units, without spreadsheet formulas', async () => {
    const { s } = await withHistory();
    const res = await request(app).get('/api/me/export/trades.csv').set(bearer(s.token));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="nouveau-trades.csv"/);
    const lines = res.text.trim().split('\r\n');
    expect(lines[0]).toMatch(/^Account,Strategy,Symbol/);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('Gold Steady');
    expect(lines[1]).toContain('123.45');
    // A symbol that starts like a formula is defanged.
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(res.text).not.toMatch(/(^|,)=HYPERLINK/m);
  });

  it('gives everything we hold as JSON, with no secrets, and audits the download', async () => {
    const { s } = await withHistory();
    const res = await request(app).get('/api/me/export/data.json').set(bearer(s.token));
    expect(res.status).toBe(200);
    const data = JSON.parse(res.text);
    expect(data.profile).toMatchObject({ name: 'Export Person', email: s.user.email });
    expect(data.subscriptions).toHaveLength(1);
    expect(data.brokerAccounts).toHaveLength(1);
    expect(res.text).not.toMatch(
      /passwordHash|secretEnc|authorizationCodeEnc|metaApiAccountId|keyHash/,
    );
    expect(await AuditLog.countDocuments({ action: 'user.data_exported', actor: s.user._id })).toBe(
      1,
    );
  });

  it('only ever includes the person asking', async () => {
    await withHistory();
    const other = await sessionFor({ name: 'Somebody Else' });
    const csv = await request(app).get('/api/me/export/trades.csv').set(bearer(other.token));
    expect(csv.text.trim().split('\r\n')).toHaveLength(1);
    const json = JSON.parse(
      (await request(app).get('/api/me/export/data.json').set(bearer(other.token))).text,
    );
    expect(json.subscriptions).toHaveLength(0);
    expect(json.profile.name).toBe('Somebody Else');
  });

  it('needs a signed-in user', async () => {
    for (const p of ['data.json', 'trades.csv', 'fees.csv'])
      expect((await request(app).get(`/api/me/export/${p}`)).status).toBe(401);
  });

  it('fee statements download too', async () => {
    const { s } = await withHistory();
    const res = await request(app).get('/api/me/export/fees.csv').set(bearer(s.token));
    expect(res.text).toMatch(/^Period,Currency,Net profit/);
  });
});

describe('csv writer', () => {
  it('quotes commas, quotes and newlines, and defangs formulas', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    for (const bad of ['=1+1', '+1', '-1+1', '@SUM(A1)', '\tx'])
      expect(csvCell(bad)).toMatch(/^"?'/);
    expect(csvCell(-5)).toBe('-5'); // real numbers are left alone
    expect(csvCell(null)).toBe('');
    expect(csvCell(new Date('2026-01-01T00:00:00Z'))).toBe('2026-01-01T00:00:00.000Z');
    expect(toCsv(['a'], [[1], [2]])).toBe('a\r\n1\r\n2\r\n');
  });
});

describe('recent two-step sign-in for admins', () => {
  const HOUR = 3_600_000;
  async function adminWith(mfaAt) {
    const { createUser } = await import('./helpers/index.js');
    const { issueSession } = await import('../src/services/tokens.js');
    const user = await createUser({ role: 'super_admin', twoFactor: { enabled: true } });
    const { accessToken } = await issueSession(user, { mfa: true, mfaAt });
    return { user, token: accessToken };
  }

  it('lets an admin in within the window, and asks again after it', async () => {
    const fresh = await adminWith(new Date(Date.now() - 2 * HOUR));
    expect((await request(app).get('/api/admin/ping').set(bearer(fresh.token))).status).toBe(200);
    const stale = await adminWith(new Date(Date.now() - 13 * HOUR));
    const res = await request(app).get('/api/admin/ping').set(bearer(stale.token));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('two_factor_required');
    expect(res.body.error.message).toMatch(/last 12 hours/);
  });

  it('refreshing a session does not make an old code look recent', async () => {
    const { issueSession, rotateSession, verifyAccessToken } =
      await import('../src/services/tokens.js');
    const { createUser } = await import('./helpers/index.js');
    const user = await createUser({ role: 'super_admin', twoFactor: { enabled: true } });
    const old = Date.now() - 11 * HOUR;
    const first = await issueSession(user, { mfa: true, mfaAt: new Date(old) });
    const next = await rotateSession(first.refreshToken, null, async (id) => User.findById(id));
    expect(verifyAccessToken(next.accessToken).mfaAt).toBe(old);
  });
});

describe('viewing as a customer', () => {
  it('cannot be used to download their data', async () => {
    const admin = await adminSession();
    const s = await sessionFor();
    const { body } = await request(app)
      .post(`/api/admin/users/${s.id}/impersonate`)
      .set(bearer(admin.token));
    for (const p of ['data.json', 'trades.csv', 'fees.csv']) {
      const res = await request(app).get(`/api/me/export/${p}`).set(bearer(body.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('read_only');
    }
  });
});
