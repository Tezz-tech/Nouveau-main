import { Link } from 'react-router-dom';
import Button from '../components/ui/Button.jsx';
import Reveal from '../components/ui/Reveal.jsx';
import RiskWarning from '../components/ui/RiskWarning.jsx';
import FaqList from '../components/marketing/FaqList.jsx';
import FeeExample from '../components/marketing/FeeExample.jsx';
import { STEPS } from '../components/marketing/HowItWorksStory.jsx';
import SampleDataNotice from '../components/ui/SampleDataNotice.jsx';
import { useShowcase } from '../lib/showcase.js';
import { formatMoney } from '../lib/format.js';

function Page({ eyebrow, title, intro, children, narrow = true }) {
  return (
    <div className={`mx-auto px-4 py-14 sm:px-8 ${narrow ? 'max-w-3xl' : 'max-w-6xl'}`}>
      <p className="text-sm uppercase tracking-widest text-gold-500">{eyebrow}</p>
      <h1 className="mt-3 text-4xl text-ink-100 sm:text-5xl">{title}</h1>
      {intro && <p className="mt-4 max-w-2xl text-lg leading-relaxed text-ink-400">{intro}</p>}
      <div className="mt-10 space-y-12">{children}</div>
    </div>
  );
}

const H2 = ({ children, id }) => (
  <h2 id={id} className="scroll-mt-24 text-2xl text-ink-100">
    {children}
  </h2>
);
const P = ({ children }) => <p className="mt-3 leading-relaxed text-ink-400">{children}</p>;

export function HowItWorks() {
  return (
    <Page
      eyebrow="How it works"
      title="Copy a strategy, keep your money."
      intro="Nouveau Capital connects your own broker account to a strategy run by an AI trading bot. The strategy’s trades are copied to you automatically."
    >
      <section>
        <ol className="grid gap-6 md:grid-cols-3">
          {STEPS.map(({ title, body, Art }, i) => (
            <Reveal
              as="li"
              key={title}
              delay={i * 0.06}
              className="rounded-lg border border-navy-700 bg-navy-900 p-6"
            >
              <div className="mx-auto mb-4 max-w-[180px]">
                <Art />
              </div>
              <span className="font-display text-3xl text-gold-500">0{i + 1}</span>
              <h3 className="mt-2 font-sans text-base font-medium text-ink-100">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-400">{body}</p>
            </Reveal>
          ))}
        </ol>
      </section>
      <section>
        <H2>What copying means</H2>
        <P>
          Each strategy has a master account traded by its AI bot. When the master opens or closes a
          trade, an equivalent trade is placed on your account, sized to your balance and your risk
          setting. Prices and timing can differ slightly from the master’s because of your broker’s
          execution, so your results will not match the strategy’s exactly.
        </P>
      </section>
      <section>
        <H2>Where your money is</H2>
        <P>
          In your own broker account, in your name. Nouveau never receives your funds and cannot
          withdraw them. We ask for your trading password to connect the account because placing
          trades needs it; we pass it to our trade-copying provider and do not store it.
        </P>
      </section>
      <section>
        <H2>Nouveau Autopilot and Nouveau Pro</H2>
        <P>
          Autopilot is for people who want Nouveau to trade for them, with plain language and
          goal-based guidance. Pro is for traders, with denser analytics and AI market predictions
          on top of copying.
        </P>
      </section>
      <section>
        <H2 id="predictions">How predictions are graded (Pro)</H2>
        <P>
          Predictions are market forecasts published by the AI bots: direction, entry zone, stop
          loss, take profit levels, timeframe and a confidence score. They are not financial advice,
          and confidence is the model’s own score, not a probability of profit.
        </P>
        <ul className="mt-4 list-disc space-y-2 pl-5 text-ink-400 marker:text-gold-500">
          <li>The platform grades every prediction, not the bot that wrote it.</li>
          <li>
            A prediction cannot be edited after it is published. A bot can only mark it invalid,
            with a reason and a timestamp.
          </li>
          <li>
            If one price candle touches both the stop loss and a take profit, we count it as a stop
            loss. This is deliberately conservative.
          </li>
          <li>The track record includes every losing and expired call.</li>
        </ul>
      </section>
      <Link to="/strategies">
        <Button>See the strategies</Button>
      </Link>
    </Page>
  );
}

