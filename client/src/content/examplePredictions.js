/**
 * Illustrations of what a prediction looks like, shown only while none has been published. Written by
 * hand from the last prices before 25 December 2026 (gold from the futures price). They are not calls:
 * they never reach the database, are never graded and are not part of the track record.
 */
const example = (
  symbol,
  direction,
  from,
  to,
  stopLoss,
  takeProfits,
  confidence,
  rationale,
  fundamentals,
) => ({
  id: `example-${symbol}`,
  symbol,
  direction,
  timeframe: 'H4',
  botName: 'ISI AI Agent',
  entryZone: { from, to },
  stopLoss,
  takeProfits,
  confidence,
  rationale,
  fundamentals,
});

/** The date the fundamentals below were true. */
export const EXAMPLES_AS_OF = '25 December 2026';

export const EXAMPLE_PREDICTIONS = [
  example(
    'XAUUSD',
    'sell',
    3660,
    3668,
    3702,
    [3627, 3590],
    58,
    'Gold is under its 50-period average on the 4-hour chart and momentum is flat. A bounce into that average near 3,664 is the area to sell, with the stop above it.',
    'The US Federal Reserve raised rates to 4.00–4.25% on 9 December and markets expect more. Higher US rates and a strong dollar usually weigh on gold, which pays no interest.',
  ),
  example(
    'EURUSD',
    'buy',
    1.07,
    1.0706,
    1.0672,
    [1.073, 1.0755],
    55,
    'The euro is holding above its short average with mild upward momentum. A dip toward 1.0700 offers a better entry than buying near the recent high of 1.0731.',
    'The European Central Bank raised its deposit rate to 2.75% on 17 December, which supports the euro. US rates are still higher, so a strong dollar is the main risk to this idea.',
  ),
  example(
    'GBPUSD',
    'sell',
    1.28,
    1.2808,
    1.2842,
    [1.276, 1.2731],
    48,
    'The pound is below its 50-period average near 1.2804. This is a weak lean: selling is only interesting if price rallies into that level and stalls.',
    'The Bank of England held at 4% on 17 December when many expected a rise, which weighed on the pound. The vote was a close 5–4, so a rise early in 2027 could turn it.',
  ),
  example(
    'USDJPY',
    'buy',
    161.5,
    161.65,
    161.2,
    [162.03, 162.4],
    52,
    'The pair is ranging just above its 50-period average. Buying near the lower half of the range targets the recent high at 162.03.',
    'The Bank of Japan raised its rate to 1.5% on 18 December, but the yen hardly moved because US rates are far higher. That gap favours the dollar; a surprise from Japan is the risk.',
  ),
];
