import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Login } from '../auth/Auth.jsx';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useAuth } from '../../store/auth.js';
import { get } from '../../lib/api.js';
import { POLL_MS, disconnectSocket } from '../../lib/socket.js';
import Button from '../../components/ui/Button.jsx';

const GROUPS = [
  [
    'ISI AI',
    [
      ['/admin/agent', 'AI agent'],
      ['/admin/calendar', 'Economic calendar'],
    ],
  ],
  [
    'People',
    [
      ['/admin/users', 'Users'],
      ['/admin/kyc', 'Identity review'],
      ['/admin/accounts', 'Broker accounts'],
    ],
  ],
  [
    'Finances',
    [
      ['/admin/trades', 'Trading history'],
      ['/admin/subscriptions', 'Subscriptions'],
      ['/admin/payments', 'Payments'],
      ['/admin/fees', 'Performance fee statements'],
    ],
  ],
  [
    'Product',
    [
      ['/admin/strategies', 'Strategies'],
      ['/admin/studio', 'Strategy Studio'],
      ['/admin/bots', 'Bots and kill switches'],
      ['/admin/predictions', 'Predictions'],
    ],
  ],
  [
    'Platform',
    [
      ['/admin/broadcast', 'Broadcast'],
      ['/admin/settings', 'Settings'],
      ['/admin/content', 'Legal pages'],
      ['/admin/audit', 'Audit log'],
    ],
  ],
];

const link = ({ isActive }) =>
  `block rounded-md px-3 py-2 text-sm ${isActive ? 'bg-navy-800 text-gold-400' : 'text-ink-400 hover:text-ink-100'}`;

/** One section of the side menu: a gold heading that drops down its pages. */
function Group({ title, items, onPick }) {
  const { pathname } = useLocation();
  const here = items.some(([to]) => pathname === to || pathname.startsWith(`${to}/`));
  const [shown, setShown] = useState(here);
  useEffect(() => {
    if (here) setShown(true);
  }, [here]);
  const id = `nav-${title.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div>
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={id}
        onClick={() => setShown((v) => !v)}
        className="flex w-full items-center justify-between rounded-md border border-gold-500/40 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-gold-400 hover:bg-navy-800"
      >
        {title}
        <span aria-hidden="true" className={`transition-transform ${shown ? 'rotate-180' : ''}`}>
          ▾
        </span>
      </button>
      <ul id={id} hidden={!shown} className="mt-1 border-l border-gold-500/30 pl-2">
        {items.map(([to, label]) => (
          <li key={to}>
            <NavLink to={to} className={link} onClick={onPick}>
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Shell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // One cheap call tells us straight away if this session may use the admin area.
  const check = useQuery({
    queryKey: ['admin-ping'],
    queryFn: () => get('/admin/ping'),
    retry: false,
  });

  if (check.error?.code === 'two_factor_required')
    return (
      <div className="mx-auto max-w-lg space-y-4 p-8">
        <h1 className="text-2xl text-ink-100">Two-step sign-in needed</h1>
        <p className="text-ink-400">
          Admin access needs two-factor authentication on your account and a sign-in that used your
          code. Turn it on under Settings, then sign out and sign in again with your code.
        </p>
        <Link to="/app/settings" className="text-gold-400 underline">
          Go to settings
        </Link>
      </div>
    );
  if (check.error) return <p className="p-8 text-loss">{check.error.message}</p>;

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="border-b border-navy-700 bg-navy-900 p-4 lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between">
          <Link to="/admin" className="font-display text-xl text-ink-100">
            Nouveau Capital <span className="text-xs text-gold-400">admin</span>
          </Link>
          <button
            type="button"
            className="text-sm text-ink-400 lg:hidden"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            Menu
          </button>
        </div>
        <nav aria-label="Admin" className={`${open ? 'block' : 'hidden'} mt-4 space-y-2 lg:block`}>
          <NavLink to="/admin" end className={link} onClick={() => setOpen(false)}>
            Overview
          </NavLink>
          {GROUPS.map(([group, items]) => (
            <Group key={group} title={group} items={items} onPick={() => setOpen(false)} />
          ))}
          <div className="border-t border-navy-700 pt-3 text-xs text-ink-400">
            <p className="truncate">{user?.email}</p>
            <p className="capitalize">{user?.role?.replace('_', ' ')}</p>
            <Button
              size="sm"
              variant="ghost"
              className="mt-2"
              onClick={async () => {
                disconnectSocket();
                await logout();
                navigate('/login');
              }}
            >
              Sign out
            </Button>
          </div>
        </nav>
      </aside>
      <main className="min-w-0 p-5 sm:p-8">
        <Outlet />
      </main>
    </div>
  );
}

/** The admin area: its own layout, and only for signed-in staff. */
export default function AdminLayout() {
  const { status, user, init } = useAuth();
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
            refetchInterval: POLL_MS,
            throwOnError: (e) => !e.status || e.status >= 500,
          },
        },
      }),
  );
  useEffect(() => {
    if (status === 'loading') init();
  }, [status, init]);
  if (status === 'loading') return <p className="p-8 text-ink-400">Loading…</p>;
  // Signed out: show the sign-in form right here, so /admin stays /admin.
  if (status === 'out') return <Login />;
  if (!['admin', 'super_admin'].includes(user?.role)) return <Navigate to="/app" replace />;
  return (
    <QueryClientProvider client={client}>
      <Shell />
    </QueryClientProvider>
  );
}
