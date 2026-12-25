import { Navigate } from 'react-router-dom';
import PublicLayout from './components/layout/PublicLayout.jsx';
import RouteError from './components/RouteError.jsx';
import Landing from './pages/Landing.jsx';

/** Code-split a route: only the landing page ships in the first bundle. */
const lazyRoute = (load, pick = (m) => m.default) => ({
  lazy: async () => ({ Component: pick(await load()) }),
});

const info = () => import('./pages/info.jsx');
const legal = () => import('./pages/Legal.jsx');
const auth = () => import('./pages/auth/Auth.jsx');
const emailLinks = () => import('./pages/auth/EmailLinks.jsx');

/** Shared by the browser entry and the build-time prerenderer. */
export const routes = [
  {
    element: <PublicLayout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Landing /> },
      { path: 'strategies', ...lazyRoute(() => import('./pages/Strategies.jsx')) },
      { path: 'strategies/:slug', ...lazyRoute(() => import('./pages/StrategyDetail.jsx')) },
      { path: 'how-it-works', ...lazyRoute(info, (m) => m.HowItWorks) },
      { path: 'pricing', ...lazyRoute(info, (m) => m.Pricing) },
      { path: 'about', ...lazyRoute(info, (m) => m.About) },
      { path: 'faq', ...lazyRoute(info, (m) => m.Faq) },
      { path: 'contact', ...lazyRoute(info, (m) => m.Contact) },
      { path: 'risk-disclosure', ...lazyRoute(legal, (m) => m.RiskDisclosure) },
      { path: 'terms', ...lazyRoute(legal, (m) => m.Terms) },
      { path: 'privacy', ...lazyRoute(legal, (m) => m.Privacy) },
      { path: 'refunds', ...lazyRoute(legal, (m) => m.Refunds) },
      {
        path: 'track-record',
        ...lazyRoute(
          () => import('./pages/app/predictions/TrackRecord.jsx'),
          (m) => m.PublicTrackRecord,
        ),
      },
      {
        path: 'track-record/methodology',
        ...lazyRoute(
          () => import('./pages/app/predictions/TrackRecord.jsx'),
          (m) => m.Methodology,
        ),
      },
      { path: 'not-available', ...lazyRoute(() => import('./pages/NotAvailable.jsx')) },
      { path: 'verify-email', ...lazyRoute(emailLinks, (m) => m.VerifyEmail) },
      { path: 'forgot-password', ...lazyRoute(emailLinks, (m) => m.ForgotPassword) },
      { path: 'reset-password', ...lazyRoute(emailLinks, (m) => m.ResetPassword) },
      { path: 'unlock', ...lazyRoute(emailLinks, (m) => m.Unlock) },
      { path: 'login', ...lazyRoute(auth, (m) => m.Login) },
      { path: 'signup', ...lazyRoute(auth, (m) => m.Signup) },
      { path: '*', ...lazyRoute(() => import('./pages/NotFound.jsx')) },
    ],
  },
  // Signed-in area. One set of pages that adapt to Autopilot or Pro (see useExperienceMode).
  {
    path: '/app',
    errorElement: <RouteError />,
    ...lazyRoute(() => import('./pages/app/AppLayout.jsx')),
    children: [
      { index: true, ...lazyRoute(() => import('./pages/app/Home.jsx')) },
      { path: 'onboarding', ...lazyRoute(() => import('./pages/app/onboarding/Onboarding.jsx')) },
      { path: 'strategies', ...lazyRoute(() => import('./pages/app/AppStrategies.jsx')) },
      { path: 'strategies/:slug', ...lazyRoute(() => import('./pages/app/AppStrategyDetail.jsx')) },
      { path: 'subscriptions', ...lazyRoute(() => import('./pages/app/Subscriptions.jsx')) },
      { path: 'history', ...lazyRoute(() => import('./pages/app/History.jsx')) },
      { path: 'activity', ...lazyRoute(() => import('./pages/app/Activity.jsx')) },
      // Analytics is now part of Activity; old links and bookmarks still arrive.
      { path: 'analytics', element: <Navigate to="/app/activity" replace /> },
      { path: 'learn', ...lazyRoute(() => import('./pages/app/Learn.jsx')) },
      { path: 'me', ...lazyRoute(() => import('./pages/app/Me.jsx')) },
      { path: 'settings', ...lazyRoute(() => import('./pages/app/Settings.jsx')) },
      { path: 'referrals', ...lazyRoute(() => import('./pages/app/Referrals.jsx')) },
      { path: 'notifications', ...lazyRoute(() => import('./pages/app/Notifications.jsx')) },
      { path: 'verify', ...lazyRoute(() => import('./pages/app/Verify.jsx')) },
      { path: 'predictions', ...lazyRoute(() => import('./pages/app/predictions/Feed.jsx')) },
      {
        path: 'predictions/track-record',
        ...lazyRoute(
          () => import('./pages/app/predictions/TrackRecord.jsx'),
          (m) => m.ProTrackRecord,
        ),
      },
      {
        path: 'predictions/watchlist',
        ...lazyRoute(() => import('./pages/app/predictions/Watchlist.jsx')),
      },
      { path: 'predictions/:id', ...lazyRoute(() => import('./pages/app/predictions/Detail.jsx')) },
      { path: 'accounts', ...lazyRoute(() => import('./pages/app/Accounts.jsx')) },
      { path: 'accounts/:id', ...lazyRoute(() => import('./pages/app/AccountDetail.jsx')) },
      { path: 'billing', ...lazyRoute(() => import('./pages/app/Billing.jsx')) },
      {
        path: 'billing/checkout/:subscriptionId',
        ...lazyRoute(() => import('./pages/app/Checkout.jsx')),
      },
      {
        path: 'billing/fees/:id',
        ...lazyRoute(() => import('./pages/app/FeeStatement.jsx')),
      },
      { path: 'billing/return', ...lazyRoute(() => import('./pages/app/BillingReturn.jsx')) },
      { path: 'billing/mock-checkout', ...lazyRoute(() => import('./pages/app/MockCheckout.jsx')) },
    ],
  },
  // Admin app: its own layout. The server still checks the role and a 2FA-verified session.
  {
    path: '/admin',
    errorElement: <RouteError />,
    ...lazyRoute(() => import('./pages/admin/AdminLayout.jsx')),
    children: [
      { index: true, ...lazyRoute(() => import('./pages/admin/Overview.jsx')) },
      {
        path: 'users',
        ...lazyRoute(
          () => import('./pages/admin/Users.jsx'),
          (m) => m.Users,
        ),
      },
      {
        path: 'users/:id',
        ...lazyRoute(
          () => import('./pages/admin/Users.jsx'),
          (m) => m.UserDetail,
        ),
      },
      { path: 'kyc', ...lazyRoute(() => import('./pages/admin/Review.jsx')) },
      {
        path: 'accounts',
        ...lazyRoute(
          () => import('./pages/admin/Money.jsx'),
          (m) => m.Accounts,
        ),
      },
      {
        path: 'subscriptions',
        ...lazyRoute(
          () => import('./pages/admin/Money.jsx'),
          (m) => m.Subscriptions,
        ),
      },
      {
        path: 'payments',
        ...lazyRoute(
          () => import('./pages/admin/Money.jsx'),
          (m) => m.Payments,
        ),
      },
      {
        path: 'fees',
        ...lazyRoute(
          () => import('./pages/admin/Money.jsx'),
          (m) => m.Fees,
        ),
      },
      {
        path: 'strategies',
        ...lazyRoute(
          () => import('./pages/admin/Catalog.jsx'),
          (m) => m.Strategies,
        ),
      },
      { path: 'trades', ...lazyRoute(() => import('./pages/admin/Trades.jsx')) },
      { path: 'bots', ...lazyRoute(() => import('./pages/admin/Bots.jsx')) },
      { path: 'predictions', ...lazyRoute(() => import('./pages/admin/PredictionsAdmin.jsx')) },
      { path: 'studio', ...lazyRoute(() => import('./pages/admin/Studio.jsx')) },
      { path: 'agent', ...lazyRoute(() => import('./pages/admin/Agent.jsx')) },
      { path: 'calendar', ...lazyRoute(() => import('./pages/admin/Calendar.jsx')) },
      {
        path: 'broadcast',
        ...lazyRoute(
          () => import('./pages/admin/System.jsx'),
          (m) => m.Broadcast,
        ),
      },
      {
        path: 'settings',
        ...lazyRoute(
          () => import('./pages/admin/System.jsx'),
          (m) => m.Settings,
        ),
      },
      {
        path: 'content',
        ...lazyRoute(
          () => import('./pages/admin/System.jsx'),
          (m) => m.Content,
        ),
      },
      {
        path: 'audit',
        ...lazyRoute(
          () => import('./pages/admin/System.jsx'),
          (m) => m.Audit,
        ),
      },
    ],
  },
  // Token / type / component review page. Outside the public shell on purpose.
  { path: '/design', ...lazyRoute(() => import('./pages/DesignPreview.jsx')) },
];
