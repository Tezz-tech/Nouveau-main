/* global document, window, localStorage, addEventListener */
/**
 * Records the whole demo as one video: a customer signs up and pays, the admin builds and approves
 * a strategy and a bot, the bot fires a signal through the AI review, the long-standing customer pays
 * a performance fee, and then things are made to go wrong to show what the system does.
 *
 *   npm run demo            (in one terminal, wait for "demo story")
 *   node e2e/record-demo.mjs [--scenes=1,2,3]      -> demo-recording/nouveau-demo.webm
 *
 * Captions are drawn on the page so the video makes sense without sound. Everything shown is simulated
 * except the software itself.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { generateSync } = createRequire(path.join(root, 'server/package.json'))('otplib');
const run = promisify(execFile);
const SITE = 'http://localhost:5173';
const MAIL = 'http://localhost:4101';
const OUT = path.join(root, 'demo-recording');
const ADMIN_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const ONLY = process.argv
  .find((a) => a.startsWith('--scenes='))
  ?.slice(9)
  .split(',')
  .map(Number);
const FAST = process.argv.includes('--fast'); // shorter pauses, for rehearsing
const SHOTS = process.argv.includes('--shots'); // a screenshot at every caption, to check the frames
let shotN = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, FAST ? ms / 4 : ms));
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(path.join(OUT, 'debug'), { recursive: true });

// ---------- drawn on every page: the caption bar and a visible cursor ----------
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
      'position:fixed;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:3px solid #d4af37;background:rgba(212,175,55,.25);z-index:2147483647;pointer-events:none;left:-50px;top:-50px;transition:transform .08s';
    document.documentElement.append(cap, cur);
    addEventListener('mousemove', (e) => {
      cur.style.left = e.clientX + 'px';
      cur.style.top = e.clientY + 'px';
    });
    addEventListener('mousedown', () => (cur.style.transform = 'scale(.7)'));
    addEventListener('mouseup', () => (cur.style.transform = 'scale(1)'));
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
page.setDefaultTimeout(45_000);

const say = async (text, ms = 3500) => {
  await page.evaluate((t) => localStorage.setItem('__cap', t), text).catch(() => {});
  await sleep(Math.min(ms, SHOTS ? 600 : ms));
  if (SHOTS)
    await page
      .screenshot({ path: path.join(OUT, 'debug', `s${String(++shotN).padStart(3, '0')}.png`) })
      .catch(() => {});
};
const hush = () => page.evaluate(() => localStorage.removeItem('__cap')).catch(() => {});
const go = async (url) => {
  await page.goto(url.startsWith('http') ? url : SITE + url);
  await sleep(900);
};
const mouseTo = async (loc) => {
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: FAST ? 4 : 22 });
  await sleep(350);
};
const click = async (loc) => {
  await mouseTo(loc);
  await loc.click();
  await sleep(700);
};
const type = async (loc, text) => {
  await mouseTo(loc);
  await loc.click();
  await loc.pressSequentially(text, { delay: FAST ? 5 : 45 });
  await sleep(300);
};
const scroll = async (times = 4, dy = 420) => {
  for (let i = 0; i < times; i++) {
    await page.mouse.wheel(0, dy);
    await sleep(700);
  }
};
const top = () => page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
const signOut = async () => {
  await context.clearCookies();
  await page.evaluate(() => localStorage.removeItem('__cap')).catch(() => {});
  await go('/login');
};
let lastStep = -1;
/** A fresh 6-digit code. The app refuses a code it has already accepted, so wait for the next window. */
async function adminCode() {
  const step = () => Math.floor(Date.now() / 30_000);
  while (step() === lastStep || 30 - (Math.floor(Date.now() / 1000) % 30) < 6)
    await new Promise((r) => setTimeout(r, 500));
  lastStep = step();
  return generateSync({ secret: ADMIN_SECRET });
}
async function login(email, password, { code } = {}) {
  await go('/login');
  await type(page.getByLabel('Email'), email);
  await type(page.getByLabel('Password'), password);
  await click(page.getByRole('button', { name: 'Sign in' }));
  if (code) {
    await type(page.getByLabel('6-digit code'), await adminCode());
    await click(page.getByRole('button', { name: 'Sign in' }));
  }
  await page.waitForURL(/\/(app|admin)/);
  await sleep(1200);
}
const loginAdmin = () => login('admin@nouveau.local', 'admin-password-1', { code: true });
/** Already signed in as the admin (the previous scene), or sign in now. */
const needAdmin = async () => {
  await go('/admin');
  await sleep(800);
  if (page.url().includes('/login')) await loginAdmin();
};
const loginInvestor = () => login('investor@nouveau.local', 'demo-password-1');
async function mailFor(to, subject) {
  for (let i = 0; i < 40; i++) {
    const mails = await (await fetch(`${MAIL}/?to=${encodeURIComponent(to)}`)).json();
    const hit = mails.reverse().find((m) => subject.test(m.subject));
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`No email to ${to}`);
}
const demoFail = async (what) =>
  (await (await fetch(`${MAIL.replace('4101', '4101')}/demo/${what}`)).json()).message;
