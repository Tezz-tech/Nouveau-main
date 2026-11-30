# Payments and subscription billing

Two providers sit behind one interface: **Paystack** (cards, charged in naira, saved for renewals) and
**NOWPayments** (crypto, charged in USD). Each has a `mock` and a `live` adapter, chosen with
`PAYSTACK_MODE` and `NOWPAYMENTS_MODE`. Mock needs no keys and is the default.

Nouveau never touches users' trading money. These payments are only for subscriptions (and, from
Phase 5, performance fees).

## What has and has not been verified

The adapters were written against the providers' own published material, not from memory. **Neither
has run against a real account.** Treat the first live payment of each as a test, using their test
or sandbox modes.

| Area                                                                                                                       | Status                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Paystack `initialize`, `verify`, `charge_authorization`: paths, methods, request and response field names, amounts in kobo | Checked against Paystack's official OpenAPI spec (github.com/PaystackOSS/openapi)                                                                                                               |
| Paystack webhook: header `x-paystack-signature`, HMAC-SHA512 of the request with the secret key                            | Checked against Paystack's own sample backend (PaystackOSS/sample-express-backend). We sign the **raw** body, which is stricter than the sample's re-serialised JSON                            |
| Paystack webhook event names and retry behaviour                                                                           | **Not verified** (the docs pages refused automated access). The code does not depend on event names: any signed webhook only prompts a server-side `verify` of the reference                    |
| Paystack transaction statuses                                                                                              | `success`, `failed`, `abandoned`, `reversed` are in the OpenAPI spec. Anything else is treated as pending. `abandoned` means "not paid yet" and is not treated as final                         |
| Paystack minimum amounts, channels available for NGN                                                                       | **Not verified**. We request `channels: ['card']`                                                                                                                                               |
| NOWPayments `invoice`, `payment`, `payment/:id`: fields, response shape, all payment statuses                              | Checked against the official Postman collection                                                                                                                                                 |
| NOWPayments IPN: header `x-nowpayments-sig`, HMAC-SHA512 of the key-sorted JSON body with the IPN secret                   | Checked against the same documentation, including its Node example                                                                                                                              |
| NOWPayments sandbox base URL (`api-sandbox.nowpayments.io`)                                                                | **Not verified** in the docs we could read. Confirm before using sandbox mode                                                                                                                   |
| NOWPayments coin codes (`usdttrc20`, `btc`, `eth`)                                                                         | Defaults only. Confirm against `GET /v1/currencies` and set `NOWPAYMENTS_PAY_CURRENCIES`                                                                                                        |
| NOWPayments IPN retry behaviour and source IPs                                                                             | **Not verified**. The docs say the IP list is available on request from NOWPayments                                                                                                             |
| IPN key order for numbers like `1.0`                                                                                       | We follow the documented JS example (`JSON.stringify` of sorted keys). A body that does not survive a parse and stringify unchanged would fail verification, so watch the first real deliveries |

## The money flow

### Card (Paystack)

1. `POST /api/billing/checkout {subscriptionId, provider: "paystack"}` creates a `Payment` in naira:
   `kobo = USD cents × rate`, where the rate is the super-admin's USD→NGN setting. The rate is stored
   on the payment. The customer is sent to Paystack's hosted page.
2. Paystack redirects back to `/app/billing/return?paymentId=…`, which asks the server to verify.
   The webhook may arrive before or after. **Neither is trusted for money:** both lead to a server-side
   `GET /transaction/verify/:reference`, and the amount and currency must match what we asked for.
3. On success the reusable `authorization_code` is encrypted (AES-256-GCM, versioned key) and saved
   as a `PaymentMethod`. Only brand, last four digits and expiry are ever returned to the client.
4. Renewals call `charge_authorization` with the saved code.

### Crypto (NOWPayments)

1. `POST /api/billing/checkout {…, provider: "nowpayments", payCurrency}` creates a payment priced in
   USD and returns an address, exact amount, network, expiry and a QR code to show in our own page.
2. The IPN webhook (and polling from the checkout page) drive the status. `partially_paid` keeps the
   payment open and tells the user how much is missing; `finished` with less than was asked for is
   treated the same way. An overpayment succeeds and is flagged for support. `expired` and `failed`
   close it. A late `expired` after `finished` changes nothing.
3. Crypto cannot renew by itself. Before each renewal a hosted NOWPayments **invoice** is created and
   emailed. Paying it extends the period from the old end date, so paying early loses no days.

## Idempotency and safety

- **Raw body.** Webhook routes read the exact bytes and are mounted before the JSON parser.
- **Signature first.** A missing, wrong or tampered signature gets `401` and writes nothing.
- **Duplicates.** Each delivery is recorded in `WebhookEvent` under a hash of the raw body, with a
  unique index, before anything else happens. A repeat returns `200 duplicate`. If processing fails
  the record is removed and `500` is returned, so the provider's retry works.
