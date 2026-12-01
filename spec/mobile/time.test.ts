import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { addDays, dayKeyOf, localDay, localTime, midnightOf, offsetAt, setZone, ymd } from '../../mobile/data/core.ts';

const ZONES = [
  'Asia/Kolkata',
  'America/New_York',
  'Europe/London',
  'Australia/Lord_Howe',
  'America/Santiago',
  'America/Havana',
  'Asia/Beirut',
  'Pacific/Apia',
  'Pacific/Chatham',
];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const date = fc
  .date({ min: new Date(Date.UTC(2012, 0, 1)), max: new Date(Date.UTC(2037, 11, 31)), noInvalidDate: true })
  .map((d) => d.toISOString().slice(0, 10));
const zone = fc.constantFrom(...ZONES);

function inZone(tz: string) {
  setZone(tz, Date.UTC(2026, 0, 1));
}

describe('dates in the person’s zone (mobile/data/core.ts)', () => {
  test('addDays walks the calendar: inverse, additive, weekday by weekday', () => {
    fc.assert(
      fc.property(date, fc.integer({ min: -800, max: 800 }), fc.integer({ min: -800, max: 800 }), (d, a, b) => {
        expect(addDays(addDays(d, a), -a)).toBe(d);
        expect(addDays(addDays(d, a), b)).toBe(addDays(d, a + b));
        expect(ymd(addDays(d, a)).weekday).toBe((((ymd(d).weekday + a) % 7) + 7) % 7);
      }),
    );
  });

  test('midnightOf is the first minute of that day there, daylight saving or not', () => {
    fc.assert(
      fc.property(zone, date, (tz, d) => {
        inZone(tz);
        const at = midnightOf(d);
        expect(dayKeyOf(at)).toBe(d);
        expect(dayKeyOf(at - MINUTE)).toBe(addDays(d, -1));
      }),
      { numRuns: 500 },
    );
  });

  test('localTime is when the clocks there read that time, on a daylight-saving day too', () => {
    fc.assert(
      fc.property(zone, date, fc.integer({ min: 0, max: 1439 }), (tz, d, minutes) => {
        inZone(tz);
        const at = localTime(d, minutes);
        if (offsetAt(tz, at - 3 * HOUR) !== offsetAt(tz, at + 3 * HOUR)) return;
        expect(dayKeyOf(at)).toBe(d);
        expect(localDay(at).minutes).toBe(minutes);
      }),
      { numRuns: 1000 },
    );
    inZone('America/New_York');
    expect(localDay(localTime('2026-03-08', 12 * 60)).minutes).toBe(12 * 60);
    expect(localDay(localTime('2026-11-01', 12 * 60)).minutes).toBe(12 * 60);
    expect(dayKeyOf(localTime('2026-03-08', 25 * 60))).toBe('2026-03-09');
    expect(localDay(localTime('2026-03-08', 25 * 60)).minutes).toBe(60);
  });

  test('a day whose midnight the clocks skip starts at the first minute after the change', () => {
    inZone('Asia/Beirut');
    for (const d of ['2030-03-31', '2026-03-29', '2024-03-31']) {
      expect(dayKeyOf(midnightOf(d))).toBe(d);
      expect(dayKeyOf(midnightOf(d) - MINUTE)).toBe(addDays(d, -1));
    }
  });

  test('a day lasts 24 hours, or within an hour of it on a daylight-saving change', () => {
    fc.assert(
      fc.property(zone, date, (tz, d) => {
        inZone(tz);
        const length = midnightOf(addDays(d, 1)) - midnightOf(d);
        expect(Math.abs(length - 24 * HOUR)).toBeLessThanOrEqual(HOUR);
      }),
      { numRuns: 500 },
    );
  });

  test('the spring and autumn changes in New York and London', () => {
    const lengths = (tz: string, days: string[]) => {
      inZone(tz);
      return days.map((d) => (midnightOf(addDays(d, 1)) - midnightOf(d)) / HOUR);
    };
    expect(lengths('America/New_York', ['2026-03-07', '2026-03-08', '2026-11-01', '2026-11-02'])).toEqual([
      24, 23, 25, 24,
    ]);
    expect(lengths('Europe/London', ['2026-03-29', '2026-10-25'])).toEqual([23, 25]);
  });
});
