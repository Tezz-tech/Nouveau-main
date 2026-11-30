import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../store/auth.js';
import { disconnectSocket } from '../../lib/socket.js';
import { useExperienceMode, useMe } from '../../lib/me.js';
import Button from '../../components/ui/Button.jsx';

const ITEMS = [
  ['/app/subscriptions', 'My strategies', 'Status, risk settings, pause or stop'],
  ['/app/accounts', 'Broker accounts', 'Link, reconnect or disconnect'],
  ['/app/billing', 'Billing', 'Cards, payments and performance fees'],
  ['/app/referrals', 'Invite friends', 'Your link and who joined'],
  ['/app/notifications', 'Notifications', 'Everything we have told you'],
  ['/app/verify', 'Verify your identity', 'A photo of your ID, reviewed by our team'],
  ['/app/settings', 'Settings', 'Profile, mode, security and privacy'],
];

/** The "Me" tab: everything that is about you rather than about trading. */
export default function Me() {
  const { data: me } = useMe();
  const mode = useExperienceMode();
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl text-ink-100">{me?.name ?? 'Me'}</h1>
        <p className="mt-1 text-sm text-ink-400">
          {me?.email} · {mode === 'pro' ? 'Pro mode' : 'Autopilot mode'}
        </p>
      </header>
      <ul className="divide-y divide-navy-700 rounded-xl border border-navy-700 bg-navy-900">
        {ITEMS.map(([to, title, hint]) => (
          <li key={to}>
            <Link to={to} className="block p-5 hover:bg-navy-800">
              <span className="text-ink-100">{title}</span>
              <span className="mt-1 block text-sm text-ink-400">{hint}</span>
            </Link>
          </li>
        ))}
      </ul>
      {['admin', 'super_admin'].includes(me?.role) && (
        <Link to="/admin" className="block text-sm text-gold-400 underline underline-offset-2">
          Open the admin area
        </Link>
      )}
      <Button
        variant="secondary"
        onClick={async () => {
          disconnectSocket();
          await logout();
          navigate('/login');
        }}
      >
        Sign out
      </Button>
    </div>
  );
}