- **One winner.** Moving a payment to `succeeded` is a single conditional update. Only the caller
  that wins it fulfils the order, so different webhooks, a return-page check and a sweep can race
  safely. Tested with eight simultaneous deliveries.
- **Unknown references** get `200` (the provider should stop retrying); they are logged and ignored.
- **Money mismatches.** A paid amount or currency that differs from what we asked for marks the
  payment `failed` with `amount_mismatch`, writes an audit entry and does not activate anything.
- **Orphans.** A payment for a subscription that was cancelled in the meantime is kept, audited as
  `payment.orphaned`, the user is told to contact support, and a person should refund it.
- **Paid but not started.** If the broker side is down when payment succeeds, the payment stays
  `succeeded`, is flagged `activationPending`, and the billing sweep retries until copying starts.
- **Secrets.** Authorization codes are encrypted at rest, redacted from logs, never returned by the
  API and never stored in plain text in any collection (tested by scanning them). Webhook bodies are
  not stored; only a hash, the reference and the type.

## Renewal, past due and pause

The `billing-sweep` job (every `BILLING_SCHEDULE_MINUTES`, default 30) applies these rules. Day
counts come from super-admin settings (defaults shown).

| When                                          | What happens                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `renewDaysBefore` (3) before the period ends  | Charge the saved card. If that fails or there is no card: notify, and send an invoice or reminder    |
| Period ends unpaid                            | `past_due`. Copying continues. The user is emailed                                                   |
| `retryDays` ([1, 2]) after going past due     | Retry the saved card                                                                                 |
| `graceDays` (3) after going past due          | Pause copying with `pauseReason = unpaid_fee`. Open positions follow the strategy's `onPause` policy |
| Paid while past due or paused for non-payment | Back to `active`, copying restarts, the new period starts from the old end                           |
| Paused for `expireAfterPausedDays` (30)       | `expired`                                                                                            |
| Auto-renew switched off                       | Nothing is charged; copying ends when the paid period does (`expired`)                               |

A card that fails three times in a row is no longer tried (the user is told to add another). Provider
outages are not counted against the card. One subscription failing never stops the sweep for others.

Cancelling stops copying at once and does not refund. A refund policy and the refund flow are a
decision for you (see "Open decisions" in the Phase 4 summary).

## Webhook URLs to register

| Provider    | URL                                         | Notes                                                          |
| ----------- | ------------------------------------------- | -------------------------------------------------------------- |
| Paystack    | `{API_PUBLIC_URL}/api/webhooks/paystack`    | Set in the Paystack dashboard (Settings → API Keys & Webhooks) |
| NOWPayments | `{API_PUBLIC_URL}/api/webhooks/nowpayments` | Sent per payment as `ipn_callback_url`; save the IPN secret    |

`API_PUBLIC_URL` is required when either provider is live. The server must be reachable over HTTPS
and any firewall (for example Cloudflare) must let provider requests through.

## Mock mode

The mock providers keep state in memory and implement the same interface, **including real signature
checking**, so the webhook route runs exactly as in production. In development a mock checkout page
(`/app/billing/mock-checkout`) lets you choose the provider's behaviour:

- Card: pay, pay with a card that **declines on renewal** (to see past-due handling), or decline.
- Crypto: pay in full, too little, too much, or let it expire.

`POST /api/billing/mock/:id/complete` builds the signed webhook the provider would send and delivers
it through the same handler as the real route. It is not mounted in production and refuses to run
unless that provider's mode is `mock`. Mock state is lost on restart.

## Predictions plan

A 30-day plan for live predictions is an ordinary payment (`purpose = predictions`, price from the
`predictionsMonthlyUsdCents` setting), through the same checkout, webhooks and idempotency. On
success the user's `predictions.planExpiresAt` moves 30 days on from the later of now and the current
end, so paying early stacks. It does not renew by itself.

## Settings (super admin)

`GET/PATCH /api/admin/settings`: `usdNgnRate`, `graceDays`, `renewDaysBefore`, `retryDays`,
`expireAfterPausedDays`, `paymentWindowMinutes`, and (Phase 5) `feeDueDays`, `feePeriodMonths`,
`fxToUsd`. Every change is audited with before and after.

## Not built here

- Refunds (provider refunds and the policy), receipts as PDFs, and admin tools to refund or credit.
- Performance-fee collection lives in `docs/FEES.md`; it reuses `Payment`, `PaymentMethod` and `chargeSaved`.
- Automatic USD→NGN rate fetching (the rate is set by hand, as the spec says).
- Dunning emails beyond the in-app and email notices above; richer templates arrive with Phase 8.
