// The Lean model of pushRest (spec/lean/Lift/PushRest.lean) and the TypeScript it models
// (convex/planner/engine.ts) give the same answer on generated days, so what Lean proves is about
// the code that runs. tools/lean.mjs builds the model and runs this with LIFT_PUSHREST set to it.
import { spawnSync } from 'node:child_process';
import fc from 'fast-check';
import { expect, test } from 'vitest';
import type { Id } from '../../convex/_generated/dataModel';
import { pushRest } from '../../convex/planner/engine';
import type { Block } from '../../convex/planner/model';

const AREA = 'area' as Id<'areas'>;
const STATUS = ['planned', 'done', 'skipped'] as const;
const five = (min: number, max: number) => fc.integer({ min: min / 5, max: max / 5 }).map((n) => n * 5);

const day = fc.record({
  from: five(-60, 1440),
  delta: five(-120, 240),
  blocks: fc.array(
    fc.record({
      start: five(0, 1435),
      length: five(5, 240),
      fixed: fc.boolean(),
      status: fc.constantFrom(0, 0, 1, 2),
    }),
    { maxLength: 12 },
  ),
});
type Day = typeof day extends fc.Arbitrary<infer T> ? T : never;

const blocksOf = (d: Day): Block[] =>
  d.blocks.map((b, i) => ({
    key: String(i),
    areaId: AREA,
    title: `b${i}`,
    kind: 'block',
    start: b.start,
    end: Math.min(1440, b.start + b.length),
    fixed: b.fixed,
    status: STATUS[b.status],
  }));

const asLine = (d: Day) =>
  [
    d.from,
    d.delta,
    ...blocksOf(d).flatMap((b) => [b.key, b.start, b.end, STATUS.indexOf(b.status), b.fixed ? 1 : 0]),
  ].join(' ');

const fromTs = (d: Day) => {
  const { blocks, overflow } = pushRest(blocksOf(d), d.from, d.delta);
  return `${blocks.map((b) => `${b.key}:${b.start}:${b.end}`).join(' ')} | ${overflow.map((b) => b.key).join(' ')}`;
};

test('the Lean model and the TypeScript push the rest of a day alike', () => {
  const bin = process.env.LIFT_PUSHREST;
  expect(bin, 'run by tools/lean.mjs, which builds the model').toBeTruthy();
  const days = fc.sample(day, { numRuns: 5000, seed: 1130 });
  const lean = spawnSync(bin!, { input: days.map(asLine).join('\n') + '\n', encoding: 'utf8' });
  expect(lean.status).toBe(0);
  const answers = lean.stdout.replace(/\n$/, '').split('\n');
  expect(answers).toHaveLength(days.length);
  for (const [i, d] of days.entries())
    expect({ day: asLine(d), answer: answers[i] }).toEqual({ day: asLine(d), answer: fromTs(d) });
});
