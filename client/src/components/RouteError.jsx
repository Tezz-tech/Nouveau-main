import { Link, useRouteError } from 'react-router-dom';

/**
 * What people see when something breaks while a page is drawing, or the server is down or being
 * updated. Plain words, a way to try again, and no technical detail.
 */
export default function RouteError() {
  const error = useRouteError();
  const maintenance = error?.code === 'maintenance' || error?.status === 503;
  return (
    <main
      role="alert"
      className="mx-auto flex min-h-[60vh] max-w-lg flex-col justify-center gap-4 px-6 py-16"
    >
      <h1 className="text-3xl text-ink-100">
        {maintenance ? 'We are updating Nouveau' : 'Something went wrong'}
      </h1>
      <p className="text-ink-400">
        {maintenance
          ? 'We will be back in a few minutes. Your money is safe in your own broker account, and nothing is lost.'
          : 'This is on our side, not yours. Try again, and if it keeps happening, tell us at support.'}
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex min-h-11 items-center rounded-md bg-gold-fill px-6 text-sm font-medium text-on-gold"
        >
          Try again
        </button>
        <Link to="/" className="text-sm text-gold-400 underline underline-offset-4">
          Go to the home page
        </Link>
      </div>
    </main>
  );
}
