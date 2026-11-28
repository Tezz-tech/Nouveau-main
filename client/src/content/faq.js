/** FAQ entries. Wording avoids certainty language; see `npm run check:phrases`. */
export const FAQ = [
  {
    q: 'Does Nouveau hold my money?',
    a: 'No. Your funds stay in your own broker account, in your name. Nouveau only places copied trades on that account, and cannot withdraw or move your money. You can disconnect at any time.',
  },
  {
    q: 'Will I make money?',
    a: 'We cannot promise that. Trading forex and CFDs carries a high risk of loss, and every strategy has losing months. We show historical results, including the worst month and the biggest drop, so you can decide with the full picture.',
  },
  {
    q: 'How does copying work?',
    a: 'Each strategy is traded by an AI bot on a master account. When it opens or closes a trade, the same trade is placed on your account automatically, scaled to your balance and the risk setting you choose.',
  },
  {
    q: 'What do I need to start?',
    a: 'A MetaTrader 4 or 5 account with a supported broker, and the minimum balance for the strategy you pick. If you have never traded, we guide you through opening one. MetaTrader 5 accounts must be of the "hedging" type.',
  },
  {
    q: 'Why do you need my trading password?',
    a: 'Placing trades needs the main trading password; the read-only investor password is not enough. We pass it to our trade-copying provider to connect your account and never store it. If you prefer, you can change it afterwards.',
  },
  {
    q: 'What does it cost?',
    a: 'Two things, both shown before you pay: a subscription for each strategy (monthly or quarterly), and a performance fee that is a percentage of the net profit the strategy makes on your account. There are no other charges from Nouveau. Your broker has its own spreads and commissions.',
  },
  {
    q: 'How does the performance fee work?',
    a: 'It only applies to realised profit above your previous peak (a "high-water mark"). If a month loses money you pay no performance fee, and you do not pay again on profit that only wins back an earlier loss.',
  },
  {
    q: 'Can I stop whenever I want?',
    a: 'Yes. Pause copying in one tap, or stop and disconnect. Whether trades that are already open are closed or left open depends on the strategy, and we tell you clearly before you confirm.',
  },
  {
    q: 'How do I pay?',
    a: 'By card, bank transfer or USSD through Paystack (in naira), or by crypto such as USDT.',
  },
  {
    q: 'Is Nouveau regulated?',
    a: 'Regulatory registration details, where they apply, are shown in the footer of this site. Rules for online trading and copy services in Nigeria and across Africa are changing, and we keep this page up to date.',
  },
];
