const LABELS = ['', 'Very low', 'Low', 'Medium', 'High', 'Very high'];

/** 1-5 risk meter. Filled segments plus text, so it never relies on colour alone. */
export default function RiskMeter({ level }) {
  return (
    <div
      className="inline-flex items-center gap-3"
      role="img"
      aria-label={`Risk level ${level} of 5: ${LABELS[level]}`}
    >
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((i) => (
          <span
            key={i}
            className={`h-2 w-5 rounded-sm ${i <= level ? 'bg-gold-500' : 'bg-navy-700'}`}
          />
        ))}
      </div>
      <span className="text-xs text-ink-400">{LABELS[level]}</span>
    </div>
  );
}
