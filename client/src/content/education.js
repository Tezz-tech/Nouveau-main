/**
 * Short guides for the Learn hub. Written in plain words for people who have never traded. No
 * promises about returns: every guide that touches performance says losses are normal and possible.
 */
export const GUIDES = [
  {
    id: 'platform',
    title: 'What Nouveau Capital is',
    minutes: 2,
    body: [
      'Nouveau Capital (we call it Nouveau for short) lets you follow trading strategies without trading yourself. You link your own broker account, pick a strategy, and the strategy’s trades are copied onto your account automatically.',
      'Your money stays at your broker the whole time. Nouveau cannot withdraw it, and you can pause or stop whenever you like.',
      'Some strategies are run by an AI that reads the market and the economic calendar before it trades. Every strategy page shows its history, its worst stretch and what it costs, so you can decide for yourself.',
    ],
  },
  {
    id: 'start',
    title: 'How to use Nouveau, step by step',
    minutes: 4,
    body: [
      '1. Sign up and answer a few short questions about what you want and how much risk you are comfortable with. This helps us suggest a strategy and a risk setting.',
      '2. Link your broker account (the Accounts page). You need the server name, your account number and your main trading password. A new account can take several minutes to connect the first time. We use the password once and do not store it.',
      '3. Open Strategies and read the page of the one you like: what it trades, its history, its worst month and its price. Choose a plan (1 month or 3 months) and a risk setting (Careful, Balanced or Bold).',
      '4. Pay for the plan. Nothing is copied until you pay. Copying starts after the payment is confirmed.',
      '5. Watch it on Activity (each trade, open or closed), Analytics (how you are doing) and Subscriptions (when your plan ends, with the days left, and a switch to stop it renewing). Billing shows payments and performance-fee statements.',
      '6. Pause or stop at any time from Subscriptions. Your risk setting includes a loss limit that pauses copying if your balance falls by a set amount (never more than 40%).',
    ],
  },
  {
    id: 'ai',
    title: 'How the AI strategy works',
    minutes: 3,
    body: [
      'The AI strategy trades a few markets: gold and the major currency pairs. Each day it reads the prices and the economic calendar, then decides whether to buy, sell or wait. Waiting is a normal answer.',
      'The AI suggests how much to risk on a trade, but the platform’s code sets the limits and the AI cannot go past them: a small share of the account per trade, a stop loss on every trade, a cap on how many trades are open, a daily loss limit, and a pause around big news.',
      'When a trade works, the stop moves to break-even so a winner cannot turn into a loss. A trade that is clearly going wrong can be closed early. After every closed trade the AI writes one lesson and reads its lessons before the next decision.',
      'It is not perfect. It will have losing trades, losing weeks and sometimes losing months. Use only money you can afford to lose.',
    ],
  },
  {
    id: 'length',
    title: 'How long does a strategy run?',
    minutes: 2,
    body: [
      'You choose 1 month (30 days) or 3 months (90 days) when you subscribe. The date your plan ends is shown when you pay and on the Subscriptions page, with the number of days left.',
      'The plan renews on its own at the end unless you turn renewal off. If you turn it off, copying carries on until the end date and then stops. You can also stop at any time.',
      'The performance fee is separate from the plan: it is worked out once a month on closed trades only.',
    ],
  },
  {
    id: 'predictions',
    title: 'Predictions: what is free and what is paid',
    minutes: 2,
    body: [
      'Predictions are calls published for a market: a direction, an entry zone, a stop loss and targets, with a confidence number from 0 to 100. They are for people who use the Pro view. A prediction is a view of what might happen, not a promise.',
      'Calls at 50 confidence or below are free: you see them live, in full. Calls above 50 are for paying members. Free members see them after a short delay, with the levels hidden until the call has settled.',
      'Every call is graded by the platform, not by whoever published it, and the track record shows losses and withdrawn calls too. Confidence is not a chance of winning, so do not treat it as one.',
    ],
  },
  {
    id: 'forex',
    title: 'What is forex?',
    minutes: 2,
    body: [
      'Forex is the market where currencies are swapped, like naira, dollars, euros and pounds. Prices move all day, every weekday, because millions of people and businesses are buying and selling at once.',
      'A trader tries to profit from those price moves, for example by buying a currency they expect to rise. Gold trades in a similar way and is popular with many strategies.',
      'You do not need to understand every chart to use Nouveau. A strategy does the trading and you decide how much to put at stake.',
    ],
  },
  {
    id: 'copy',
    title: 'How copying works',
    minutes: 2,
    body: [
      'Nouveau runs strategies on its own accounts. When a strategy places a trade, the same trade is placed on your broker account, sized for your balance and the risk setting you chose.',
      'Your money stays in your broker account the whole time. Nouveau cannot withdraw it. It can only place and close trades for the strategy you picked.',
      'You can pause or stop whenever you like. Trades already open are handled the way each strategy page explains.',
    ],
  },
  {
    id: 'losses',
    title: 'Why losses happen, and why that is normal',
    minutes: 3,
    body: [
      'Every strategy has losing trades and losing weeks, and some have losing months. Even strong strategies do not win every time. What matters is whether the wins outweigh the losses over a long period, and that is never certain.',
      'A drop from your highest balance is called a drawdown. The strategy page shows the biggest one in its history, but a future drop can be bigger.',
      'Only use money you can afford to lose. If a fall in your balance would cause you real hardship, choose the Careful setting or wait.',
    ],
  },
  {
    id: 'fees',
    title: 'How fees work',
    minutes: 2,
    body: [
      'There are two charges. First, a subscription for each strategy, monthly or quarterly. You see the price before you pay.',
      'Second, a performance fee: a share of the profit a strategy makes for you. It is worked out once a month, only on trades that have closed, and only on profit above your previous best.',
      'If a month loses money you pay no performance fee, and you do not pay again when you win that loss back. Every statement shows each trade and the sums behind the fee.',
    ],
  },
  {
    id: 'risk',
    title: 'Choosing how much risk to take',
    minutes: 2,
    body: [
      'Careful trades smaller. Balanced uses the strategy’s normal size. Bold trades bigger. Bigger trades can grow your balance faster, and they can shrink it faster too.',
      'A loss limit pauses copying if your balance falls by a set amount, so one bad stretch does not keep going.',
      'If you are unsure, start Careful. You can change it later.',
    ],
  },
  {
    id: 'broker',
    title: 'Opening a broker account',
    minutes: 4,
    body: [
      'A broker is the company that holds your trading money. You need a MetaTrader 4 or MetaTrader 5 account with a broker that lets copied trades through. The broker is not Nouveau, and you choose it.',
      'Steps: pick a regulated broker, create an account, verify your identity, and choose MetaTrader 5 with a hedging account if you can. Then deposit the amount you want to use. You will need three things from the broker: the server name, your account number and your trading password.',
      'Use your main trading password, not the read-only investor password. We use it once to connect and we do not store it.',
    ],
  },
];
