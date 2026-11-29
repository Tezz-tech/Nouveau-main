/** Plain-language explanations for Autopilot's tap-to-explain terms. One or two sentences each. */
export const GLOSSARY = {
  drawdown: {
    label: 'Drawdown',
    text: 'How far your balance has fallen from its highest point. A 10% drawdown means you are 10% below your peak. Every strategy has them.',
  },
  lot: {
    label: 'Lot',
    text: 'The size of a trade. A standard lot is 100,000 units of currency; 0.01 is the smallest common size. Nouveau sizes trades for your balance.',
  },
  multiplier: {
    label: 'Size',
    text: "How big your trades are compared with the strategy's own. A higher size means bigger gains and bigger losses.",
  },
  stop_out: {
    label: 'Stop-out',
    text: 'When your broker closes your trades because your balance has fallen too far. Your Nouveau loss limit pauses copying well before that.',
  },
  performance_fee: {
    label: 'Performance fee',
    text: 'A share of the profit a strategy makes for you, worked out once a month. Only on closed trades, and only above your previous best. No profit, no fee.',
  },
  high_water_mark: {
    label: 'Previous best',
    text: 'The highest your total profit has reached. We only charge a fee on profit above it, so you never pay twice for winning back a loss.',
  },
  balance: {
    label: 'Balance',
    text: 'The money in your broker account from deposits and closed trades. It does not move with trades that are still open.',
  },
  equity: {
    label: 'Equity',
    text: 'Your balance plus or minus the profit or loss on trades that are still open. It is what your account would be worth if you closed everything now.',
  },
  leverage: {
    label: 'Leverage',
    text: 'Borrowed buying power from your broker. It lets a small deposit control a larger trade, which magnifies gains and losses.',
  },
  copy_trading: {
    label: 'Copy trading',
    text: 'When a strategy places a trade, the same trade is placed on your account, scaled to your balance. You keep control and can stop at any time.',
  },
  broker: {
    label: 'Broker',
    text: 'The company that holds your trading money and carries out trades. Your money stays with your broker, never with Nouveau.',
  },
  metatrader: {
    label: 'MetaTrader',
    text: 'The trading software (MT4 or MT5) most brokers use. Your broker gives you an account number and password for it.',
  },
  risk_level: {
    label: 'Risk level',
    text: 'A score from 1 (calm) to 5 (bold). Higher levels aim for more growth and can fall further along the way.',
  },
  win_rate: {
    label: 'Win rate',
    text: 'The share of trades that made money. A strategy can lose often and still do well if its wins are bigger than its losses.',
  },
  profit_factor: {
    label: 'Profit factor',
    text: 'Money won divided by money lost. Above 1 means winners beat losers; 2 means it won twice what it lost.',
  },
  realised: {
    label: 'Realised profit',
    text: 'Profit from trades that have closed. Profit on open trades can still change, so it does not count for fees.',
  },
};
