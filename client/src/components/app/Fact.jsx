export default function Fact({ label, children }) {
  return (
    <div>
      <dt className="text-xs text-ink-400">{label}</dt>
      <dd className="mt-1 tabular-nums text-ink-100">{children}</dd>
    </div>
  );
}
