import { describe, it, expect } from 'vitest';
import {
  computeFee,
  summariseTrades,
  tradeNet,
  pctToBps,
  boundaryAtOrBefore,
  boundaryAfter,
  dueBoundaries,
  periodStartFor,
  periodLabel,
  feeCharge,
  explainStatement,
} from './fees.js';

const d = (s) => new Date(`${s}Z`);

/** Run a series of period results through the fee rule, carrying the ledger forward. */
function run(periodNets, feePct = 25) {
  let cumulativeBefore = 0;
  let hwmBefore = 0;
  return periodNets.map((periodNet) => {
    const r = computeFee({ cumulativeBefore, hwmBefore, periodNet, feePct });
    cumulativeBefore = r.cumulativeAfter;
    hwmBefore = r.hwmAfter;
    return r;
  });
}

describe('computeFee', () => {
  it('charges a percentage of a profitable month and raises the mark', () => {
    const [m] = run([100_000]); // $1,000.00 profit
    expect(m.feeBase).toBe(100_000);
    expect(m.fee).toBe(25_000);
    expect(m.hwmAfter).toBe(100_000);
  });

  it('charges nothing for a losing month and leaves the mark alone', () => {
    const [m1, m2] = run([100_000, -40_000]);
    expect(m2.fee).toBe(0);
    expect(m2.cumulativeAfter).toBe(60_000);
    expect(m2.hwmAfter).toBe(m1.hwmAfter);
  });

  it('charges nothing while recovering below the mark', () => {
    // up 1000 (fee), down 400, up 300: cumulative 900, still below the 1000 mark
    const [, , m3] = run([100_000, -40_000, 30_000]);
    expect(m3.cumulativeAfter).toBe(90_000);
    expect(m3.feeBase).toBe(0);
    expect(m3.fee).toBe(0);
    expect(m3.hwmAfter).toBe(100_000);
  });

  it('charges only on the part above the mark once recovery passes it', () => {
    // ... then up 500: cumulative 1400, which is 400 above the 1000 mark
    const [, , , m4] = run([100_000, -40_000, 30_000, 50_000]);
    expect(m4.cumulativeAfter).toBe(140_000);
    expect(m4.feeBase).toBe(40_000);
    expect(m4.fee).toBe(10_000);
    expect(m4.hwmAfter).toBe(140_000);
  });

  it('never charges twice for the same profit (total fee equals fee on the final peak)', () => {
    const results = run([50_000, -30_000, 80_000, -10_000, 20_000]);
    const total = results.reduce((a, r) => a + r.fee, 0);
    const peak = Math.max(...results.map((r) => r.hwmAfter));
    expect(total).toBe(Math.round(peak * 0.25));
  });

  it('bills each subscription separately, so two strategies on one account are fair', () => {
    // Same account, two subscriptions with their own ledgers: a winner and a loser.
    const winner = run([200_000], 30)[0];
    const loser = run([-150_000], 25)[0];
    expect(winner.fee).toBe(60_000);
    expect(loser.fee).toBe(0);
    // The loser's loss is not netted against the winner's fee.
    expect(winner.fee + loser.fee).toBe(60_000);
  });

  it('handles a mid-month start: the first period is just whatever closed since the start', () => {
    const [first] = run([12_345]);
    expect(first.cumulativeBefore).toBe(0);
    expect(first.fee).toBe(3_086); // 25% of 12,345 = 3,086.25
  });

  it('a final statement charges what is owed up to cancellation and nothing more', () => {
    const [m1, final] = run([100_000, 25_000]);
    expect(m1.fee).toBe(25_000);
    expect(final.feeBase).toBe(25_000);
    expect(final.fee).toBe(6_250);
    // Running it again from the final ledger with no new trades owes nothing.
    const again = computeFee({
      cumulativeBefore: final.cumulativeAfter,
      hwmBefore: final.hwmAfter,
      periodNet: 0,
      feePct: 25,
    });
    expect(again.fee).toBe(0);
  });

  it('rounds half up in whole minor units, with exact percentages', () => {
    expect(computeFee({ cumulativeBefore: 0, hwmBefore: 0, periodNet: 10, feePct: 25 }).fee).toBe(
      3,
    ); // 2.5
    expect(computeFee({ cumulativeBefore: 0, hwmBefore: 0, periodNet: 6, feePct: 25 }).fee).toBe(2); // 1.5
    expect(computeFee({ cumulativeBefore: 0, hwmBefore: 0, periodNet: 1, feePct: 25 }).fee).toBe(0); // 0.25
    expect(
      computeFee({ cumulativeBefore: 0, hwmBefore: 0, periodNet: 10_000, feePct: 27.5 }).fee,
    ).toBe(2_750);
  });

  it('a fee that rounds to nothing does not raise the mark', () => {
    const r = computeFee({ cumulativeBefore: 0, hwmBefore: 0, periodNet: 1, feePct: 25 });
    expect(r.fee).toBe(0);
    expect(r.hwmAfter).toBe(0); // the cent carries forward and is counted next time
  });

  it('refuses non-integers and bad percentages', () => {
    expect(() =>
      computeFee({ cumulativeBefore: 0, hwmBefore: 0, periodNet: 1.5, feePct: 25 }),
    ).toThrow(TypeError);
    expect(() => pctToBps(101)).toThrow(RangeError);
    expect(() => pctToBps(-1)).toThrow(RangeError);
  });

  it('a zero percentage never charges but still tracks the ledger', () => {
    const r = computeFee({ cumulativeBefore: 0, hwmBefore: 0, periodNet: 50_000, feePct: 0 });
    expect(r.fee).toBe(0);
    expect(r.cumulativeAfter).toBe(50_000);
  });
});

