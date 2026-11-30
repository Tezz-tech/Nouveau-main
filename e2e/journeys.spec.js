import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const MAIL = 'http://localhost:4101/';
const SHOTS = 'e2e/screenshots';
fs.mkdirSync(SHOTS, { recursive: true });

let n = 0;
const uniqueEmail = (tag) => `e2e-${tag}-${Date.now()}-${++n}@example.com`;
const PASSWORD = 'e2e-password-1';
/** A broker login nobody has linked yet (the phone and desktop runs share one database). */
const uniqueLogin = () => String(800000 + Math.floor(Math.random() * 190000));

/** Save a screenshot named for the project (phone or desktop) so the screens can be looked at. */
const shot = (page, testInfo, name) =>
  page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-${name}.png`, fullPage: true });

/** The newest mail to an address whose subject matches, read from the stack's mail peek. */
async function mailFor(request, to, subject) {
  for (let i = 0; i < 20; i++) {
    const mails = await (await request.get(`${MAIL}?to=${encodeURIComponent(to)}`)).json();
    const hit = mails.reverse().find((m) => subject.test(m.subject));
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No "${subject}" email for ${to}`);
}
const linkIn = (mail) => mail.text.match(/https?:\/\/\S+/)[0];

async function signUp(page, { email, type }) {
  await page.goto(`/signup?type=${type}`);
  await page.getByLabel('Full name').fill('Ada Obi');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
}

async function verifyEmail(page, request, email) {
  const link = linkIn(await mailFor(request, email, /Verify your email/));
  const tab = await page.context().newPage();
  await tab.goto(link);
  await expect(tab.getByText('Your email is verified')).toBeVisible();
  await tab.close();
}

/** Answer every risk question with its second option. */
async function answerRiskQuestions(page) {
  await expect(page.getByRole('heading', { name: 'A few questions about risk' })).toBeVisible();
  const groups = page.locator('fieldset');
  const count = await groups.count();
  for (let i = 0; i < count; i++) await groups.nth(i).getByRole('radio').nth(1).check();
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function acceptRiskDisclosure(page) {
  await expect(page.getByText('Read this before you begin')).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'I understand and accept' }).click();
}

async function linkBrokerAccount(page, login) {
  await expect(page.getByRole('heading', { name: 'Connect your broker account' })).toBeVisible();
  await page.getByLabel('Broker server').fill('Mock-Live01');
  await page.getByLabel('Account number').fill(login);
  await page.getByLabel('Trading password').fill('mock-trading-password');
  await page.getByRole('button', { name: 'Connect account' }).click();
  await expect(page.getByText('Your account is connected.')).toBeVisible({ timeout: 30_000 });
}

