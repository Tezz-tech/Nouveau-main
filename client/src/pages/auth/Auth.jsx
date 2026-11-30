import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import Button from '../../components/ui/Button.jsx';
import { useAuth } from '../../store/auth.js';
import { COUNTRIES } from '../../content/countries.js';
import { apiUrl } from '../../lib/api.js';

const field =
  'mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100 placeholder:text-ink-400 focus:border-gold-500 focus:outline-none';

function Shell({ title, children }) {
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-3xl text-ink-100">{title}</h1>
      <div className="mt-8 rounded-xl border border-navy-700 bg-navy-900 p-6">{children}</div>
    </div>
  );
}

function ErrorLine({ error }) {
  return error ? (
    <p
      role="alert"
      className="rounded-md border border-loss/40 bg-loss/10 px-3 py-2 text-sm text-ink-100"
    >
      {error}
    </p>
  ) : null;
}

/** Plain sign-in form. The designed, mode-aware version arrives with the user app. */
export function Login() {
  const { login, status } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  if (status === 'in') return <Navigate to="/app/accounts" replace />;

  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await login({
        email: f.get('email'),
        password: f.get('password'),
        ...(f.get('totp') ? { totp: f.get('totp') } : {}),
        ...(f.get('recoveryCode') ? { recoveryCode: f.get('recoveryCode') } : {}),
      });
      navigate(
        ['admin', 'super_admin'].includes(useAuth.getState().user?.role) ? '/admin' : '/app',
      );
    } catch (err) {
      if (err.code === 'country_blocked') return navigate('/not-available');
      if (err.code === 'two_factor_required') setNeedsCode(true);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Sign in">
      <form onSubmit={submit} className="space-y-4">
        <ErrorLine error={error} />
        <label className="block text-sm text-ink-400">
          Email
          <input name="email" type="email" required autoComplete="email" className={field} />
        </label>
        <label className="block text-sm text-ink-400">
          Password
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            className={field}
          />
        </label>
        {needsCode && !useRecovery && (
          <label className="block text-sm text-ink-400">
            6-digit code
            <input
              name="totp"
              inputMode="numeric"
              pattern="\d{6}"
              required
              autoFocus
              autoComplete="one-time-code"
              className={field}
            />
            <button
              type="button"
              onClick={() => setUseRecovery(true)}
              className="mt-2 text-xs text-gold-400 underline underline-offset-4"
            >
              Lost your phone? Use a recovery code
            </button>
          </label>
        )}
        {needsCode && useRecovery && (
          <label className="block text-sm text-ink-400">
            Recovery code
            <input name="recoveryCode" required autoFocus autoComplete="off" className={field} />
            <button
              type="button"
              onClick={() => setUseRecovery(false)}
              className="mt-2 text-xs text-gold-400 underline underline-offset-4"
            >
              Use the 6-digit code instead
            </button>
          </label>
        )}
        <Button type="submit" loading={busy} className="w-full">
          Sign in
        </Button>
        <p className="text-sm text-ink-400">
          <Link to="/forgot-password" className="text-gold-400 underline underline-offset-4">
            Forgot your password?
          </Link>
        </p>
        <p className="text-sm text-ink-400">
          New here?{' '}
          <Link to="/signup" className="text-gold-400 underline underline-offset-4">
            Create an account
          </Link>
        </p>
      </form>
    </Shell>
  );
}

const TYPES = [
  [
    'non_trader',
    'I want Nouveau to trade for me',
    'Plain language and guidance. No trading knowledge needed.',
  ],
  ['trader', 'I trade myself', 'Denser analytics, plus AI market predictions.'],
];

/** Sign-up with the trader / non-trader choice that sets the experience mode. */
export function Signup() {
  const { register, status } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [userType, setUserType] = useState(
    params.get('type') === 'trader' ? 'trader' : 'non_trader',
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [allowed, setAllowed] = useState([]);
  // Offer only the countries we serve, when the operator has set a list.
  useEffect(() => {
    fetch(apiUrl('/public'))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.allowedCountries && setAllowed(d.allowedCountries))
      .catch(() => {});
  }, []);
  const countries = allowed.length ? COUNTRIES.filter(([c]) => allowed.includes(c)) : COUNTRIES;
  if (status === 'in') return <Navigate to="/app" replace />;

  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await register({
        name: f.get('name'),
        email: f.get('email'),
        password: f.get('password'),
        country: f.get('country'),
        userType,
        ...(params.get('ref') ? { referralCode: params.get('ref') } : {}),
      });
      navigate('/app');
    } catch (err) {
      if (err.code === 'country_blocked') return navigate('/not-available');
      setError(err.details?.[0]?.message ?? err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Create your account">
      <form onSubmit={submit} className="space-y-4">
        <ErrorLine error={error} />
        <fieldset>
          <legend className="text-sm text-ink-400">How will you use Nouveau?</legend>
          <div className="mt-2 grid gap-3">
            {TYPES.map(([value, label, hint]) => (
              <label
                key={value}
                className={`cursor-pointer rounded-lg border p-4 ${userType === value ? 'border-gold-500 bg-gold-500/10' : 'border-navy-700'}`}
              >
                <input
                  type="radio"
                  name="userType"
                  value={value}
                  checked={userType === value}
                  onChange={() => setUserType(value)}
                  className="sr-only"
                />
                <span className="block text-ink-100">{label}</span>
                <span className="mt-1 block text-xs text-ink-400">{hint}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm text-ink-400">
          Full name
          <input name="name" required minLength={2} autoComplete="name" className={field} />
        </label>
        <label className="block text-sm text-ink-400">
          Email
          <input name="email" type="email" required autoComplete="email" className={field} />
        </label>
        <label className="block text-sm text-ink-400">
          Country
          <select name="country" required defaultValue="NG" className={field}>
            {countries.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm text-ink-400">
          Password
          <input
            name="password"
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            className={field}
          />
          <span className="mt-1 block text-xs">
            At least 10 characters, with letters and numbers.
          </span>
        </label>
        <Button type="submit" loading={busy} className="w-full">
          Create account
        </Button>
        <p className="text-xs text-ink-400">
          Trading involves risk. Your money stays in your own broker account.
        </p>
        <p className="text-sm text-ink-400">
          Already have an account?{' '}
          <Link to="/login" className="text-gold-400 underline underline-offset-4">
            Sign in
          </Link>
        </p>
      </form>
    </Shell>
  );
}
