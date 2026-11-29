import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  EXPERIENCE_LEVELS,
  GOALS,
  RISK_QUESTIONS,
  TRADER_MARKETS,
  TRADER_STYLES,
  expectations,
  recommendStrategy,
} from '@nouveau/shared/experience';
import { get, patch, post } from '../../../lib/api.js';
import { useExperienceMode, useMe } from '../../../lib/me.js';
import { formatMoney } from '../../../lib/format.js';
import Button from '../../../components/ui/Button.jsx';
import RiskMeter from '../../../components/ui/RiskMeter.jsx';
import Disclosure from '../../../components/app/Disclosure.jsx';
import StartStrategy from '../../../components/app/StartStrategy.jsx';
import { LinkAccountForm } from '../../../components/app/LinkAccount.jsx';
import Term from '../../../components/app/Term.jsx';

const STEPS = {
  autopilot: ['welcome', 'goal', 'risk', 'recommend', 'disclosure', 'link', 'start'],
  pro: ['welcome', 'risk', 'disclosure', 'link', 'start'],
};
const TITLE = {
  welcome: 'Welcome',
  goal: 'Your goal',
  risk: 'Your comfort with risk',
  recommend: 'A strategy for you',
  disclosure: 'Before you begin',
  link: 'Your broker account',
  start: 'Start',
};
const field =
  'mt-1 min-h-11 w-full rounded-md border border-navy-700 bg-navy-800 px-3 text-ink-100 focus:border-gold-500 focus:outline-none';
const LABELS = {
  steady: ['Grow steadily', 'Smaller, calmer moves. Slower growth, smaller dips.'],
  faster: ['Grow faster', 'Bigger moves. Faster growth is possible, and bigger dips too.'],
  unsure: ['I am not sure, help me choose', 'We will suggest something gentle to begin with.'],
};
const EXPERIENCE_TEXT = {
  new: 'New to trading',
  some: 'Some experience',
  experienced: 'Experienced',
};
const STYLE_TEXT = {
  scalping: 'Scalping',
  day: 'Day trading',
  swing: 'Swing trading',
  position: 'Position trading',
};

const Card = ({ title, children }) => (
  <section className="space-y-5 rounded-xl border border-navy-700 bg-navy-900 p-6">
    <h2 className="font-display text-2xl text-ink-100">{title}</h2>
    {children}
  </section>
);
const Err = ({ error }) =>
  error ? (
    <p role="alert" className="text-sm text-loss">
      {error.details?.[0]?.message ?? error.message}
    </p>
  ) : null;

// ---------------------------------------------------------------- steps

