import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, patch, del, download, setAccessToken } from '../../lib/api.js';
import { useAuth } from '../../store/auth.js';
import { disconnectSocket } from '../../lib/socket.js';
import { useMe } from '../../lib/me.js';
import Button from '../../components/ui/Button.jsx';

const field =
  'mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100 focus:border-gold-500 focus:outline-none';

const Section = ({ title, hint, children }) => (
  <section className="space-y-4 rounded-xl border border-navy-700 bg-navy-900 p-6">
    <div>
      <h2 className="font-display text-xl text-ink-100">{title}</h2>
      {hint && <p className="mt-1 max-w-xl text-sm text-ink-400">{hint}</p>}
    </div>
    {children}
  </section>
);
const Err = ({ error }) =>
  error ? (
    <p role="alert" className="text-sm text-loss">
      {error.details?.[0]?.message ?? error.message}
    </p>
  ) : null;

function Profile({ me }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body) => patch('/me', body),
    onSuccess: (d) => qc.setQueryData(['me'], d.user),
  });
  return (
    <Section title="Profile">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          save.mutate({ name: f.get('name'), phone: f.get('phone') || null });
        }}
      >
        <label className="text-sm text-ink-400">
          Name
          <input name="name" defaultValue={me.name} required minLength={2} className={field} />
        </label>
        <label className="text-sm text-ink-400">
          Phone (optional)
          <input name="phone" defaultValue={me.phone ?? ''} inputMode="tel" className={field} />
        </label>
        <p className="text-sm text-ink-400 sm:col-span-2">
          Email: <span className="text-ink-100">{me.email}</span> · Country:{' '}
          <span className="text-ink-100">{me.country}</span>
        </p>
        <div className="sm:col-span-2">
          <Err error={save.error} />
          <Button type="submit" loading={save.isPending}>
            {save.isSuccess ? 'Saved' : 'Save'}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function Mode({ me }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (experienceMode) => patch('/me', { experienceMode }),
    onSuccess: (d) => {
      qc.setQueryData(['me'], d.user);
      qc.invalidateQueries();
    },
  });
  const options = [
    [
      'autopilot',
      'Autopilot',
      'Plain words, guided steps and explanations on tap. Home is one number: your money.',
    ],
    [
      'pro',
      'Pro',
      'Denser dashboards, detailed statistics and open positions. Terms are not explained.',
    ],
  ];
  return (
    <Section
      title="Experience"
      hint="Changes how the app looks and reads. Your accounts, strategies and billing stay exactly as they are."
    >
      <div role="radiogroup" aria-label="Experience mode" className="grid gap-3 sm:grid-cols-2">
        {options.map(([value, name, text]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={me.experienceMode === value}
            disabled={set.isPending}
            onClick={() => me.experienceMode !== value && set.mutate(value)}
            className={`rounded-lg border p-4 text-left ${me.experienceMode === value ? 'border-gold-500 bg-gold-500/10' : 'border-navy-700 hover:border-gold-500/40'}`}
          >
            <span className="block text-ink-100">{name}</span>
            <span className="mt-1 block text-sm text-ink-400">{text}</span>
          </button>
        ))}
      </div>
      <Err error={set.error} />
      <label className="block text-sm text-ink-400">
        Show money in
        <CurrencyPicker me={me} />
      </label>
    </Section>
  );
}

function CurrencyPicker({ me }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (displayCurrency) => patch('/me', { displayCurrency }),
    onSuccess: (d) => {
      qc.setQueryData(['me'], d.user);
      qc.invalidateQueries({ queryKey: ['summary'] });
      qc.invalidateQueries({ queryKey: ['activity'] });
    },
  });
  return (
    <select
      value={me.displayCurrency}
      onChange={(e) => set.mutate(e.target.value)}
      className={`${field} max-w-xs`}
    >
      <option value="NGN">Naira (₦)</option>
      <option value="USD">US dollars ($)</option>
    </select>
  );
}

function Notifications({ me }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (emailNotifications) => patch('/me', { emailNotifications }),
    onSuccess: (d) => qc.setQueryData(['me'], d.user),
  });
  return (
    <Section
      title="Notifications"
      hint="You always see everything in the app. This only controls email about your accounts and trades. Emails about payments, fees, subscriptions and security are always sent."
    >
      <label className="flex min-h-11 items-center gap-3 text-sm text-ink-100">
        <input
          type="checkbox"
          checked={me.emailNotifications}
          onChange={(e) => set.mutate(e.target.checked)}
          className="h-5 w-5 accent-[rgb(var(--gold-500))]"
        />
        Email me about my accounts and trades
      </label>
      <Err error={set.error} />
    </Section>
  );
}

