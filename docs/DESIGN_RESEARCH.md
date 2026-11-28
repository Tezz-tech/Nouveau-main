# Design research

**How this was produced:** from the product brief and general knowledge of these products. No live
browsing was done for this document, so details such as exact layouts or current feature sets
should be re-checked against the live products before we claim parity with anything. The
conclusions below are design decisions for Nouveau, not descriptions of competitors' current UIs.

**Who we design for:** retail traders and first-time investors in Nigeria and across Africa. Mostly
mid-range Android phones on inconsistent mobile data, many for whom this is their first brush with
forex. Trust is the main product problem: people have been burned by signal sellers and "managed
account" schemes, so every screen has to answer "is this real, and is my money safe?"

## What to borrow, and what to beat

| Product                                    | Borrow                                                                                                                                                                     | Do better                                                                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **eToro CopyTrader**                       | The benchmark for beginner copy trading. Discovery filtered by risk, past performance and style. A single 1-10 risk score. Social proof as number of copiers.              | Fewer upsells and less feed clutter. One clear next step per screen. Our risk meter is 1-5 and always explained in words.                             |
| **ZuluTrade**                              | Verified track records. Linking your own broker.                                                                                                                           | Its interface feels dated. Ours must feel current, and track records must be explained, not just listed.                                              |
| **Darwinex**                               | Investor-grade analytics for Pro: risk-adjusted return, drawdown analysis, honest statistics.                                                                              | Make depth approachable. Every statistic gets a plain-language line and a tap-to-explain term.                                                        |
| **cTrader Copy**                           | Execution transparency: you can see what was copied, when, at what price.                                                                                                  | Show it as a readable story in Autopilot ("Nouveau bought Gold at 10:42 and closed at 13:05"), and as a table in Pro.                                 |
| **Bybit / Bitget / Binance copy trading**  | Leaderboard cards with sparkline, ROI, max drawdown, copiers, and a fast "copy" action.                                                                                    | Their cards lean on big green numbers. We show drawdown with equal weight to return, label results as historical, and never let gain colour dominate. |
| **Risevest, Bamboo, Cowrywise, PiggyVest** | The model for Autopilot: curation for non-experts, start small, balance-first home screen, built-in education, plain language, goals. Trust signals are over-communicated. | Add real-time transparency those apps don't need: what the bot did today, and why. Show worst-case in the user's own naira.                           |
| **Transparent signal services**            | Every call shows entry, stop loss, take profit and the result.                                                                                                             | Never hide a losing or expired call. Platform grades predictions, not the bot. Confidence is the model's score, not a probability of profit.          |
| **Revolut, Mercury, Linear**               | Premium polish: restraint, typography, purposeful motion, calm density.                                                                                                    | Apply that polish to a risk-bearing product, so honesty cues (risk lines, "historical") are part of the aesthetic, not fine print.                    |

## Principles that follow

1. **Trust before delight.** The first screen says what Nouveau is and what it is not: your money
   stays in your own broker, you can disconnect any time, fees are shown before you pay.
2. **Honest numbers.** Return is never shown without its drawdown. Performance is labelled as
   historical. Worst month and biggest drop are as visible as best month. No copy that implies
   certainty ("guaranteed", "risk-free", "passive income"; enforced by `npm run check:phrases`).
3. **Gold is precious.** Mostly layered navy. Gold is for the primary action, one key number, the
   active state, and rare celebrations. If gold is everywhere it means nothing.
4. **Colour never works alone.** Profit and loss always carry an arrow and a sign. Risk is a labelled
   meter. Status has a word beside the dot.
5. **Motion explains.** A pulsing dot means a live connection. A line drawing itself means history
   being revealed. Numbers count up once. 150-400ms, eased, transform and opacity only, and all of it
   collapses under `prefers-reduced-motion`.
6. **Mobile first, data-light.** 44px touch targets, one column on phones, bottom sheets over
   modals, system-font fallback while fonts load, no animation that costs more than a transform.
7. **Plain language by default, depth on request.** Autopilot explains terms on tap and shows money
   in the user's currency. Pro shows the same data denser, with the same definitions one tap away.
8. **Same components, two voices.** Modes are a hook and a few mode-aware components, not two
   codebases, so the product stays consistent as it grows.
9. **Looks like a bank, reads like a person.** Editorial serif for headlines, a clean sans for the
   interface, tabular figures for every number, a strict 8px grid, 1px borders.
10. **Avoid the tells of a template.** No purple "AI" gradients, glowing orbs, emoji icons, stock 3D
    blobs, centred vague slogans or invented-looking numbers. Real-looking data density instead.

## Decisions already made in the system

- **Palette:** navy scale from the brand, gold sampled from the logo pixels (`#c89a4c`). A separate
  `gold-fill` token is used for filled buttons in both themes so the CTA is always brand gold.
- **Accessibility is tested, not asserted:** `client/src/styles/contrast.test.js` checks every
  text/surface pair for AA (4.5:1) in dark and light themes. It caught one failing pair (light
  profit green on raised surfaces, 4.32:1), which was darkened.
- **Type:** Source Serif 4, a sober serif, for headlines only, self-hosted with
  `font-display: optional`. Interface text uses each device's own system font: zero bytes, and native
  on Android, iOS and Windows. Fraunces and Inter were tried and dropped: web fonts with
  `font-display: swap` cost about 15 Lighthouse points on a throttled phone.
- **Icons:** one hand-set icon family (24px grid, 1.5px stroke, round joins) in
  `components/ui/icons.jsx`. Extend it rather than mixing libraries.
- **Charts:** lightweight-charts for equity and price-style charts, simple SVG sparklines for cards.

## Decisions from review

- **Type:** more austere than first proposed. Resolved as above.
- **Theme:** both. Dark is the default; light is a user toggle, remembered in the browser and
  applied before first paint so there is no flash.
- **Illustrations:** line illustrations in navy and gold, drawn in code
  (`components/illustrations`). No photography, so no licensing.
- **Everything else** (page structure, copy, motion) was left to judgement.
