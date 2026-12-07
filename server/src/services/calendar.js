import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { MarketEvent } from '../models/BotEngine.js';
import { Setting } from '../models/Setting.js';

/**
 * The economic calendar: this week's events from a public JSON feed, stored beside the events admins
 * type by hand. High-impact ones therefore pause bots and the AI agent automatically. The feed is
 * data from outside: only the fields below are kept, as plain text.
 */
const STALE_MS = 6 * 3_600_000;
const IMPACT = { High: 'high', Medium: 'medium', Low: 'low' };
const text = (v, max) => String(v ?? '').slice(0, max);

export function parseFeed(rows) {
  if (!Array.isArray(rows)) throw new Error('The calendar feed did not return a list');
  return rows.flatMap((r) => {
    const at = new Date(r?.date);
    const impact = IMPACT[r?.impact]; // "Holiday" and unknown values are skipped
    if (!impact || !r.title || Number.isNaN(at.getTime())) return [];
    const currency = text(r.country, 3).toUpperCase();
    return [
      {
        key: `${currency}|${text(r.title, 120)}|${at.toISOString()}`,
        title: text(r.title, 120),
        at,
        affects: currency && currency !== 'ALL' ? [currency] : [],
        impact,
        forecast: text(r.forecast, 20),
        previous: text(r.previous, 20),
        source: 'calendar',
      },
    ];
  });
}

export async function syncCalendar({ fetchImpl = fetch, url = env.CALENDAR_FEED_URL } = {}) {
  if (!url) return { skipped: 'calendar feed is switched off' };
  const res = await fetchImpl(url, {
    headers: { 'user-agent': 'calendar-reader/1.0' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Calendar feed answered ${res.status}`);
  const events = parseFeed(await res.json());
  if (!events.length) return { stored: 0 };
  await MarketEvent.bulkWrite(
    events.map((e) => ({
      updateOne: { filter: { key: e.key }, update: { $set: e }, upsert: true },
    })),
    { ordered: false },
  );
  // An event that moved or was cancelled inside the feed's week is removed.
  const times = events.map((e) => e.at.getTime());
  await MarketEvent.deleteMany({
    source: 'calendar',
    // Half a day of slack, so a moved first or last event is caught without touching other weeks.
    at: {
      $gte: new Date(Math.min(...times) - 12 * 3_600_000),
      $lte: new Date(Math.max(...times) + 12 * 3_600_000),
    },
    key: { $nin: events.map((e) => e.key) },
  });
  await Setting.updateOne(
    { key: 'calendarSyncedAt' },
    { value: new Date().toISOString() },
    { upsert: true },
  );
  return { stored: events.length };
}

const syncedAt = async () => (await Setting.findOne({ key: 'calendarSyncedAt' }))?.value ?? null;

/** Events from yesterday to eight days ahead. Pulls the feed first when the copy is old. */
export async function calendar({ refresh = false } = {}) {
  let error = null;
  const last = await syncedAt();
  if (env.CALENDAR_FEED_URL && (refresh || !last || Date.now() - Date.parse(last) > STALE_MS)) {
    try {
      await syncCalendar();
    } catch (err) {
      logger.warn({ err: err.message }, 'Calendar refresh failed');
      error = 'The calendar could not be refreshed just now. Showing the last copy.';
    }
  }
  const events = await MarketEvent.find({
    at: { $gte: new Date(Date.now() - 86_400_000), $lte: new Date(Date.now() + 8 * 86_400_000) },
  })
    .sort({ at: 1 })
    .limit(500);
  return {
    syncedAt: await syncedAt(),
    error,
    events: events.map((e) => ({
      id: String(e._id),
      title: e.title,
      at: e.at,
      currency: e.affects.join(', ') || 'All',
      impact: e.impact,
      forecast: e.forecast ?? '',
      previous: e.previous ?? '',
      source: e.source,
    })),
  };
}
