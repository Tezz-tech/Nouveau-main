# Quality: tests, accessibility, performance, states

## What runs, and where

| Check                 | Command                       | What it covers                                                                                             |
| --------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Shared tests          | `npm test -w packages/shared` | Fee maths, prediction grading, risk scoring, currency conversion                                           |
| Server tests          | `npm test -w server`          | Every API route against an in-memory MongoDB, every integration mocked                                     |
| Client tests          | `npm test -w client`          | Every screen renders from realistic data in both modes, plus an automated accessibility check              |
| End-to-end            | `npm run e2e`                 | The real build and API in a browser, phone and desktop: sign up, link, subscribe, pay, Pro, reset password |
| Lint, format, phrases | `npm run lint` etc.           | Code style, and no "guaranteed", "risk-free" or "passive income" anywhere in the client                    |
| Dependency audit      | `npm run audit:deps`          | High and critical advisories must be reviewed (see `docs/SECURITY.md`)                                     |
| Launch preflight      | `npm run preflight -w server` | A production environment's secrets, URLs, services and modes                                               |

All of it runs in CI (`.github/workflows/ci.yml`); the end-to-end job keeps screenshots and traces.

## End-to-end tests

`e2e/stack.mjs` starts an in-memory MongoDB, seeds the demo strategies, and runs the real API with
every integration in mock mode. The built website is served by `vite preview`. No keys, no real money.
The tests read verification and reset links from a small mail peek on a separate port that exists only
in that script.

Each step takes a screenshot into `e2e/screenshots/` (git-ignored) named for the layout, for example
`phone-a11-home.png`, so the screens can be looked at without running anything by hand.

What they found while being written: the emailed verification, reset and unlock links pointed at pages
that did not exist, the setup wizard never showed "Continue" after an account connected, and the
client asked for an old socket library version. All fixed.

## Accessibility

- **Automated:** every screen the smoke tests render is checked with axe-core (labels, names for
  buttons and links, ARIA use, lists and tables, duplicate ids, images). It found and we fixed:
  alert rows built as list items with a role, an unlabelled status dot, and empty table headers.
- **Colour contrast** is checked from the design tokens (`styles/contrast.test.js`), for both themes,
  against WCAG AA. axe cannot measure contrast here (no layout engine), so the tokens test is the
  guard; any new colour pair should be added to it.
- **Motion:** every animation honours `prefers-reduced-motion` (`reduced-motion.test.js`).
- **Built in:** 44px touch targets, visible focus, status never carried by colour alone (arrows and
  signs on profit and loss, text beside every status chip), live regions for payment and linking
  progress, tap-to-explain terms that work with keyboard and touch, the guided tour closes on Escape.
- **Not done:** a manual pass with a screen reader (VoiceOver, TalkBack, NVDA) on the main journeys.
  Automated checks catch roughly a third of real problems. Do this before launch.

## Performance

Measured on the production build:

| Thing                                 | Size (gzip)                                           | Target            |
| ------------------------------------- | ----------------------------------------------------- | ----------------- |
| JavaScript for the landing page       | about 81 KB                                           | under 200 KB      |
| Charts library                        | loaded only on pages with a chart                     | lazy              |
| Signed-in app, admin app, predictions | separate lazy chunks                                  | not on first load |
| Validation library (zod)              | not in the client bundle (helpers split from schemas) | n/a               |
| Fonts                                 | self-hosted (no third-party font requests)            | n/a               |

- The landing page is prerendered, its CSS inlined, and it hydrates on first interaction.
- Built files have content-hashed names and a one-year immutable cache (`client/vercel.json`).
- A service worker keeps the app installable and its shell available offline. It never touches
  `/api` or sockets, so no account data is cached.
- **Not measured:** Lighthouse scores on a real mid-range phone and a slow connection. Run
  `npx lighthouse https://app.your-domain.com --preset=perf --form-factor=mobile` several times on the
  deployed site and take the median. The specification asks for 85 or more on marketing pages.

## States: loading, empty, error

- Every list has a written empty state that says what will appear and how.
- Pages show "Loading…" while a request is in flight. A server or network failure is caught by one
  friendly error screen with "Try again", and a maintenance window shows its own message (the
  query layer sends 5xx and network failures there; 4xx answers are handled by the page that asked).
- Payment, linking and checkout screens show progress and every failure in plain words with the next
  step (`fix` text from the server).
- The app tells people when they are offline (the "Live" indicator) and keeps working from what it has.
