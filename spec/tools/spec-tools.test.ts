// @vitest-environment node
import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process';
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
import { constants, zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test } from 'vitest';

const module = new URL('../../tools/spec-tools.mjs', import.meta.url).href;

const FETCH_ONCE_TOLD_TO = `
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
  const child = spawn(process.execPath, ['--input-type=module', '-e', FETCH_ONCE_TOLD_TO, module, dir, me], {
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

test('an archive that stops after Lean’s programs, or is damaged, is refused, though tar alone would take it', () => {
  mkdirSync(join(dir, 'lean/bin'), { recursive: true });
  for (const name of ['lean', 'lake']) writeFileSync(join(dir, 'lean/bin', name), name.repeat(100_000));
  const END_OF_TAR = 1024;
  const tar = execFileSync('tar', ['-b', '1', '-cf', '-', '-C', dir, 'lean'], { maxBuffer: 1 << 24 });
  const pack = (bytes: Uint8Array) => zstdCompressSync(bytes, { params: { [constants.ZSTD_c_checksumFlag]: 1 } });
  const unpack = (name: string, bytes: Uint8Array) => {
    writeFileSync(join(dir, name), bytes);
    const call = `(await import(process.argv[1])).unpackZstd(process.argv[2], process.argv[3]);`;
    const args = ['--input-type=module', '-e', call, module, join(dir, name), join(dir, `${name}-out`)];
    return spawnSync(process.execPath, args).status;
  };
  expect(unpack('whole', pack(tar))).toBe(0);
  expect(readdirSync(join(dir, 'whole-out/bin')).sort()).toEqual(['lake', 'lean']);
  expect(unpack('stopped', pack(tar.subarray(0, -END_OF_TAR)))).toBe(1);
  const damaged = pack(tar);
  damaged.writeUInt8(damaged.at(-1)! ^ 0xff, damaged.length - 1);
  expect(unpack('damaged', damaged)).toBe(1);
});