function Password() {
  const change = useMutation({
    mutationFn: (body) => post('/auth/change-password', body),
  });
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        change.mutate({ currentPassword: f.get('current'), newPassword: f.get('next') });
        e.currentTarget.reset();
      }}
    >
      <label className="text-sm text-ink-400">
        Current password
        <input
          name="current"
          type="password"
          required
          autoComplete="current-password"
          className={field}
        />
      </label>
      <label className="text-sm text-ink-400">
        New password (10+ characters, letters and numbers)
        <input
          name="next"
          type="password"
          required
          minLength={10}
          autoComplete="new-password"
          className={field}
        />
      </label>
      <div className="sm:col-span-2">
        <Err error={change.error} />
        {change.isSuccess && (
          <p role="status" className="mb-2 text-sm text-profit">
            Password changed. Other devices were signed out.
          </p>
        )}
        <Button type="submit" variant="secondary" loading={change.isPending}>
          Change password
        </Button>
      </div>
    </form>
  );
}

function TwoFactor({ me }) {
  const qc = useQueryClient();
  const [setup, setSetup] = useState(null);
  const [codes, setCodes] = useState(null);
  const start = useMutation({ mutationFn: () => post('/auth/2fa/setup'), onSuccess: setSetup });
  const enable = useMutation({
    mutationFn: (code) => post('/auth/2fa/enable', { code }),
    onSuccess: (d) => {
      setAccessToken(d.accessToken);
      setCodes(d.recoveryCodes);
      setSetup(null);
      qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
  const disable = useMutation({
    mutationFn: (body) => post('/auth/2fa/disable', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });

  if (codes)
    return (
      <div className="space-y-3">
        <p className="text-sm text-ink-100">
          Two-step sign-in is on. Save these recovery codes somewhere safe. Each works once if you
          lose your phone, and they are not shown again.
        </p>
        <ul className="grid grid-cols-2 gap-2 rounded-md border border-navy-700 bg-navy-800 p-4 font-mono text-sm text-ink-100">
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <Button variant="secondary" onClick={() => setCodes(null)}>
          I have saved them
        </Button>
      </div>
    );
  if (setup)
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          enable.mutate(new FormData(e.currentTarget).get('code'));
        }}
      >
        <p className="text-sm text-ink-400">
          Scan this with an authenticator app (Google Authenticator, Authy, 1Password), then enter
          the 6-digit code it shows.
        </p>
        <img
          src={setup.qrDataUrl}
          alt="QR code for your authenticator app"
          width="180"
          height="180"
          className="rounded-md bg-white p-2"
        />
        <p className="break-all text-xs text-ink-400">
          Cannot scan? Enter this key:{' '}
          <span className="font-mono text-ink-100">{setup.secret}</span>
        </p>
        <label className="block text-sm text-ink-400">
          6-digit code
          <input
            name="code"
            inputMode="numeric"
            pattern="\d{6}"
            required
            autoComplete="one-time-code"
            className={`${field} max-w-xs`}
          />
        </label>
        <Err error={enable.error} />
        <div className="flex gap-2">
          <Button type="submit" loading={enable.isPending}>
            Turn on
          </Button>
          <Button type="button" variant="ghost" onClick={() => setSetup(null)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  if (!me.twoFactorEnabled)
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-400">
          Adds a code from your phone when you sign in, so a stolen password is not enough.
        </p>
        <Err error={start.error} />
        <Button variant="secondary" loading={start.isPending} onClick={() => start.mutate()}>
          Set up two-step sign-in
        </Button>
      </div>
    );
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        disable.mutate({ password: f.get('password'), code: f.get('code') });
      }}
    >
      <p className="text-sm text-profit sm:col-span-2">Two-step sign-in is on.</p>
      <label className="text-sm text-ink-400">
        Password
        <input name="password" type="password" required className={field} />
      </label>
      <label className="text-sm text-ink-400">
        Code from your app
        <input name="code" inputMode="numeric" pattern="\d{6}" required className={field} />
      </label>
      <div className="sm:col-span-2">
        <Err error={disable.error} />
        <Button type="submit" variant="danger" loading={disable.isPending}>
          Turn off
        </Button>
      </div>
    </form>
  );
}