function Welcome({ me, mode, next }) {
  const qc = useQueryClient();
  const [experience, setExperience] = useState(me.onboarding.experience ?? 'some');
  const [markets, setMarkets] = useState(me.onboarding.markets ?? []);
  const [style, setStyle] = useState(me.onboarding.style ?? 'day');
  const resend = useMutation({ mutationFn: () => post('/auth/resend-verification') });
  const save = useMutation({
    mutationFn: () => patch('/me/onboarding', { experience, markets, style }),
    onSuccess: (d) => {
      qc.setQueryData(['me'], d.user);
      next();
    },
  });
  return (
    <Card title={`Welcome, ${me.name.split(' ')[0]}`}>
      {!me.emailVerified && (
        <div
          role="status"
          className="rounded-lg border border-gold-500/50 p-4 text-sm text-ink-100"
        >
          Please verify your email: we sent you a link. You need it before you can pay.{' '}
          <button
            type="button"
            onClick={() => resend.mutate()}
            className="text-gold-400 underline underline-offset-2"
          >
            {resend.isSuccess ? 'Sent again' : 'Send it again'}
          </button>
        </div>
      )}
      {mode === 'autopilot' ? (
        <>
          <p className="max-w-xl text-ink-400">
            Nouveau trades for you. We will ask a few questions, suggest a strategy that suits you,
            and help you connect a broker account. Your money stays in your own account the whole
            time, and you can stop whenever you like.
          </p>
          <Button onClick={next}>Let&apos;s start</Button>
        </>
      ) : (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <p className="max-w-xl text-ink-400">
            Copy strategies with full control over size and risk. A little about how you trade:
          </p>
          <label className="block text-sm text-ink-400">
            Experience
            <select
              value={experience}
              onChange={(e) => setExperience(e.target.value)}
              className={field}
            >
              {EXPERIENCE_LEVELS.map((x) => (
                <option key={x} value={x}>
                  {EXPERIENCE_TEXT[x]}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend className="text-sm text-ink-400">What you trade</legend>
            <div className="mt-2 flex flex-wrap gap-4">
              {TRADER_MARKETS.map((m) => (
                <label
                  key={m}
                  className="flex min-h-9 items-center gap-2 text-sm capitalize text-ink-100"
                >
                  <input
                    type="checkbox"
                    checked={markets.includes(m)}
                    onChange={(e) =>
                      setMarkets(
                        e.target.checked ? [...markets, m] : markets.filter((x) => x !== m),
                      )
                    }
                    className="h-4 w-4 accent-[rgb(var(--gold-500))]"
                  />
                  {m}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm text-ink-400">
            Your style
            <select value={style} onChange={(e) => setStyle(e.target.value)} className={field}>
              {TRADER_STYLES.map((x) => (
                <option key={x} value={x}>
                  {STYLE_TEXT[x]}
                </option>
              ))}
            </select>
          </label>
          <Err error={save.error} />
          <Button type="submit" loading={save.isPending}>
            Continue
          </Button>
        </form>
      )}
    </Card>
  );
}

function Goal({ me, next }) {
  const qc = useQueryClient();
  const [goal, setGoal] = useState(me.onboarding.goal ?? '');
  const [currency, setCurrency] = useState(me.onboarding.amountCurrency ?? me.displayCurrency);
  const [amount, setAmount] = useState(me.onboarding.amount ? me.onboarding.amount / 100 : '');
  const save = useMutation({
    mutationFn: () =>
      patch('/me/onboarding', {
        goal,
        amountCurrency: currency,
        amount: Math.round(Number(amount) * 100),
      }),
    onSuccess: (d) => {
      qc.setQueryData(['me'], d.user);
      next();
    },
  });
  return (
    <Card title="What do you want your money to do?">
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div role="radiogroup" aria-label="Your goal" className="grid gap-3">
          {GOALS.map((g) => (
            <button
              key={g}
              type="button"
              role="radio"
              aria-checked={goal === g}
              onClick={() => setGoal(g)}
              className={`rounded-lg border p-4 text-left ${goal === g ? 'border-gold-500 bg-gold-500/10' : 'border-navy-700 hover:border-gold-500/40'}`}
            >
              <span className="block text-ink-100">{LABELS[g][0]}</span>
              <span className="mt-1 block text-sm text-ink-400">{LABELS[g][1]}</span>
            </button>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <label className="text-sm text-ink-400">
            About how much would you like to start with?
            <input
              type="number"
              inputMode="decimal"
              min="1"
              step="any"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className={`${field} tabular-nums`}
            />
          </label>
          <label className="text-sm text-ink-400">
            Currency
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className={field}
            >
              <option value="NGN">₦ Naira</option>
              <option value="USD">$ US dollars</option>
            </select>
          </label>
        </div>
        <p className="text-xs text-ink-400">
          This only helps us show you what to expect. You can use a different amount later.
        </p>
        <Err error={save.error} />
        <Button type="submit" disabled={!goal || !(Number(amount) > 0)} loading={save.isPending}>
          Continue
        </Button>
      </form>
    </Card>
  );
}

function Risk({ me, next }) {
  const qc = useQueryClient();
  const [answers, setAnswers] = useState({});
  const done = RISK_QUESTIONS.every((q) => Number.isInteger(answers[q.id]));
  const save = useMutation({
    mutationFn: () => post('/me/risk-profile', { answers }),
    onSuccess: (d) => {
      qc.setQueryData(['me'], d.user);
      next();
    },
  });
  return (
    <Card title="A few questions about risk">
      <p className="text-sm text-ink-400">
        There are no right answers. This helps us avoid suggesting something that would keep you
        awake at night.
        {me.onboarding.riskResult && ' You answered these before: you can answer again.'}
      </p>
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {RISK_QUESTIONS.map((q) => (
          <fieldset key={q.id}>
            <legend className="text-ink-100">{q.text}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {q.options.map((o, i) => (
                <label
                  key={o}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-4 text-sm ${answers[q.id] === i ? 'border-gold-500 bg-gold-500/10 text-ink-100' : 'border-navy-700 text-ink-400'}`}
                >
                  <input
                    type="radio"
                    name={q.id}
                    checked={answers[q.id] === i}
                    onChange={() => setAnswers({ ...answers, [q.id]: i })}
                    className="accent-[rgb(var(--gold-500))]"
                  />
                  {o}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <Err error={save.error} />
        <Button type="submit" disabled={!done} loading={save.isPending}>
          Continue
        </Button>
      </form>
    </Card>
  );
}

function Recommend({ me, next, choose }) {
  const { data: list } = useQuery({
    queryKey: ['strategies'],
    queryFn: () => get('/strategies').then((d) => d.strategies),
  });
  if (!list) return <p className="text-ink-400">Loading…</p>;
  const pick = recommendStrategy(
    list.filter((s) => s.status === 'live'),
    {
      goal: me.onboarding.goal ?? 'unsure',
      risk: me.onboarding.riskResult ?? 'low',
    },
  );
  if (!pick)
    return (
      <Card title="No strategies are open right now">
        <p className="text-sm text-ink-400">Check back soon. You can still connect your account.</p>
        <Button onClick={next}>Continue</Button>
      </Card>
    );
  const s = pick.strategy;
  const cur = me.onboarding.amountCurrency ?? me.displayCurrency;
  const amount = me.onboarding.amount ?? 0;
  const e = expectations(s, amount);
  const sample = [
    ['Its best month', e.bestMonth],
    ['Its worst month', e.worstMonth],
    ['Its biggest fall from a peak', e.biggestDrop],
  ];
  return (
    <Card title={`We suggest ${s.name}`}>
      <p className="max-w-xl text-ink-400">{pick.reason}</p>
      <RiskMeter level={s.riskLevel} />
      {e.worstMonth != null && amount > 0 && (
        <div className="rounded-lg border border-navy-700 bg-navy-800 p-4">
          <h3 className="text-sm text-ink-100">
            What to expect, honestly: if you had {formatMoney(amount, cur)} in this strategy
          </h3>
          <dl className="mt-3 space-y-2 text-sm">
            {sample.map(([label, v]) =>
              v == null ? null : (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="text-ink-400">{label}</dt>
                  <dd className="tabular-nums text-ink-100">
                    {v > 0 ? '+' : '−'}
                    {formatMoney(Math.abs(v), cur)}
                  </dd>
                </div>
              ),
            )}
          </dl>
          <p className="mt-3 text-xs text-ink-400">
            This is what happened in the strategy&apos;s history, not a forecast. A future bad month
            can be worse. <Term id="drawdown" /> means a fall from your highest balance.
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button
          onClick={() => {
            choose(s);
            next();
          }}
        >
          Choose {s.name}
        </Button>
        <Link to="/app/strategies" className="text-sm text-ink-400 underline underline-offset-2">
          See all strategies
        </Link>
      </div>
    </Card>
  );
}

function DisclosureStep({ me, next }) {
  const qc = useQueryClient();
  const finish = useMutation({
    mutationFn: () => patch('/me/onboarding', { complete: true }),
    onSuccess: (d) => {
      qc.setQueryData(['me'], d.user);
      next();
    },
  });
  return (
    <Card title="Read this before you begin">
      <p className="text-sm text-ink-400">
        Trading can lose money. Please read the risk disclosure and accept it to continue.
      </p>
      <Disclosure version={me.disclosures.risk.current} onAccepted={() => finish.mutate()} />
      <Err error={finish.error} />
    </Card>
  );
}

function LinkStep({ next }) {
  const { data: accounts } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => get('/accounts').then((d) => d.accounts),
  });
  const connected = (accounts ?? []).some((a) => a.connectionState === 'connected');
  return (
    <div className="space-y-6">
      <Card title="Connect your broker account">
        <p className="max-w-xl text-sm text-ink-400">
          Strategies trade on your own <Term id="broker" /> account, which holds your money. You
          need a <Term id="metatrader" /> 4 or 5 account.
        </p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-ink-400">
          <li>Open an account with a regulated broker and verify your identity.</li>
          <li>
            Choose MetaTrader 5 (a hedging account) when you can, and deposit what you want to use.
          </li>
          <li>
            Find three things in the broker&apos;s email: the server name, your account number and
            your trading password.
          </li>
        </ol>
        <p className="text-sm text-ink-400">
          Never opened one? The{' '}
          <Link to="/app/learn" className="text-gold-400 underline underline-offset-2">
            Learn
          </Link>{' '}
          page has a step-by-step guide.
        </p>
      </Card>
      {connected ? (
        <div className="flex items-center gap-4 rounded-xl border border-profit/40 bg-navy-900 p-5">
          <p className="text-ink-100">Your account is connected.</p>
          <Button onClick={next}>Continue</Button>
        </div>
      ) : (
        <LinkAccountForm />
      )}
      {!connected && (
        <Link to="/app" className="text-sm text-ink-400 underline underline-offset-2">
          Skip for now
        </Link>
      )}
    </div>
  );
}

function StartStep({ me, mode, strategy }) {
  const { data: list } = useQuery({
    queryKey: ['strategies'],
    queryFn: () => get('/strategies').then((d) => d.strategies),
  });
  if (mode === 'pro')
    return (
      <Card title="Pick your strategies">
        <p className="max-w-xl text-sm text-ink-400">
          Compare the full statistics, then start the ones you want. You can follow several, each
          with its own size and limits.
        </p>
        <Link
          to="/app/strategies"
          className="inline-flex min-h-11 items-center rounded-md bg-gold-fill px-6 text-sm font-medium text-on-gold"
        >
          Browse strategies
        </Link>
      </Card>
    );
  const chosen =
    list?.find((s) => s.slug === strategy?.slug) ??
    (list &&
      recommendStrategy(list, {
        goal: me.onboarding.goal ?? 'unsure',
        risk: me.onboarding.riskResult ?? 'low',
      })?.strategy);
  if (!chosen) return <p className="text-ink-400">Loading…</p>;
  const preset =
    { low: 'careful', medium: 'balanced', high: 'balanced' }[me.onboarding.riskResult] ??
    'balanced';
  return <StartStrategy strategy={chosen} defaultPreset={preset} />;
}

// ---------------------------------------------------------------- wizard

/** Setup wizard. The steps differ by mode; progress is saved on the server so a reload resumes. */
export default function Onboarding() {
  const mode = useExperienceMode();
  const { data: me } = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [chosen, setChosen] = useState(null);
  const steps = STEPS[mode];
  const saved = me?.onboarding.step;
  const [index, setIndex] = useState(null);
  if (!me) return <p className="text-ink-400">Loading…</p>;

  const i = index ?? Math.max(0, steps.indexOf(saved));
  const step = steps[Math.min(i, steps.length - 1)];
  const go = async (to) => {
    setIndex(to);
    if (to < steps.length) {
      const d = await patch('/me/onboarding', { step: steps[to] }).catch(() => null);
      if (d) qc.setQueryData(['me'], d.user);
    } else navigate('/app');
  };
  const next = () => go(i + 1);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <nav aria-label="Setup progress">
        <ol className="flex gap-1">
          {steps.map((s, n) => (
            <li
              key={s}
              aria-current={n === i ? 'step' : undefined}
              className={`h-1.5 flex-1 rounded-full ${n <= i ? 'bg-gold-500' : 'bg-navy-700'}`}
            >
              <span className="sr-only">{TITLE[s]}</span>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-ink-400">
          Step {i + 1} of {steps.length}: {TITLE[step]}
        </p>
      </nav>

      {step === 'welcome' && <Welcome me={me} mode={mode} next={next} />}
      {step === 'goal' && <Goal me={me} next={next} />}
      {step === 'risk' && <Risk me={me} next={next} />}
      {step === 'recommend' && <Recommend me={me} next={next} choose={setChosen} />}
      {step === 'disclosure' && <DisclosureStep me={me} next={next} />}
      {step === 'link' && <LinkStep next={next} />}
      {step === 'start' && <StartStep me={me} mode={mode} strategy={chosen} />}

      {i > 0 && (
        <button
          type="button"
          onClick={() => go(i - 1)}
          className="text-sm text-ink-400 hover:text-ink-100"
        >
          ← Back
        </button>
      )}
    </div>
  );
}