describe('trades', () => {
  it('net is profit + swap + commission', () => {
    expect(tradeNet({ profit: 1000, swap: -50, commission: -70 })).toBe(880);
  });
  it('summarises closed trades', () => {
    const s = summariseTrades([
      { profit: 1000, swap: 0, commission: -100 },
      { profit: -500, swap: -20, commission: -100 },
      { profit: 100, swap: 0, commission: -200 }, // a loss after costs
    ]);
    expect(s).toEqual({ count: 3, wins: 1, profit: 600, swap: -20, commission: -400, net: 180 });
  });
});

describe('periods', () => {
  it('finds calendar boundaries in UTC', () => {
    expect(boundaryAfter(d('2026-03-15T10:00:00'))).toEqual(d('2026-04-01T00:00:00'));
    expect(boundaryAfter(d('2026-12-31T23:59:59'))).toEqual(d('2027-01-01T00:00:00'));
    expect(boundaryAtOrBefore(d('2026-03-15T10:00:00'))).toEqual(d('2026-03-01T00:00:00'));
    // exactly on a boundary: the period that starts there
    expect(boundaryAfter(d('2026-04-01T00:00:00'))).toEqual(d('2026-05-01T00:00:00'));
  });
  it('supports longer periods aligned to the calendar year', () => {
    expect(boundaryAfter(d('2026-05-10T00:00:00'), 3)).toEqual(d('2026-07-01T00:00:00'));
    expect(boundaryAtOrBefore(d('2026-05-10T00:00:00'), 3)).toEqual(d('2026-04-01T00:00:00'));
    expect(() => boundaryAfter(new Date(), 5)).toThrow(RangeError);
  });
  it('lists every period that has ended, for catching up after downtime', () => {
    const out = dueBoundaries(d('2026-01-20T00:00:00'), d('2026-04-02T00:00:00'));
    expect(out).toEqual([
      d('2026-02-01T00:00:00'),
      d('2026-03-01T00:00:00'),
      d('2026-04-01T00:00:00'),
    ]);
  });
  it('a mid-month start gets a short first period', () => {
    const start = d('2026-03-20T09:00:00');
    expect(periodStartFor(boundaryAfter(start), start)).toEqual(start);
    expect(periodStartFor(d('2026-05-01T00:00:00'), start)).toEqual(d('2026-04-01T00:00:00'));
  });
  it('a final close mid-month starts at the month start', () => {
    expect(periodStartFor(d('2026-06-12T08:00:00'), d('2026-01-05T00:00:00'))).toEqual(
      d('2026-06-01T00:00:00'),
    );
  });
  it('labels periods', () => {
    expect(periodLabel(d('2026-04-01T00:00:00'))).toBe('2026-03');
    expect(periodLabel(d('2026-07-01T00:00:00'), 3)).toBe('2026-04..06');
  });
});

describe('feeCharge (currency conversion)', () => {
  it('USD is charged as is, and converted to naira at the stored rate', () => {
    expect(feeCharge({ feeMinor: 12_345, currency: 'USD', usdNgnRate: 1600 })).toMatchObject({
      usdCents: 12_345,
      kobo: 19_752_000,
    });
  });
  it('other currencies convert to dollars once, then to naira from the rounded dollars', () => {
    // EUR 83.33 at 1.0837 = $90.3 (9030.4 cents)
    const c = feeCharge({ feeMinor: 8_333, currency: 'EUR', toUsd: 1.0837, usdNgnRate: 1600 });
    expect(c.usdCents).toBe(9_030); // 8333 x 1.0837 = 9030.4 -> 9030
    expect(c.kobo).toBe(9_030 * 1600);
  });
  it('rounds .5 up consistently', () => {
    expect(feeCharge({ feeMinor: 1, currency: 'EUR', toUsd: 1.5, usdNgnRate: 1600 }).usdCents).toBe(
      2,
    );
    expect(feeCharge({ feeMinor: 1, currency: 'EUR', toUsd: 1.4, usdNgnRate: 1600 }).usdCents).toBe(
      1,
    );
  });
  it('naira accounts are charged in kobo exactly, not converted and back', () => {
    const c = feeCharge({ feeMinor: 123_457, currency: 'NGN', usdNgnRate: 1600 });
    expect(c.kobo).toBe(123_457);
    expect(c.usdCents).toBe(77); // 123457 / 1600 = 77.16
  });
  it('refuses a missing rate instead of guessing', () => {
    expect(() => feeCharge({ feeMinor: 100, currency: 'ZAR', usdNgnRate: 1600 })).toThrow(
      /no exchange rate/,
    );
    expect(() => feeCharge({ feeMinor: -1, currency: 'USD', usdNgnRate: 1600 })).toThrow(
      RangeError,
    );
  });
});

describe('explainStatement', () => {
  const base = { currency: 'USD', feePct: 25 };
  it('explains a charged fee', () => {
    const r = computeFee({ cumulativeBefore: 0, hwmBefore: 0, periodNet: 100_000, feePct: 25 });
    const text = explainStatement({ ...base, ...r }).join(' ');
    expect(text).toContain('25%');
    expect(text).toContain('USD 250.00');
  });
  it('explains a loss and a recovery differently', () => {
    const loss = computeFee({
      cumulativeBefore: 100_000,
      hwmBefore: 100_000,
      periodNet: -5_000,
      feePct: 25,
    });
    expect(explainStatement({ ...base, ...loss }).join(' ')).toContain('lost money');
    const rec = computeFee({
      cumulativeBefore: 95_000,
      hwmBefore: 100_000,
      periodNet: 2_000,
      feePct: 25,
    });
    expect(explainStatement({ ...base, ...rec }).join(' ')).toContain('never pay twice');
  });
});
