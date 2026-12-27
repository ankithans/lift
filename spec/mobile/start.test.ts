import { getFunctionName, type FunctionReference } from 'convex/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const lift = vi.hoisted(() => ({
  sent: [] as string[],
  connected: true,
  answers: [] as ((id: string) => void)[],
  drop: () => {},
}));

vi.mock('../../mobile/node_modules/@exact/convex/index.ts', () => {
  class ConvexFailure extends Error {
    constructor(
      message: string,
      readonly data?: unknown,
      readonly again?: string,
    ) {
      super(message);
    }
  }
  return {
    ConvexFailure,
    convex: () => ({
      setAuth: () => {},
      query: () => {
        if (!lift.connected) throw new ConvexFailure('Not connected to Convex');
        return null;
      },
      mutation: async (ref: FunctionReference<'mutation'>) => {
        if (!lift.connected) throw new ConvexFailure('Not connected to Convex: the mutation was not sent.');
        lift.sent.push(getFunctionName(ref));
        return await new Promise<string>((answer, fail) => {
          lift.answers.push(answer);
          lift.drop = () => fail(new ConvexFailure('connection lost', undefined, 'handle'));
        });
      },
    }),
  };
});

const OFFLINE = 'The workout hasn’t started. Can’t reach Lift. Check your connection and try again.';
const SILENT = 'The workout hasn’t started. Lift isn’t answering. Check your connection and try again.';
const UNCONFIRMED = 'Lift didn’t answer in time, so the workout may have started. Tapping Start again is safe.';

async function load() {
  vi.resetModules();
  const core = await import('../../mobile/data/core.ts');
  const { startWorkout } = await import('../../mobile/data/start.ts');
  return { ...core, startWorkout };
}

beforeEach(() => {
  vi.useFakeTimers();
  lift.sent = [];
  lift.answers = [];
  lift.connected = true;
});
afterEach(() => vi.useRealTimers());

test('without a connection, a start fails at once and says the workout has not started', async () => {
  const { startWorkout } = await load();
  lift.connected = false;
  expect(await startWorkout({})).toEqual({ ok: false, error: OFFLINE });
  expect(lift.sent).toEqual([]);
});

test('a start that was sent and not answered gives up after 8 seconds without saying it did not start', async () => {
  const { startWorkout } = await load();
  let first: unknown = 'waiting';
  void startWorkout({}).then((r) => (first = r));
  await vi.advanceTimersByTimeAsync(7900);
  expect(first).toBe('waiting');
  await vi.advanceTimersByTimeAsync(200);
  expect(first).toEqual({ ok: false, error: UNCONFIRMED });

  const second = startWorkout({});
  await vi.advanceTimersByTimeAsync(0);
  lift.answers.forEach((answer) => answer('w1'));
  expect(await second).toEqual({ ok: true, error: '' });
  expect(lift.sent).toEqual(['workouts:start', 'workouts:start']);
});

test('a start whose connection drops before the answer does not say it did not start', async () => {
  const { startWorkout } = await load();
  const start = startWorkout({});
  await vi.advanceTimersByTimeAsync(100);
  lift.drop();
  expect(await start).toEqual({ ok: false, error: UNCONFIRMED });
  expect(lift.sent).toEqual(['workouts:start']);
});

test('a start given up on while the session was still opening is never sent later', async () => {
  const { startWorkout, holdSession, openSession } = await load();
  holdSession();
  const start = startWorkout({});
  await vi.advanceTimersByTimeAsync(8000);
  expect(await start).toEqual({ ok: false, error: SILENT });
  openSession();
  await vi.advanceTimersByTimeAsync(1000);
  expect(lift.sent).toEqual([]);
});

test('a start that waited 8 seconds for Lift is not sent once Lift is there', async () => {
  const { startWorkout } = await load();
  expect(await startWorkout({}, 8000)).toEqual({ ok: false, error: SILENT });
  expect(lift.sent).toEqual([]);
});

test('a start that waited less than nothing, the date set back meanwhile, is not sent', async () => {
  const { startWorkout } = await load();
  expect(await startWorkout({}, -60_000)).toEqual({ ok: false, error: SILENT });
  expect(lift.sent).toEqual([]);
});

test('a start that waited 5 seconds for Lift has 3 left', async () => {
  const { startWorkout } = await load();
  let first: unknown = 'waiting';
  void startWorkout({}, 5000).then((r) => (first = r));
  await vi.advanceTimersByTimeAsync(2900);
  expect(first).toBe('waiting');
  await vi.advanceTimersByTimeAsync(200);
  expect(first).toEqual({ ok: false, error: UNCONFIRMED });
});
