import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { get, post } from '../../lib/api.js';
import Button from '../../components/ui/Button.jsx';

const field =
  'mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100 placeholder:text-ink-400 focus:border-gold-500 focus:outline-none';

function Shell({ title, children }) {
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-3xl text-ink-100">{title}</h1>
      <div className="mt-8 space-y-4 rounded-xl border border-navy-700 bg-navy-900 p-6">
        {children}
      </div>
    </div>
  );
}

const Problem = ({ children }) => (
  <p
    role="alert"
    className="rounded-md border border-loss/40 bg-loss/10 px-3 py-2 text-sm text-ink-100"
  >
    {children}
  </p>
);

/**
 * Use the one-time token from an emailed link, once. React runs effects twice in development, and a
 * token can only be used once, so the call is guarded.
 */
function useToken(path) {
  const [params] = useSearchParams();
  const token = params.get('token');
  const [state, setState] = useState(token ? { status: 'working' } : { status: 'missing' });
  const started = useRef(false);
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    post(path, { token })
      .then(() => setState({ status: 'done' }))
      .catch((e) => setState({ status: 'failed', message: e.message }));
  }, [token, path]);
  return state;
}

/** Where the "Verify your email" link lands. */
export function VerifyEmail() {
  const s = useToken('/auth/verify-email');
  return (
    <Shell title="Verify your email">
      {s.status === 'working' && (
        <p role="status" className="text-ink-400">
          Checking your link…
        </p>
      )}
      {s.status === 'done' && (
        <>
          <p role="status" className="text-ink-100">
            Your email is verified. Thank you.
          </p>
          <Link to="/app" className="inline-block text-gold-400 underline underline-offset-4">
            Continue to Nouveau
          </Link>
        </>
      )}
      {s.status === 'failed' && (
        <>
          <Problem>{s.message}</Problem>
          <p className="text-sm text-ink-400">
            Links work once and expire after 24 hours. Sign in and we will send you a new one from
            the setup screen.
          </p>
          <Link to="/login" className="inline-block text-gold-400 underline underline-offset-4">
            Sign in
          </Link>
        </>
      )}
      {s.status === 'missing' && (
        <Problem>This link is incomplete. Open it again from your email.</Problem>
      )}
    </Shell>
  );
}

/** Where the "unlock your account" link lands. */
export function Unlock() {
  const s = useToken('/auth/unlock');
  return (
    <Shell title="Unlock your account">
      {s.status === 'working' && (
        <p role="status" className="text-ink-400">
          Unlocking…
        </p>
      )}
      {s.status === 'done' && (
        <>
          <p role="status" className="text-ink-100">
            Your account is unlocked. You can sign in now.
          </p>
          <Link to="/login" className="inline-block text-gold-400 underline underline-offset-4">
            Sign in
          </Link>
        </>
      )}
      {s.status === 'failed' && <Problem>{s.message}</Problem>}
      {s.status === 'missing' && (
        <Problem>This link is incomplete. Open it again from your email.</Problem>
      )}
    </Shell>
  );
}

/** Ask for a reset link. The answer is the same whether or not the address has an account. */
export function ForgotPassword() {
  const [state, setState] = useState({});
  // These pages have no data provider around them, so read the one setting directly.
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    get('/public')
      .then((s) => setPaused(Boolean(s.emailPaused)))
      .catch(() => {});
  }, []);
  async function submit(e) {
    e.preventDefault();
    setState({ busy: true });
    try {
      await post('/auth/forgot-password', { email: new FormData(e.currentTarget).get('email') });
      setState({ sent: true });
    } catch (err) {
      setState({ error: err.details?.[0]?.message ?? err.message });
    }
  }
  return (
    <Shell title="Reset your password">
      {paused ? (
        <p role="status" className="text-ink-100">
          Resetting a password by email is switched off for now. Please contact support and we will
          help you get back in.
        </p>
      ) : state.sent ? (
        <p role="status" className="text-ink-100">
          If there is an account for that email, a reset link is on its way. It works once and
          expires in an hour.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {state.error && <Problem>{state.error}</Problem>}
          <label className="block text-sm text-ink-400">
            Email
            <input name="email" type="email" required autoComplete="email" className={field} />
          </label>
          <Button type="submit" loading={state.busy} className="w-full">
            Send the link
          </Button>
        </form>
      )}
      <Link to="/login" className="inline-block text-sm text-gold-400 underline underline-offset-4">
        Back to sign in
      </Link>
    </Shell>
  );
}

/** Choose a new password from the emailed link. Signs out every device. */
export function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token');
  const [state, setState] = useState({});
  if (!token)
    return (
      <Shell title="Choose a new password">
        <Problem>This link is incomplete. Open it again from your email.</Problem>
      </Shell>
    );
  async function submit(e) {
    e.preventDefault();
    setState({ busy: true });
    try {
      await post('/auth/reset-password', {
        token,
        password: new FormData(e.currentTarget).get('password'),
      });
      setState({ done: true });
      setTimeout(() => navigate('/login'), 2500);
    } catch (err) {
      setState({ error: err.details?.[0]?.message ?? err.message });
    }
  }
  return (
    <Shell title="Choose a new password">
      {state.done ? (
        <p role="status" className="text-ink-100">
          Your password is changed and you were signed out everywhere. Taking you to sign in…
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {state.error && <Problem>{state.error}</Problem>}
          <label className="block text-sm text-ink-400">
            New password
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
          <Button type="submit" loading={state.busy} className="w-full">
            Change password
          </Button>
        </form>
      )}
    </Shell>
  );
}
