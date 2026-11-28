import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import Button from '../../components/ui/Button.jsx';

const OUTCOMES = {
  paystack: [
    ['success', 'Pay successfully', 'primary'],
    ['success_card_declines', 'Pay successfully (this card declines on renewal)', 'secondary'],
    ['failed', 'Card declined', 'danger'],
  ],
  nowpayments: [
    ['finished', 'Pay in full', 'primary'],
    ['partially_paid', 'Pay too little', 'secondary'],
    ['overpaid', 'Pay too much', 'secondary'],
    ['expired', 'Let it expire', 'danger'],
  ],
};

/**
 * Development-only stand-in for the provider's hosted checkout page. Only reachable while a payment
 * provider runs in mock mode: the server refuses the call otherwise. Never used in production.
 */
export default function MockCheckout() {
  const [params] = useSearchParams();
  const id = params.get('paymentId');
  const navigate = useNavigate();
  const { data } = useQuery({
    queryKey: ['payment', id],
    queryFn: () => get(`/billing/payments/${id}`).then((d) => d.payment),
    enabled: !!id,
  });
  const pay = useMutation({
    mutationFn: (outcome) => post(`/billing/mock/${id}/complete`, { outcome }),
    onSuccess: () => navigate(`/app/billing/return?paymentId=${id}`),
  });
  if (!data) return <p className="text-ink-400">Loading…</p>;
  return (
    <div className="mx-auto max-w-md space-y-5 rounded-xl border border-dashed border-gold-500/60 p-6">
      <p className="text-xs uppercase tracking-wider text-gold-500">
        Mock {data.provider} checkout (development only)
      </p>
      <h1 className="text-2xl text-ink-100">
        Pay {(data.amount / 100).toLocaleString()} {data.currency}
      </h1>
      <p className="text-sm text-ink-400">
        No real money moves. Choose what the provider should do.
      </p>
      <div className="flex flex-col gap-3">
        {OUTCOMES[data.provider].map(([outcome, label, variant]) => (
          <Button
            key={outcome}
            variant={variant}
            loading={pay.isPending && pay.variables === outcome}
            onClick={() => pay.mutate(outcome)}
          >
            {label}
          </Button>
        ))}
      </div>
      {pay.error && (
        <p role="alert" className="text-sm text-loss">
          {pay.error.message}
        </p>
      )}
    </div>
  );
}
