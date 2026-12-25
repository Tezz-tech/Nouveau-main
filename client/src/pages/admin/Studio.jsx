import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { judgeBacktest } from '@nouveau/shared/backtest';
import { del, get, post, put } from '../../lib/api.js';
import { useAuth } from '../../store/auth.js';
import Button from '../../components/ui/Button.jsx';
import { PageHeader, Panel, Tag, TypedConfirm, field, when } from '../../components/admin/ui.jsx';

/**
 * Strategy Studio. An admin writes the rules a bot trades (a rule builder over a fixed list of
 * indicators, never free-form code), tests them on past prices, approves them, and gives them to a
 * bot. The AI helps draft and critique; it never approves anything and never trades.
 */

const ENUMS = {
  dir: {
    ema_trend: ['bull', 'bear'],
    macd_hist: ['positive', 'negative'],
    default: ['up', 'down'],
  },
  side: { default: ['above', 'below'] },
  op: { default: ['<', '>'] },
};
const NEW_COND = {
  ema_trend: { fast: 20, slow: 50, dir: 'bull' },
  price_vs_ema: { period: 50, side: 'above' },
  ema_cross: { fast: 20, slow: 50, dir: 'up' },
  rsi: { period: 14, op: '<', value: 30 },
  rsi_turn: { period: 14, level: 30, dir: 'up' },
  breakout: { lookback: 20, dir: 'up' },
  pullback: { period: 20, atrTolerance: 0.3, side: 'above' },
  adx_min: { period: 14, min: 20 },
  atr_min: { period: 14, minPips: 5 },
  macd_hist: { dir: 'positive' },
  candle: { dir: 'up' },
};
const PARAM_LABEL = {
  fast: 'Fast',
  slow: 'Slow',
  dir: 'Direction',
  period: 'Period',
  side: 'Side',
  op: 'Is',
  value: 'Value',
  level: 'Level',
  lookback: 'Bars back',
  atrTolerance: 'Tolerance (ATR)',
  min: 'Minimum',
  minPips: 'Minimum (pips)',
};

const num = (v) => (v === '' ? '' : Number(v));

function Num({ label, value, onChange, step = 1, min, max }) {
  return (
    <label className="block text-xs text-ink-400">
      {label}
      <input
        type="number"
        className={field}
        value={value ?? ''}
        step={step}
        min={min}
        max={max}
        onChange={(e) => onChange(num(e.target.value))}
      />
    </label>
  );
}
function Pick({ label, value, options, onChange }) {
  return (
    <label className="block text-xs text-ink-400">
      {label}
      <select className={field} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value ?? o} value={o.value ?? o}>
            {o.label ?? o}
          </option>
        ))}
      </select>
    </label>
  );
}

