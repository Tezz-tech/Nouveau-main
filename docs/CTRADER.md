# cTrader

cTrader is offered next to MetaTrader. A customer picks either one when linking an account.

## Switch it on

1. Create an application at https://openapi.ctrader.com and set its redirect URI to
   `https://<your site>/app/ctrader`.
2. In the server's environment set `CTRADER_MODE=live`, `CTRADER_CLIENT_ID` and
   `CTRADER_CLIENT_SECRET`.
3. Test with cTrader **demo** accounts first. This code has only been run against a simulated cTrader.

## How it works

- Linking: the customer signs in on cTrader's page. No password reaches us; tokens are stored
  encrypted.
- Copying: the strategy's master account stays on MetaTrader (through MetaApi). Every
  `CTRADER_COPY_SECONDS` the server compares its open trades with each follower's and opens, moves
  stops or closes to match.
- Limits: size follows the follower's equity, the per-trade risk limit, the symbol filter and the
  loss limit. A trade whose stop cannot be set is closed at once.

## Limits to know

- The server must run all the time. A sleeping free instance copies nothing until it wakes.
- Copies can lag the master by a few seconds, so fill prices differ.
- Per-trade risk limits work for pairs quoted in or based on US dollars, and gold.
- Accounts must be hedging accounts in US dollars for the per-trade and balance checks to apply.
