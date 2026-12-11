# MetaApi and CopyFactory integration

Everything MetaApi-related sits behind one gateway (`server/src/integrations/metaapi/`). The rest of
the app only ever calls the gateway, never the SDK. Two implementations exist: `mock` (default,
needs no keys) and `live`. Choose with `METAAPI_MODE=mock|live`.

## What has and has not been verified

The live adapter was written against the SDK that is installed in this repository
(`metaapi.cloud-sdk` 29.x, which depends on `metaapi.cloud-copyfactory-sdk` 11.x), by reading its
type definitions, source and examples. **It has never run against a real MetaApi account**, because
no API token was available. Treat the first live run as a test.

| Area                                                                                         | Status                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Method names, argument order, field names                                                    | Checked against the installed SDK source and types                                                                                                                                                                                                                     |
| Close behaviour on removing a subscription                                                   | Checked: the SDK default is `close-immediately`, so the adapter always passes `preserve` or `close-immediately` explicitly                                                                                                                                             |
| Account fields used for checks (`investorMode`, `marginMode`, `tradeAllowed`)                | Checked in the SDK's type definitions                                                                                                                                                                                                                                  |
| Call shapes (what we send)                                                                   | Unit-tested against a fake SDK (`test/metaapi-live.test.js`)                                                                                                                                                                                                           |
| Error classification from **connection failure messages** (wrong password, server not found) | **Best effort.** Matched by message text (`E_AUTH`, `E_SRV_NOT_FOUND`, ...). Confirm against real failures and adjust `mapSdkError`                                                                                                                                    |
| Grouping of CopyFactory deals into trades (`dealsToTrades`)                                  | **Unverified.** Assumes opening and closing deals share `slavePositionId`, and that the first deal opens and a later one closes. Prices are not mapped. Check with real transactions before relying on it for fees                                                     |
| "Max drawdown" risk limit                                                                    | An approximation. CopyFactory risk limits are measured from a start time, not from a running peak, so the limit means "stop copying and close open positions if equity falls this far below where it was when copying (re)started". The most a customer can set is 40% |
| SDK loading                                                                                  | Must be loaded as CommonJS (`createRequire`). A native ESM `import` resolves to the browser build and crashes                                                                                                                                                          |

## Real calls used

| Gateway method                                        | SDK call                                                                                                                                                                                                         |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provisionSubscriberAccount` / `provisionMaster`      | `api.metatraderAccountApi.createAccount({ type: 'cloud-g2', platform, server, login, password, magic, region, reliability, copyFactoryRoles: ['SUBSCRIBER' or 'PROVIDER'] })`, then `account.deploy()` if needed |
| `updateCredentials`                                   | `account.update({ password, ... })`, then `account.redeploy()`                                                                                                                                                   |
| `deployAccount` / `undeployAccount` / `removeAccount` | `account.deploy()` / `.undeploy()` / `.remove()`                                                                                                                                                                 |
| `waitConnected`                                       | `account.waitDeployed(t)` then `account.waitConnected(t, 1000)`                                                                                                                                                  |
| `getAccountState`                                     | `account.state`, `account.connectionStatus`                                                                                                                                                                      |
| `getAccountInfo`                                      | `account.getRPCConnection()` then `connect()`, `waitSynchronized()`, `getAccountInformation()`, `close()`                                                                                                        |
| `createStrategy`                                      | `copyFactory.configurationApi.generateStrategyId()` then `updateStrategy(id, { name, description, accountId })`                                                                                                  |
| `subscribe` / `updateSubscription`                    | `configurationApi.getSubscriber(id)` then `updateSubscriber(id, { name, subscriptions })`, merging so the account's other strategies are kept, serialised per account                                            |
| `unsubscribe`                                         | `configurationApi.removeSubscription(subscriberId, strategyId, { mode })` where mode is `preserve` or `close-immediately`                                                                                        |
| `getSubscriberTrades`                                 | `historyApi.getSubscriptionTransactions(from, till, strategyIds, [subscriberId], offset, limit)`, paged 1000 at a time                                                                                           |
| `getStrategyTrades`                                   | `historyApi.getProvidedTransactions(from, till, [strategyId], undefined, offset, limit)`                                                                                                                         |
| `getStopouts`                                         | `tradingApi.getStopouts(subscriberId)` (polled; no listener to keep alive)                                                                                                                                       |

## Resilience

Every gateway call goes through `withResilience`: a central limiter (max 5 concurrent, paced), retry
with exponential backoff and jitter for transient errors (honouring a 429's recommended retry time),
and a circuit breaker that opens after 5 consecutive outages and fails fast for 30 s. Credential and
validation errors are never retried and never open the breaker. Region and reliability are
configurable (`METAAPI_REGION`, `METAAPI_RELIABILITY`).

## The password

The trading password exists in one place: the HTTP request that links the account. It is passed
straight to `provisionSubscriberAccount` and dropped. It is not stored, not logged (pino redaction),
not sent in job payloads (BullMQ keeps them in Redis), not emitted over Socket.io and not in emails.
A test (`accounts-linking.test.js`) scans every collection, all events, the mail outbox and the
queue calls for a unique password after linking.

## Mock mode

The mock simulates provisioning delays, connection failures that only appear when connecting (as in
the real API), copied trades with P&L, disconnections and stop-outs. Speed and noise are
configurable: `MOCK_SPEED` (0 = instant, used in tests), `MOCK_TICK_MS`, `MOCK_CHAOS=true` for random
disconnections.

Values that trigger specific behaviour, for trying the error paths by hand:

| Input                             | Result                                      |
| --------------------------------- | ------------------------------------------- |
| password `wrong-password`         | Wrong credentials                           |
| password `investor-password`      | Connects in read-only mode, rejected        |
| server contains `unknown`         | Server not found                            |
| server contains `unsupported`     | Broker not supported                        |
| MT5 and server contains `netting` | Netting account, rejected                   |
| login ends in `9999`              | Timeout                                     |
| server contains `small`           | Balance of 150 (for minimum-balance checks) |

Programmatic controls for tests and demos (`gateway.raw`): `tick()`, `forceTrade(strategyId,
{ pnlPct, symbol, side })`, `forceOpen`, `forceClose`, `forceDisconnect`, `forceReconnect`,
`forceStopout`, `setBalance`.

The simulator is in memory. After a server restart the database still has accounts and strategies it
has forgotten: `bootstrapMock()` re-registers strategies, and unknown accounts are recreated as
connected demo accounts on first use.

## Background jobs

| Job                | Default interval | What it does                                                                                             |
| ------------------ | ---------------- | -------------------------------------------------------------------------------------------------------- |
| `link-account`     | on demand        | Deploy, wait for connection, verify, save, push progress                                                 |
| `sync-trades`      | 3 min            | Upsert copied trades (idempotent), push `trade:*` events, refresh balance when trades close              |
| `monitor-accounts` | 2 min            | Connection health, grace-period pause, auto-resume, stop-out detection                                   |
| `snapshot-equity`  | hourly           | Hourly and daily equity snapshots                                                                        |
| `recalc-stats`     | hourly           | Strategy stats from master history (skipped below 30 closed trades, so seeded stats are not overwritten) |
| `undeploy-idle`    | daily            | Undeploy accounts with no active copying for `IDLE_UNDEPLOY_DAYS`; redeployed on demand                  |

Queue: `QUEUE_MODE=inline` runs jobs in-process (default in development and tests, no Redis
needed). `QUEUE_MODE=bullmq` uses Redis (default in production). The BullMQ path is written against
bullmq 6.x but has not been run, as no Redis was available here.
