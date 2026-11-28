const TONES = {
  live: { dot: 'bg-profit', text: 'text-ink-100', pulse: true },
  pending: { dot: 'bg-gold-500', text: 'text-ink-100', pulse: true },
  ok: { dot: 'bg-profit', text: 'text-ink-100', pulse: false },
  paused: { dot: 'bg-ink-400', text: 'text-ink-400', pulse: false },
  error: { dot: 'bg-loss', text: 'text-ink-100', pulse: false },
};

/** Motion carries meaning: a pulsing dot means the connection is alive right now. */
export default function StatusPill({ tone = 'live', children }) {
  const t = TONES[tone];
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border border-navy-700 bg-navy-900 px-3 py-1 text-xs ${t.text}`}
    >
      <span className="relative flex h-2 w-2" aria-hidden="true">
        {t.pulse && (
          <span
            className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${t.dot}`}
          />
        )}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${t.dot}`} />
      </span>
      {children}
    </span>
  );
}
