import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { post } from '../lib/api.js';
import { useSocketEvent } from '../lib/socket.js';
import Button from './ui/Button.jsx';
import StatusPill from './ui/StatusPill.jsx';

/** Minutes and seconds left, ticking once a second. */
function useCountdown(until) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!until) return null;
  const left = Math.max(0, new Date(until).getTime() - now);
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return { left, text: `${m}:${String(s).padStart(2, '0')}` };
}

/** The address, exact amount, QR and a live status for a crypto payment. */
export default function CryptoPanel({ initial }) {
  const [payment, setPayment] = useState(initial);
  const timer = useCountdown(payment.expiresAt);
  const [copied, setCopied] = useState('');
  const open = payment.status === 'pending' || payment.status === 'initialized';

  // The server pushes changes; polling is the fallback if the socket is down.
  useSocketEvent('payment:updated', (e) => e.id === payment.id && refresh());
  useEffect(() => {
    if (!open) return undefined;
    const t = setInterval(refresh, 10_000);
    return () => clearInterval(t);
  });
  async function refresh() {
    try {
      setPayment((await post(`/billing/payments/${payment.id}/verify`)).payment);
    } catch {
      /* the next tick tries again */
    }
  }
  const copy = async (what, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      /* clipboard blocked: the text is selectable */
    }
  };

  if (payment.status === 'succeeded')
    return (
      <div role="status" className="rounded-xl border border-profit/40 bg-navy-900 p-6">
        <h2 className="font-display text-2xl text-ink-100">Payment received</h2>
        <p className="mt-2 text-ink-400">
          {payment.purpose === 'performance_fee'
            ? 'Your performance fee is settled. Thank you.'
            : payment.purpose === 'predictions'
              ? 'Live predictions are on for the next 30 days.'
              : 'Your subscription is active and copying has started.'}
        </p>
        {payment.crypto?.overpaid && (
          <p className="mt-2 text-sm text-ink-400">
            You sent a little more than needed. Contact support if you would like the difference
            back.
          </p>
        )}
        <Link
          to={
            payment.purpose === 'performance_fee'
              ? '/app/billing'
              : payment.purpose === 'predictions'
                ? '/app/predictions'
                : '/app/accounts'
          }
          className="mt-4 inline-block text-gold-500 underline"
        >
          {payment.purpose === 'performance_fee'
            ? 'Back to billing'
            : payment.purpose === 'predictions'
              ? 'See predictions'
              : 'Go to your accounts'}
        </Link>
      </div>
    );
  if (!open)
    return (
      <div role="alert" className="rounded-xl border border-navy-700 bg-navy-900 p-6">
        <h2 className="font-display text-2xl text-ink-100">
          {payment.status === 'expired'
            ? 'This payment window closed'
            : 'This payment did not complete'}
        </h2>
        <p className="mt-2 text-ink-400">
          Nothing was taken. If you already sent funds, contact support with this page.
        </p>
        <Button className="mt-4" onClick={() => window.location.reload()}>
          Start again
        </Button>
      </div>
    );

  const c = payment.crypto;
  return (
    <div className="rounded-xl border border-navy-700 bg-navy-900 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl text-ink-100">Send {c.payCurrency.toUpperCase()}</h2>
        <StatusPill tone="pending">Waiting for payment</StatusPill>
      </div>
      <div className="mt-5 grid gap-6 sm:grid-cols-[auto_1fr]">
        {c.qr && (
          <img
            src={c.qr}
            alt="QR code of the payment address"
            width="200"
            height="200"
            className="rounded-lg bg-white p-2"
          />
        )}
        <div className="min-w-0 space-y-4 text-sm">
          <div>
            <p className="text-ink-400">Send exactly</p>
            <p className="font-display text-3xl tabular-nums text-ink-100">
              {c.payAmount} <span className="text-lg">{c.payCurrency.toUpperCase()}</span>
            </p>
            <button
              type="button"
              onClick={() => copy('amount', c.payAmount)}
              className="mt-1 text-xs text-gold-500 underline"
            >
              {copied === 'amount' ? 'Copied' : 'Copy amount'}
            </button>
          </div>
          <div>
            <p className="text-ink-400">
              To this address{c.network ? ` (${c.network} network)` : ''}
            </p>
            <p className="break-all rounded-md border border-navy-700 bg-navy-800 p-3 font-mono text-ink-100">
              {c.payAddress}
            </p>
            <button
              type="button"
              onClick={() => copy('address', c.payAddress)}
              className="mt-1 text-xs text-gold-500 underline"
            >
              {copied === 'address' ? 'Copied' : 'Copy address'}
            </button>
          </div>
          {timer && (
            <p className="text-ink-400" aria-live="off">
              Time left: <span className="tabular-nums text-ink-100">{timer.text}</span>
            </p>
          )}
        </div>
      </div>
      {c.partial && (
        <p
          role="alert"
          className="mt-5 rounded-md border border-gold-500/50 p-3 text-sm text-ink-100"
        >
          We received {c.actuallyPaid} {c.payCurrency.toUpperCase()}, which is less than needed.
          Send the remaining amount to the same address before the time runs out.
        </p>
      )}
      <ul className="mt-5 list-disc space-y-1 pl-5 text-xs text-ink-400">
        <li>
          Send only {c.payCurrency.toUpperCase()} on the {c.network ?? 'stated'} network. Other
          coins or networks are lost.
        </li>
        <li>Fees charged by your exchange or wallet come on top: the full amount must arrive.</li>
        <li>This page updates by itself. Confirmation can take a few minutes.</li>
      </ul>
    </div>
  );
}
