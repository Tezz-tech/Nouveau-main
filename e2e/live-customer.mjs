/**
 * Walks one new customer through the LIVE site: sign up, accept the risk text, connect a real broker
 * demo account, choose the strategy and pay on the (simulated) card page. Screenshots at each step.
 *
 *   SITE=https://nouveau-vhgb.onrender.com BROKER_SERVER=... BROKER_LOGIN=... BROKER_PASSWORD=... \
 *     node e2e/live-customer.mjs
 *
 * The broker details come from the environment, never from this file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'demo-recording', process.env.CUSTOMER_TAG ?? 'live');
fs.mkdirSync(OUT, { recursive: true });
const { SITE, BROKER_SERVER, BROKER_LOGIN, BROKER_PASSWORD } = process.env;
if (!SITE || !BROKER_SERVER || !BROKER_LOGIN || !BROKER_PASSWORD)
  throw new Error('Set SITE, BROKER_SERVER, BROKER_LOGIN and BROKER_PASSWORD');

const NAME = process.env.CUSTOMER_NAME ?? 'Ada Obi';
const email = process.env.CUSTOMER_EMAIL ?? `customer-${Date.now()}@example.com`;
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await context.newPage();
page.setDefaultTimeout(150_000);
let n = 0;
const shot = (name) =>
  page.screenshot({ path: path.join(OUT, `${String(++n).padStart(2, '0')}-${name}.png`) });

try {
  await page.goto(`${SITE}/signup`);
  await page.getByText('I want Nouveau to trade for me', { exact: false }).first().click();
  await page.getByLabel('Full name').fill(NAME);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('Demo-password-12');
  await shot('signup');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: new RegExp(`Welcome, ${NAME.split(' ')[0]}`) }).waitFor();
  await shot('welcome');
  await page.getByRole('button', { name: "Let's start" }).click();
  await page.getByRole('radio', { name: /Grow steadily/ }).click();
  await page.getByLabel(/About how much/).fill('500000');
  await page.getByRole('button', { name: 'Continue' }).click();
  const groups = page.locator('fieldset');
  await groups.first().waitFor();
  const total = await groups.count();
  for (let i = 0; i < total; i++) {
    const option = groups.nth(i).getByRole('radio').nth(1);
    await option.scrollIntoViewIfNeeded();
    await option.click({ timeout: 10_000, force: true });
  }
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('heading', { name: /We suggest/ }).waitFor();
  await shot('suggestion');
  await page.getByRole('button', { name: /^Choose / }).click();
  await page.getByRole('checkbox').click();
  await page.getByRole('button', { name: 'I understand and accept' }).click();
  if (process.env.SKIP_LINK) {
    // Payment-only rehearsal: no broker account yet.
    await page
      .getByRole('link', { name: /Skip for now/ })
      .or(page.getByRole('button', { name: /Skip for now/ }))
      .click();
  } else {
    await page.getByLabel('Broker server').fill(BROKER_SERVER);
    await page.getByLabel('Account number').fill(BROKER_LOGIN);
    await page.getByLabel('Trading password').fill(BROKER_PASSWORD);
    await shot('link-form');
    await page.getByRole('button', { name: 'Connect account' }).click();
    await page.getByText('Your account is connected.').waitFor({ timeout: 960_000 });
    await shot('linked');
    await page.getByRole('button', { name: 'Continue' }).click();
  }
  await page.getByText('What you pay').waitFor();
  await shot('plan');
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('button', { name: /Continue to secure card payment/ }).click();
  const where = await Promise.race([
    page
      .getByText(/Mock paystack checkout/i)
      .waitFor()
      .then(() => 'mock'),
    page.waitForURL(/paystack\./, { timeout: 90_000 }).then(() => 'paystack'),
  ]);
  if (where === 'mock') {
    await shot('checkout');
    await page.getByRole('button', { name: 'Pay successfully', exact: true }).click();
  } else {
    // Paystack's own page, TEST mode. The test card is Paystack's published one; no real money.
    await page.waitForLoadState('networkidle').catch(() => {});
    await shot('paystack-1');
    await page
      .getByText(/^\s*card\s*$/i)
      .first()
      .click({ timeout: 8000 })
      .catch(() => {});
    await page.getByPlaceholder(/0000 0000 0000 0000/).fill('4084084084084081');
    await page.getByPlaceholder(/MM ?\/ ?YY/i).fill('1230');
    await page.getByPlaceholder(/123/).fill('408');
    await shot('paystack-2');
    await page.getByRole('button', { name: /^pay/i }).click();
    await page
      .getByPlaceholder(/0000|PIN/i)
      .fill('0000', { timeout: 30_000 })
      .catch(() => {});
    await shot('paystack-3');
    await page
      .getByRole('button', { name: /pay|continue|authori[sz]e/i })
      .last()
      .click({ timeout: 8000 })
      .catch(() => {});
    await page
      .getByPlaceholder(/OTP|token|123456/i)
      .fill('123456', { timeout: 30_000 })
      .catch(() => {});
    await shot('paystack-4');
    await page
      .getByRole('button', { name: /pay|continue|authori[sz]e/i })
      .last()
      .click({ timeout: 8000 })
      .catch(() => {});
    await page.waitForURL((u) => u.href.startsWith(SITE), { timeout: 120_000 });
  }
  await page.getByRole('heading', { name: /You're all set/ }).waitFor();
  await shot('paid');
  if (process.env.SKIP_LINK) {
    console.log(`payment OK for ${email} (no broker account linked)`);
    await browser.close();
    process.exit(0);
  }
  await page.goto(`${SITE}/app`);
  await page.getByText('Nouveau is trading for you').waitFor({ timeout: 120_000 });
  await shot('home');
  console.log(`customer ready: ${email}`);
} catch (err) {
  await shot('FAILED').catch(() => {});
  console.error('FAILED:', err.message.split('\n')[0]);
  process.exitCode = 1;
} finally {
  await browser.close();
}
