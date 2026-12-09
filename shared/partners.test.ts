import { describe, expect, test } from 'vitest';
import {
  PARTNER_CATEGORIES,
  PARTNER_CATEGORY_INFO,
  PARTNER_NEVER_SHARED,
  partnerCleanShares,
  partnerCounted,
  partnerHours,
  partnerLead,
  partnerNormalizeCode,
  partnerRanks,
  partnerRatioScore,
  partnerScore,
  partnerStrainScore,
  partnerTaskScore,
  partnerWinners,
  partnerWorkoutScore,
} from './partners';

describe('what can be shared', () => {
  test('eight categories; seven carry a weight, the weights add to 100, and nutrition is shown but not scored', () => {
    expect(PARTNER_CATEGORY_INFO.map((c) => c.key)).toEqual([...PARTNER_CATEGORIES]);
    expect(PARTNER_CATEGORY_INFO.reduce((sum, c) => sum + c.weight, 0)).toBe(100);
    expect(PARTNER_CATEGORY_INFO.filter((c) => c.weight === 0).map((c) => c.key)).toEqual(['nutrition']);
    expect(PARTNER_NEVER_SHARED).toEqual(['Money', 'Notes and journal', 'Health records', 'Photos']);
  });

  test('a row is led by the higher number, and by nobody when one side has none or they tie', () => {
    expect(partnerLead(71, 36)).toBe('left');
    expect(partnerLead(-58, -48)).toBe('right');
    expect(partnerLead(3, 3)).toBeNull();
    expect(partnerLead(null, 3)).toBeNull();
    expect(partnerLead(3, undefined)).toBeNull();
  });

  test('anything that is not a category is dropped, and the order is fixed', () => {
    expect(partnerCleanShares(['tasks', 'money', 'plan', 'notes', 'plan'])).toEqual(['plan', 'tasks']);
    expect(partnerCleanShares([])).toEqual([]);
  });
});

describe('each category becomes 0 to 100', () => {
  test('a ratio with nothing planned is no data, not zero', () => {
    expect(partnerRatioScore(0, 0)).toBeNull();
    expect(partnerRatioScore(0, 4)).toBe(0);
    expect(partnerRatioScore(3, 4)).toBe(75);
    expect(partnerRatioScore(9, 4)).toBe(100);
  });

  test('strain is full from 10 to 18, building below, easing off above', () => {
    expect(partnerStrainScore(null)).toBeNull();
    expect(partnerStrainScore(5)).toBe(50);
    expect(partnerStrainScore(10)).toBe(100);
    expect(partnerStrainScore(18)).toBe(100);
    expect(partnerStrainScore(20)).toBe(80);
    expect(partnerStrainScore(21)).toBe(70);
  });

  test('three finished tasks is a full day; no tasks at all is no data', () => {
    expect(partnerTaskScore(0, 0)).toBeNull();
    expect(partnerTaskScore(0, 2)).toBe(0);
    expect(partnerTaskScore(2, 5)).toBe(67);
    expect(partnerTaskScore(7, 0)).toBe(100);
  });

  test('a workout: done is 100, planned and not done is 0, a rest day is 100, nothing planned is no data', () => {
    expect(partnerWorkoutScore({ done: 1, planned: true, rest: false })).toBe(100);
    expect(partnerWorkoutScore({ done: 0, planned: true, rest: false })).toBe(0);
    expect(partnerWorkoutScore({ done: 0, planned: false, rest: true })).toBe(100);
    expect(partnerWorkoutScore({ done: 0, planned: false, rest: false })).toBeNull();
  });
});

describe('the score', () => {
  const ann = { plan: 50, workouts: 100, habits: 50, tasks: 67, recovery: 71, sleep: 88, strain: 100 };
  const bob = { plan: 25, workouts: 100, habits: 100, tasks: 67, recovery: null, sleep: null, strain: null };

  test('a category counts only when it is shared both ways and everyone has a number for it', () => {
    expect(partnerCounted([[...PARTNER_CATEGORIES]], [ann, bob])).toEqual(['plan', 'workouts', 'habits', 'tasks']);
    expect(partnerCounted([['habits', 'recovery']], [ann, bob])).toEqual(['habits']);
    expect(
      partnerCounted(
        [
          ['plan', 'habits'],
          ['habits', 'tasks'],
        ],
        [ann, bob, bob],
      ),
    ).toEqual(['habits']);
    expect(partnerCounted([[...PARTNER_CATEGORIES]], [ann])).toEqual([]);
  });

  test('it is the weighted average of the counted categories', () => {
    const counted = partnerCounted([[...PARTNER_CATEGORIES]], [ann, bob]);
    expect(partnerScore(ann, counted)).toBe(65);
    expect(partnerScore(bob, counted)).toBe(70);
    expect(partnerScore(ann, ['habits'])).toBe(50);
    expect(partnerScore(ann, [])).toBeNull();
    expect(partnerScore(bob, ['recovery', 'habits'])).toBeNull();
  });

  test('ranks share a place on a tie; no score is no rank', () => {
    expect(partnerRanks([70, 65, null, 70, 10])).toEqual([1, 3, null, 1, 4]);
  });

  test('a day is won by its top score: a tie is shared, and nobody wins a day of zeros or a day alone', () => {
    expect(
      partnerWinners([
        { id: 'a', score: 65 },
        { id: 'b', score: 70 },
      ]),
    ).toEqual(['b']);
    expect(
      partnerWinners([
        { id: 'a', score: 70 },
        { id: 'b', score: 70 },
      ]),
    ).toEqual(['a', 'b']);
    expect(
      partnerWinners([
        { id: 'a', score: 0 },
        { id: 'b', score: 0 },
      ]),
    ).toEqual([]);
    expect(
      partnerWinners([
        { id: 'a', score: 90 },
        { id: 'b', score: null },
      ]),
    ).toEqual([]);
  });
});

describe('small things', () => {
  test('hours read as a person would say them', () => {
    expect(partnerHours(0)).toBe('0m');
    expect(partnerHours(45)).toBe('45m');
    expect(partnerHours(120)).toBe('2h');
    expect(partnerHours(432)).toBe('7h 12m');
  });

  test('an invite code is read however it was typed', () => {
    expect(partnerNormalizeCode('abcd efgh-2345')).toBe('ABCD-EFGH-2345');
    expect(partnerNormalizeCode('ABCD-EFGH')).toBeNull();
  });
});
