# Bot contract

For the people building the AI bots. A bot is a separate service. It trades **one strategy's master
account directly** (through its own MetaApi connection or an EA); CopyFactory copies that account to
subscribers. **The platform never sends orders, and a bot never touches subscribers' accounts.** The
bot's only line to Nouveau is the Bot Gateway below.

`scripts/fake-bot.js` is a working example of every call here. The real trading bot (`bots/`)
also uses the engine endpoints (`/config`, `/bars`, `/signals/claim`, `/signals/:id/finish`)
described in `docs/BOT_ENGINE.md`.

## Credentials

An admin creates the bot in **Admin > Bots and kill switches** (super admin). Three values are shown
**once**:

| Value           | Used for                                                     |
| --------------- | ------------------------------------------------------------ |
| `botId`         | Identifies the bot (24 hex characters)                       |
| `apiKey`        | Starts with `nvb_`. Proves who is calling. Stored as a hash. |
| `signingSecret` | Signs every request. Stored encrypted. Never sent.           |

Lose them and an admin rotates them (the old ones stop working at once). Keep them in a secret
store, never in source control or logs.

## Signing every request

Base URL: `https://<api host>/api/bot/v1`. Every request, including GET, sends four headers:

| Header        | Value                                |
| ------------- | ------------------------------------ |
| `X-Bot-Id`    | the bot id                           |
| `X-Bot-Key`   | the API key                          |
| `X-Timestamp` | the current time in **milliseconds** |
| `X-Signature` | lowercase hex HMAC-SHA256, see below |

```
canonical = timestamp + "\n" + METHOD + "\n" + path + "\n" + sha256hex(body)
signature = hex( HMAC_SHA256(signingSecret, canonical) )
```

- `METHOD` is upper case (`GET`, `POST`). `path` is the full path **without the query string**, for
  example `/api/bot/v1/predictions`.
- `body` is the exact bytes you send (an empty string for GET). Sign the string you actually
  transmit: re-serialising JSON changes the bytes and breaks the signature.
- The timestamp must be within **60 seconds** of the server's clock. Keep your clock synced (NTP).
- A signature can be used **once**. Replaying a captured request is refused.
- Any failure returns `401 bot_unauthenticated` with the same message, whatever was wrong.

```js
import { createHmac, createHash } from 'node:crypto';
const sign = (secret, method, path, body = '') =>
  createHmac('sha256', secret)
    .update([Date.now(), method, path, createHash('sha256').update(body).digest('hex')].join('\n'))
    .digest('hex'); // use the SAME timestamp in the header
```

## Endpoints

### `POST /heartbeat`: every 30 seconds

```json
{ "version": "1.4.2", "status": "ok", "openPositions": 2, "equity": 10500.5, "message": "optional" }
```

`status` is `ok` or `degraded`. The reply is `{ ok: true, control: {...} }` (the same object as
`/control`). After **90 seconds without a heartbeat** (three missed beats) the bot is marked
`offline` and the admins are alerted. The first heartbeat afterwards brings it back and alerts them
again.

### `GET /control`: the kill switch

```json
{ "enabled": true, "mode": "normal", "maxRiskPerTradePct": 1, "notes": "" }
```

**A bot must read this before opening any trade, and obey it.**

| `mode`       | What the bot must do                                    |
| ------------ | ------------------------------------------------------- |
| `normal`     | Trade as usual                                          |
| `close_only` | Open nothing new. Manage and close what is open         |
| `halt`       | Stop. `enabled` is `false`. Subscribers are also paused |

`enabled: false` always means stop, whatever `mode` says. The mode is the strictest of the bot's own
switch and the platform-wide switch. A halted bot cannot publish predictions either (`423`). If the
control call fails, **do not open new trades** until it works again.

`maxRiskPerTradePct` is the largest share of the master account a single trade may risk.

### `POST /events`

```json
{ "type": "trade_opened", "payload": { "symbol": "XAUUSD", "side": "buy", "lots": 0.2 } }
```

`type` is `trade_opened`, `trade_closed`, `error` or `info`. Shown in the admin activity feed;
**`error` alerts the admins**. `payload` is free-form JSON, up to the 100 KB request limit. Do not
put secrets or customer data in it.

### `POST /predictions`

