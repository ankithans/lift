import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { fromDisplayWeight, toDisplayWeight } from '../../src/lib/format';

const stored = (kg: number) => Math.round(kg * 1000) / 1000;
const halfPounds = fc.integer({ min: 0, max: 4000 }).map((halves) => halves / 2);
const hundredthsKg = fc.integer({ min: 0, max: 100_000 }).map((c) => c / 100);
const gramsKg = fc.integer({ min: 0, max: 1_000_000 }).map((g) => g / 1000);

describe('kg/lb display', () => {
  test('a weight typed in pounds shows the same pounds after the backend stores it', () => {
    fc.assert(
      fc.property(halfPounds, (lb) => {
        expect(toDisplayWeight(stored(fromDisplayWeight(lb, 'lb')), 'lb')).toBe(lb);
      }),
    );
  });

  test('a weight typed in kilograms shows the same kilograms after the backend stores it', () => {
    fc.assert(
      fc.property(hundredthsKg, (kg) => {
        expect(toDisplayWeight(stored(fromDisplayWeight(kg, 'kg')), 'kg')).toBe(kg);
      }),
    );
  });

  test('storing what is shown is idempotent, so editing a set without changing it changes nothing', () => {
    fc.assert(
      fc.property(gramsKg, fc.constantFrom('kg' as const, 'lb' as const), (kg, unit) => {
        const once = stored(fromDisplayWeight(toDisplayWeight(kg, unit)!, unit));
        expect(stored(fromDisplayWeight(toDisplayWeight(once, unit)!, unit))).toBe(once);
      }),
    );
  });

  test('showing a stored weight in pounds is off by at most a quarter pound', () => {
    fc.assert(
      fc.property(gramsKg, (kg) => {
        const back = fromDisplayWeight(toDisplayWeight(kg, 'lb')!, 'lb');
        expect(Math.abs(back - kg)).toBeLessThanOrEqual(fromDisplayWeight(0.25, 'lb') + 0.001);
      }),
    );
  });
});
