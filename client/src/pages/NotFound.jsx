import { Link } from 'react-router-dom';
import Button from '../components/ui/Button.jsx';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <p className="text-sm uppercase tracking-widest text-gold-500">404</p>
      <h1 className="mt-3 text-4xl text-ink-100">We could not find that page.</h1>
      <p className="mt-4 text-ink-400">It may have moved, or the link may be wrong.</p>
      <div className="mt-8 flex justify-center gap-3">
        <Link to="/">
          <Button>Go home</Button>
        </Link>
        <Link to="/strategies">
          <Button variant="secondary">See strategies</Button>
        </Link>
      </div>
    </div>
  );
}
