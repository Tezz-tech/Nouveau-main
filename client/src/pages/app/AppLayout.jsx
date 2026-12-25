import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../store/auth.js';
import { get } from '../../lib/api.js';
import { POLL_MS, useLiveConnection, useSocketEvent } from '../../lib/socket.js';
import { useExperienceMode, useMe } from '../../lib/me.js';
import { marketsClosed } from '../../lib/market.js';
import StatusPill from '../../components/ui/StatusPill.jsx';
import RiskWarning from '../../components/ui/RiskWarning.jsx';
import { isImpersonating, setImpersonation } from '../../lib/api.js';

/** Navigation differs by mode: Autopilot is guided, Pro is dense. */
const NAV = {
  autopilot: [
    ['/app', 'Home', true],
    ['/app/strategies', 'Strategies'],
    ['/app/activity', 'Activity'],
    ['/app/history', 'History'],
    ['/app/learn', 'Learn'],
    ['/app/me', 'Me'],
  ],
  pro: [
    ['/app', 'Dashboard', true],
    ['/app/predictions', 'Predictions'],
    ['/app/strategies', 'Strategies'],
    ['/app/activity', 'Activity'],
    ['/app/history', 'History'],
    ['/app/me', 'Me'],
  ],
};

const linkClass = ({ isActive }) =>
  `rounded-md px-3 py-2 text-sm transition-colors ${isActive ? 'text-gold-400' : 'text-ink-400 hover:text-ink-100'}`;

function Bell() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => get('/notifications'),
  });
  useSocketEvent('notification:new', () => qc.invalidateQueries({ queryKey: ['notifications'] }));
  const unread = data?.unread ?? 0;
  return (
    <Link
      to="/app/notifications"
      className="relative rounded-md px-3 py-2 text-sm text-ink-400 hover:text-ink-100"
      aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
    >
      Alerts
      {unread > 0 && (
        <span className="ml-1 rounded-full bg-gold-fill px-1.5 py-0.5 text-xs text-on-gold">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </Link>
  );
}

function Shell() {
  const mode = useExperienceMode();
  const { data: me, isLoading } = useMe();
  const location = useLocation();
  const live = useLiveConnection();
  const items = NAV[mode];

  // First sign-in: setup comes before everything else. Payment return pages are exempt so a
  // payment that finishes mid-setup is never lost.
  const exempt = /^\/app\/(onboarding|billing\/(return|mock-checkout))/.test(location.pathname);
  if (!isLoading && me && !me.onboarding.completed && !exempt)
    return <Navigate to="/app/onboarding" replace />;

  return (
    <div className="mx-auto max-w-5xl px-4 pb-24 pt-4 sm:px-8 sm:pb-12 sm:pt-6">
      {isImpersonating() && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gold-500 bg-navy-900 p-3 text-sm text-ink-100"
        >
          <span>
            Viewing {me?.name ?? 'a customer'} as an admin. Read-only: nothing you do here changes
            their account.
          </span>
          <button
            type="button"
            className="text-gold-400 underline"
            onClick={() => {
              setImpersonation(null);
              window.location.assign('/admin/users');
            }}
          >
            Exit
          </button>
        </div>
      )}
      <header className="flex items-center justify-between gap-4 border-b border-navy-700 pb-3">
        <Link to="/app" className="font-display text-xl text-ink-100">
          Nouveau <span className="text-gold-400">Capital</span>
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 sm:flex">
          {items.map(([to, label, end]) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={linkClass}
              data-tour={`nav-${label.toLowerCase()}`}
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-2 text-sm">
          <Bell />
          <span className="hidden sm:inline">
            {live !== null && (
              <StatusPill tone={live ? 'live' : 'paused'}>{live ? 'Live' : 'Offline'}</StatusPill>
            )}
          </span>
        </div>
      </header>

      <main className="py-6">
        {marketsClosed() && (
          <p
            role="status"
            className="mb-4 rounded-lg border border-navy-700 bg-navy-900 p-3 text-sm text-ink-100"
          >
            Markets are closed at weekends. Trading resumes on Monday.
          </p>
        )}
        <Outlet />
      </main>

      <footer className="border-t border-navy-700 pt-4">
        <RiskWarning compact />
      </footer>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t border-navy-700 bg-navy-950/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
      >
        {items.map(([to, label, end]) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `flex min-h-14 flex-1 items-center justify-center text-xs ${isActive ? 'text-gold-400' : 'text-ink-400'}`
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

/** Signed-in area. Restores the session from the refresh cookie, then renders the app shell. */
export default function AppLayout() {
  const { status, init } = useAuth();
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
            refetchInterval: POLL_MS, // no live connection on serverless: re-read every few seconds
            throwOnError: (e) => !e.status || e.status >= 500,
          },
        },
      }),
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
