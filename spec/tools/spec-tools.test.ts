// @vitest-environment node
// Several checkouts share one copy of the spec tools (tools/spec-tools.mjs), so these run real processes at once.
import { type ChildProcess, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

const module = new URL('../../tools/spec-tools.mjs', import.meta.url).href;

// Fetches a tool whose program says `good`. It says when it starts to make it, and waits there for the file `go`.
const CHECKOUT = `
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { once } = await import(process.argv[1]);
const [dir, me] = process.argv.slice(2);
const whole = (home) => {
  const program = join(home, 'program');
  return existsSync(program) && readFileSync(program, 'utf8') === 'good';
};
once('tool', (folder, into) => {
  console.log('making');
  while (!existsSync(join(dir, 'go-' + me))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  mkdirSync(into);
  writeFileSync(join(into, 'program'), 'good');
}, whole);
console.log('done');
`;

let dir: string;
let running: { child: ChildProcess; ended: Promise<number | null> }[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lift-spec-tools-'));
  running = [];
});
afterEach(async () => {
  for (const c of running) c.child.kill('SIGKILL');
  await Promise.all(running.map((c) => c.ended));
  rmSync(dir, { recursive: true, force: true });
});

function checkout(me: string) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', CHECKOUT, module, dir, me], {
    env: { ...process.env, LIFT_SPEC_TOOLS: join(dir, 'tools') },
  });
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d: Buffer) => (out += d.toString()));
  const ended = new Promise<number | null>((resolve) => child.on('close', resolve));
  const says = (text: string) => expect.poll(() => out, { timeout: 10_000 }).toContain(text);
  const c = { child, ended, says, out: () => out };
  running.push(c);
  return c;
}

const go = (me: string) => writeFileSync(join(dir, `go-${me}`), '');
const place = () => join(dir, 'tools/tool');
const program = () => readFileSync(join(place(), 'program'), 'utf8');
const damaged = () => {
  mkdirSync(place(), { recursive: true });
  writeFileSync(join(place(), 'program'), 'damaged');
};

test('two checkouts repair one damaged tool: the second takes the first one’s and leaves it in place', async () => {
  damaged();
  const a = checkout('a');
  await a.says('making');
  const b = checkout('b');
  await b.says('waiting for another checkout');
  go('b');
  go('a');
  await a.says('done');
  const first = statSync(place()).ino;
  expect(await Promise.all([a.ended, b.ended])).toEqual([0, 0]);
  expect(b.out()).not.toContain('making');
  expect([statSync(place()).ino, program()]).toEqual([first, 'good']);
  expect(readdirSync(join(dir, 'tools')).filter((f) => f.startsWith('.making-'))).toEqual([]);
}, 20_000);

test('a checkout killed half way holds nobody up and leaves nothing half made in place', async () => {
  const a = checkout('a');
  await a.says('making');
  const b = checkout('b');
  await b.says('waiting for another checkout');
  a.child.kill('SIGKILL');
  await a.ended;
  expect(existsSync(place())).toBe(false);
  await b.says('making');
  go('b');
  expect(await b.ended).toBe(0);
  expect(program()).toBe('good');
}, 20_000);
