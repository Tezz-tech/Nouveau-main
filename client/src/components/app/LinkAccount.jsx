import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api.js';
import { useSocketEvent } from '../../lib/socket.js';
import Button from '../ui/Button.jsx';
import { formatMoney } from '../../lib/format.js';
import { usePublicSettings } from '../../lib/policy.js';
import { CTRADER_STARTED } from '../../pages/app/CtraderCallback.jsx';

const STEPS = [
  ['deploying', 'Setting up your connection'],
  ['connecting', 'Signing in to your broker'],
  ['verifying', 'Checking your account'],
  ['saving', 'Saving your account'],
];

const field =
  'mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100 placeholder:text-ink-400 focus:border-gold-500 focus:outline-none';

function StepIcon({ state }) {
  if (state === 'done')
    return (
      <span
        aria-hidden="true"
        className="flex h-5 w-5 items-center justify-center rounded-full bg-profit/20 text-xs text-profit"
      >
        ✓
      </span>
    );
  if (state === 'running')
    return (
      <span
        aria-hidden="true"
        className="h-5 w-5 animate-spin rounded-full border-2 border-gold-500 border-t-transparent"
      />
    );
  if (state === 'failed')
    return (
      <span
        aria-hidden="true"
        className="flex h-5 w-5 items-center justify-center rounded-full bg-loss/20 text-xs text-loss"
      >
        !
      </span>
    );
  return <span aria-hidden="true" className="h-5 w-5 rounded-full border border-navy-700" />;
}

/**
 * Live progress for one account being linked. State comes from the server (polled, and refetched
 * the moment a socket event arrives), so it is correct even if the page was reloaded or the first
 * events were missed. On failure it shows what went wrong and lets the user re-enter the password.
 */
export function LinkProgress({ accountId }) {
  const qc = useQueryClient();
  const key = ['account', accountId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => get(`/accounts/${accountId}`).then((d) => d.account),
    refetchInterval: (q) =>
      ['connected', 'error'].includes(q.state.data?.connectionState) ? false : 1500,
  });
  const [warning, setWarning] = useState(null);
  // Once connected, everything that lists accounts (the setup wizard, the accounts page, the home
  // screen) must see it without a reload.
  const connected = data?.connectionState === 'connected';
  useEffect(() => {
    if (connected) qc.invalidateQueries({ queryKey: ['accounts'] });
  }, [connected, qc]);
  useSocketEvent('account:link', (e) => {
    if (e.accountId !== accountId) return;
    if (e.balanceWarning) setWarning(e.balanceWarning);
    qc.invalidateQueries({ queryKey: key });
  });
  const retry = useMutation({
    mutationFn: (password) => post(`/accounts/${accountId}/reconnect`, { password }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  if (!data) return null;
  const failed = data.connectionState === 'error';
  const done = data.connectionState === 'connected';
  const current = STEPS.findIndex(([s]) => s === data.link?.step);

  return (
    <div className="mt-6 rounded-lg border border-navy-700 bg-navy-800/50 p-5" aria-live="polite">
      <ol className="space-y-3">
        {STEPS.map(([step, label], i) => {
          const state =
            done || i < current
              ? 'done'
              : i === current
                ? failed
                  ? 'failed'
                  : 'running'
                : 'pending';
          return (
            <li key={step} className="flex items-center gap-3 text-sm">
              <StepIcon state={state} />
              <span className={state === 'pending' ? 'text-ink-400' : 'text-ink-100'}>{label}</span>
            </li>
          );
        })}
      </ol>

      {done && (
        <div className="mt-5 space-y-3">
          <p className="text-profit">
            Connected. {data.brokerName} · {formatMoney(data.balance, data.currency)}
          </p>
          {warning && (
            <p className="rounded-md border border-gold-500/40 bg-gold-500/10 px-3 py-2 text-sm text-ink-100">
              {warning.strategy} needs at least{' '}
              {formatMoney(warning.requiredMinor, warning.currency)} in your account. You have{' '}
              {formatMoney(warning.balanceMinor, warning.currency)}.
            </p>
          )}
          <Link
            to={`/app/accounts/${accountId}`}
            className="text-sm text-gold-400 underline underline-offset-4"
          >
            Open this account
          </Link>
        </div>
      )}

      {failed && data.lastError && (
        <div className="mt-5 space-y-3" role="alert">
          <p className="text-ink-100">{data.lastError.message}</p>
          <p className="text-sm text-ink-400">{data.lastError.fix}</p>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              retry.mutate(new FormData(e.currentTarget).get('password'));
              e.currentTarget.reset();
            }}
          >
            <label className="text-sm text-ink-400">
              Trading password
              <input
                name="password"
                type="password"
                required
                autoComplete="off"
                className={field}
              />
            </label>
            <Button type="submit" size="sm" loading={retry.isPending}>
              Try again
            </Button>
          </form>
          {retry.error && <p className="text-sm text-loss">{retry.error.message}</p>}
        </div>
      )}
    </div>
  );
}

