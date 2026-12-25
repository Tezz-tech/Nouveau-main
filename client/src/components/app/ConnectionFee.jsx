import { useEffect, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { post } from '../../lib/api.js';
import Button from '../ui/Button.jsx';

const usd = (cents) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/** Shown when someone clicks Connect and has not paid yet. Nothing is charged until they choose to. */
export default function ConnectionFee({ fee, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.showModal?.();
  }, []);
  const pay = useMutation({
    mutationFn: () => post('/billing/connection-fee'),
    onSuccess: ({ payment }) => window.location.assign(payment.checkoutUrl),
  });
  const naira = Math.round((fee.usdCents / 100) * fee.usdNgnRate).toLocaleString('en-US');
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="connection-fee-title"
      className="w-full max-w-md rounded-xl border border-gold-500/50 bg-navy-900 p-6 text-ink-100 backdrop:bg-black/70"
    >
      <h2 id="connection-fee-title" className="font-display text-xl">
        One-time connection fee: {usd(fee.usdCents)}
      </h2>
      <p className="mt-2 text-sm text-ink-400">
        To connect your account you pay {usd(fee.usdCents)} (about ₦{naira}) once. You are not
        charged this again. After paying, come back and enter your account details to connect.
      </p>
      {pay.error && (
        <p role="alert" className="mt-3 text-sm text-loss">
          {pay.error.message}
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        <Button loading={pay.isPending} onClick={() => pay.mutate()}>
          Pay {usd(fee.usdCents)}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </dialog>
  );
}
