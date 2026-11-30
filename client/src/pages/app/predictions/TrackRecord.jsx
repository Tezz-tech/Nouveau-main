import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiUrl, get } from '../../../lib/api.js';
import PnlBadge from '../../../components/ui/PnlBadge.jsx';
import { StatusChip } from '../../../components/app/predictions.jsx';

const Fig = ({ label, value, hint }) => (
  <div className="rounded-lg border border-navy-700 bg-navy-900 p-4">
    <p className="text-xs uppercase tracking-wider text-ink-400">{label}</p>
    <p className="mt-2 font-display text-3xl tabular-nums text-ink-100">{value}</p>
    {hint && <p className="mt-1 text-xs text-ink-400">{hint}</p>}
  </div>
);

const pct = (v) => (v == null ? 'n/a' : `${v}%`);

function Table({ title, rows }) {
  const entries = Object.entries(rows ?? {});
  if (!entries.length) return null;
  return (
    <section className="rounded-xl border border-navy-700 bg-navy-900 p-5">
      <h2 className="font-display text-lg text-ink-100">{title}</h2>
      <table className="mt-3 w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wider text-ink-400">
          <tr>
            <th className="py-1 pr-3">
              <span className="sr-only">Group</span>
            </th>
            <th className="pr-3 text-right">Calls</th>
            <th className="pr-3 text-right">Win rate</th>
            <th className="text-right">Average R</th>
          </tr>
        </thead>
        <tbody>
          {entries.sort().map(([k, v]) => (
            <tr key={k} className="border-t border-navy-700">
              <td className="py-2 pr-3 text-ink-100">{k}</td>
              <td className="pr-3 text-right tabular-nums">{v.total}</td>
              <td className="pr-3 text-right tabular-nums">{pct(v.winRatePct)}</td>
              <td className="text-right tabular-nums">{v.avgR}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The figures and the full list. Losses, expiries and withdrawn calls are all here. */
function RecordView({ record, items, linkBase }) {
  const [range, setRange] = useState('allTime');
  const s = record[range];
  return (
    <div className="space-y-6">
      <div role="group" aria-label="Period" className="flex gap-2">
        {[
          ['allTime', 'All time'],
          ['last90Days', 'Last 90 days'],
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={range === k}
            onClick={() => setRange(k)}
            className={`min-h-9 rounded-full border px-4 text-sm ${range === k ? 'border-gold-500 text-gold-400' : 'border-navy-700 text-ink-400'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Fig
          label="Win rate"
          value={pct(s.winRatePct)}
          hint={`${s.wins} hit a target, ${s.losses} hit the stop`}
        />
        <Fig
          label="Average result"
          value={s.avgR == null ? 'n/a' : `${s.avgR}R`}
          hint="1R is the distance to the stop loss"
        />
        <Fig label="Graded calls" value={s.graded} hint={`${s.published} published in total`} />
        <Fig label="Total result" value={`${s.totalR > 0 ? '+' : ''}${s.totalR}R`} />
        <Fig label="Best winning run" value={s.bestWinStreak} />
        <Fig label="Worst losing run" value={s.worstLossStreak} />
        <Fig label="Expired" value={s.expired} hint="Never reached the entry, or ran out of time" />
        <Fig
          label="Withdrawn"
          value={s.invalidated}
          hint="Taken back by the bot before they triggered"
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Table title="By symbol" rows={s.bySymbol} />
        <Table title="By timeframe" rows={s.byTimeframe} />
        <Table title="By month" rows={s.byMonth} />
      </div>
      <section className="rounded-xl border border-navy-700 bg-navy-900 p-5">
        <h2 className="font-display text-lg text-ink-100">Every settled call</h2>
        {!items.length ? (
          <p className="mt-3 text-sm text-ink-400">Nothing has settled yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-ink-400">
                <tr>
                  <th className="py-2 pr-4">Published</th>
                  <th className="pr-4">Call</th>
                  <th className="pr-4">Result</th>
                  <th className="text-right">R</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id} className="border-t border-navy-700">
                    <td className="py-3 pr-4 text-ink-400">
                      {new Date(p.publishedAt).toLocaleDateString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                        year: '2-digit',
                      })}
                    </td>
                    <td className="pr-4 text-ink-100">
                      {linkBase ? (
                        <Link to={`${linkBase}/${p.id}`} className="underline underline-offset-2">
                          {p.symbol} {p.direction}
                        </Link>
                      ) : (
                        `${p.symbol} ${p.direction}`
                      )}{' '}
                      <span className="text-xs text-ink-400">{p.timeframe}</span>
                    </td>
                    <td className="pr-4">
                      <StatusChip status={p.status} resolved />
                    </td>
                    <td className="text-right">
                      {p.outcome?.resultR != null ? (
                        <PnlBadge value={p.outcome.resultR}>
                          {p.outcome.resultR > 0 ? '+' : ''}
                          {p.outcome.resultR}R
                        </PnlBadge>
                      ) : (
                        ''
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="text-xs text-ink-400">
        Past results do not predict future ones. Not financial advice.{' '}
        <Link to="/track-record/methodology" className="underline">
          How every call is graded
        </Link>
        .
      </p>
    </div>
  );
}

export function ProTrackRecord() {
  const { data: rec } = useQuery({
    queryKey: ['pred', 'track'],
    queryFn: () => get('/predictions/track-record'),
  });
  const { data: hist } = useQuery({
    queryKey: ['pred', 'history'],
    queryFn: () => get('/predictions/history?limit=100'),
  });
  return (
    <div className="space-y-5">
      <Link to="/app/predictions" className="text-sm text-ink-400 hover:text-ink-100">
        ← Predictions
      </Link>
      <h1 className="text-3xl text-ink-100">Track record</h1>
      {rec && hist ? (
        <RecordView record={rec} items={hist.items} linkBase="/app/predictions" />
      ) : (
        <p className="text-ink-400">Loading…</p>
      )}
    </div>
  );
}

/** The public page: no sign-in, resolved calls only, nothing left out. */
export function PublicTrackRecord() {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    fetch(apiUrl('/public/track-record'))
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d) => setState({ data: d }))
      .catch((e) => setState({ error: e }));
  }, []);
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-12 sm:px-8">
      <h1 className="text-4xl text-ink-100">Prediction track record</h1>
      <p className="max-w-2xl text-ink-400">
        Every prediction our AI bots have published and that has since settled, graded by the
        platform and not by the bot. Calls that hit their stop loss, expired or were withdrawn are
        all included.{' '}
        <Link to="/track-record/methodology" className="text-gold-400 underline">
          How we grade
        </Link>
        .
      </p>
      {state.loading && <p className="text-ink-400">Loading…</p>}
      {state.error && <p className="text-ink-400">The track record is not available right now.</p>}
      {state.data && <RecordView record={state.data} items={state.data.recent} />}
    </div>
  );
}

export function Methodology() {
  return (
    <article className="prose-nv mx-auto max-w-3xl space-y-4 px-4 py-12 text-ink-400 sm:px-8">
      <h1 className="text-4xl text-ink-100">How predictions are graded</h1>
      <p>
        A bot publishes a prediction: a direction, an entry zone, a stop loss, up to three take
        profits, a time limit and a short reason.
        <strong className="text-ink-100"> Nothing can be edited after it is published.</strong> The
        only thing a bot can do is withdraw a call before it has triggered, and withdrawn calls stay
        in the record and are counted.
      </p>
      <p>
        <strong className="text-ink-100">The platform does the grading, not the bot.</strong> We
        read one-minute prices from the broker feed of our master accounts and walk each call
        through them:
      </p>
      <ol className="list-decimal space-y-2 pl-6">
        <li>Only prices after the moment of publication count.</li>
        <li>
          The call <em>triggers</em> when the price range of a one-minute candle overlaps the entry
          zone.
        </li>
        <li>
          After it triggers, reaching a take profit moves it to TP1, TP2 or TP3. Reaching the last
          one settles it.
        </li>
        <li>
          Reaching the stop loss settles it as a loss of exactly{' '}
          <strong className="text-ink-100">1R</strong>, even if an earlier take profit was reached.
          We never turn a stop loss into a partial win.
        </li>
        <li>
          <strong className="text-ink-100">
            If one candle reaches both the stop loss and a take profit, we count the stop loss.
          </strong>{' '}
          We cannot know which came first, so we assume the worse. The same applies to the candle
          that triggers the entry.
        </li>
        <li>
          If the time limit passes before it triggers, it is <em>expired</em> with a result of 0. If
          it triggered but reached nothing, it is expired and marked at the last price.
        </li>
      </ol>
      <p>
        <strong className="text-ink-100">What R means.</strong> 1R is the distance from the middle
        of the entry zone to the stop loss. A result of +2R means the price moved twice that
        distance in the call&apos;s favour; −1R means it was stopped out.
      </p>
      <p>
        <strong className="text-ink-100">Confidence</strong> is the model&apos;s own score. It is
        not the probability that a call makes money, and the track record above is the better guide
        to how often calls have worked.
      </p>
      <p>
        If a data fault makes a grade clearly wrong, a super admin can correct it by hand. The
        correction needs a written reason, is recorded in the audit log, and the call is marked as
        corrected wherever it is shown, with the platform&apos;s original grade.
      </p>
      <p className="text-sm">
        Predictions are not financial advice and trading involves risk. Past results do not predict
        future ones.
      </p>
      <Link to="/track-record" className="text-gold-400 underline">
        See the track record
      </Link>
    </article>
  );
}