test.describe('Autopilot: sign up, link, subscribe, pay', () => {
  test('a non-trader goes from nothing to copying, guided all the way', async ({
    page,
    request,
  }, testInfo) => {
    const email = uniqueEmail('auto');
    await signUp(page, { email, type: 'non_trader' });

    // Set-up wizard
    await expect(page.getByRole('heading', { name: /Welcome, Ada/ })).toBeVisible();
    await shot(page, testInfo, 'a01-welcome');
    await verifyEmail(page, request, email);
    await page.getByRole('button', { name: "Let's start" }).click();

    await expect(
      page.getByRole('heading', { name: 'What do you want your money to do?' }),
    ).toBeVisible();
    await page.getByRole('radio', { name: /Grow steadily/ }).click();
    await page.getByLabel(/About how much/).fill('500000');
    await shot(page, testInfo, 'a02-goal');
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByRole('heading', { name: 'A few questions about risk' })).toBeVisible();
    await shot(page, testInfo, 'a03-risk');
    await answerRiskQuestions(page);

    await expect(page.getByRole('heading', { name: /We suggest/ })).toBeVisible();
    await expect(page.getByText('What to expect, honestly')).toBeVisible();
    await expect(page.getByText(/not a forecast/)).toBeVisible();
    await shot(page, testInfo, 'a04-suggestion');
    await page.getByRole('button', { name: /^Choose / }).click();

    await acceptRiskDisclosure(page);
    await shot(page, testInfo, 'a05-link-account');
    await linkBrokerAccount(page, uniqueLogin());
    await page.getByRole('button', { name: 'Continue' }).click();

    // Choose size and plan, see every cost, go to payment
    await expect(page.getByText('What you pay')).toBeVisible();
    await expect(page.getByRole('radio', { name: /Careful/ })).toBeVisible();
    await shot(page, testInfo, 'a06-start');
    await page.getByRole('button', { name: 'Continue to payment' }).click();

    // Pay by card in the mock provider
    await expect(
      page.getByRole('button', { name: /Continue to secure card payment/ }),
    ).toBeVisible();
    await shot(page, testInfo, 'a07-checkout');
    await page.getByRole('button', { name: /Continue to secure card payment/ }).click();
    await expect(page.getByText(/Mock paystack checkout/i)).toBeVisible();
    await shot(page, testInfo, 'a08-mock-provider');
    await page.getByRole('button', { name: 'Pay successfully', exact: true }).click();
    await expect(page.getByRole('heading', { name: /You're all set/ })).toBeVisible();
    await shot(page, testInfo, 'a09-paid');

    // Home: copying has started
    await page.goto('/app');
    await expect(page.getByText('Nouveau is trading for you')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('1 strategy active')).toBeVisible();
    // The first-visit tour: finish it, then look at the plain home
    await expect(page.getByRole('dialog', { name: 'Quick tour' })).toBeVisible();
    await shot(page, testInfo, 'a10-tour');
    await page.getByRole('button', { name: 'Skip' }).click();
    await expect(page.getByRole('dialog', { name: 'Quick tour' })).toBeHidden();
    await shot(page, testInfo, 'a11-home');

    // Controls are easy to find, and Learn, Strategies and Me all open
    await expect(page.getByRole('button', { name: 'Pause Nouveau' })).toBeVisible();
    for (const [name, heading] of [
      ['Learn', 'Learn'],
      ['Strategies', 'Strategies'],
      ['Me', null],
    ]) {
      await page
        .getByRole('navigation', { name: 'Main' })
        .filter({ visible: true })
        .getByRole('link', { name, exact: true })
        .click();
      if (heading)
        await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    }
    await shot(page, testInfo, 'a12-me');
  });
});

test.describe('Pro: a trader gets the denser app and predictions', () => {
  test('sign up as a trader, link, and open predictions behind their disclaimer', async ({
    page,
    request,
  }, testInfo) => {
    const email = uniqueEmail('pro');
    await signUp(page, { email, type: 'trader' });
    await expect(page.getByRole('heading', { name: /Welcome, Ada/ })).toBeVisible();
    await expect(page.getByText('A little about how you trade')).toBeVisible();
    await shot(page, testInfo, 'p01-welcome');
    await verifyEmail(page, request, email);
    await page.getByRole('button', { name: 'Continue' }).click();

    await answerRiskQuestions(page);
    await acceptRiskDisclosure(page);
    await linkBrokerAccount(page, uniqueLogin());
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Pick your strategies' })).toBeVisible();
    await page.getByRole('link', { name: 'Browse strategies' }).click();

    // Strategies are a comparison table, not guidance cards
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByText('Max DD')).toBeVisible();
    await shot(page, testInfo, 'p02-strategies');

    // Dashboard
    await page.goto('/app');
    await expect(page.getByText('Strategy performance')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Open positions' })).toBeVisible();
    await shot(page, testInfo, 'p03-dashboard');

    // Predictions: the disclaimer comes first
    await page
      .getByRole('navigation', { name: 'Main' })
      .filter({ visible: true })
      .getByRole('link', { name: 'Predictions', exact: true })
      .click();
    await expect(page.getByRole('heading', { name: 'Before you see predictions' })).toBeVisible();
    await shot(page, testInfo, 'p04-disclaimer');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Predictions', exact: true })).toBeVisible();
    await expect(page.getByText('Not financial advice', { exact: false }).first()).toBeVisible();
    await shot(page, testInfo, 'p05-feed');
    await page.getByRole('link', { name: 'Track record' }).click();
    await expect(page.getByRole('heading', { name: 'Track record' })).toBeVisible();
    await shot(page, testInfo, 'p06-track-record');
  });

  test('the public track record and its methodology open without signing in', async ({
    page,
  }, testInfo) => {
    await page.goto('/track-record/methodology');
    await expect(page.getByText('we count the stop loss')).toBeVisible();
    await shot(page, testInfo, 'p07-methodology');
    await page.goto('/track-record');
    await expect(page.getByRole('heading', { name: 'Prediction track record' })).toBeVisible();
  });
});

test.describe('Accounts and email links', () => {
  test('forgot password: ask, follow the emailed link, set a new one, sign in with it', async ({
    page,
    request,
  }, testInfo) => {
    const email = uniqueEmail('reset');
    await signUp(page, { email, type: 'non_trader' });
    await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
    await page.evaluate(() =>
      fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }),
    );

    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgot your password?' }).click();
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send the link' }).click();
    await expect(page.getByText(/reset link is on its way/)).toBeVisible();

    const link = linkIn(await mailFor(request, email, /password/i));
    await page.goto(link);
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await shot(page, testInfo, 'r01-reset');
    await page.getByLabel('New password').fill('a-brand-new-pass-9');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText(/signed out everywhere/)).toBeVisible();

    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('a-brand-new-pass-9');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/app/);

    // The old link is single-use.
    await page.goto(link);
    await page.getByLabel('New password').fill('another-pass-12345');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  });

  test('a signed-out visitor is sent to sign in, and the marketing pages load', async ({
    page,
  }, testInfo) => {
    await page.goto('/app');
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await shot(page, testInfo, 'm01-landing');
    await page.goto('/strategies');
    await expect(page.getByRole('heading', { name: /Find a strategy/ })).toBeVisible();
    await page.goto('/no-such-page');
    await expect(page.getByRole('heading', { name: 'We could not find that page.' })).toBeVisible();
  });
});
