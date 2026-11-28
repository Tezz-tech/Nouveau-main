import { useQuery } from '@tanstack/react-query';
import logo from './assets/brand/logo-mark.png';

async function fetchHealth() {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error(`Health check failed (${res.status})`);
  return res.json();
}

function StatusDot({ state }) {
  const up = state === 'up' || state === 'ok';
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className={`h-2 w-2 rounded-full ${up ? 'bg-profit animate-pulse' : 'bg-loss'}`}
      />
      <span className="tabular-nums">{state}</span>
    </span>
  );
}

export default function App() {
  const { data, error, isLoading } = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    refetchInterval: 10_000,
  });

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-8 px-4 py-16">
      <header className="flex items-center gap-4">
        <img src={logo} alt="" width="56" height="56" className="h-14 w-14 object-contain" />
        <div>
          <h1 className="font-display text-4xl text-ink-100">Nouveau</h1>
          <p className="text-ink-400">Foundations running. Your money stays in your own broker.</p>
        </div>
      </header>

      <section
        aria-live="polite"
        className="rounded-lg border border-navy-700 bg-navy-900 p-6 text-sm text-ink-400"
      >
        <h2 className="mb-4 font-medium text-ink-100">System status</h2>
        {isLoading && <p>Checking API…</p>}
        {error && <p className="text-loss">API unreachable. Is `npm run dev` running?</p>}
        {data && (
          <dl className="grid grid-cols-2 gap-y-2">
            <dt>API</dt>
            <dd>
              <StatusDot state={data.status === 'ok' ? 'ok' : 'degraded'} />
            </dd>
            <dt>MongoDB</dt>
            <dd>
              <StatusDot state={data.services.mongo} />
            </dd>
            <dt>Redis</dt>
            <dd>
              <StatusDot state={data.services.redis} />
            </dd>
            <dt>MetaApi mode</dt>
            <dd className="text-gold-400">{data.modes.metaapi}</dd>
          </dl>
        )}
      </section>

      <p className="text-xs text-ink-400">
        Trading involves risk and you can lose money. Past performance does not guarantee future
        results.
      </p>
    </main>
  );
}
