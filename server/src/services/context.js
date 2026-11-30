import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { MarketEvent } from '../models/BotEngine.js';

/**
 * What the AI and the news blackout know about the outside world. Only two sources, both
 * deliberate: events an admin entered, and (optionally) headlines from RSS/Atom feeds the
 * operator configured. No page scraping.
 */

const currenciesOf = (symbol) => [symbol, symbol.slice(0, 3), symbol.slice(3, 6)];

/** Events near `now` that touch this symbol (an event with no `affects` touches everything). */
export async function eventsAround(
  symbol,
  now = new Date(),
  { beforeMs = 6 * 3_600_000, afterMs = 3_600_000 } = {},
) {
  const keys = currenciesOf(symbol);
  const list = await MarketEvent.find({
    at: { $gte: new Date(now.getTime() - afterMs), $lte: new Date(now.getTime() + beforeMs) },
  }).sort({ at: 1 });
  return list.filter((e) => !e.affects.length || e.affects.some((a) => keys.includes(a)));
}

/** A high-impact event within `minutes` either side of now. Returns it, or null. */
export async function blackoutEvent(symbol, minutes, now = new Date()) {
  if (!minutes) return null;
  const ms = minutes * 60_000;
  const list = await eventsAround(symbol, now, { beforeMs: ms, afterMs: ms });
  return list.find((e) => e.impact === 'high') ?? null;
}

const cache = { at: 0, items: [] };
const decode = (s) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();

/** Headline titles only, trimmed and capped. Untrusted text: the AI prompt marks it as data. */
export async function headlines({ fetchImpl = fetch, now = Date.now() } = {}) {
  if (!env.newsFeeds.length) return [];
  if (now - cache.at < 10 * 60_000) return cache.items;
  const items = [];
  for (const url of env.newsFeeds.slice(0, 5)) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) continue;
      const xml = (await res.text()).slice(0, 400_000);
      for (const m of xml.matchAll(/<(?:item|entry)\b[\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/g)) {
        const t = decode(m[1]).slice(0, 140);
        if (t) items.push(t);
        if (items.length >= 40) break;
      }
    } catch (err) {
      logger.warn({ err: err.message }, 'News feed failed');
    }
  }
  cache.at = now;
  cache.items = items.slice(0, 15);
  return cache.items;
}