function Sessions() {
  const qc = useQueryClient();
  const { data = [] } = useQuery({
    queryKey: ['sessions'],
    queryFn: () => get('/auth/sessions').then((d) => d.sessions),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['sessions'] });
  const revoke = useMutation({
    mutationFn: (id) => del(`/auth/sessions/${id}`),
    onSuccess: refresh,
  });
  const others = useMutation({
    mutationFn: () => post('/auth/sessions/revoke-others'),
    onSuccess: refresh,
  });
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-navy-700 text-sm">
        {data.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span>
              <span className="block text-ink-100">
                {(s.userAgent ?? 'Unknown device').slice(0, 60)}
                {s.current && <span className="ml-2 text-xs text-gold-400">This device</span>}
              </span>
              <span className="text-xs text-ink-400">
                {s.ip} · signed in {new Date(s.createdAt).toLocaleDateString('en-GB')}
              </span>
            </span>
            {!s.current && (
              <Button size="sm" variant="ghost" onClick={() => revoke.mutate(s.id)}>
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      {data.length > 1 && (
        <Button
          variant="secondary"
          size="sm"
          loading={others.isPending}
          onClick={() => others.mutate()}
        >
          Sign out everywhere else
        </Button>
      )}
    </div>
  );
}

/** Everything we hold, and the trade and fee history as spreadsheets. */
function YourData() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const files = [
    ['data.json', 'nouveau-my-data.json', 'Everything (JSON)'],
    ['trades.csv', 'nouveau-trades.csv', 'Trades (spreadsheet)'],
    ['fees.csv', 'nouveau-fee-statements.csv', 'Fee statements (spreadsheet)'],
  ];
  return (
    <Section
      title="Your data"
      hint="Download what we hold about you. Passwords, tokens and your identity documents are never included."
    >
      <div className="flex flex-wrap gap-3">
        {files.map(([path, name, label]) => (
          <Button
            key={path}
            variant="secondary"
            loading={busy === path}
            onClick={async () => {
              setBusy(path);
              setError('');
              try {
                await download(`/me/export/${path}`, name);
              } catch (e) {
                setError(e.message);
              } finally {
                setBusy('');
              }
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <Err error={error ? { message: error } : null} />
    </Section>
  );
}

function DeleteAccount() {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: (body) => post('/me/delete', body),
    onSuccess: async () => {
      disconnectSocket();
      await logout();
      navigate('/');
    },
  });
  return (
    <Section
      title="Close my account"
      hint="Removes your personal details and disconnects your broker accounts. Payment and fee records are kept, as the law requires, without your name. Your money was never with us, so there is nothing to withdraw."
    >
      {!open ? (
        <Button variant="danger" onClick={() => setOpen(true)}>
          Close my account
        </Button>
      ) : (
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            remove.mutate({ password: f.get('password'), confirm: f.get('confirm') });
          }}
        >
          <p className="text-sm text-ink-100 sm:col-span-2">
            You must cancel your strategies and settle any fee first. This cannot be undone.
          </p>
          <label className="text-sm text-ink-400">
            Password
            <input name="password" type="password" required className={field} />
          </label>
          <label className="text-sm text-ink-400">
            Type DELETE to confirm
            <input name="confirm" required pattern="DELETE" className={field} />
          </label>
          <div className="sm:col-span-2">
            <Err error={remove.error} />
            <div className="flex gap-2">
              <Button type="submit" variant="danger" loading={remove.isPending}>
                Close my account for good
              </Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Keep it
              </Button>
            </div>
          </div>
        </form>
      )}
    </Section>
  );
}

export default function Settings() {
  const { data: me } = useMe();
  if (!me) return <p className="text-ink-400">Loading…</p>;
  return (
    <div className="space-y-6">
      <Link to="/app/me" className="text-sm text-ink-400 hover:text-ink-100">
        ← Me
      </Link>
      <h1 className="text-3xl text-ink-100">Settings</h1>
      <Profile me={me} />
      <Mode me={me} />
      <Notifications me={me} />
      <Section title="Security">
        <h3 className="text-sm text-ink-100">Password</h3>
        <Password />
        <h3 className="pt-2 text-sm text-ink-100">Two-step sign-in</h3>
        <TwoFactor me={me} />
        <h3 className="pt-2 text-sm text-ink-100">Where you are signed in</h3>
        <Sessions />
      </Section>
      <YourData />
      <DeleteAccount />
    </div>
  );
}
