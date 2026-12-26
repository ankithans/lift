// What the phone asks Lift before it sends a waiting set (askLift), over Exact's own Convex client: after a
// reconnect the client still gives the answers of the connection before until the new one's arrive.
import { beforeEach, expect, test, vi } from 'vitest';

type Event = { type: string; data: string };
type Init = { exactStream: (event: Event, socket?: object) => unknown };
type Mod = { type: string; queryId: number; udfPath: string };

const at = (n: number) => btoa(String.fromCharCode(n, 0, 0, 0, 0, 0, 0, 0));
const net = {
  title: '',
  emit: (_type: string, _message?: object): void => {},
  frames: [] as { type: string; newVersion: number; modifications: Mod[] }[],
};

/** One connection's server: it answers only when told to, and like Convex's its first Transition is the identity. */
function connection() {
  let version = { querySet: 0, identity: 0, ts: at(0) };
  let clock = 0;
  const go = (end: Partial<typeof version>, modifications: object[] = []) => {
    const endVersion = { ...version, ...end, ts: at(++clock) };
    net.emit('message', { type: 'Transition', startVersion: version, endVersion, modifications });
    version = endVersion;
  };
  return {
    identity: () => go({ identity: 1 }),
    answers: () => {
      for (const f of net.frames.splice(0)) {
        if (f.type !== 'ModifyQuerySet') continue;
        const added = f.modifications.filter((m) => m.type === 'Add');
        const value = (m: Mod) => (m.udfPath === 'workouts:get' ? { title: net.title } : { page: [] });
        go(
          { querySet: f.newVersion },
          added.map((m) => ({
            type: 'QueryUpdated',
            queryId: m.queryId,
            value: value(m),
            logLines: [],
            journal: null,
          })),
        );
      }
    },
  };
}
const settled = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  vi.resetModules();
  net.frames = [];
  vi.stubGlobal('fetch', (_url: string, init: Init) => {
    const socket = { send: (data: string) => void net.frames.push(JSON.parse(data)), close: () => {} };
    net.emit = (type, message) => void init.exactStream({ type, data: JSON.stringify(message ?? {}) }, socket);
    return new Promise(() => {});
  });
});

test('after a reconnect Lift is asked again, not answered from the connection before', async () => {
  const core = await import('../../mobile/data/core.ts');
  const ask = () => core.askLift(core.api.workouts.get, { workoutId: 'w1' as never });
  net.title = 'Bench day';
  core.cx.setAuth('jwt');
  void core.dial();
  net.emit('open');
  let server = connection();
  server.identity();
  expect(core.heardFromLift()).toBe(false);
  const first = ask();
  for (let i = 0; i < 3; i++) {
    server.answers();
    await settled();
  }
  expect(await first).toMatchObject({ title: 'Bench day' });
  expect(core.heardFromLift()).toBe(true);

  net.emit('close');
  net.title = 'Squat day';
  void core.dial();
  expect(core.heardFromLift()).toBe(false);
  net.emit('open');
  server = connection();
  const early = ask();
  server.identity();
  await settled();
  const late = ask();
  for (let i = 0; i < 3; i++) {
    server.answers();
    await settled();
  }
  expect(await early).toMatchObject({ title: 'Squat day' });
  expect(await late).toMatchObject({ title: 'Squat day' });
});

test('a question still open while other answers arrive is not given up', async () => {
  const core = await import('../../mobile/data/core.ts');
  net.title = 'Bench day';
  core.cx.setAuth('jwt');
  void core.dial();
  net.emit('open');
  const server = connection();
  server.identity();
  const screen = (rev: number) =>
    void Promise.resolve(core.read(rev, core.api.profile.me, {}, (x) => x)).catch(() => {});
  screen(1);
  const asked = core.askLift(core.api.workouts.get, { workoutId: 'w1' as never });
  for (let rev = 2; rev < 8; rev++) {
    screen(rev);
    await settled();
  }
  for (let rev = 8; rev < 14; rev++) {
    server.answers();
    screen(rev);
    await settled();
  }
  expect(await asked).toMatchObject({ title: 'Bench day' });
});
