import { describe, it, expect } from 'vitest';
import { marketsClosed } from './market.js';

describe('weekend market note', () => {
  it('shows from Friday night to Sunday night, UTC', () => {
    expect(marketsClosed(new Date('2026-12-11T21:59:00Z'))).toBe(false); // Friday
    expect(marketsClosed(new Date('2026-12-11T22:00:00Z'))).toBe(true);
    expect(marketsClosed(new Date('2026-12-12T12:00:00Z'))).toBe(true); // Saturday
    expect(marketsClosed(new Date('2026-12-13T21:59:00Z'))).toBe(true); // Sunday
    expect(marketsClosed(new Date('2026-12-13T22:00:00Z'))).toBe(false);
  });
});
