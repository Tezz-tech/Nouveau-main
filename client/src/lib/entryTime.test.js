import { describe, it, expect } from 'vitest';
import { entryTime, entryWindow } from './entryTime.js';

const at = (iso) => new Date(iso);

describe('entry time', () => {
  it('skips the holiday and the weekend to the next session', () => {
    expect(entryWindow('EURUSD', at('2026-12-25T10:00:00Z')).start).toEqual(
      at('2026-12-28T07:00:00Z'),
    );
    expect(entryWindow('USDJPY', at('2026-12-25T10:00:00Z')).start).toEqual(
      at('2026-12-28T00:00:00Z'),
    );
  });

  it('keeps the session under way, and moves on once it has closed', () => {
    expect(entryWindow('XAUUSD', at('2026-12-28T12:00:00Z')).start).toEqual(
      at('2026-12-28T07:00:00Z'),
    );
    expect(entryWindow('XAUUSD', at('2026-12-28T16:00:00Z')).start).toEqual(
      at('2026-12-29T07:00:00Z'),
    );
  });

  it('shows the real entry once triggered, and nothing for one that ended without it', () => {
    expect(entryTime({ symbol: 'EURUSD', triggeredAt: '2026-12-28T09:00:00Z' }).label).toBe(
      'Entered',
    );
    expect(entryTime({ symbol: 'EURUSD', resolved: true })).toBeNull();
    expect(
      entryTime({ symbol: 'EURUSD', validUntil: '2026-12-26T00:00:00Z' }, at('2026-12-25T10:00Z')),
    ).toBeNull();
  });
});
