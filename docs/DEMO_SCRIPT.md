# Client demo: the whole system, start to finish

A 25 to 30 minute walkthrough for someone who is deciding whether to release money. It runs on your
laptop with **simulated broker accounts and simulated payments**. The only real service you can add
before tomorrow is **Gemini** (the AI). Everything else behaves the way it will in production, because
production swaps the simulated services for real ones without changing anything the client sees.

## Say this first, so nothing later surprises anyone

- Every number in the demo (balances, trades, profits, the track record) is **simulated**. It shows
  how the system works, not how it will perform. Do not present any of it as results.
- The simulated parts are exactly three: the broker connection and trade copying (MetaApi), the card and
  crypto payments (Paystack, NOWPayments) and the market prices. Everything else on screen is the real
  software: sign-up, onboarding, strategies, subscriptions, fees, kill switches, the admin app, the
  bot engine and its rules.
- The MetaApi token is the one thing that cannot be faked past this point. It connects the bot to a
  real master account and copies trades to customers. Paystack and NOWPayments keys come after it.

## Tonight (15 minutes)

1. **Gemini.** In `server/.env` add `AI_MODE=live` and `GEMINI_API_KEY=...` (you can also set
   `GEMINI_MODEL`). Then run `npm run ai:check -w server`. It makes one real call and tells you whether
   the key and model work, how long it took and the estimated cost. If it fails it says why. If you have
   no key yet, skip this: the demo still runs with a built-in stand-in AI that is clearly labelled as such.
2. **Dry run once, all the way through, on the laptop you will use.** Time it.
3. Keep a phone open at `http://<your computer's IP>:5173` for the phone view (same Wi-Fi). The client's
   customers are on phones, so show it.
4. Have two browser windows ready: one **private window for the customer**, one normal window for the admin.
5. Charge the laptop. Disable sleep. Close other heavy programs.

## Start (10 minutes before)

```
npm run demo
```

Wait for `[e2e] demo story` and `ready` (about 30 seconds; a few "proxy error" lines from the site while the API is still starting are normal). Then open **http://localhost:5173**. Everything is reset each
time you start it.

| Who / what             | Where and how                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| The website            | http://localhost:5173                                                                                        |
| **Admin**              | `admin@nouveau.local` / `admin-password-1`, then the 6-digit code from `npm run demo:code`                   |
| Long-standing customer | `investor@nouveau.local` / `demo-password-1` (a customer "Chidi" with history, trades and a fee bill)        |
| Fresh customer         | `demo@nouveau.local` / `demo-password-1`, or sign up a brand-new one live (recommended, it is the best part) |
| Emails the app "sent"  | http://localhost:4101 (find the verification link in the `text` field)                                       |
| Fire a bot signal now  | `npm run demo:signal` (or `npm run demo:signal sell`)                                                        |
| Make things go wrong   | `npm run demo:fail -- win \| loss \| stopout \| disconnect \| reconnect \| botoff`                           |

The admin code changes every 30 seconds: run `npm run demo:code` right before you type it.

## The story

### 1. What it is (2 min)

Landing page. Say: customers keep their money in **their own broker account**. Nouveau never holds
trading money. A strategy trades a master account, and the customer's account copies it automatically.
Scroll to the risk section: each strategy shows its worst month and biggest drop next to its return.
The page says "sample data" because the history is simulated. Point at that: the system labels what is
not real.

### 2. A customer puts money in and picks a strategy (7 min)

In the **private window**, sign up as **"I want Nouveau to trade for me"**.

1. Verify the email using the link at port 4101.
2. Wizard: goal and amount (try 500,000 naira), the short risk questions.
3. **Suggestion screen:** the strategy is explained in plain words, with best month, worst month and
   biggest drop converted to the customer's own amount.
4. Tick the risk disclosure (you cannot continue without it).
5. **Link a broker account:** any server name, a 6-digit login (for example `123456`), any password. The
   progress ticks to "Connected". Say what is real here later: the customer gives a trading password once,
   it is not stored, and money never leaves their broker.
