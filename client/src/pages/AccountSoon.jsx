import { Link, useLocation } from 'react-router-dom';
import Button from '../components/ui/Button.jsx';

/** Holding page for /login and /signup until the user app ships. */
export default function AccountSoon() {
  const signup = useLocation().pathname === '/signup';
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="text-4xl text-ink-100">
        {signup ? 'Sign-up is opening soon.' : 'Sign-in is opening soon.'}
      </h1>
      <p className="mt-4 text-ink-400">
        Accounts are not open yet. In the meantime you can look at how the strategies have behaved,
        including their worst months.
      </p>
      <div className="mt-8 flex justify-center gap-3">
        <Link to="/strategies">
          <Button>See the strategies</Button>
        </Link>
        <Link to="/how-it-works">
          <Button variant="secondary">How it works</Button>
        </Link>
      </div>
    </div>
  );
}
