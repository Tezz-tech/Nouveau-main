# Manual testing walkthrough

Everything here runs on your machine with **fake money and fake brokers**: no keys, no real accounts.
Automated tests cover the logic; this walkthrough is for what only a person can judge: whether it
reads well, feels right and makes sense on a phone. Note anything odd as you go.

> Presenting to a client? Use `docs/DEMO_SCRIPT.md`: it has the story, the exact commands and the failure scenarios.

## Start

```
npm run demo
```

Wait for `ready`. Then open **http://localhost:5173**. Everything is wiped when you stop it.

| What                | Where                                                                        |
| ------------------- | ---------------------------------------------------------------------------- |
| The website         | http://localhost:5173                                                        |
| Emails the app sent | http://localhost:4101 (JSON; find the link in the `text` field)              |
| Ready-made customer | `demo@nouveau.local` / `demo-password-1`                                     |
| Admin               | `admin@nouveau.local` / `admin-password-1` (set up 2FA first, see section 6) |

Test on a **real phone** too: connect it to the same Wi-Fi and open `http://<your computer's IP>:5173`
(you may need to allow it through the firewall). Otherwise use the browser's phone view (F12, then the
phone icon).

In the mock provider pages you choose what the "bank" does, so every outcome can be tried.

## 1. Autopilot journey (about 10 minutes)

Use a private window. Sign up as **"I want Nouveau to trade for me"**.

- [ ] The sign-up page explains the two choices clearly. Country is a list.
- [ ] You land in a **setup wizard**, not a dashboard. The progress bar moves.
- [ ] Open the emails page (4101), copy the "Verify your email" link, open it. It says verified.
- [ ] Goal and amount: pick "Grow steadily", enter 500000 naira.
- [ ] Risk questions: answer honestly. Is anything confusing?
- [ ] **Suggestion screen**: is the strategy explained in words you would understand? Do the
      "best month / worst month / biggest fall" figures in naira feel honest and not salesy?
- [ ] Risk disclosure: you cannot continue without ticking the box.
- [ ] Link broker: any server name, a number of 3 to 12 digits (e.g. 123456), any password.
      Progress ticks through, then "Connected". Try the failure paths too: see the list in
      `docs/METAAPI.md` for inputs that fail, and check the messages tell you what to do.
- [ ] Start screen: choose Careful, Balanced, Bold. The preview sentence changes. **Every cost is
      shown before you pay.**
- [ ] Pay by card. On the mock page choose **"Pay successfully"**. You return to "You're all set".
- [ ] Home: one big number, "Nouveau is trading for you", a first-visit tour (try Next, Back, Skip, Esc).
- [ ] Wait about a minute. Trades appear under "What happened lately" in plain sentences.
- [ ] Tap an underlined word (Drawdown). A short explanation opens. Esc closes it.
- [ ] **Pause Nouveau** asks you to confirm and explains consequences. Pause, then resume it from
      Me, My strategies.
- [ ] Learn: open each guide. Is anything unclear, or too much like advice?

## 2. Payment outcomes

On a second subscription (Strategies, pick another, Start):

- [ ] Card **"Card declined"**: you get a calm message and can try again.
- [ ] Card **"Pay successfully (this card declines on renewal)"**: this saves a card that will fail
      later. Leave it for section 4.
- [ ] Crypto: choose a coin. You see an address, QR code, exact amount and a countdown.
- [ ] Mock page **"Pay too little"**: the screen tells you how much is missing, and stays open.
      Then **"Pay in full"**: it completes.
- [ ] **"Pay too much"** and **"Let it expire"**: sensible messages, nothing broken.
- [ ] Billing page: payment history shows each attempt with the naira rate used.

## 3. Pro journey (about 10 minutes)

New private window, sign up as **"I trade myself"**.

- [ ] The wizard is shorter and asks how you trade. No goal step.
- [ ] After linking, "Pick your strategies" leads to a **table** of strategies, not cards.
- [ ] Dashboard is denser: balance, equity, floating, strategy table, open positions, live feed.
- [ ] Me, Settings, Experience: switch to **Autopilot** and back. Does the app genuinely change?
- [ ] **Predictions** (Pro only): the disclaimer comes first. Accept it.
- [ ] You see a "delayed preview" notice and an option to buy live access. Pay by card (mock) and
      the notice goes away.
