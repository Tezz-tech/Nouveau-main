/** Histogram of trade results (percent of account per trade). Wins and losses are split by side of zero. */
export default function DistributionBars({ buckets }) {
  const max = Math.max(...buckets.map((b) => b.count), 1);
  return (
    <figure>
      <div
        className="flex h-40 items-end gap-px"
        role="img"
        aria-label="Distribution of trade results, from losses on the left to wins on the right"
      >
        {buckets.map((b) => (
          <div
            key={b.from}
            title={`${b.from.toFixed(2)}% to ${b.to.toFixed(2)}%: ${b.count} trades`}
            className={`flex-1 rounded-t-sm ${b.from >= 0 ? 'bg-profit/70' : 'bg-loss/70'}`}
            style={{ height: `${Math.max(2, (b.count / max) * 100)}%` }}
          />
        ))}
      </div>
      <figcaption className="mt-2 flex justify-between text-xs text-ink-400">
        <span>Losses (−{Math.abs(buckets[0]?.from ?? 0).toFixed(1)}%)</span>
        <span>Wins (+{(buckets.at(-1)?.to ?? 0).toFixed(1)}%)</span>
      </figcaption>
    </figure>
  );
}
