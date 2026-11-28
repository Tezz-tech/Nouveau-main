import { SAMPLE_DATA } from '../../data/strategies.js';

/** Shown wherever synthetic performance is displayed. Removed automatically once real data is wired in. */
export default function SampleDataNotice() {
  if (!SAMPLE_DATA) return null;
  return (
    <p className="rounded-md border border-gold-500/40 bg-gold-500/10 px-4 py-2 text-xs text-ink-100">
      <strong className="font-medium">Sample data.</strong> These numbers are generated for this
      preview and are not a real track record.
    </p>
  );
}
