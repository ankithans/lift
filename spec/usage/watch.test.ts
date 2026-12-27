import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { watch } from '../../tools/usage-watch.mjs';

const at = (iso: string) => Date.parse(iso);
const meter = (io: [day: number, month: number], calls: [number, number] = [6000, 60_000]) => {
  const used = ([current_day, current_month]: [number, number]) => ({ usage: { current_day, current_month } });
  return {
    metrics: {
      databaseIoGb: used(io),
      functionCalls: used(calls),
      actionComputeConvexGbHours: used([0.01, 0.1]),
      actionComputeNodeJsGbHours: used([0, 0]),
      dataEgressGb: used([0, 0]),
      searchQueryGb: used([0, 0]),
    },
    seedStatus: 'complete',
  };
};
const warned = (usage: unknown, now: number) => watch(usage, now).warnings.map((w) => w.split(':')[0]);
const IO = 'database reads and writes';

test('an ordinary day of an ordinary month says nothing', () => {
  expect(warned(meter([0.012, 0.12]), at('2027-01-10T23:20:00Z'))).toEqual([]);
  expect(warned(meter([0.03, 0.03]), at('2027-01-01T11:40:00Z'))).toEqual([]);
});

test('December 2026 would have warned on its first day, three weeks before Convex switched Lift off', () => {
  expect(warned(meter([0.12, 0.12]), at('2026-12-01T23:20:00Z'))).toEqual([IO]);
});

test('a slow leak warns by its pace, and half a month used warns by itself', () => {
  expect(warned(meter([0.022, 0.09]), at('2027-01-05T00:00:00Z'))).toEqual([IO]);
  expect(warned(meter([0.02, 0.045], [6000, 12_000]), at('2027-01-03T00:00:00Z'))).toEqual([IO]);
  expect(warned(meter([0.02, 0.045], [6000, 12_000]), at('2027-01-02T23:20:00Z'))).toEqual([]);
  expect(warned(meter([0.018, 0.51]), at('2027-01-29T00:00:00Z'))).toEqual([IO]);
});

test('each limit is watched on its own', () => {
  expect(warned(meter([0.01, 0.1], [60_000, 90_000]), at('2027-01-10T00:00:00Z'))).toEqual(['function calls']);
});

test.each(['pending', 'partial', 'failed'])('a count Convex calls %s is a warning, however low', (seedStatus) => {
  expect(watch({ ...meter([0, 0]), seedStatus }, at('2027-01-10T00:00:00Z')).warnings).toHaveLength(1);
});

test('a meter that no longer has what is watched is an error, not silence', () => {
  expect(() => watch({ metrics: {}, seedStatus: 'complete' }, at('2027-01-10T00:00:00Z'))).toThrow('databaseIoGb');
});

test('the command fails the run and names the limit', () => {
  const run = (usage: unknown) =>
    spawnSync(process.execPath, [join(process.cwd(), 'tools/usage-watch.mjs')], {
      input: JSON.stringify(usage),
      encoding: 'utf8',
    });
  expect(run(meter([0, 0], [0, 0]))).toMatchObject({ status: 0 });
  const loud = run(meter([0.6, 0.6]));
  expect(loud.status).toBe(1);
  expect(loud.stdout).toContain(`::error title=Convex's free month is going fast::${IO}: 60.0% of a free month today`);
});