/** cTrader needs no password here: the customer signs in on cTrader's own page. */
function CtraderConnect({ authUrl }) {
  return (
    <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
      <h2 className="font-display text-xl text-ink-100">Connect a cTrader account</h2>
      <p className="mt-2 max-w-xl text-sm text-ink-400">
        You sign in on cTrader&apos;s own page and allow Nouveau to place trades. We never see your
        password, your money stays with your broker, and you can disconnect at any time.
      </p>
      <Button
        className="mt-5"
        onClick={() => {
          try {
            sessionStorage.setItem(CTRADER_STARTED, '1');
          } catch {
            /* the callback page copes without it */
          }
          window.location.assign(authUrl);
        }}
      >
        Sign in with cTrader
      </Button>
    </section>
  );
}

/** Link a broker account: MetaTrader, or cTrader when the site offers it. */
export function LinkAccountForm() {
  const [kind, setKind] = useState('metatrader');
  const ctrader = useQuery({
    queryKey: ['ctrader'],
    queryFn: () => get('/accounts/ctrader'),
  }).data;
  if (!ctrader?.enabled) return <MetaTraderForm />;
  return (
    <div className="space-y-4">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-2 text-sm text-ink-400">Which platform is your account on?</legend>
        {[
          ['metatrader', 'MetaTrader 4 or 5'],
          ['ctrader', 'cTrader'],
        ].map(([value, label]) => (
          <Button
            key={value}
            size="sm"
            variant={kind === value ? 'primary' : 'secondary'}
            aria-pressed={kind === value}
            onClick={() => setKind(value)}
          >
            {label}
          </Button>
        ))}
      </fieldset>
      {kind === 'ctrader' ? <CtraderConnect authUrl={ctrader.authUrl} /> : <MetaTraderForm />}
    </div>
  );
}

/** Form to link a MetaTrader account. The trading password goes to the server once and is never stored. */
function MetaTraderForm() {
  const qc = useQueryClient();
  const [accountId, setAccountId] = useState(null);
  const broker = usePublicSettings().data?.recommendedBroker;
  const link = useMutation({
    mutationFn: (body) => post('/accounts', body),
    onSuccess: (d) => {
      setAccountId(d.account.id);
      qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });

  return (
    <section className="rounded-xl border border-navy-700 bg-navy-900 p-6">
      <h2 className="font-display text-xl text-ink-100">Link a broker account</h2>
      <p className="mt-2 max-w-xl text-sm text-ink-400">
        Your money stays in your broker account. We use your{' '}
        <strong className="font-medium text-ink-100">main trading password</strong> once to connect
        it. The read-only investor password is not enough, because copied trades have to be placed.
        We do not store it, and you can disconnect at any time.
      </p>
      {!accountId && broker && (
        <p className="mt-3 max-w-xl text-sm text-ink-400">
          No broker account yet? You can open one with{' '}
          <a
            href={broker.url}
            target="_blank"
            rel="noopener noreferrer sponsored"
            className="text-gold-400 underline"
          >
            {broker.name}
          </a>
          , a broker we have tested with. It is a suggestion, not a requirement.
        </p>
      )}
      {!accountId && (
        <form
          className="mt-5 grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            link.mutate({
              platform: f.get('platform'),
              server: f.get('server'),
              login: f.get('login'),
              password: f.get('password'),
            });
          }}
        >
          <label className="text-sm text-ink-400">
            Platform
            <select name="platform" className={field} defaultValue="mt5">
              <option value="mt5">MetaTrader 5 (hedging account)</option>
              <option value="mt4">MetaTrader 4</option>
            </select>
          </label>
          <label className="text-sm text-ink-400">
            Broker server
            <input name="server" required placeholder="e.g. ICMarkets-Demo02" className={field} />
          </label>
          <label className="text-sm text-ink-400">
            Account number
            <input name="login" required inputMode="numeric" pattern="\d{3,12}" className={field} />
          </label>
          <label className="text-sm text-ink-400">
            Trading password
            <input name="password" type="password" required autoComplete="off" className={field} />
          </label>
          {link.error && (
            <p role="alert" className="text-sm text-loss sm:col-span-2">
              {link.error.message} {link.error.details?.fix}
            </p>
          )}
          <div className="sm:col-span-2">
            <Button type="submit" loading={link.isPending}>
              Connect account
            </Button>
          </div>
        </form>
      )}
      {accountId && <LinkProgress accountId={accountId} />}
    </section>
  );
}
