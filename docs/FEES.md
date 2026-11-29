# Performance fees

A performance fee is a percentage of the profit a strategy makes on a customer's account, charged
with a **high-water mark**. The maths is in `packages/shared/fees.js` (pure functions, no database
or clock) with unit tests in `fees.test.js`; the period close, collection and admin tools are in
`server/src/services/fees.js`.

## The rule

Per **subscription** (one account + one strategy, so two strategies on one account are billed
separately and one strategy's loss never offsets another's fee):

```
net            = profit + swap + commission, summed over trades CLOSED in the period
cumulative     = running total of net since the subscription started
feeBase        = max(0, cumulative - highWaterMark)
fee            = round-half-up(feeBase x feePct)
if fee > 0:      highWaterMark = cumulative        (otherwise the mark does not move)
```

Open trades and floating P&L never count. A losing month charges nothing and leaves the mark where
it was, so recovering a loss is free until the account passes its old peak.

All money is integer minor units of the **account currency**. Percentages are held as basis points,
so 27.5% is exactly 2750 and no float multiplication touches money.

## Periods

- Calendar-aligned in UTC. `feePeriodMonths` (setting) is 1 (monthly, the default), 2, 3, 6 or 12.
- A subscription that starts mid-period gets a short first period.
- A period is closed **2 hours after it ends**, so trades that closed at the very end have synced.
- If the job was down, every missed period is closed in order on the next run.
- A cancelled or expired subscription gets a **final statement** up to the moment it ended
  (`endedAt`), once. A period with no trades produces no statement.
- Statements are unique per subscription and period end, which is what makes closing idempotent.

### Which trades are in a statement

Trades are selected by "closed, not yet billed, closed before the period end", not by date range.
Each trade is stamped with its statement the moment it is billed, so a trade is never billed twice.
A trade that closed in an earlier period but only reached us afterwards is billed in the next
statement and shown as "Reached us late". The statement stores a copy of every trade line, so it
never changes afterwards.

## Statement lifecycle

`no_fee` (nothing owed) | `due` -> `paid` | `waived`. The statement records the ledger (cumulative
and mark before and after, the fee percentage in force, the calculated fee) and the next statement
starts from it. `Subscription.cumulativeNetProfit` and `highWaterMark` are a cache of the latest
statement, repaired on every sweep.

If the process stops after a statement is created but before the follow-up steps (stamping trades,
updating the subscription, starting collection), the next sweep finishes them. Nothing is repeated.

## Collection

1. **Issued:** the customer is notified (in-app and email) with a link to the breakdown.
2. **Saved card:** the default saved Paystack card is charged straight away (`charge_authorization`).
   The charge is in naira, converted at charge time (below).
3. **No card, crypto customer:** a hosted NOWPayments invoice is created and emailed.
4. **No card, otherwise:** the customer pays from the statement page, by card or crypto.
5. **Retries:** the saved card is retried on the `retryDays` settings (default 1 and 2 days after
   issue). A card that has failed three times is not tried again.
6. **Due date** (`feeDueDays`, default 7): a reminder is sent.
7. **Grace** (`graceDays`, default 3, shared with subscriptions): after it, copying for that
   subscription is paused with `pauseReason = unpaid_fee` and `billing.pausedFor = fee`. It
   restarts automatically when the fee is paid or waived and no other overdue fee remains.
8. While a fee is overdue past grace the customer cannot start another subscription, and cannot
   resume a fee pause by hand.

Fee payments are ordinary `Payment` records (`purpose = performance_fee`, `kind = fee`,
`feeStatement`), so they share the webhook, idempotency, amount-mismatch and orphan handling in
`docs/PAYMENTS.md`. A payment for a statement that is no longer due (paid twice, or waived while
a payment was open) is audited as `payment.orphaned` and the customer is told to contact support.

A **charge lock** on the statement stops the sweep and a click on "Pay with saved card" from
charging the same fee twice.

A subscription paid while paused for a fee gets its new period but stays paused until the fee is
paid, so no payment is ever dropped.

## Currency

The fee is calculated in the account currency and converted **once, at charge time**, from rates a
super admin sets by hand (`usdNgnRate`, and `fxToUsd`: US dollars per one unit of each account
currency). The rates used are stored on the Payment (`fxRate`, `fxToUsd`, `usdCents`).

- USD accounts: cents are charged as is.
- Naira accounts: charged in kobo exactly as calculated, not converted to dollars and back.
- Other currencies: dollars once (rounded half up to a cent), then naira from those dollars, the
  same way subscriptions are priced.
- **A currency with no rate is not guessed.** The statement stays `due`, `collectionNote` is
  `no_rate`, an error is logged, and customers get a clear message until a rate is added.

The default `fxToUsd` values are **placeholders**; set real ones before the first fee run.

## Admin

`GET /api/admin/fees`, `GET /api/admin/fees/:id`, `POST /api/admin/fees/:id/waive {reason}`,
`POST /api/admin/fees/:id/adjust {amount, reason}` (amount in the statement's currency, minor
units), `POST /api/admin/fees/run` (super admin: run the sweep now).

- A reason is required (5 to 500 characters) and is written to the audit log with the before and
  after amounts. The customer is notified.
- Only a `due` statement can be changed, and not while a payment for it is open (wait for it to
  finish or expire). Adjusting to 0 is a waiver.
- **The high-water mark is not lowered by a waiver or adjustment.** A waived fee is forgiven for
  good: the customer is not charged for that profit later.

## Not built here

- A minimum chargeable fee (very small fees are charged as they are).
- Carrying the mark across a cancel-and-resubscribe (see open decisions in the Phase 5 summary).
- Refunds, and PDF statements.
- The admin screens (Phase 7). The API is in place.
