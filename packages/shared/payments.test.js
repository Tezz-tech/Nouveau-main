import { describe, it, expect } from 'vitest';
import { usdCentsToKobo, formatMinor, PLAN_DAYS, checkoutSchema } from './payments.js';

describe('usdCentsToKobo', () => {
  it('converts at the admin rate: cents x naira-per-dollar = kobo', () => {
    expect(usdCentsToKobo(2900, 1600)).toBe(4_640_000); // $29 = 46,400.00 naira
    expect(usdCentsToKobo(100, 1500)).toBe(150_000); // $1 = 1,500 naira
    expect(usdCentsToKobo(0, 1600)).toBe(0);
  });
  it('rounds fractional rates to a whole kobo', () => {
    expect(usdCentsToKobo(2900, 1523.456)).toBe(4_418_022); // 4,418,022.4
    expect(usdCentsToKobo(1, 1600.5)).toBe(1601); // 1,600.5 rounds up
    expect(Number.isInteger(usdCentsToKobo(7500, 1612.37))).toBe(true);
  });
  it('rejects nonsense', () => {
    expect(() => usdCentsToKobo(29.5, 1600)).toThrow(RangeError);
    expect(() => usdCentsToKobo(-1, 1600)).toThrow(RangeError);
    expect(() => usdCentsToKobo(2900, 0)).toThrow(RangeError);
    expect(() => usdCentsToKobo(2900, Number.NaN)).toThrow(RangeError);
  });
});

describe('helpers', () => {
  it('formats minor units', () => {
    expect(formatMinor(4_640_000, 'NGN')).toBe('₦46,400.00');
    expect(formatMinor(2900, 'USD')).toBe('$29.00');
  });
  it('knows plan lengths', () => {
    expect(PLAN_DAYS).toEqual({ monthly: 30, quarterly: 90 });
  });
  it('validates checkout input strictly', () => {
    const id = '507f1f77bcf86cd799439011';
    expect(checkoutSchema.safeParse({ subscriptionId: id, provider: 'paystack' }).success).toBe(
      true,
    );
    expect(
      checkoutSchema.safeParse({
        subscriptionId: id,
        provider: 'nowpayments',
        payCurrency: 'USDTTRC20',
      }).data.payCurrency,
    ).toBe('usdttrc20');
    expect(
      checkoutSchema.safeParse({ subscriptionId: id, provider: 'paystack', amount: 1 }).success,
    ).toBe(false);
    expect(checkoutSchema.safeParse({ subscriptionId: 'x', provider: 'paystack' }).success).toBe(
      false,
    );
  });
});
