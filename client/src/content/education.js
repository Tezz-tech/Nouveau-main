/**
 * Short guides for the Learn hub. Written in plain words for people who have never traded. No
 * promises about returns: every guide that touches performance says losses are normal and possible.
 */
export const GUIDES = [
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
