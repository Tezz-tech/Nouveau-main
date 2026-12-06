# Going live: every key, where it goes, and how to start

Everything below goes in **`server/.env`** (it is git-ignored and never leaves your computer). Keep a
private backup of that file: **`ENCRYPTION_KEYS` protects stored secrets, and losing it loses them.**

```
npm run live:check     real, read-only check of every service; says what is missing or wrong
npm run live           starts the whole system on this computer with the real services
```

`npm run live` runs the check first and refuses to start if a required key is missing or rejected. Data is
kept on disk in `.live-data`, so stopping and starting loses nothing. No demo data is created.

## Already done

| Item                        | State                                                            |
| --------------------------- | ---------------------------------------------------------------- |
| MetaApi token               | In `server/.env`. Verified: MetaApi and CopyFactory both answer. |
| `METAAPI_MODE`, `AI_MODE`   | Set to `live`                                                    |
| Email                       | **Paused** (`MAIL_MODE=off`). See below.                         |
| Signing and encryption keys | Generated and stored in `server/.env`                            |

## Keys you still need to put in `server/.env`

| Key                                                | What it is                                                                                       | Required to start?                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `GEMINI_API_KEY`                                   | Google AI key (from Google AI Studio). Then run `npm run live:check` to confirm the model works. | **Yes**                                                    |
| `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`       | The first admin's login (password at least 10 characters). Created automatically on first start. | **Yes**, or you cannot enter the admin app                 |
| `PAYSTACK_SECRET_KEY`                              | Card payments (`sk_live_...`)                                                                    | No. Without it the card page is the test page and says so. |
| `NOWPAYMENTS_API_KEY` and `NOWPAYMENTS_IPN_SECRET` | Crypto payments                                                                                  | No. Without them the crypto page is the test page.         |
| `METAAPI_REGION`                                   | Optional. Only if MetaApi tells you to use a specific region.                                    | No                                                         |
| `METAAPI_COST_PER_ACCOUNT_USD`                     | What MetaApi charges per account, for the admin cost figure                                      | No                                                         |
| `API_PUBLIC_URL`                                   | A public https address for this computer's API (see "Payments" below)                            | Only for payment confirmations                             |

Nothing else is needed. The start screen prints exactly which parts are real and which are still on a test page.

## Email is paused

`MAIL_MODE=off`: no email is sent. To keep the product usable:

- New accounts are **verified automatically** at sign-up (there is no link to click).
- **Forgot password** says plainly that it is switched off. An admin cannot reset a password by email either, so
  keep your own admin password and recovery codes safe.
- Fee statements, payment receipts and alerts still appear **inside the app** (the bell). They are simply not emailed.

To turn email on later: set `MAIL_MODE=resend`, `RESEND_API_KEY`, and `MAIL_FROM` on a domain you verified in Resend.

## First start, step by step

1. Fill in `GEMINI_API_KEY`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` (and the payment keys if you have them).
2. `npm run live:check` until it shows no FAIL lines.
3. `npm run live`, then open **http://localhost:5173**.
4. Sign in to the admin app (the same page, `/login`) as the first admin. Admin pages need two-step sign-in:
   go to **Me, Settings, Security**, set it up with a real authenticator app, **save the recovery codes**, sign out and in with a code.
5. **Admin, Settings:** enter the current Gemini prices for your model, the AI monthly budget, your pricing and
   fee settings, the naira rate and currency rates, and the legal and regulator text.
6. **Admin, Strategies:** add the master account (broker server, login, trading password; use a **demo** broker
   account first). This creates a real MetaApi account, which MetaApi bills for. Then create the strategy that uses it.
7. **Admin, Strategy Studio:** write the rules, test them on real prices, approve them.
8. **Admin, Bots:** create a bot. Copy its id, key and secret (shown once) into `server/.env` as `BOT_ID`,
   `BOT_API_KEY`, `BOT_SIGNING_SECRET`, plus `METAAPI_ACCOUNT_ID` (the master's MetaApi id) and `BOT_EXECUTOR=paper`.
   Restart `npm run live`; the bot starts with it. Leave it in paper mode until you have watched it on real prices.

## Payments need a public address

Paystack and NOWPayments confirm a payment by calling **your API from the internet**. On a laptop that needs a
tunnel (for example ngrok or Cloudflare Tunnel) pointing at port 4000. Put its https address in `API_PUBLIC_URL`, and in
each provider's dashboard set the webhook to:

- Paystack: `<API_PUBLIC_URL>/api/webhooks/paystack`
- NOWPayments: `<API_PUBLIC_URL>/api/webhooks/nowpayments`

When the system is hosted (Render and Vercel), this is the normal address of the API and no tunnel is needed.

## What is and is not real in this setup

| Part                                                            | Real?                                                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| MetaApi, CopyFactory (broker connection, trade copying, prices) | Real                                                                                       |
| Gemini AI review, drafts and critiques                          | Real, once the key is in                                                                   |
| Cards and crypto                                                | Real once their keys are in; test pages until then                                         |
| Email                                                           | Paused                                                                                     |
| Database                                                        | A real database kept in `.live-data` on this computer. Use MongoDB Atlas when you host it. |
| The public site's "sample data" strategies                      | Shown, and labelled, until a strategy has about 30 closed trades of its own                |

## Honest limits

- The live broker, Gemini and payment connections have never carried real customers. Run the first week on a **broker
  demo account** and a small amount, as set out in `docs/BOT_ENGINE.md`.
- The bot starts in paper mode. Switching a bot to demo or live trading needs a typed confirmation, and live needs a real-price test.
