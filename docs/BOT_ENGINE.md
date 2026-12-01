# The trading bot and the AI layer

What it is, how it decides, what it is not allowed to do, and how to take it from nothing to a
live master account safely. Read this before switching any bot out of paper mode.

## What was built

| Piece                                                                         | Where                                             |
| ----------------------------------------------------------------------------- | ------------------------------------------------- |
| Indicators, the strategy format, validation, signal building, the backtester  | `packages/shared/` (pure functions, fully tested) |
| Strategy Studio: rule builder, tests on past prices, approval, bot assignment | Admin app, `/admin/studio`                        |
| AI layer (Google Gemini): drafts, critiques, per-signal verdicts, spend cap   | `server/src/services/ai.js`                       |
| Engine service: claims signals, news blackout, risk caps, audit trail         | `server/src/services/botEngine.js`                |
| Gateway endpoints for the bot                                                 | `server/src/routes/botGateway.js`                 |
| The bot process: runs the rules each bar, publishes, places orders            | `bots/` (`@nouveau/bot-engine`)                   |

## How a decision is made

```
a bar closes
  -> the bot evaluates the approved rules on closed bars only
  -> no signal: nothing happens
  -> a signal: the bot sends it to the platform ("claim")
        1. one claim per (bot, bar, direction, rules revision): a restart can never double a trade
        2. kill switch (halt / close-only) -> stop
        3. high-impact news inside the blackout window -> stop
        4. AI review (if enabled): take / reduce / skip, with a reason. It can never enlarge a trade.
           AI down, capped, slow or malformed -> "rules only", logged as such
        5. risk allowed = min(strategy risk, bot control cap, platform cap) x AI size factor
  -> the bot's own checks: max open trades, daily loss stop
  -> a prediction is published (what customers see, graded by the platform's own rules)
  -> demo/live mode only: market orders on the master account, stop loss attached
     (CopyFactory then copies the master account to subscribers as before)
```

The AI never trades. Rules decide that a trade may exist; the AI can only keep it, shrink it or
skip it. The hard limits (risk caps, news blackout, kill switch, daily loss, max open) are enforced
by code the AI cannot reach. Every signal, verdict and AI call is stored and shown in the Studio.

## Strategies are data, not code

A strategy is a JSON document (version 1) built from a fixed list of conditions (moving-average
trend and cross, price vs average, RSI level and turn, breakout, pullback, ADX, ATR, MACD sign,
candle direction), a stop (ATR, fixed pips or swing), up to three targets in R, trading hours (UTC),
risk settings and the AI settings. Nothing the admin or the AI writes is ever executed as code.

- Saving validates every field and explains problems in plain words.
- **Approval** is super admin only and needs a test on past prices of the _exact_ revision.
- Editing an approved strategy returns it to draft and bumps the revision, so a bot never runs
  rules nobody has re-checked.
- The AI can **draft** rules from plain English and **critique** a test. Its draft is validated like
  anything else and arrives as an unsaved draft the admin must read and save. It cannot approve.

## Bot modes

| Mode    | Does                                                                                         | To enter                                                                        |
| ------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `paper` | publishes predictions (graded by the platform); places **no** orders. Default for every bot. | nothing (default)                                                               |
| `demo`  | also places orders on the master account                                                     | super admin, approved rules, type the bot's name                                |
| `live`  | the same, on a real account                                                                  | as demo, **and** the rules' test must have used real prices (not the mock feed) |

Rules cannot be changed on a bot that is trading; switch it to paper first. Every change is audited.
The bot process has its own guard: `EXECUTOR=paper` (the default) never places an order whatever the
platform says.

## The AI layer

- Provider: Google Gemini through the official `@google/genai` SDK, structured JSON output.
  `AI_MODE=mock` (default) needs no key and returns deterministic, clearly-labelled placeholder
  answers so the whole flow can be tried. `AI_MODE=live` needs `GEMINI_API_KEY` (and optionally
  `GEMINI_MODEL`, default `gemini-2.5-flash`).
- **Spend cap.** Each call's cost is estimated from token counts and the prices in Admin > Settings.
  Those prices are placeholders: copy the current ones for your model from Google's pricing page.
  At the monthly cap the AI switches off and bots keep running on rules alone.
- **Context.** What it sees: the signal, the last 60 closes, the strategy's own description,
  scheduled events an admin entered, and (optional) headline titles from `NEWS_FEEDS` (RSS/Atom
  URLs). There is no web scraping. Headlines are untrusted: the prompt marks them as data and the
  answer is checked against a strict schema, so text planted in a headline cannot change a
  decision's format or size.
- **Failure behaviour.** Timeout, provider error, invalid JSON, cap reached: the signal goes ahead
  on rules alone and the log says `rules only`.

## Honest limits

- **No prediction is guaranteed accurate.** Markets are noisy; a strategy that tested well can lose.
  The Studio shows warnings (few trades, later trades worse than earlier, costs, what is not
  modelled) and the platform's public track record is graded by the same fixed rules for everyone.