- [ ] To see predictions at all, run the demo bot (section 6) and wait.
- [ ] Open a prediction: chart with entry, stop loss and take-profit lines drawn on it, the reason,
      confidence, countdown. "Not financial advice" is on every prediction screen.
- [ ] Watchlist and alerts: add a symbol, set minimum confidence.
- [ ] Track record: figures plus a list that includes losses and expiries. Methodology page opens
      without signing in (http://localhost:5173/track-record/methodology).
- [ ] In Autopilot mode, there is **no trace** of predictions anywhere.

## 4. Fees, renewals and pausing

These happen on a schedule. To speed them up use the demo customer, which already has a card:

- [ ] Sign in as `demo@nouveau.local`. Billing shows saved cards and subscriptions.
- [ ] Turn auto-renew off and on. Read the wording.
- [ ] Billing, Performance fees: statements appear after a month ends. To see one now, give the
      demo customer a finished month of trades: `npm run simulate:month -w server -- demo@nouveau.local`
      (it needs a running subscription, and is refused outside simulated mode). Then open Billing.

## 5. Accounts and security

- [ ] Sign out. "Forgot your password?": the reset email arrives (4101); the link works once.
- [ ] Settings, Security: change password; turn on two-step sign-in with an authenticator app
      (Google Authenticator, Authy). Save the recovery codes. Sign out and in with a code, then
      with a recovery code.
- [ ] Sessions list: sign in from a second browser, revoke it from the first.
- [ ] Settings, Your data: all three downloads work. Open the CSV in a spreadsheet.
- [ ] Me, Verify your identity: upload a photo (JPG/PNG/PDF under 2 MB). Try a renamed text file:
      it is refused.
- [ ] Invite friends: the link opens sign-up; the new person appears in your list as "First L.".
- [ ] Close my account: refused while a strategy runs; works after you stop it. Sign-in then fails.
- [ ] Offline: turn the network off in browser tools. The app shell still opens and says it is offline.

## 6. Admin and bots

Create the first admin's 2FA: sign in as `admin@nouveau.local` / `admin-password-1`. Go to Me, Settings, set up two-step sign-in, sign out, sign in with a
code. You are taken to `/admin`.

- [ ] Overview shows figures. After you have made a few customers, check they make sense.
- [ ] Users: search, open a customer, **View as this user (read-only)**. Try to change something:
      refused. "Exit" ends it.
- [ ] Identity review: open your upload (it records that you looked), approve or reject with a reason.
- [ ] Bots: create a bot for a strategy. **Copy the three secrets**, then run
      `BOT_ID=... BOT_API_KEY=... BOT_SIGNING_SECRET=... API_URL=http://localhost:4100 node scripts/fake-bot.js`.
      The bot goes online; predictions appear in Pro.
- [ ] **Kill switch**: halt that strategy (type its name). Customers on it are paused and notified;
      the bot's control reads "halt". Back to normal restarts them.
- [ ] Stop the bot script: after 90 seconds it shows offline and you are alerted.
- [ ] Strategies: edit a price, pause, publish. Settings: change the naira rate and see a customer's
      checkout change.
- [ ] Predictions: override a result (needs a reason). It shows as "corrected" to customers.
- [ ] Legal pages: edit the terms; the public page shows your text.
- [ ] Settings: add a country list that excludes yours and try to sign up from a new window. Maintenance
      mode: customers see the notice, you can still sign in.
- [ ] Audit log: everything you just did is there with reasons.

## 7. Phone check (do on a real phone)

- [ ] Bottom navigation is easy to reach with a thumb and does not cover content.
- [ ] Text is readable without zooming; buttons are easy to tap.
- [ ] Forms: the right keyboard appears (numbers for amounts and codes).
- [ ] The charts fit. The tour card does not run off the screen.
- [ ] Install it: "Add to home screen" works and opens full screen.

## 8. Words and trust

Read every screen as a nervous first-time investor in Lagos would.

- [ ] Nothing promises returns. No "guaranteed", "risk-free", "passive income".
- [ ] "Your money stays in your own broker account" appears where people decide.
- [ ] Risk warnings show wherever performance is shown.
- [ ] Every error says what to do next, not just what went wrong.

## Write down

For each problem: the screen, what you did, what you expected, what happened, and whether it was on
a phone. A screenshot helps.
