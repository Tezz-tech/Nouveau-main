import { Navigate } from 'react-router-dom';
import PublicLayout from './components/layout/PublicLayout.jsx';
import Landing from './pages/Landing.jsx';

/** Code-split a route: only the landing page ships in the first bundle. */
const lazyRoute = (load, pick = (m) => m.default) => ({
  lazy: async () => ({ Component: pick(await load()) }),
});

const info = () => import('./pages/info.jsx');
const legal = () => import('./pages/Legal.jsx');
const auth = () => import('./pages/auth/Auth.jsx');

/** Shared by the browser entry and the build-time prerenderer. */
export const routes = [
  {
    element: <PublicLayout />,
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
      { path: 'login', ...lazyRoute(auth, (m) => m.Login) },
      { path: 'signup', ...lazyRoute(auth, (m) => m.Signup) },
      { path: '*', ...lazyRoute(() => import('./pages/NotFound.jsx')) },
    ],
  },
  // Signed-in area (functional slice for now; the designed, mode-aware app arrives in Phase 6).
  {
    path: '/app',
    ...lazyRoute(() => import('./pages/app/AppLayout.jsx')),
    children: [
      { index: true, element: <Navigate to="accounts" replace /> },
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
  // Token / type / component review page. Outside the public shell on purpose.
  { path: '/design', ...lazyRoute(() => import('./pages/DesignPreview.jsx')) },
];