```json
{
  "symbol": "XAUUSD",
  "timeframe": "H1",
  "direction": "buy",
  "entryZone": { "from": 2000.0, "to": 2002.0 },
  "stopLoss": 1990.0,
  "takeProfits": [2012.0, 2023.0, 2034.0],
  "confidence": 72,
  "rationale": "Pullback into support with momentum turning up.",
  "validUntil": "2026-03-10T20:00:00Z",
  "chartAnnotations": [{ "label": "Support", "price": 1995 }]
}
```

Replies `201 { id, publishedAt }`. It is validated strictly, and the whole request is refused with
`422 invalid_prediction` and a list of `issues` if any rule fails:

- Prices are positive numbers. `entryZone.from <= entryZone.to`.
- **Buy:** stop loss **below** the entry zone; take profits **above** it, rising from TP1 to TP3.
  **Sell:** the mirror image.
- 1 to 3 take profits. The stop loss is within 20% of the entry.
- `confidence` is a **whole number 0 to 100**. It is your model's own score and is shown as that: never
  as a probability of profit.
- `rationale` is 10 to 600 characters.
- `validUntil` is between 5 minutes and 14 days from now.
- `symbol` is on the platform's allowed list (and the bot's own list if it has one). `timeframe` is
  one of `M15`, `H1`, `H4`, `D1`. Admins can change both lists.
- No other fields. A bot cannot set a status, an outcome or a time.

At most 60 predictions per bot per hour (`429`). A published prediction is broadcast live to Pro users
with live access, and triggers alerts for users watching the symbol.

**A prediction is immutable once published.** There is no edit and no delete.

### `POST /predictions/:id/invalidate`

```json
{ "reason": "Central bank announcement makes the setup void." }
```

The **only** change a bot may make, and only while the prediction is still `pending` (the price has
not entered the entry zone). After it triggers it is refused with `409`. Withdrawn predictions stay
in the public record and are counted.

### `GET /market?symbols=XAUUSD,EURUSD`

The platform's latest price per symbol, from the same feed used for grading. A convenience for
demos; a real bot should use its own feed.

## Grading: done by the platform, never by the bot

A worker reads one-minute prices from a master account's broker feed and grades every open
prediction. The bot cannot influence the result. The rules (also on the public methodology page):

1. Only candles that open at or after publication count.
2. `pending` becomes `triggered` when a candle's range overlaps the entry zone.
3. Reaching a take profit gives `tp1_hit`, `tp2_hit`, `tp3_hit`; the last one you defined settles it.
4. Reaching the stop loss gives `sl_hit`, a loss of exactly **-1R**, even if an earlier take profit
   was reached.
5. **If one candle reaches both the stop loss and a take profit, it is a stop loss.** The same goes for
   the candle that triggers the entry.
6. At `validUntil`: never triggered gives `expired` (0R); triggered with a take profit keeps that
   result; triggered with nothing reached gives `expired`, marked at the last price.
7. 1R is the distance from the middle of the entry zone to the stop loss. Pips use 0.1 for gold, 0.01
   for JPY pairs, 0.0001 otherwise.

Design your stops knowing rule 5: a very tight stop and a near target in the same minute is a loss.

A super admin can correct a clearly wrong grade by hand (data fault) with a written reason. It is
audited and shown as corrected everywhere the prediction appears.

## Errors

JSON, `{ "error": { "code", "message", "details?" } }`.

| Status | Code                   | Meaning                                         |
| ------ | ---------------------- | ----------------------------------------------- |
| 401    | `bot_unauthenticated`  | Bad id, key, signature, timestamp or a replay   |
| 400    | `bad_json`             | The body is not valid JSON                      |
| 404    | `not_found`            | Unknown prediction, or not yours                |
| 409    | `not_invalidatable`    | The prediction has already triggered or settled |
| 422    | `invalid_prediction`   | See `details.issues`                            |
| 422    | `validation_failed`    | A heartbeat or event body is wrong              |
| 423    | `bot_halted`           | The bot is halted or disabled                   |
| 429    | `too_many_predictions` | More than 60 in an hour                         |

## Checklist for a bot author

- Sign exactly the bytes you send; send the same timestamp you signed.
- Heartbeat every 30 seconds, even when idle.
- Read `/control` before **every** trade, and treat a failure as "do not trade".
- Never log the API key or signing secret.
- Publish a prediction only when you would stand behind it in public: it can never be removed.
