import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { post } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import Button from '../../components/ui/Button.jsx';
import { motion, useReducedMotion } from 'framer-motion';

/** One gold ring that settles once. Nothing repeats, and nothing moves for reduced motion. */
function Celebrate() {
  const reduce = useReducedMotion();
  return (
    <motion.div
      aria-hidden="true"
      initial={reduce ? false : { scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.5, ease: 'easeOut' }}
      className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-gold-500 text-3xl text-gold-400"
    >
      ✓
    </motion.div>
  );
}

/**
 * Where the card checkout sends the customer back. The URL is never trusted: we ask the server,
 * which asks the payment provider, and show what it says. The webhook may arrive first or last.
 */
export default function BillingReturn() {
  const [params] = useSearchParams();
  const id = params.get('paymentId');
  const [payment, setPayment] = useState(null);
  const [tries, setTries] = useState(0);
  const [error, setError] = useState('');

  const check = async () => {
    try {
      setPayment((await post(`/billing/payments/${id}/verify`)).payment);
      setError('');
    } catch (e) {
      setError(e.message);
    }
  };
  useSocketEvent('payment:updated', (e) => e.id === id && check());
  useEffect(() => {
    if (!id) return undefined;
    check();
    // Give the provider a short while to confirm, then stop.
    const t = setInterval(() => setTries((n) => n + 1), 3000);
    return () => clearInterval(t);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tries > 0 && tries <= 10 && payment && ['pending', 'initialized'].includes(payment.status))
      check();
  }, [tries]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!id)
    return (
      <p className="text-ink-400">
        Nothing to check here.{' '}
        <Link to="/app/billing" className="text-gold-500 underline">
          Go to billing
        </Link>
      </p>
    );
  if (error)
    return (
      <p role="alert" className="text-loss">
        {error}
      </p>
    );
  if (!payment) return <p className="text-ink-400">Checking your payment…</p>;

  const waiting = ['pending', 'initialized'].includes(payment.status);
  return (
    <div className="mx-auto max-w-xl space-y-4 text-center" role="status" aria-live="polite">
      {payment.status === 'succeeded' && (
        <>
          <Celebrate />
          <h1 className="text-3xl text-ink-100">You&apos;re all set</h1>
          <p className="text-ink-400">
            {payment.purpose === 'connection'
              ? 'Payment received. You can now connect your broker account.'
              : payment.purpose === 'performance_fee'
                ? 'Payment received. Your performance fee is settled.'
                : payment.purpose === 'predictions'
                  ? 'Payment received. Live predictions are on for 30 days.'
                  : 'Payment received. Your strategy is starting on your account.'}
          </p>
          <Link
            to={
              payment.purpose === 'performance_fee'
                ? '/app/billing'
                : payment.purpose === 'predictions'
                  ? '/app/predictions'
                  : '/app/accounts'
            }
          >
            <Button>
              {payment.purpose === 'connection'
                ? 'Connect my account'
                : payment.purpose === 'performance_fee'
                  ? 'Back to billing'
                  : payment.purpose === 'predictions'
                    ? 'See predictions'
                    : 'Go to my accounts'}
            </Button>
          </Link>
        </>
      )}
      {waiting && (
        <>
          <h1 className="text-3xl text-ink-100">
            {tries > 10 ? 'Still waiting for confirmation' : 'Confirming your payment…'}
          </h1>
          <p className="text-ink-400">
            {tries > 10
              ? 'Your bank can take a few minutes. You do not need to stay: we will email you and start copying the moment it clears.'
              : 'This usually takes a few seconds.'}
          </p>
          {tries > 10 && (
            <Link to="/app/billing" className="text-gold-500 underline">
              Go to billing
            </Link>
          )}
        </>
      )}
      {['failed', 'expired'].includes(payment.status) && (
        <>
          <h1 className="text-3xl text-ink-100">The payment did not go through</h1>
          <p className="text-ink-400">
            Nothing was charged. You can try again with the same or another card, or pay with
            crypto.
          </p>
          {payment.purpose === 'connection' && (
            <Link to="/app/accounts">
              <Button>Try again</Button>
            </Link>
          )}
          {payment.purpose === 'predictions' && (
            <Link to="/app/predictions">
              <Button>Try again</Button>
            </Link>
          )}
          {payment.subscription && (
            <Link
              to={
                payment.purpose === 'performance_fee'
                  ? `/app/billing/fees/${payment.feeStatement}`
                  : `/app/billing/checkout/${payment.subscription}`
              }
            >
              <Button>Try again</Button>
            </Link>
          )}
        </>
      )}
    </div>
  );
}