- **Backtests** use closed bars; a bar that touches both stop and target counts as a stop; spreads
  are a flat per-symbol cost; news blackouts and the AI are not modelled. Mock-price tests are
  meaningless and are blocked from live.
- **Not run against real services.** The Gemini adapter and the MetaApi order calls were written
  against the installed SDK type definitions and are covered by tests with fake SDKs. They have
  **not** been run with real keys. Treat the first demo run as the real test.
- **Lot sizing** is supported only for USD-quoted symbols on USD accounts (XAUUSD, EURUSD,
  GBPUSD). Anything else is refused with a clear reason rather than guessed.
- One bot process runs one strategy on one symbol/timeframe.

## Going from nothing to live (do not skip stages)

1. **Paper, mock data.** Run the app locally (`npm run demo`), create a bot in Admin > Bots,
   write or draft a strategy in the Studio, test, approve, assign, run `bots` with
   `EXECUTOR=paper`. Watch signals appear in the Studio log. Expect meaningless results: the data is simulated.
2. **Paper, real prices.** Set `METAAPI_MODE=live` on the API. Re-run the test on real prices. Run the
   bot in paper mode for at least two to four weeks. Compare the platform's graded predictions with the test.
3. **Gemini on.** Set `AI_MODE=live`, `GEMINI_API_KEY`, and the real prices in Settings. Keep the monthly cap low
   at first. Read the AI's reasons in the signal log; judge whether they are sensible.
4. **Demo account.** Point a bot at a broker demo master account (`EXECUTOR=metaapi`, `METAAPI_ACCOUNT_ID`),
   switch the bot to `demo`. Verify lot sizes, stops, targets and the news blackout against the broker's terminal by hand.
5. **Live, small.** Only after weeks of clean demo, switch to `live` with a small master account and a
   low risk cap (`botMaxRiskPct`). Keep the kill switch within reach. Increase slowly.

## Running the bot

```
BOT_ID=... BOT_API_KEY=... BOT_SIGNING_SECRET=... API_URL=http://localhost:4000 \
  npm start -w @nouveau/bot-engine
```

| Variable                                      | Notes                                             |
| --------------------------------------------- | ------------------------------------------------- |
| `BOT_ID`, `BOT_API_KEY`, `BOT_SIGNING_SECRET` | Shown once when the bot is created (Admin > Bots) |
| `API_URL`                                     | The platform API                                  |
| `EXECUTOR`                                    | `paper` (default, never orders) or `metaapi`      |
| `METAAPI_TOKEN`, `METAAPI_ACCOUNT_ID`         | Only for `EXECUTOR=metaapi`                       |
| `TICK_SECONDS`                                | How often it looks for a new bar (default 30)     |

Deploy as a Render worker (`render.yaml`, `bots/Dockerfile`). Heartbeats every tick; the platform
marks it offline after 90 seconds of silence and alerts admins.

## Gateway additions (see `docs/BOT_CONTRACT.md` for signing)

| Method and path                    | Purpose                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------ |
| `GET /config`                      | mode, effective control, the approved rules (or `strategy: null`), the effective risk cap  |
| `GET /bars?symbol&timeframe&count` | recent **closed** bars from the platform's price feed                                      |
| `POST /signals/claim`              | report a fired signal; returns `allowed`, `riskPct`, `confidence`, the verdict, or why not |
| `POST /signals/:id/finish`         | record what the bot did (`published`, `ordered`, `order_failed`, `skipped_risk`)           |

## Everything connected, nothing waiting

- `npm run demo` starts the API on simulated services, seeds strategies and a **demo bot** (paper mode, approved
  rules, mock AI), starts the bot process, and starts the site. Open the admin app, Strategy Studio, to watch signals,
  AI verdicts and published predictions appear. It places no orders.
- The marketing site reads each strategy's real cached track record from `GET /api/strategies/showcase` (closed trades
  held back by Settings > "Hold back closed trades", default 24 hours). Until a strategy has a record of its own, or
  while the demo seed's synthetic history is in place, the site shows its "sample data" notice automatically.
- Admin > Bots shows each bot's master account balance, equity and floating result, read live from the broker connection.
- Admin > Settings holds the bot risk cap, the AI budget and prices, the public-trade delay and a recommended broker.
  The broker is suggested to people linking an account, with wording that it is a suggestion.
- `npm run simulate:month -w server -- demo@nouveau.local` gives a demo subscriber a finished month of trades and issues a
  performance-fee statement (simulated services only).
- When the AI budget runs out, every admin is notified once for that month and bots continue on rules alone.

What stays empty on purpose is the keys, set in the environment: `METAAPI_TOKEN`, `PAYSTACK_SECRET_KEY`,
`NOWPAYMENTS_API_KEY` and `NOWPAYMENTS_IPN_SECRET`, `GEMINI_API_KEY`, `SMTP_URL`, and the bot's own `BOT_ID`,
`BOT_API_KEY`, `BOT_SIGNING_SECRET` (shown once when you create the bot). Switching each `*_MODE` to `live` makes that
part real; `npm run preflight -w server` tells you what is still staged.