const adminNav = async (name) => {
  await click(
    page
      .getByRole('navigation', { name: 'Admin' })
      .filter({ visible: true })
      .getByRole('link', { name, exact: true }),
  );
  await sleep(1200);
};

// ---------- scenes ----------
const scenes = {
  1: async () => {
    await go('/');
    await say(
      'Nouveau: copy-trading for people who want a strategy trading for them. Customers keep their money in their own broker account.',
      5500,
    );
    await scroll(3, 520);
    await say(
      'Each strategy shows its worst month and biggest drop right next to its return.',
      4500,
    );
    await scroll(3, 520);
    await hush();
    await go('/strategies');
    await say(
      'Customers can compare strategies by risk. (The history on this site is simulated and labelled as sample data.)',
      5500,
    );
    await scroll(2, 400);
    await top();
    await click(page.getByRole('link', { name: /Gold Steady/ }).first());
    await say('Every strategy page is honest about a bad month, not just the good ones.', 4500);
    await scroll(4, 450);
    await hush();
  },

  2: async () => {
    const email = `owner-demo-${Date.now()}@example.com`;
    await go('/signup');
    await say(
      'A new customer creates an account. They say whether they want Nouveau to trade for them, or whether they trade themselves.',
      5500,
    );
    await click(page.getByText('I want Nouveau to trade for me', { exact: false }).first());
    await type(page.getByLabel('Full name'), 'Ada Obi');
    await type(page.getByLabel('Email'), email);
    await type(page.getByLabel('Password'), 'demo-password-1');
    await click(page.getByRole('button', { name: 'Create account' }));
    await page.getByRole('heading', { name: /Welcome, Ada/ }).waitFor();
    await say('Setup is a guided wizard, not a dashboard full of numbers.', 3500);
    // email verification: the app "sent" a link; open it in this same tab
    const link = (await mailFor(email, /Verify your email/)).text.match(/https?:\/\/\S+/)[0];
    await say('They verify their email from the link we send.', 2500);
    await go(link);
    await page.getByText('Your email is verified').waitFor();
    await say('Email verified.', 2500);
    await go('/app');
    await click(page.getByRole('button', { name: "Let's start" }));
    await click(page.getByRole('radio', { name: /Grow steadily/ }));
    await type(page.getByLabel(/About how much/), '500000');
    await say('Goal and amount: grow steadily, with 500,000 naira.', 3000);
    await click(page.getByRole('button', { name: 'Continue' }));
    await say('A few plain questions about how much risk they can take.', 3500);
    const groups = page.locator('fieldset');
    for (let i = 0; i < (await groups.count()); i++)
      await click(groups.nth(i).getByRole('radio').nth(1));
    await click(page.getByRole('button', { name: 'Continue' }));
    await page.getByRole('heading', { name: /We suggest/ }).waitFor();
    await say(
      "The suggestion is explained in plain words, in the customer's own naira, with the worst month shown honestly. It is not a forecast.",
      7000,
    );
    await scroll(3, 400);
    await click(page.getByRole('button', { name: /^Choose / }));
    await say('Before anything else, they must read and accept the risk disclosure.', 4000);
    await click(page.getByRole('checkbox'));
    await click(page.getByRole('button', { name: 'I understand and accept' }));
    await say(
      'Next they connect their broker account. Their money stays at the broker. We use the password once and never store it.',
      6500,
    );
    await type(page.getByLabel('Broker server'), 'Mock-Live01');
    await type(
      page.getByLabel('Account number'),
      String(800000 + Math.floor(Math.random() * 190000)),
    );
    await type(page.getByLabel('Trading password'), 'mock-trading-password');
    await click(page.getByRole('button', { name: 'Connect account' }));
    await page.getByText('Your account is connected.').waitFor({ timeout: 40_000 });
    await say(
      'Connected. (In the demo the broker is simulated; this is the step the MetaApi token makes real.)',
      5000,
    );
    await click(page.getByRole('button', { name: 'Continue' }));
    await page.getByText('What you pay').waitFor();
    await say('The customer chooses how bold to be, and sees every cost before paying.', 5500);
    await click(page.getByRole('radio', { name: /Balanced/ }).first()).catch(() => {});
    await scroll(2, 350);
    await click(page.getByRole('button', { name: 'Continue to payment' }));
    await say('They pay by card (crypto is also offered).', 3500);
    await click(page.getByRole('button', { name: /Continue to secure card payment/ }));
    await page.getByText(/Mock paystack checkout/i).waitFor();
    await say(
      'This is the simulated card page. In production it is Paystack. We choose the outcome: paid.',
      5000,
    );
    await click(page.getByRole('button', { name: 'Pay successfully', exact: true }));
    await page.getByRole('heading', { name: /You're all set/ }).waitFor();
    await say('Paid. The strategy is now copying onto their account.', 4000);
    await go('/app');
    await page.getByText('Nouveau is trading for you').waitFor({ timeout: 40_000 });
    await sleep(1500);
    if (
      await page
        .getByRole('dialog', { name: 'Quick tour' })
        .isVisible()
        .catch(() => false)
    ) {
      await say('A short first-visit tour explains the screen.', 3500);
      await click(page.getByRole('button', { name: 'Skip' }));
    }
    await say(
      'Home is one big number and one sentence: Nouveau is trading for you. Trades appear here in plain words.',
      6000,
    );
    await sleep(15_000);
    await say('Trades are copied onto their account as the strategy trades.', 4000);
    await scroll(2, 400);
    await hush();
    await page
      .getByRole('navigation', { name: 'Main' })
      .filter({ visible: true })
      .getByRole('link', { name: 'Learn', exact: true })
      .click();
    await say('There are plain-language guides too.', 3500);
    await go('/app/subscriptions');
    await say('They can pause, resume or cancel any time.', 4500);
    await hush();
  },

  3: async () => {
    await signOut();
    await loginAdmin();
    await say(
      "Now the owner's side: the admin app. Admins sign in with a password and a 6-digit code.",
      4500,
    );
    await say('Overview: customers, monthly revenue, bots and anything needing attention.', 5000);
    await scroll(2, 350);
    await top();
    await adminNav('Strategy Studio');
    await say(
      "Strategy Studio: this is where the master trader's rules go in. Rules, not code.",
      5000,
    );
    await type(
      page.getByLabel(/In plain words/),
      'Buy gold pullbacks to the 20 moving average in an uptrend during London hours, risk half a percent per trade.',
    );
    await say(
      'The owner can describe a strategy in plain English and the AI drafts the rules.',
      4500,
    );
    await click(page.getByRole('button', { name: 'Draft rules' }));
    await page.getByRole('button', { name: 'Save as draft' }).waitFor({ timeout: 40_000 });
    await say(
      'The draft opens as an unsaved draft. A person must read every rule. The AI cannot approve anything.',
      6000,
    );
    await scroll(4, 420);
    await click(page.getByRole('button', { name: 'Save as draft' }));
    await page.getByRole('button', { name: 'Test on past prices' }).waitFor();
    await say(
      'Saved. The rules are restated in plain words so the owner can check them against what they meant.',
      6000,
    );
    await click(page.getByRole('button', { name: 'Test on past prices' }));
    await page.getByText('Test on past prices').nth(1).waitFor({ timeout: 40_000 });
    await say(
      "The test shows win rate, biggest drop and warnings. It says clearly when results are on simulated prices and can't be trusted.",
      7500,
    );
    await scroll(4, 420);
    await click(page.getByRole('button', { name: 'Approve for bots' }));
    await say('Only a super admin can approve, and only after a test of these exact rules.', 5000);
    await top();
    await sleep(500);
    await adminNav('Bots and kill switches');
    await say(
      "Bots: each bot trades one strategy's master account. The demo bot is online, running on rules, in paper mode.",
      6000,
    );
    await type(page.locator('input[name="name"]'), 'Gold Steady bot');
    await page
      .locator('select[name="strategy"]')
      .selectOption({ label: 'Gold Steady' })
      .catch(() => {});
    await say('Creating a bot for the Gold Steady strategy.', 3000);
    await click(page.getByRole('button', { name: /Create bot/ }));
    await page.getByText('Copy these now').waitFor();
    await say("The bot's key and secret are shown once, so nothing is stored in the open.", 5500);
    await click(page.getByRole('button', { name: 'I have saved them' }));
    await hush();
  },

  4: async () => {
    await needAdmin();
    await go('/admin/studio');
    await scroll(7, 600);
    await say(
      'Every bot starts in paper mode: it publishes predictions and places no orders. Demo and live need a typed confirmation.',
      7000,
    );
    await say('Now the bot finds a trade setup. Watch the next panel.', 3500);
    const { stdout } = await run(process.execPath, [path.join(root, 'bots/src/demo-signal.js')], {
      cwd: root,
    });
    console.log(stdout);
    await page.reload();
    await sleep(1500);
    await scroll(8, 650);
    await say(
      'The log shows what the bot saw, what the AI said and why, and what happened. The AI can only keep a trade, shrink it or skip it, never make it bigger.',
      8000,
    );
    await go('/admin/predictions');
    await say(
      'The prediction is published and graded by fixed rules, wins and losses alike.',
      5000,
    );
    await hush();
  },

  5: async () => {
    await needAdmin();
    await adminNav('Subscriptions');
    await say('Where the money goes: every subscription...', 3500);
    await adminNav('Payments');
    await say('...every payment, with the exchange rate used...', 3500);
    await adminNav('Fee statements');
    await say('...and the performance-fee statements for each customer.', 4500);
    await hush();
  },

  6: async () => {
    await signOut();
    await loginInvestor();
    await say(
      'Meet Chidi, a customer with a month of history. Balance, running strategy, recent trades.',
      5500,
    );
    await scroll(3, 380);
    await top();
    await go('/app/billing');
    await say('Billing: his plan, and the performance fee for last month.', 4500);
    await scroll(3, 380);
    await click(page.getByRole('link', { name: 'Pay', exact: true }).first());
    await page
      .getByText(/Performance fee,/)
      .first()
      .waitFor();
    await say(
      '12 trades, 880 dollars of profit, 25 percent fee: 220 dollars. Every trade is itemised and the statement never changes after it is issued.',
      8000,
    );
    await scroll(3, 380);
    await click(page.getByRole('button', { name: 'Pay by card' }));
    await page.getByText(/Mock paystack checkout/i).waitFor();
    await say('Paying the fee by card (simulated provider).', 3500);
    await click(page.getByRole('button', { name: 'Pay successfully', exact: true }));
    await sleep(2500);
    await say(
      'Paid. The fee is only charged on profit above his previous best, so no fee is taken for just getting back to even.',
      6500,
    );
    await hush();
  },

  7: async () => {
    await go('/app');
    await say('Now: what happens when things go wrong. First, a winning and a losing trade.', 4500);
    console.log(await demoFail('win'));
    await sleep(6000);
    console.log(await demoFail('loss'));
    await say('Wins and losses both appear in plain words. Nothing is hidden.', 5000);
    await sleep(6000);
    await top();
    await signOut();
    await loginAdmin();
    await adminNav('Bots and kill switches');
    await say(
      "The owner's emergency button: halt a strategy. Every subscriber on it is paused and told why.",
      6000,
    );
    const card = page.locator('section', { hasText: 'Gold Steady bot' }).first();
    await click(card.getByRole('button', { name: /Halt \(pauses subscribers\)/ }));
    await type(page.getByLabel(/Type .* to confirm/), 'Gold Steady');
    await type(page.getByLabel(/Reason/), 'Demo: halting to show the kill switch');
    await click(
      page
        .getByRole('alertdialog')
        .getByRole('button')
        .filter({ hasNotText: /Cancel/ })
        .first(),
    );
    await say(
      'Halted. The bot is told to stop and subscribers are paused and notified. Everything is audited.',
      6000,
    );
    await signOut();
    await loginInvestor();
    await go('/app/notifications');
    await say(
      'The customer sees it straight away: "paused for safety", their money untouched in their broker account.',
      6500,
    );
    await signOut();
    await loginAdmin();
    await adminNav('Bots and kill switches');
    const card2 = page.locator('section', { hasText: 'Gold Steady bot' }).first();
    await click(card2.getByRole('button', { name: /Back to normal/ }));
    await type(page.getByLabel(/Type .* to confirm/), 'Gold Steady');
    await type(page.getByLabel(/Reason/), 'Demo: lifting the halt');
    await click(
      page
        .getByRole('alertdialog')
        .getByRole('button')
        .filter({ hasNotText: /Cancel/ })
        .first(),
    );
    await say('Lifted: exactly the subscribers this halt paused are restarted.', 5000);
    console.log(await demoFail('stopout'));
    await say("Next: a customer's own loss limit is hit, so copying pauses by itself.", 4500);
    await sleep(14_000);
    await signOut();
    await loginInvestor();
    await go('/app/notifications');
    await say(
      '"Paused to protect your account." The customer decides when to restart. The admin sees the reason too.',
      7000,
    );
    await go('/app/subscriptions');
    await sleep(3500);
    await hush();
  },

  8: async () => {
    await signOut();
    await loginAdmin();
    await adminNav('Audit log');
    await say(
      'Every action above is in the audit log: who did what, and the before and after.',
      6000,
    );
    await hush();
    await go('/');
    await say(
      'That is the whole system. Next step: the MetaApi token connects real broker accounts, then paper trading on real prices, a broker demo account, and a small live account.',
      11_000,
    );
    await hush();
  },
};

// ---------- run ----------
const order = Object.keys(scenes).map(Number);
let failed = null;
for (const n of order) {
  if (ONLY && !ONLY.includes(n)) continue;
  console.log(`scene ${n}...`);
  try {
    await scenes[n]();
  } catch (err) {
    failed = { n, err };
    console.error(`scene ${n} failed: ${err.message.split('\n')[0]}`);
    await page.screenshot({ path: path.join(OUT, 'debug', `scene-${n}.png`) }).catch(() => {});
    break;
  }
}
const video = page.video();
await context.close();
await browser.close();
const file = await video.path();
const dest = path.join(OUT, ONLY ? 'rehearsal.webm' : 'nouveau-demo.webm');
fs.copyFileSync(file, dest);
console.log(`video: ${dest} (${(fs.statSync(dest).size / 1e6).toFixed(1)} MB)`);
if (failed) process.exit(1);
