import { describe, it, expect } from 'vitest';
import { modeForUserType } from './index.js';

describe('modeForUserType', () => {
  it('maps traders to pro and non-traders to autopilot', () => {
    expect(modeForUserType('trader')).toBe('pro');
    expect(modeForUserType('non_trader')).toBe('autopilot');
  });
});
