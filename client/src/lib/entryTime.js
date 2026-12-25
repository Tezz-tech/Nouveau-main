/**
 * When to look for an entry: the busiest session of the market's currencies. Yen pairs: Tokyo
 * (00:00 to 08:00 UTC). Gold and the others: London into New York (07:00 to 16:00 UTC). It is a
 * suggestion about timing only; the trade still needs the price to be in the entry zone.
 */
const SESSIONS = { tokyo: [0, 8, 'Tokyo'], london: [7, 16, 'London'] };

/** The session under way at `from`, or the next one. Weekends and 25 December and 1 January are closed. */
export function entryWindow(symbol, from = new Date()) {
  const [open, close, name] = SESSIONS[symbol.endsWith('JPY') ? 'tokyo' : 'london'];
  const day = new Date(from);
  day.setUTCHours(0, 0, 0, 0);
  for (;;) {
    const weekend = day.getUTCDay() === 0 || day.getUTCDay() === 6;
    const date = `${day.getUTCMonth() + 1}-${day.getUTCDate()}`;
    const end = new Date(day.getTime() + close * 3_600_000);
    if (!weekend && date !== '12-25' && date !== '1-1' && end > from)
      return { start: new Date(day.getTime() + open * 3_600_000), end, name };
    day.setUTCDate(day.getUTCDate() + 1);
  }
}

const day = { weekday: 'short', day: '2-digit', month: 'short' };
const time = { hour: '2-digit', minute: '2-digit' };

/** In the reader's own time zone, e.g. "Mon 28 Dec, 08:00 to 17:00 (London session)". */
export function formatWindow({ start, end, name }) {
  return `${start.toLocaleDateString('en-GB', day)}, ${start.toLocaleTimeString('en-GB', time)} to ${end.toLocaleTimeString('en-GB', time)} (${name} session)`;
}

/** What to show for a prediction, or null when there is no entry left to talk about. */
export function entryTime(p, now = new Date()) {
  if (p.triggeredAt)
    return {
      label: 'Entered',
      text: new Date(p.triggeredAt).toLocaleString('en-GB', { ...day, ...time }),
    };
  if (p.resolved) return null;
  const window = entryWindow(p.symbol, now);
  if (p.validUntil && window.start >= new Date(p.validUntil)) return null;
  return { label: 'Suggested entry time', text: formatWindow(window) };
}
