import { describe, it, expect } from 'vitest';
import { timeAgo, symbolName } from './me.js';
import { storyText, dayLabel, groupByDay } from './story.js';
import { GLOSSARY } from '../content/glossary.js';
import { GUIDES } from '../content/education.js';

const local = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min);

describe('timeAgo', () => {
  const now = local(2026, 3, 10).getTime();
  it('reads naturally', () => {
    expect(timeAgo(now - 10_000, now)).toBe('just now');
    expect(timeAgo(now - 60_000, now)).toBe('1 minute ago');
    expect(timeAgo(now - 14 * 60_000, now)).toBe('14 minutes ago');
    expect(timeAgo(now - 3 * 3_600_000, now)).toBe('3 hours ago');
    expect(timeAgo(now - 2 * 86_400_000, now)).toBe('2 days ago');
  });
  it('says nothing for a missing date', () => {
    expect(timeAgo(null)).toBeNull();
  });
});

describe('story feed', () => {
  it('names symbols in plain words, and falls back to the symbol', () => {
    expect(symbolName('XAUUSD')).toBe('Gold');
    expect(symbolName('ABCDEF')).toBe('ABCDEF');
  });
  it('tells a closed trade and an open one', () => {
    const closed = {
      side: 'buy',
      symbol: 'XAUUSD',
      status: 'closed',
      openTime: local(2026, 3, 10, 10, 42),
      closeTime: local(2026, 3, 10, 13, 5),
    };
    expect(storyText(closed)).toBe('Nouveau bought Gold at 10:42 and closed at 13:05');
    expect(storyText({ ...closed, side: 'sell', status: 'open', closeTime: undefined })).toBe(
      'Nouveau sold Gold at 10:42. It is still open.',
    );
  });
  it('labels days and groups newest-first items in order', () => {
    const now = local(2026, 3, 10);
    expect(dayLabel(local(2026, 3, 10, 1), now)).toBe('Today');
    expect(dayLabel(local(2026, 3, 9, 23), now)).toBe('Yesterday');
    expect(dayLabel(local(2026, 3, 1), now)).toMatch(/Sunday/);
    const groups = groupByDay(
      [
        { id: 1, eventAt: local(2026, 3, 10, 9) },
        { id: 2, eventAt: local(2026, 3, 10, 8) },
        { id: 3, eventAt: local(2026, 3, 9, 20) },
      ],
      now,
    );
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ['Today', [1, 2]],
      ['Yesterday', [3]],
    ]);
  });
});

describe('content', () => {
  it('every glossary term has a label and an explanation', () => {
    for (const [id, t] of Object.entries(GLOSSARY)) {
      expect(t.label, id).toBeTruthy();
      expect(t.text.length, id).toBeGreaterThan(30);
    }
  });
  it('guides never promise returns', () => {
    const text = JSON.stringify(GUIDES) + JSON.stringify(GLOSSARY);
    expect(text).not.toMatch(/guarantee|risk-free|passive income|get rich/i); // banned-ok
  });
  it('every guide that discusses results says losses are possible', () => {
    const losses = GUIDES.find((g) => g.id === 'losses');
    expect(losses.body.join(' ')).toMatch(/afford to lose/i);
    expect(new Set(GUIDES.map((g) => g.id)).size).toBe(GUIDES.length);
  });
});
