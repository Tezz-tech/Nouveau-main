/* global document, localStorage, addEventListener */
/**
 * Records the whole AI demo on the LIVE site as one captioned video:
 *   1. Admin: economic calendar -> connect the AI's demo account -> the AI plans the day from the
 *      calendar (shows how it wants to enter) -> offer it to customers as a strategy.
 *   2. Customer: signs up, connects a second demo account, pays for the strategy (simulated card page).
 *   3. Admin: the AI places a trade; the customer's account copies it; "Close and learn" shows the lesson.
 *
 *   SITE=https://nouveau-vhgb.onrender.com \
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... \
 *   AGENT_SERVER=Exness-MT5Trial10 AGENT_LOGIN=486428822 AGENT_PASSWORD=... \
 *   CUSTOMER_SERVER=Exness-MT5Trial9 CUSTOMER_LOGIN=477984299 CUSTOMER_PASSWORD=... \
 *   node e2e/record-live.mjs [--from=2] [--to=1]  -> demo-recording/live-video/*.webm
 *
 * Passwords come from the environment, never from this file. Both broker accounts must be DEMO.
 * Slow broker connections are narrated on screen, so waits do not look like a freeze.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'demo-recording', 'live-video');
fs.mkdirSync(path.join(OUT, 'raw'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true });

const need = [
  'SITE',
  'ADMIN_EMAIL',
  'ADMIN_PASSWORD',
  'AGENT_SERVER',
  'AGENT_LOGIN',
  'AGENT_PASSWORD',
  'CUSTOMER_SERVER',
  'CUSTOMER_LOGIN',
  'CUSTOMER_PASSWORD',
];
const missing = need.filter((k) => !process.env[k]);
if (missing.length) throw new Error(`Set: ${missing.join(', ')}`);
const E = process.env;
const SITE = E.SITE.replace(/\/+$/, '');
const email = E.CUSTOMER_EMAIL ?? `customer-${Date.now()}@example.com`;
const SIM = Boolean(process.env.SIMULATED);
const FROM = Number(process.argv.find((a) => a.startsWith('--from='))?.slice(7) ?? 1);

const OVERLAY = () => {
  const make = () => {
    if (document.getElementById('nv-cap')) return;
    const cap = document.createElement('div');
    cap.id = 'nv-cap';
    cap.style.cssText =
      'position:fixed;left:50%;transform:translateX(-50%);bottom:16px;max-width:86%;background:rgba(8,14,30,.94);color:#fff;font:600 21px/1.35 system-ui,Segoe UI,sans-serif;padding:12px 22px;border-radius:12px;z-index:2147483647;text-align:center;border:1px solid #d4af37;pointer-events:none;box-shadow:0 8px 28px rgba(0,0,0,.45);display:none';
    const cur = document.createElement('div');
    cur.id = 'nv-cur';
    cur.style.cssText =
      'position:fixed;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:3px solid #d4af37;background:rgba(212,175,55,.25);z-index:2147483647;pointer-events:none;left:-50px;top:-50px';
    document.documentElement.append(cap, cur);
    addEventListener('mousemove', (e) => {
      cur.style.left = e.clientX + 'px';
      cur.style.top = e.clientY + 'px';
    });
  };
  setInterval(() => {
    make();
    const t = localStorage.getItem('__cap') || '';
    const cap = document.getElementById('nv-cap');
    if (cap && cap.textContent !== t) cap.textContent = t;
    if (cap) cap.style.display = t ? 'block' : 'none';
  }, 120);
};

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: path.join(OUT, 'raw'), size: { width: 1280, height: 720 } },
});
await context.addInitScript(OVERLAY);
const page = await context.newPage();
page.setDefaultTimeout(60_000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let shots = 0;
const shot = (name) =>
  page
    .screenshot({
      path: path.join(OUT, 'shots', `${String(++shots).padStart(2, '0')}-${name}.png`),
    })
    .catch(() => {});
const say = async (text, ms = 3200) => {
  await page.evaluate((t) => localStorage.setItem('__cap', t), text).catch(() => {});
  await sleep(ms);
};
const go = async (p) => {
  await page.goto(SITE + p);
  await sleep(1000);
};
const mouseTo = async (loc) => {
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 20 });
  await sleep(300);
};
const click = async (loc) => {
  await mouseTo(loc);
  await loc.click();
  await sleep(700);
};
const type = async (loc, text, delay = 40) => {
  await mouseTo(loc);
  await loc.click();
  await loc.pressSequentially(text, { delay });
};
const fillSecret = async (loc, text) => {
  await mouseTo(loc);
  await loc.fill(text); // not typed slowly: nothing to read on screen, just dots
};
/** Wait for something slow while keeping a caption on screen. */
async function waitFor(loc, caption, timeout) {
  await say(caption, 600);
  await loc.first().waitFor({ timeout });
}