export function Pricing() {
  const { strategies, ngnPerUsd } = useShowcase();
  const ngn = (cents) => formatMoney(Math.round((cents / 100) * ngnPerUsd) * 100, 'NGN');
  return (
    <Page
      narrow={false}
      eyebrow="Pricing"
      title="Two prices, both shown before you pay."
      intro="A subscription for each strategy, plus a performance fee that is only charged on new profit. Nothing else from Nouveau."
    >
      <section>
        <div className="overflow-x-auto rounded-lg border border-navy-700">
          <table className="w-full min-w-[720px] text-left text-sm tabular-nums">
            <caption className="sr-only">Strategy prices</caption>
            <thead className="bg-navy-900 text-xs uppercase tracking-wider text-ink-400">
              <tr>
                {['Strategy', 'Monthly', 'Quarterly', 'Performance fee', 'Minimum balance'].map(
                  (h) => (
                    <th key={h} scope="col" className="px-5 py-3 font-normal">
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-700">
              {strategies.map((s) => {
                const m = s.plans.find((p) => p.interval === 'monthly').priceUsdCents;
                const q = s.plans.find((p) => p.interval === 'quarterly').priceUsdCents;
                return (
                  <tr key={s.slug}>
                    <th scope="row" className="px-5 py-4 font-medium text-ink-100">
                      <Link to={`/strategies/${s.slug}`} className="hover:text-gold-400">
                        {s.name}
                      </Link>
                    </th>
                    <td className="px-5 py-4 text-ink-100">
                      {formatMoney(m, 'USD', { decimals: 0 })}
                      <span className="block text-xs text-ink-400">≈ {ngn(m)}</span>
                    </td>
                    <td className="px-5 py-4 text-ink-100">
                      {formatMoney(q, 'USD', { decimals: 0 })}
                      <span className="block text-xs text-ink-400">≈ {ngn(q)}</span>
                    </td>
                    <td className="px-5 py-4 text-ink-100">{s.performanceFeePct}%</td>
                    <td className="px-5 py-4 text-ink-100">
                      {formatMoney(s.minBalanceUsd * 100, 'USD', { decimals: 0 })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-4 space-y-3">
          <p className="text-xs text-ink-400">
            Prices are set in US dollars. Naira amounts use a preview rate of ₦
            {ngnPerUsd.toLocaleString('en')} per $1; the exact amount, at that day’s rate, is shown
            before you pay.
          </p>
          <SampleDataNotice />
        </div>
      </section>
      <section>
        <H2>How the performance fee works</H2>
        <P>
          It is a percentage of the net profit a strategy realises on your account, and it is
          charged only on profit above your previous peak balance for that strategy (a “high-water
          mark”). If a month loses money you pay no performance fee, and you never pay twice for
          winning back the same loss.
        </P>
        <div className="mt-6">
          <FeeExample />
        </div>
        <p className="mt-3 text-xs text-ink-400">
          Illustrative figures. Open floating profit is not charged; only profit from closed trades
          counts.
        </p>
      </section>
      <section>
        <H2>How you pay</H2>
        <P>
          By card, bank transfer or USSD through Paystack in naira, or by crypto (such as USDT).
          Crypto does not renew automatically, so we send an invoice before each renewal.
        </P>
      </section>
      <RiskWarning />
    </Page>
  );
}

export function About() {
  return (
    <Page
      eyebrow="About"
      title="Built so you can see what you are signing up for."
      intro="Nouveau Capital exists to make strategy copy trading understandable and honest for people in Nigeria and across Africa."
    >
      <section>
        <H2>What we do</H2>
        <P>
          We run AI trading strategies on master accounts and copy their trades to subscribers’ own
          broker accounts. We earn from strategy subscriptions and performance fees, so we only do
          well on the largest fee when you reach new highs.
        </P>
      </section>
      <section>
        <H2>What we are not</H2>
        <P>
          We are not a broker and we do not hold client money. We do not promise returns, and
          nothing here is financial advice.
        </P>
      </section>
      <section>
        <H2>How we try to earn trust</H2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-ink-400 marker:text-gold-500">
          <li>Worst months and biggest drops are shown beside returns.</li>
          <li>Every cost is shown before you pay.</li>
          <li>Predictions are graded by the platform, and losing calls stay on the record.</li>
          <li>You can pause, stop or disconnect whenever you choose.</li>
        </ul>
      </section>
    </Page>
  );
}

export function Faq() {
  return (
    <Page eyebrow="FAQ" title="Questions and straight answers.">
      <FaqList />
      <p className="text-ink-400">
        Still unsure?{' '}
        <Link to="/contact" className="text-gold-400 underline underline-offset-4">
          Contact us
        </Link>
        .
      </p>
    </Page>
  );
}

const EMAIL = import.meta.env.VITE_SUPPORT_EMAIL;
const WHATSAPP = import.meta.env.VITE_SUPPORT_WHATSAPP; // international format, digits only

export function Contact() {
  return (
    <Page
      eyebrow="Contact"
      title="Talk to a person."
      intro="We answer questions about how Nouveau works, your account and billing. We cannot give personal investment advice."
    >
      {EMAIL || WHATSAPP ? (
        <ul className="space-y-4">
          {WHATSAPP && (
            <li>
              <a
                className="text-gold-400 underline underline-offset-4"
                href={`https://wa.me/${WHATSAPP}`}
                rel="noopener noreferrer"
              >
                Chat on WhatsApp
              </a>
            </li>
          )}
          {EMAIL && (
            <li>
              <a className="text-gold-400 underline underline-offset-4" href={`mailto:${EMAIL}`}>
                {EMAIL}
              </a>
            </li>
          )}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-navy-700 p-6 text-ink-400">
          Support contact details will appear here once they are configured.
        </p>
      )}
    </Page>
  );
}
