import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import type { Id } from '../../convex/_generated/dataModel';
import { PUSH_LIMIT, pushRest } from '../../convex/planner/engine';
import type { Block } from '../../convex/planner/model';

const AREA = 'area' as Id<'areas'>;
const minute = fc.integer({ min: 0, max: 24 * 12 }).map((fives) => fives * 5);

const block = fc
  .record({
    start: minute,
    length: fc.integer({ min: 1, max: 48 }).map((fives) => fives * 5),
    fixed: fc.boolean(),
    status: fc.constantFrom('planned' as const, 'planned' as const, 'done' as const, 'skipped' as const),
  })
  .map(({ start, length, fixed, status }): Omit<Block, 'key'> => ({
    areaId: AREA,
    title: 'b',
    kind: 'block',
    start,
    end: Math.min(24 * 60, start + length),
    fixed,
    status,
  }))
  .filter((b) => b.end > b.start);

const day = fc
  .array(block, { maxLength: 14 })
  .map((blocks) => blocks.map((b, i): Block => ({ ...b, key: `k${i}`, title: `b${i}` })));
const push = fc.record({
  blocks: day,
  from: minute,
  delta: fc.integer({ min: -24, max: 48 }).map((fives) => fives * 5),
});

const overlaps = (a: Block, b: Block) => a.start < b.end && b.start < a.end;
const moves = (b: Block, from: number) => b.status === 'planned' && !b.fixed && b.start >= from;

describe('pushRest (running late)', () => {
  test('nothing is lost: every block is kept or pushed past the sleep guard, never both', () => {
    fc.assert(
      fc.property(push, ({ blocks, from, delta }) => {
        const { blocks: kept, overflow } = pushRest(blocks, from, delta);
        const keys = [...kept, ...overflow].map((b) => b.key).sort();
        expect(keys).toEqual(blocks.map((b) => b.key).sort());
        for (const b of overflow)
          expect(
            moves(
              blocks.find((x) => x.key === b.key)!,
              from,
            ),
          ).toBe(true);
      }),
    );
  });

  test('fixed, done, skipped and earlier blocks stay exactly where they were', () => {
    fc.assert(
      fc.property(push, ({ blocks, from, delta }) => {
        const { blocks: kept } = pushRest(blocks, from, delta);
        for (const b of blocks.filter((x) => !moves(x, from))) expect(kept.find((x) => x.key === b.key)).toEqual(b);
      }),
    );
  });

  test('moved blocks keep their order, start no earlier than `from`, and end by the sleep guard', () => {
    fc.assert(
      fc.property(push, ({ blocks, from, delta }) => {
        const { blocks: kept } = pushRest(blocks, from, delta);
        const order = [...blocks].sort((a, b) => a.start - b.start || a.end - b.end).map((b) => b.key);
        const moved = kept.filter((b) =>
          moves(
            blocks.find((x) => x.key === b.key)!,
            from,
          ),
        );
        const byOrder = [...moved].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
        for (const [i, b] of byOrder.entries()) {
          expect(b.start).toBeGreaterThanOrEqual(from);
          expect(b.end).toBeLessThanOrEqual(PUSH_LIMIT);
          expect(b.end).toBeGreaterThan(b.start);
          if (i > 0) expect(b.start).toBeGreaterThanOrEqual(byOrder[i - 1].end);
        }
      }),
    );
  });

  test('a moved block overlaps nothing that is not skipped', () => {
    fc.assert(
      fc.property(push, ({ blocks, from, delta }) => {
        const { blocks: kept } = pushRest(blocks, from, delta);
        const moved = kept.filter((b) =>
          moves(
            blocks.find((x) => x.key === b.key)!,
            from,
          ),
        );
        for (const m of moved)
          for (const other of kept)
            if (other.key !== m.key && other.status !== 'skipped') expect(overlaps(m, other)).toBe(false);
      }),
    );
  });

  test('a moved block is shortened only to fit before a block that stays, and never below 30 minutes', () => {
    fc.assert(
      fc.property(push, ({ blocks, from, delta }) => {
        const { blocks: kept } = pushRest(blocks, from, delta);
        for (const b of kept) {
          const was = blocks.find((x) => x.key === b.key)!;
          if (!moves(was, from) || b.end - b.start === was.end - was.start) continue;
          expect(b.end - b.start).toBeGreaterThanOrEqual(Math.min(30, was.end - was.start));
          expect(b.end - b.start).toBeLessThan(was.end - was.start);
          expect(kept.some((a) => !moves(a, from) && a.status !== 'skipped' && a.start === b.end)).toBe(true);
        }
      }),
    );
  });
});
