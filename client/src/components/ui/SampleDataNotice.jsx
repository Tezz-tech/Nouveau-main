import { useShowcase } from '../../lib/showcase.js';

/** Shown wherever synthetic performance is displayed. Hidden automatically once the API serves a strategy with a real track record. */
export default function SampleDataNotice() {
  if (!useShowcase().sample) return null;
  return (
    <p className="rounded-md border border-gold-500/40 bg-gold-500/10 px-4 py-2 text-xs text-ink-100">
      <strong className="font-medium">Sample data.</strong> These numbers are generated for this
      preview and are not a real track record.
    </p>
  );
}