6. Choose Careful, Balanced or Bold. **Every cost is shown before paying.**
7. Pay by card. On the mock payment page choose **"Pay successfully"**. Show "You are all set".
8. Home: one big number, "Nouveau is trading for you", and recent activity in plain sentences. Trades
   start appearing within about a minute.

If you want a second payment method: Strategies, pick another, choose crypto. The page shows the coin,
address, exact amount and a countdown. The mock page lets you pay too little, too much, or let it expire.
Show **"Pay too little"**: the screen says how much is missing and stays open.

### 3. The admin creates the strategy and the bot (7 min)

In the **admin window**: sign in, enter the code, open the admin app.

1. **Strategies** lists what customers can choose.
2. **Strategy Studio.** Say: "the master trader's rules go in here." Either
   - open **Describe it, let the AI draft the rules**: type a sentence like _"Buy gold pullbacks to the 20
     moving average in an uptrend during London hours, risk half a percent"_ and press Draft. The AI turns it
     into rules. Read them out. (With a real key this is Gemini. Without one it is a stand-in template.) Or
   - open the ready-made **Demo trend** strategy.
3. Show the rule builder: rules, stop, targets, risk, trading hours, AI review limits. Show **"What these
   rules say, in words"**: the admin checks the rules against what they meant.
4. **Test on past prices.** Show win rate, drawdown, the curve and the **warnings**. Say: the test uses
   simulated prices here, and the tool says so and refuses to let such a test unlock live trading. With real
   prices it is the test the client will rely on.
5. **Approve for bots** (super admin only).
6. **Bots and kill switches.** Show the **Demo bot**: online, with a heartbeat, in **paper mode**. Say the
   safety ladder: paper (predictions only), then demo account, then live, each step needing a typed
   confirmation, and live needing a real-price test.

### 4. The bot works, the AI reviews, a prediction appears (4 min)

Run `npm run demo:signal` in a terminal where the client can see it. It prints the platform's decision
and the AI's reason, then publishes. Then in the admin app, Strategy Studio, open **What the bots saw and
decided**: the signal, the AI's take/reduce/skip, its confidence and its reason, and what the bot did.

Say: "the rules decide that a trade may exist. The AI can only keep it, shrink it or skip it, and it
can never make it bigger. If the AI is down or over budget the bot carries on with rules only, and the log
says so. The risk limits and kill switch are in code the AI cannot reach." Show **AI spend this month**.

### 5. Trades are happening and money is made (4 min)

Switch to **Chidi** (`investor@nouveau.local`) in the private window: balance 10,000 USD, a running
subscription, and a finished month of trades. Then run:

```
npm run demo:fail -- win
npm run demo:fail -- win
```

Within seconds the customer's home shows the new trades and the number moves. Back in the admin: the
Overview shows subscriptions and monthly revenue; **Subscriptions**, **Payments** and **Fee statements**
show where each dollar went.

### 6. How the platform gets paid, and the customer pays (3 min)

As Chidi, open **Billing, Performance fees**. A statement for last month: 12 trades, 880 USD profit,
25% fee, **220 USD due**, converted to naira at the rate set by the admin. Pay it by card (mock,
"Pay successfully"). Say the rules: the fee is only on profit above the customer's previous best
(a high-water mark), so a customer who is down never pays a fee on getting back to even. Everything is
itemised. The statement is a ledger that does not change after it is issued.

### 7. What happens when things go wrong (7 min, the part the client is really asking)

Do these in order. Each one shows what the customer sees and what the admin sees.

