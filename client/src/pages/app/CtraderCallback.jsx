import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { post } from '../../lib/api.js';
import Button from '../../components/ui/Button.jsx';

/** Set when the customer clicks "Sign in with cTrader", so a link sent by someone else does nothing. */
export const CTRADER_STARTED = 'nv-ctrader-started';

/** Where cTrader sends the customer back: pick which account to link. */
export default function CtraderCallback() {
  const [params] = useSearchParams();
  const code = params.get('code');
  const qc = useQueryClient();
  const [started] = useState(() => {
    try {
      return Boolean(sessionStorage.getItem(CTRADER_STARTED));
    } catch {
      return true; // storage blocked: do not lock the customer out
    }
  });
  const find = useMutation({ mutationFn: () => post('/accounts/ctrader/accounts', { code }) });
  const link = useMutation({
    mutationFn: (ctid) => post('/accounts/ctrader/link', { ticket: find.data.ticket, ctid }),
    onSuccess: () => {
      try {
        sessionStorage.removeItem(CTRADER_STARTED);
      } catch {
        /* nothing to clear */
      }
      qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });

  const asked = useRef(false); // the code works once, so ask once
  useEffect(() => {
    if (asked.current || !code || !started) return;
    asked.current = true;
    find.mutate();
  }, [code, started, find]);

  const error = find.error ?? link.error;
  return (
    <div className="space-y-5">
      <h1 className="text-3xl text-ink-100">Connect cTrader</h1>
      {(!code || !started) && (
        <p className="text-ink-400">Start from your accounts page to connect cTrader.</p>
      )}
      {find.isPending && <p className="text-ink-400">Fetching your accounts…</p>}
      {error && (
        <p role="alert" className="text-loss">
          {error.message}
        </p>
      )}
      {link.isSuccess ? (
        <p className="text-profit">Connected. Your cTrader account is linked.</p>
      ) : (
        find.data && (
          <ul className="space-y-3">
            {find.data.accounts.length === 0 && (
              <li className="text-ink-400">This cTrader login has no trading accounts.</li>
            )}
            {find.data.accounts.map((a) => (
              <li
                key={a.ctid}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-navy-700 bg-navy-900 p-4"
              >
                <span className="text-ink-100">
                  {a.broker ?? 'cTrader'} · #{a.login} · {a.isLive ? 'Live' : 'Demo'}
                </span>
                <Button size="sm" loading={link.isPending} onClick={() => link.mutate(a.ctid)}>
                  Link this account
                </Button>
              </li>
            ))}
          </ul>
        )
      )}
      <Link to="/app/accounts" className="text-sm text-gold-400 underline underline-offset-4">
        Back to your accounts
      </Link>
    </div>
  );
}
