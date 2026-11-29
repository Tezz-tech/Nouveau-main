import { symbolName } from './me.js';

const hm = (d) =>
  new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

/** One trade told in plain words: "Nouveau bought Gold at 10:42 and closed at 13:05". */
export function storyText(t) {
  const verb = t.side === 'buy' ? 'bought' : 'sold';
  const what = `Nouveau ${verb} ${symbolName(t.symbol)} at ${hm(t.openTime)}`;
  return t.status === 'closed' && t.closeTime
    ? `${what} and closed at ${hm(t.closeTime)}`
    : `${what}. It is still open.`;
}

/** "Today", "Yesterday", or the date. */
export function dayLabel(date, now = new Date()) {
  const d = new Date(date);
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** Group newest-first items by calendar day, keeping order. */
export function groupByDay(items, now = new Date()) {
  const out = [];
  for (const t of items) {
    const label = dayLabel(t.eventAt, now);
    const last = out.at(-1);
    if (last?.label === label) last.items.push(t);
    else out.push({ label, items: [t] });
  }
  return out;
}
