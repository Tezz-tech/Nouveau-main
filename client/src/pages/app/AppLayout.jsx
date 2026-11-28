import { useEffect, useState } from 'react';
import { Link, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuth } from '../../store/auth.js';
import { disconnectSocket, useLiveConnection } from '../../lib/socket.js';
import StatusPill from '../../components/ui/StatusPill.jsx';
import Button from '../../components/ui/Button.jsx';

function Shell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const live = useLiveConnection();
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-navy-700 pb-4">
        <nav aria-label="App" className="flex items-center gap-6 text-sm">
          <Link to="/" className="font-display text-xl text-ink-100">
            Nouveau
          </Link>
          <Link to="/app/accounts" className="text-ink-400 hover:text-ink-100">
            Accounts
          </Link>
          <Link to="/app/billing" className="text-ink-400 hover:text-ink-100">
            Billing
          </Link>
          <Link to="/strategies" className="text-ink-400 hover:text-ink-100">
            Strategies
          </Link>
        </nav>
        <div className="flex items-center gap-3 text-sm text-ink-400">
          <StatusPill tone={live ? 'live' : 'paused'}>{live ? 'Live' : 'Offline'}</StatusPill>
          <span className="hidden sm:inline">{user?.email}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              disconnectSocket();
              await logout();
              navigate('/login');
            }}
          >
            Sign out
          </Button>
        </div>
      </header>
      <main className="py-8">
        <Outlet />
      </main>
    </div>
  );
}

/** Signed-in area. Restores the session from the refresh cookie, then renders the app shell. */
export default function AppLayout() {
  const { status, init } = useAuth();
  const [client] = useState(
    () =>
      new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }),
  );
  useEffect(() => {
    if (status === 'loading') init();
  }, [status, init]);

  if (status === 'loading') return <p className="p-8 text-ink-400">Loading…</p>;
  if (status === 'out') return <Navigate to="/login" replace />;
  return (
    <QueryClientProvider client={client}>
      <Shell />
    </QueryClientProvider>
  );
}