| Run or click                                                                                     | What happens                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run demo:fail -- loss`                                                                      | A losing trade closes. It appears as a loss in plain words. Nothing is hidden.                                                                                                    |
| `npm run demo:fail -- stopout`                                                                   | The customer's own loss limit is hit: copying **pauses by itself**, the customer is notified, and the admin sees the reason (`risk_limit`). The customer decides when to restart. |
| `npm run demo:fail -- disconnect` then `reconnect`                                               | The customer's broker link drops. The app says so and recovers by itself. Their money is untouched.                                                                               |
| Customer, **Pause Nouveau** (Me, My strategies)                                                  | Copying stops. Whether open trades are kept or closed is a setting on each strategy (the admin chooses). They can resume or cancel any time.                                      |
| Customer pays with **"Pay successfully (this card declines on renewal)"**, later a renewal fails | Subscription goes past due, then a grace period, then pauses. Customers are told at each step.                                                                                    |
| Admin: **Bots and kill switches**, **Halt (pauses subscribers)**                                 | Type the strategy name and a reason. The bot is told to stop, **every subscriber is paused and notified**, all of it audited. Lifting it restarts exactly those it paused.        |
| Admin: **Halt everything** (global switch)                                                       | One switch for every strategy. Typed confirmation, super admin only.                                                                                                              |
| `npm run demo:fail -- botoff`, wait 90 seconds                                                   | The bot stops sending heartbeats; the admin is alerted and the Bots page shows it offline. Subscribers' positions are on the master account and keep following it.                |
| Admin, Settings, set the **AI budget to 0**, then `npm run demo:signal`                          | The signal goes ahead on rules alone and the log says "rules only". Admins are told once that the budget ran out.                                                                 |
| Admin, **Audit log**                                                                             | Every change above is recorded with who, what, before and after.                                                                                                                  |

Then say the safety facts the client will want to hear:

- Customer money never sits with Nouveau, so there is nothing to "withdraw" from the platform. Customers
  withdraw from their own broker, any time. The platform only charges its subscription and the fee.
- A customer can pause, cancel or disconnect at any time. What happens to trades already open follows
  each strategy's setting (keep them or close them); say which one the client prefers and it is one setting.
- Passwords for brokers are used once to connect and are not stored. Other secrets are encrypted. Admins
  need two-step sign-in. Every admin action is in the audit log.

### 8. Close: what is real, and what the token unlocks (2 min)

| Part                                                                  | In this demo                                  | After the MetaApi token                  |
| --------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------- |
| Website, onboarding, subscriptions, fees, admin, kill switches, audit | **Real software**                             | The same                                 |
| Strategy rules, tests, approvals, bot engine, AI review               | **Real software** (AI real if the key is set) | Same, on real prices                     |
| Broker connection and trade copying                                   | Simulated                                     | **Real master and customer accounts**    |
| Market prices for tests and signals                                   | Simulated                                     | **Real prices**, so tests mean something |
| Card and crypto payments                                              | Simulated                                     | After Paystack and NOWPayments keys      |
| Email                                                                 | Shown on a local page                         | After a Resend key and a verified domain |

The path to real money is staged and written down in `docs/BOT_ENGINE.md`: paper on real prices for
weeks, then a broker demo account, then a small live master account with a low risk cap. Ask the client
to approve the MetaApi cost so the first stage can start.

## If something misbehaves on the day

- **A page looks stale:** refresh. Updates arrive over a live connection that reconnects by itself.
- **The code is rejected:** it changes every 30 seconds; run `npm run demo:code` again and type quickly.
- **`demo:fail` says the demo is not running:** it needs `npm run demo` running on the same computer.
- **Redis warning in the terminal:** harmless in the demo, which runs without Redis.
- **Start again from scratch:** stop it (Ctrl+C) and `npm run demo`. Everything resets.
- **No internet:** the demo works fully without it, except the live AI, which falls back to rules only
  (and says so). That fallback is itself a good thing to show.

## Do not say

Nothing about returns, "guaranteed", "risk-free" or "passive income". The simulated numbers are not a
track record. If asked what customers will earn: nobody can know, and the platform shows worst months and
drops for exactly that reason.
