import { Link } from 'react-router-dom';

/** Shown when sign-up or sign-in is not offered in the person's country. */
export default function NotAvailable() {
  return (
    <div className="mx-auto max-w-xl px-6 py-24 text-center">
      <h1 className="text-4xl text-ink-100">Nouveau is not available in your country yet</h1>
      <p className="mt-4 text-ink-400">
        We are sorry. We can only offer Nouveau where we are set up to do it properly. If that
        changes, we will say so on this site. Nothing has been charged and no account was created.
      </p>
      <Link to="/" className="mt-8 inline-block text-gold-400 underline underline-offset-4">
        Back to the home page
      </Link>
    </div>
  );
}