function Conditions({ title, rules, onChange, types }) {
  const list = rules?.conditions ?? [];
  const set = (conditions) => onChange({ conditions });
  return (
    <fieldset className="rounded-lg border border-navy-700 p-3">
      <legend className="px-1 text-sm text-ink-100">{title}</legend>
      <p className="mb-2 text-xs text-ink-400">
        All of these must be true on the bar that just closed.
      </p>
      <ul className="space-y-3">
        {list.map((c, i) => (
          <li key={i} className="rounded-md bg-navy-800 p-3">
            <div className="flex flex-wrap items-end gap-3">
              <Pick
                label="Rule"
                value={c.type}
                options={Object.entries(types).map(([value, t]) => ({ value, label: t.label }))}
                onChange={(type) =>
                  set(list.map((x, k) => (k === i ? { type, ...NEW_COND[type] } : x)))
                }
              />
              {Object.keys(c)
                .filter((k) => k !== 'type')
                .map((k) => {
                  const en = ENUMS[k]?.[c.type] ?? ENUMS[k]?.default;
                  return en ? (
                    <Pick
                      key={k}
                      label={PARAM_LABEL[k] ?? k}
                      value={c[k]}
                      options={en}
                      onChange={(v) => set(list.map((x, j) => (j === i ? { ...x, [k]: v } : x)))}
                    />
                  ) : (
                    <Num
                      key={k}
                      label={PARAM_LABEL[k] ?? k}
                      value={c[k]}
                      step={k === 'atrTolerance' ? 0.1 : 1}
                      onChange={(v) => set(list.map((x, j) => (j === i ? { ...x, [k]: v } : x)))}
                    />
                  );
                })}
              <Button size="sm" variant="ghost" onClick={() => set(list.filter((_, k) => k !== i))}>
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <Button
        className="mt-3"
        size="sm"
        variant="secondary"
        disabled={list.length >= 8}
        onClick={() => set([...list, { type: 'candle', ...NEW_COND.candle }])}
      >
        Add a rule
      </Button>
    </fieldset>
  );
}

function Curve({ points }) {
  if (!points?.length) return null;
  const w = 600;
  const h = 120;
  const vs = points.map((p) => p.v);
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const x = (i) => (points.length === 1 ? w / 2 : (i / (points.length - 1)) * w);
  const y = (v) => h - 6 - ((v - lo) / (hi - lo || 1)) * (h - 12);
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={`Account balance across ${points.length} tested trades, from ${lo} to ${hi}`}
      className="h-32 w-full rounded-md bg-navy-800"
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="text-gold-400"
        points={points.map((p, i) => `${x(i)},${y(p.v)}`).join(' ')}
      />
    </svg>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-md bg-navy-800 p-3">
      <dt className="text-xs text-ink-400">{label}</dt>
      <dd className="text-lg tabular-nums text-ink-100">{value ?? '–'}</dd>
    </div>
  );
}

function Verdict({ result }) {
  const { passed, checks } = judgeBacktest(result);
  const real = result.source !== 'mock';
  return (
    <div
      role="status"
      className={`rounded-lg border p-4 ${passed ? 'border-profit/50' : 'border-loss/50'}`}
    >
      <p className={`font-display text-xl ${passed ? 'text-profit' : 'text-loss'}`}>
        {passed ? 'Passed: good enough to use' : 'Failed: not good enough'}
      </p>
      <ul className="mt-2 space-y-1 text-sm">
        {checks.map((c) => (
          <li key={c.label} className={c.ok ? 'text-ink-100' : 'text-loss'}>
            {c.ok ? '✓' : '✗'} {c.label} <span className="text-ink-400">({c.value})</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-ink-400">
        {!real
          ? 'Simulated prices: this verdict is only a demonstration and does not block approval.'
          : passed
            ? 'A super admin can now approve it. Passing does not promise future profit.'
            : 'It cannot be approved or given to a bot. Change the rules and save to test again.'}
      </p>
    </div>
  );
}

export function BacktestView({ result }) {
  if (!result) return null;
  const o = result.outOfSample;
  return (
    <div className="space-y-4">
      <Verdict result={result} />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Trades" value={result.trades} />
        <Stat label="Win rate" value={result.winRatePct != null ? `${result.winRatePct}%` : null} />
        <Stat label="Average per trade (R)" value={result.avgR} />
        <Stat label="Profit factor" value={result.profitFactor} />
        <Stat label="Worst drawdown" value={`${result.maxDrawdownPct}%`} />
        <Stat label="Longest losing run" value={result.longestLosingRun} />
        <Stat label="Later 30%: avg R" value={o?.avgR} />
        <Stat label="Later 30%: trades" value={o?.trades} />
      </dl>
      <Curve points={result.curve} />
      <p className="text-xs text-ink-400">
        {result.bars} bars of {result.symbol} {result.timeframe}, price source: {result.source}.
        Costs of {result.costPips} pips per trade are included. Past results do not predict future
        ones.
      </p>
      <ul className="space-y-1 text-sm text-gold-400">
        {result.warnings.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

export function Editor({ meta, initial, onSaved }) {
  const qc = useQueryClient();
  const role = useAuth((s) => s.user?.role);
  const [def, setDef] = useState(initial.def);
  const [saved, setSaved] = useState(initial);
  const [problems, setProblems] = useState([]);
  const [result, setResult] = useState(initial.backtest?.summary ?? null);
  const [critique, setCritique] = useState(null);
  const [err, setErr] = useState(initial.notice ?? '');
  const [testing, setTesting] = useState(false);
  const failed = result && result.source !== 'mock' && !judgeBacktest(result).passed;
  const dirty = JSON.stringify(def) !== JSON.stringify(saved.def);

  useEffect(() => {
    const t = setTimeout(() => {
      post('/admin/studio/validate', { def })
        .then((r) => setProblems(r.problems))
        .catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [def]);

  const set = (patch) => setDef((d) => ({ ...d, ...patch }));
  const run = (fn) => async () => {
    setErr('');
    try {
      await fn();
      qc.invalidateQueries({ queryKey: ['admin', 'studio'] });
    } catch (e) {
      setErr(e.details?.issues?.join(' ') || e.message);
    }
  };
  const save = run(async () => {
    const r = saved.id
      ? await put(`/admin/studio/defs/${saved.id}`, { def })
      : await post('/admin/studio/defs', { def });
    setSaved(r.def);
    setResult(null);
    // Saved rules are tested straight away. A test that cannot run leaves them saved as a draft.
    setTesting(true);
    let next = r.def;
    try {
      const t = await post(`/admin/studio/defs/${r.def.id}/backtest`, {});
      next = t.def;
      setSaved(t.def);
      setResult(t.result);
    } catch (e) {
      next = { ...r.def, notice: `Saved, but not tested. ${e.message}` };
      setErr(next.notice);
    }
    setTesting(false);
    onSaved?.(next);
  });
  const backtest = run(async () => {
    const r = await post(`/admin/studio/defs/${saved.id}/backtest`, {});
    setSaved(r.def);
    setResult(r.result);
  });
  const approve = run(async () =>
    setSaved((await post(`/admin/studio/defs/${saved.id}/approve`)).def),
  );
  const ask = run(async () =>
    setCritique(await post(`/admin/studio/defs/${saved.id}/ai/critique`)),
  );

  const status = saved.id ? saved.status : 'unsaved';
  return (
    <div className="space-y-5">
      <Panel>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-xl text-ink-100">{def.name}</h2>
          <Tag tone={status === 'approved' ? 'good' : 'warn'}>{status}</Tag>
          {saved.id && <Tag>revision {saved.revision}</Tag>}
          {dirty && <Tag tone="warn">unsaved changes</Tag>}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs text-ink-400 sm:col-span-2">
            Name
            <input
              className={field}
              value={def.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </label>
          <Pick
            label="Symbol"
            value={def.symbol}
            options={meta.symbols}
            onChange={(symbol) => set({ symbol })}
          />
          <Pick
            label="Chart"
            value={def.timeframe}
            options={meta.timeframes}
            onChange={(timeframe) => set({ timeframe })}
          />
          <Pick
            label="Trades"
            value={def.directions}
            options={[
              { value: 'both', label: 'Buys and sells' },
              { value: 'long', label: 'Buys only' },
              { value: 'short', label: 'Sells only' },
            ]}
            onChange={(directions) => set({ directions })}
          />
        </div>
        <label className="mt-3 block text-xs text-ink-400">
          Notes (what this strategy is for)
          <textarea
            className={`${field} py-2`}
            rows={2}
            value={def.description ?? ''}
            onChange={(e) => set({ description: e.target.value })}
          />
        </label>
      </Panel>

      <Panel title="Rules">
        <div className="grid gap-4 lg:grid-cols-2">
          {def.directions !== 'short' && (
            <Conditions
              title="Buy when"
              rules={def.long}
              types={meta.conditions}
              onChange={(long) => set({ long })}
            />
          )}
          {def.directions !== 'long' && (
            <Conditions
              title="Sell when"
              rules={def.short}
              types={meta.conditions}
              onChange={(short) => set({ short })}
            />
          )}
        </div>
      </Panel>

      <Panel title="Stop, targets and risk">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Pick
            label="Stop loss by"
            value={def.stop.type}
            options={[
              { value: 'atr', label: 'Average bar range (ATR)' },
              { value: 'pips', label: 'Fixed pips' },
              { value: 'swing', label: 'Recent swing high/low' },
            ]}
            onChange={(type) =>
              set({
                stop:
                  type === 'atr'
                    ? { type, period: 14, mult: 1.5 }
                    : type === 'pips'
                      ? { type, pips: 150 }
                      : { type, lookback: 10, bufferAtr: 0.2 },
              })
            }
          />
          {def.stop.type === 'atr' && (
            <>
              <Num
                label="ATR period"
                value={def.stop.period}
                onChange={(period) => set({ stop: { ...def.stop, period } })}
              />
              <Num
                label="Times ATR"
                step={0.1}
                value={def.stop.mult}
                onChange={(mult) => set({ stop: { ...def.stop, mult } })}
              />
            </>
          )}
          {def.stop.type === 'pips' && (
            <Num
              label="Pips"
              value={def.stop.pips}
              onChange={(pips) => set({ stop: { ...def.stop, pips } })}
            />
          )}
          {def.stop.type === 'swing' && (
            <>
              <Num
                label="Bars back"
                value={def.stop.lookback}
                onChange={(lookback) => set({ stop: { ...def.stop, lookback } })}
              />
              <Num
                label="Buffer (ATR)"
                step={0.1}
                value={def.stop.bufferAtr}
                onChange={(bufferAtr) => set({ stop: { ...def.stop, bufferAtr } })}
              />
            </>
          )}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {def.targets.map((t, i) => (
            <Num
              key={i}
              label={`Target ${i + 1} (R)`}
              step={0.5}
              value={t.r}
              onChange={(r) => set({ targets: def.targets.map((x, k) => (k === i ? { r } : x)) })}
            />
          ))}
          <Num
            label="Risk per trade %"
            step={0.05}
            max={meta.maxRiskPct}
            value={def.risk.riskPct}
            onChange={(riskPct) => set({ risk: { ...def.risk, riskPct } })}
          />
          <Num
            label="Max open trades"
            value={def.risk.maxOpen}
            onChange={(maxOpen) => set({ risk: { ...def.risk, maxOpen } })}
          />
          <Num
            label="Daily loss stop %"
            step={0.5}
            value={def.risk.dailyLossPct}
            onChange={(dailyLossPct) => set({ risk: { ...def.risk, dailyLossPct } })}
          />
          <Num
            label="Signal valid (bars)"
            value={def.validBars}
            onChange={(validBars) => set({ validBars })}
          />
          <Num
            label="News blackout (min)"
            value={def.filters?.newsBlackoutMinutes}
            onChange={(newsBlackoutMinutes) => set({ filters: { newsBlackoutMinutes } })}
          />
        </div>
        <p className="mt-2 text-xs text-ink-400">
          Platform limit: no strategy may risk more than {meta.maxRiskPct}% per trade. Times are
          UTC.
        </p>
        <div className="mt-3">
          <p className="text-xs text-ink-400">
            Trading hours (UTC). Leave empty to trade at any time.
          </p>
          {def.sessions.map((s, i) => (
            <div key={i} className="mt-2 flex items-end gap-2">
              <label className="text-xs text-ink-400">
                From
                <input
                  type="time"
                  className={field}
                  value={s.from}
                  onChange={(e) =>
                    set({
                      sessions: def.sessions.map((x, k) =>
                        k === i ? { ...x, from: e.target.value } : x,
                      ),
                    })
                  }
                />
              </label>
              <label className="text-xs text-ink-400">
                To
                <input
                  type="time"
                  className={field}
                  value={s.to}
                  onChange={(e) =>
                    set({
                      sessions: def.sessions.map((x, k) =>
                        k === i ? { ...x, to: e.target.value } : x,
                      ),
                    })
                  }
                />
              </label>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => set({ sessions: def.sessions.filter((_, k) => k !== i) })}
              >
                Remove
              </Button>
            </div>
          ))}
          <Button
            className="mt-2"
            size="sm"
            variant="secondary"
            disabled={def.sessions.length >= 3}
            onClick={() => set({ sessions: [...def.sessions, { from: '07:00', to: '17:00' }] })}
          >
            Add trading hours
          </Button>
        </div>
      </Panel>

      <Panel title="AI review">
        <p className="mb-3 text-sm text-ink-400">
          When a rule fires, the AI reads the situation and can take the trade, shrink it or skip
          it. It can never open a trade the rules did not fire, and never makes it bigger.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Pick
            label="AI review"
            value={def.ai.enabled ? 'on' : 'off'}
            options={['on', 'off']}
            onChange={(v) => set({ ai: { ...def.ai, enabled: v === 'on' } })}
          />
          <Pick
            label="When it disagrees"
            value={def.ai.mode}
            options={[
              { value: 'veto', label: 'It can skip or shrink the trade' },
              { value: 'advise', label: 'Only record its opinion' },
            ]}
            onChange={(mode) => set({ ai: { ...def.ai, mode } })}
          />
          <Num
            label="Skip below confidence"
            value={def.ai.minConfidence}
            min={0}
            max={100}
            onChange={(minConfidence) => set({ ai: { ...def.ai, minConfidence } })}
          />
        </div>
      </Panel>

      {problems.length > 0 && (
        <Panel title="Fix these first">
          <ul className="list-disc space-y-1 pl-5 text-sm text-loss">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Panel>
      )}
      {saved.id && !dirty && saved.summary && (
        <Panel title="What these rules say, in words">
          <ul className="space-y-1 text-sm text-ink-100">
            {saved.summary.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-400">
            Read this. If it is not what you meant, change the rules.
          </p>
        </Panel>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          onClick={save}
          loading={testing}
          disabled={problems.length > 0 || (!dirty && saved.id)}
        >
          {saved.id ? 'Save and test' : 'Save and test as draft'}
        </Button>
        <Button variant="secondary" onClick={backtest} disabled={!saved.id || dirty}>
          Test on past prices
        </Button>
        <Button
          variant="secondary"
          onClick={approve}
          disabled={
            role !== 'super_admin' ||
            !saved.id ||
            dirty ||
            !saved.backtestCurrent ||
            failed ||
            saved.status === 'approved'
          }
        >
          Approve for bots
        </Button>
        <Button variant="ghost" onClick={ask} disabled={!result}>
          Ask the AI to critique the test
        </Button>
      </div>
      {role !== 'super_admin' && (
        <p className="text-xs text-ink-400">Only a super admin can approve rules.</p>
      )}
      {saved.id && !saved.backtestCurrent && !dirty && (
        <p className="text-xs text-ink-400">
          Run the test on past prices before approving: approval needs a test of these exact rules.
        </p>
      )}
      {err && (
        <p role="alert" className="text-sm text-loss">
          {err}
        </p>
      )}
      {result && (
        <Panel title="Test on past prices">
          <BacktestView result={result} />
        </Panel>
      )}
      {critique && (
        <Panel title="The AI's comments (advice only)">
          <p className="text-sm text-ink-100">{critique.summary}</p>
          {critique.concerns.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-loss">
              {critique.concerns.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
          {critique.ideas.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-100">
              {critique.ideas.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}

function AiDraft({ meta, onDraft }) {
  const [text, setText] = useState('');
  const [state, setState] = useState({ busy: false, error: '', notes: '' });
  async function go() {
    setState({ busy: true, error: '', notes: '' });
    try {
      const r = await post('/admin/studio/ai/draft', { description: text });
      setState({ busy: false, error: '', notes: r.notes });
      onDraft(r.def ?? meta.template, r.problems);
    } catch (e) {
      setState({ busy: false, error: e.message, notes: '' });
    }
  }
  return (
    <Panel title="Describe it, let the AI draft the rules">
      <label className="block text-xs text-ink-400">
        In plain words (at least 20 characters)
        <textarea
          className={`${field} py-2`}
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <Button
        className="mt-2"
        size="sm"
        loading={state.busy}
        disabled={text.trim().length < 20}
        onClick={go}
      >
        Draft rules
      </Button>
      <p className="mt-2 text-xs text-ink-400">
        The draft opens in the editor below as an unsaved draft. Check every rule: the AI can
        misread you.
      </p>
      {state.notes && <p className="mt-2 text-sm text-gold-400">{state.notes}</p>}
      {state.error && (
        <p role="alert" className="mt-2 text-sm text-loss">
          {state.error}
        </p>
      )}
    </Panel>
  );
}

function Bots({ defs }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['admin', 'bots'], queryFn: () => get('/admin/bots') });
  const role = useAuth((s) => s.user?.role);
  const [asking, setAsking] = useState(null);
  const [err, setErr] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] });
  const approved = defs.filter((d) => d.status === 'approved');
  const assign = async (bot, id) => {
    setErr('');
    try {
      await post(`/admin/bots/${bot.id}/rules`, { strategyDefId: id || null });
      refresh();
    } catch (e) {
      setErr(e.message);
    }
  };
  return (
    <Panel title="Which bot runs which rules">
      {role !== 'super_admin' && (
        <p className="mb-2 text-xs text-ink-400">
          Only a super admin can assign rules or change a bot&apos;s mode.
        </p>
      )}
      {!data?.bots.length && (
        <p className="text-sm text-ink-400">No bots yet. Create one on the Bots page.</p>
      )}
      <ul className="space-y-4">
        {data?.bots.map((b) => (
          <li key={b.id} className="rounded-lg border border-navy-700 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-ink-100">{b.name}</strong>
              <Tag tone={b.mode === 'live' ? 'bad' : b.mode === 'demo' ? 'warn' : 'good'}>
                {b.mode ?? 'paper'}
              </Tag>
              <span className="text-xs text-ink-400">
                {b.mode === 'paper' || !b.mode
                  ? 'Publishes predictions only. Places no orders.'
                  : 'Places orders on the master account.'}
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="text-xs text-ink-400">
                Rules
                <select
                  className={field}
                  disabled={role !== 'super_admin' || (b.mode && b.mode !== 'paper')}
                  value={b.strategyDef ?? ''}
                  onChange={(e) => assign(b, e.target.value)}
                >
                  <option value="">None (the bot will not trade)</option>
                  {approved.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} (rev {d.revision})
                    </option>
                  ))}
                </select>
              </label>
              {role === 'super_admin' &&
                ['paper', 'demo', 'live']
                  .filter((m) => m !== (b.mode ?? 'paper'))
                  .map((m) => (
                    <Button
                      key={m}
                      size="sm"
                      variant={m === 'live' ? 'danger' : 'secondary'}
                      onClick={() => setAsking({ bot: b, mode: m })}
                    >
                      Switch to {m}
                    </Button>
                  ))}
            </div>
            {asking?.bot.id === b.id && (
              <div className="mt-3">
                <TypedConfirm
                  prompt={
                    asking.mode === 'paper'
                      ? `Switch ${b.name} back to paper. It stops placing orders.`
                      : `Switch ${b.name} to ${asking.mode}. It will place real orders on the master account${asking.mode === 'demo' ? ' (a demo account only)' : ''}.`
                  }
                  expected={b.name}
                  action={({ confirm }) =>
                    post(`/admin/bots/${b.id}/mode`, { mode: asking.mode, confirm })
                  }
                  onDone={() => {
                    setAsking(null);
                    refresh();
                  }}
                  onCancel={() => setAsking(null)}
                  danger={asking.mode !== 'paper'}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      {err && (
        <p role="alert" className="mt-2 text-sm text-loss">
          {err}
        </p>
      )}
    </Panel>
  );
}

const ACTION = {
  published: ['Published', 'good'],
  ordered: ['Order placed', 'good'],
  order_failed: ['Order failed', 'bad'],
  skipped_ai: ['AI skipped', 'warn'],
  skipped_news: ['News blackout', 'warn'],
  skipped_risk: ['Risk limit', 'warn'],
  skipped_halt: ['Halted', 'warn'],
};

function Signals() {
  const { data } = useQuery({
    queryKey: ['admin', 'studio', 'signals'],
    queryFn: () => get('/admin/studio/signals'),
    refetchInterval: 30_000,
  });
  const list = data?.signals ?? [];
  return (
    <Panel title="What the bots saw and decided">
      {!list.length ? (
        <p className="text-sm text-ink-400">
          No signals yet. A signal appears here when a bot&apos;s rules fire.
        </p>
      ) : (
        <ul className="divide-y divide-navy-700 text-sm">
          {list.map((s) => {
            const [label, tone] = ACTION[s.action] ?? [s.action ?? 'pending', 'plain'];
            return (
              <li key={s._id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-ink-400">{when(s.at)}</span>
                  <strong className="text-ink-100">
                    {s.symbol} {s.direction}
                  </strong>
                  <Tag tone={tone}>{label}</Tag>
                  <Tag>{s.mode}</Tag>
                  {s.verdict?.source === 'rules_only' && <Tag tone="warn">rules only</Tag>}
                </div>
                {(s.verdict?.reason || s.note) && (
                  <p className="mt-1 text-xs text-ink-400">
                    {s.verdict?.confidence != null && s.verdict.source === 'ai'
                      ? `AI confidence ${s.verdict.confidence}. `
                      : ''}
                    {s.verdict?.reason ?? s.note}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function AiUsage() {
  const { data } = useQuery({
    queryKey: ['admin', 'studio', 'usage'],
    queryFn: () => get('/admin/studio/ai/usage'),
  });
  if (!data) return null;
  const pct = data.capUsd ? Math.min(100, (data.usd / data.capUsd) * 100) : 100;
  return (
    <Panel title="AI spend this month">
      <p className="text-sm text-ink-100">
        ${data.usd.toFixed(2)} of ${data.capUsd} · {data.calls} calls · {data.failed} failed · mode{' '}
        {data.mode} ({data.name})
      </p>
      <div
        role="progressbar"
        aria-label="AI budget used"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-2 h-2 rounded bg-navy-800"
      >
        <div className="h-2 rounded bg-gold-500" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-xs text-ink-400">
        This is an estimate from token counts and the prices set in Settings. When the budget is
        used up, bots keep trading on their rules alone.{' '}
        {data.mode === 'mock' &&
          'The AI is in mock mode: its answers are placeholders, not analysis.'}
      </p>
    </Panel>
  );
}

function Events() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['admin', 'studio', 'events'],
    queryFn: () => get('/admin/studio/events'),
  });
  const [f, setF] = useState({ title: '', at: '', affects: '' });
  const [err, setErr] = useState('');
  const add = useMutation({
    mutationFn: () =>
      post('/admin/studio/events', {
        title: f.title,
        at: new Date(f.at).toISOString(),
        affects: f.affects
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
        impact: 'high',
      }),
    onSuccess: () => {
      setF({ title: '', at: '', affects: '' });
      setErr('');
      qc.invalidateQueries({ queryKey: ['admin', 'studio', 'events'] });
    },
    onError: (e) => setErr(e.message),
  });
  return (
    <Panel title="High-impact news the bots stand aside for">
      <p className="mb-3 text-xs text-ink-400">
        Add scheduled events (rate decisions, jobs data). Bots whose strategy has a news blackout
        open no new trades near them. The platform does not fetch a calendar by itself: you enter
        these.
      </p>
      <ul className="mb-3 space-y-1 text-sm">
        {(data?.events ?? []).map((e) => (
          <li key={e._id} className="flex flex-wrap items-center gap-2">
            <span className="text-ink-400">{when(e.at)}</span>
            <span className="text-ink-100">{e.title}</span>
            <Tag>{e.affects.length ? e.affects.join(', ') : 'everything'}</Tag>
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                await del(`/admin/studio/events/${e._id}`);
                qc.invalidateQueries({ queryKey: ['admin', 'studio', 'events'] });
              }}
            >
              Remove
            </Button>
          </li>
        ))}
        {!data?.events?.length && <li className="text-ink-400">None coming up.</li>}
      </ul>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-ink-400">
          What
          <input
            className={field}
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
          />
        </label>
        <label className="text-xs text-ink-400">
          When (your local time)
          <input
            type="datetime-local"
            className={field}
            value={f.at}
            onChange={(e) => setF({ ...f, at: e.target.value })}
          />
        </label>
        <label className="text-xs text-ink-400">
          Affects (e.g. USD, XAUUSD)
          <input
            className={field}
            value={f.affects}
            onChange={(e) => setF({ ...f, affects: e.target.value })}
          />
        </label>
        <Button
          size="sm"
          loading={add.isPending}
          disabled={f.title.length < 3 || !f.at}
          onClick={() => add.mutate()}
        >
          Add event
        </Button>
      </div>
      {err && (
        <p role="alert" className="mt-2 text-sm text-loss">
          {err}
        </p>
      )}
    </Panel>
  );
}

export default function Studio() {
  const { data: meta } = useQuery({
    queryKey: ['admin', 'studio', 'meta'],
    queryFn: () => get('/admin/studio/meta'),
  });
  const { data: list } = useQuery({
    queryKey: ['admin', 'studio', 'defs'],
    queryFn: () => get('/admin/studio/defs'),
  });
  const [open, setOpen] = useState(null); // { key, initial }
  const defs = list?.defs ?? [];
  if (!meta) return <p className="text-ink-400">Loading…</p>;
  const blank = () => ({ key: `new-${Date.now()}`, initial: { def: meta.template } });
  return (
    <div className="space-y-5">
      <PageHeader
        title="Strategy Studio"
        hint="Write the rules a bot trades, test them on past prices, approve them, and give them to a bot. Every bot starts in paper mode: it publishes predictions and places no orders until you switch it on."
      >
        <Button onClick={() => setOpen(blank())}>New strategy</Button>
      </PageHeader>

      <Panel title="Your strategies">
        {!defs.length ? (
          <p className="text-sm text-ink-400">
            None yet. Start from the template or describe one to the AI.
          </p>
        ) : (
          <ul className="divide-y divide-navy-700">
            {defs.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span className="text-ink-100">{d.name}</span>{' '}
                  <span className="text-xs text-ink-400">
                    {d.symbol} {d.timeframe} · rev {d.revision}
                  </span>{' '}
                  <Tag tone={d.status === 'approved' ? 'good' : 'warn'}>{d.status}</Tag>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setOpen({ key: `${d.id}-${d.revision}`, initial: d })}
                >
                  Open
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <AiDraft
        meta={meta}
        onDraft={(def) => setOpen({ key: `draft-${Date.now()}`, initial: { def } })}
      />

      {open && (
        <Editor
          key={open.key}
          meta={meta}
          initial={open.initial}
          onSaved={(d) => setOpen({ key: `${d.id}-${d.revision}`, initial: d })}
        />
      )}

      <Bots defs={defs} />
      <Signals />
      <Events />
      <AiUsage />
    </div>
  );
}
