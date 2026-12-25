import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { patch } from '../../../lib/api.js';
import { useMe } from '../../../lib/me.js';
import Button from '../../../components/ui/Button.jsx';
import Disclosure from '../../../components/app/Disclosure.jsx';

export default function Onboarding() {
  const { data: me } = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const accepted = me?.disclosures.risk.accepted === me?.disclosures.risk.current;
  const finish = useMutation({
    mutationFn: () => patch('/me/onboarding', { complete: true }),
    onSuccess: (d) => {
      qc.setQueryData(['me'], d.user);
      navigate('/app', { replace: true });
    },
  });

  if (!me) return <p className="text-ink-400">Loading…</p>;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <section className="space-y-4 rounded-xl border border-navy-700 bg-navy-900 p-6">
        <p className="text-sm uppercase tracking-widest text-gold-500">Your account is ready</p>
        <h1 className="font-display text-3xl text-ink-100">Welcome, {me.name.split(' ')[0]}</h1>
        <p className="max-w-xl text-sm leading-relaxed text-ink-400">
          Explore your dashboard, strategies and free AI predictions. You can connect a broker
          account later if you choose to copy a strategy.
        </p>
      </section>

      {accepted ? (
        <Button loading={finish.isPending} onClick={() => finish.mutate()}>
          Go to your dashboard
        </Button>
      ) : (
        <section className="space-y-4 rounded-xl border border-navy-700 bg-navy-900 p-6">
          <h2 className="font-display text-2xl text-ink-100">One thing before you begin</h2>
          <p className="text-sm text-ink-400">
            Please review this important risk information. This is the only required setup step.
          </p>
          <Disclosure version={me.disclosures.risk.current} onAccepted={() => finish.mutate()} />
        </section>
      )}

      {finish.error && (
        <p role="alert" className="text-sm text-loss">
          {finish.error.message}
        </p>
      )}
    </div>
  );
}