async function adminSignIn() {
  await go('/admin');
  const emailBox = page.getByLabel('Email');
  // The page loads in pieces: wait until either the sign-in form or the admin menu is really there.
  await emailBox
    .or(page.getByText('Sign out', { exact: true }))
    .first()
    .waitFor();
  if (await emailBox.isVisible().catch(() => false)) {
    await type(emailBox, E.ADMIN_EMAIL);
    await fillSecret(page.getByLabel('Password'), E.ADMIN_PASSWORD);
    await click(page.getByRole('button', { name: 'Sign in' }));
  }
  await page.getByText('Sign out', { exact: true }).first().waitFor();
  await sleep(1000);
}

const TO = Number(process.argv.find((a) => a.startsWith('--to='))?.slice(5) ?? 9);
const part = (n) => n >= FROM && n <= TO;

try {
  // ---------------- 1. Admin: calendar, connect the AI, plan, offer ----------------
  if (part(1)) {
    await adminSignIn();
    if (SIM)
      await say(
        'Demo: the broker accounts in this video are simulated. The AI and the economic calendar are real.',
        5500,
      );
    await go('/admin/calendar');
    await say(
      'Every day the system pulls the economic calendar: the news that can move the market.',
      4500,
    );
    await shot('calendar');

    await go('/admin/agent');
    await say('This is the AI agent. It trades a demo account, so no real money is at risk.', 4000);
    await type(page.getByLabel(/Server/), E.AGENT_SERVER);
    await type(page.getByLabel(/Login/), E.AGENT_LOGIN);
    await fillSecret(page.getByLabel('Trading password'), E.AGENT_PASSWORD);
    await shot('agent-form');
    await click(page.getByRole('button', { name: 'Connect' }));
    await waitFor(
      page.getByText('connected', { exact: true }),
      'Connecting to the broker. The first connection can take a couple of minutes.',
      480_000,
    );
    await say('Connected. It is a demo account, and the AI refuses to touch a real one.', 3500);
    await shot('agent-connected');

    await click(page.getByRole('button', { name: /Plan the day/ }));
    await waitFor(
      page.getByText('How it would enter'),
      'The AI reads today’s calendar and works out its plan for each market.',
      180_000,
    );
    await say(
      'For each market it says which way it leans, how sure it is, and how it would enter.',
      5000,
    );
    await page.getByText('How it would enter').first().scrollIntoViewIfNeeded();
    await shot('plan');
    await sleep(3000);

    await click(page.getByRole('button', { name: /Offer the AI as a strategy/ }));
    await waitFor(
      page.getByText(/Offered to customers as the strategy/),
      'Now the AI is offered to customers as a strategy they can copy.',
      240_000,
    );
    await shot('offered');
    await sleep(2500);
  }

  // ---------------- 2. Customer: sign up, link a demo account, pay ----------------
  if (part(2)) {
    await context.clearCookies();
    await page.evaluate(() => localStorage.clear()).catch(() => {});
    await go('/signup');
    await say('Now the customer’s side. A new customer signs up.', 3000);
    await click(page.getByText('I want Nouveau to trade for me', { exact: false }).first());
    await type(page.getByLabel('Full name'), 'Ada Obi');
    await type(page.getByLabel('Email'), email);
    await fillSecret(page.getByLabel('Password'), 'Demo-password-12');
    await click(page.getByRole('button', { name: 'Create account' }));
    await page.getByRole('heading', { name: /Welcome, Ada/ }).waitFor();
    await click(page.getByRole('button', { name: "Let's start" }));
    await click(page.getByRole('radio', { name: /Grow steadily/ }));
    await type(page.getByLabel(/About how much/), '500000');
    await click(page.getByRole('button', { name: 'Continue' }));
    const groups = page.locator('fieldset');
    await groups.first().waitFor();
    for (let i = 0; i < (await groups.count()); i++) {
      const option = groups.nth(i).getByRole('radio').nth(1);
      await option.scrollIntoViewIfNeeded();
      await option.click({ force: true });
      await sleep(250);
    }
    await click(page.getByRole('button', { name: 'Continue' }));
    await page.getByRole('heading', { name: /We suggest/ }).waitFor();
    await say('The app asks a few plain questions, then suggests a strategy.', 3500);
    await click(page.getByRole('button', { name: /^Choose / }));
    await click(page.getByRole('checkbox'));
    await click(page.getByRole('button', { name: 'I understand and accept' }));

    await say(
      'The customer links their own broker account. Their money stays with the broker.',
      3500,
    );
    await type(page.getByLabel('Broker server'), E.CUSTOMER_SERVER);
    await type(page.getByLabel('Account number'), E.CUSTOMER_LOGIN);
    await fillSecret(page.getByLabel('Trading password'), E.CUSTOMER_PASSWORD);
    await click(page.getByRole('button', { name: 'Connect account' }));
    await waitFor(
      page.getByText('Your account is connected.'),
      'Connecting the customer’s demo account. This takes a minute or two.',
      540_000,
    );
    await shot('customer-linked');
    await say('Connected.', 1500);
    await click(page.getByRole('button', { name: 'Continue' }));
    await page.getByText('What you pay').waitFor();
    await say(
      'The price is shown up front: a monthly fee, plus a share of profit only when there is profit.',
      5000,
    );
    await shot('plan-page');
    await click(page.getByRole('button', { name: 'Continue to payment' }));
    await click(page.getByRole('button', { name: /Continue to secure card payment/ }));
    await page.getByText(/Mock paystack checkout/i).waitFor();
    await say('This is the card page. Here it is simulated, so no real money moves.', 3500);
    await click(page.getByRole('button', { name: 'Pay successfully', exact: true }));
    await page.getByRole('heading', { name: /You're all set/ }).waitFor();
    await shot('paid');
    await say('Paid. The strategy is now set up on the customer’s account.', 3500);
    await go('/app');
    await waitFor(
      page.getByText('Nouveau is trading for you'),
      'The customer’s home page: Nouveau is trading for them.',
      120_000,
    );
    await shot('customer-home');
    await sleep(2500);
  }

  // ---------------- 3. Admin: the AI trades, the customer copies, the AI learns ----------------
  if (part(3)) {
    await context.clearCookies();
    await page.evaluate(() => localStorage.clear()).catch(() => {});
    await adminSignIn();
    await go('/admin/agent');
    await say('Back on the admin side. We ask the AI to place a practice trade.', 3500);
    await click(page.getByLabel(/Practice trade/));
    await click(page.getByRole('button', { name: 'Let the AI trade now' }));
    await waitFor(
      page.getByRole('button', { name: 'Close and learn' }),
      'The AI is reading the market and the calendar, then deciding.',
      240_000,
    );
    await say('It placed a trade. Here is its reasoning, its stop loss and its target.', 6000);
    await shot('ai-trade');

    await say(
      'Every customer copying this strategy gets the same trade on their own account.',
      4000,
    );
    // Give the copy a moment, then show the customer's side.
    await sleep(SIM ? 45_000 : 20_000);
    await context.clearCookies();
    await page.evaluate(() => localStorage.clear()).catch(() => {});
    await go('/login');
    await type(page.getByLabel('Email'), email);
    await fillSecret(page.getByLabel('Password'), 'Demo-password-12');
    await click(page.getByRole('button', { name: 'Sign in' }));
    await page.waitForURL(/\/app/);
    await say('The customer’s account: the trade copied across from the AI.', 3000);
    await go('/app/activity');
    await sleep(6000);
    await shot('customer-activity');

    await context.clearCookies();
    await page.evaluate(() => localStorage.clear()).catch(() => {});
    await adminSignIn();
    await go('/admin/agent');
    await say('Now we close the trade. The AI writes down what it learned.', 3500);
    await click(page.getByRole('button', { name: 'Close and learn' }).first());
    await waitFor(page.getByText(/What it learned/), 'The AI is reviewing what happened.', 240_000);
    await page
      .getByText(/What it learned/)
      .first()
      .scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 260); // lift the lesson clear of the caption bar
    await sleep(800);
    await say(
      'That lesson is read before its next decision, so it improves with every trade.',
      6000,
    );
    await shot('lesson');
    await say('That is the whole loop: calendar, plan, trade, copy, learn.', 4500);
  }
  console.log(`Recorded. Customer used: ${email}`);
} catch (err) {
  await shot('FAILED');
  console.error('FAILED:', err.message.split('\n')[0]);
  process.exitCode = 1;
} finally {
  const video = page.video();
  await context.close();
  await browser.close();
  if (video) {
    const dest = path.join(
      OUT,
      `ai-demo-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.webm`,
    );
    await video.saveAs(dest).catch(() => {});
    console.log('Video:', dest);
  }
}
