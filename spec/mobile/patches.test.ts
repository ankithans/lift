import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

const tools = new URL('../../mobile/tools/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('../../mobile/app.json', import.meta.url), 'utf8'));

const FAKE_EXACT = `import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
writeFileSync(join(import.meta.dir, 'run.json'), JSON.stringify({ args: process.argv.slice(2), convex: process.env.LIFT_CONVEX ?? '' }));
`;

const PATCH = `diff --git a/x.txt b/x.txt
--- a/x.txt
+++ b/x.txt
@@ -1 +1 @@
-old
+new
`;

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function checkout(root: string, name: string) {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'x.txt'), 'old\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return realpathSync(dir);
}

function app() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lift-patches-')));
  made.push(root);
  mkdirSync(join(root, 'tools'));
  mkdirSync(join(root, 'patches'));
  for (const f of ['patches.mjs', 'android.mjs']) copyFileSync(new URL(f, tools), join(root, 'tools', f));
  writeFileSync(join(root, 'exact.mjs'), FAKE_EXACT);
  writeFileSync(join(root, 'patches/x.patch'), PATCH);
  return { root, seed: checkout(root, 'seed'), other: checkout(root, 'other') };
}

const patch = (root: string, env: Record<string, string> = {}) => {
  const { EXACT: _ignored, ...rest } = process.env;
  return spawnSync('node', [join(root, 'tools/patches.mjs')], {
    cwd: root,
    env: { ...rest, ...env },
    encoding: 'utf8',
  });
};
const text = (dir: string) => readFileSync(join(dir, 'x.txt'), 'utf8');

test('every build verb applies patches/ first: app.json names the one helper as before_build', () => {
  expect(manifest.before_build).toEqual(['node', 'tools/patches.mjs']);
});

test('the patches go on the checkout exact.mjs chose (EXACT=), once, and a second run changes nothing', () => {
  const { root, seed, other } = app();
  mkdirSync(join(root, '.exact'));
  symlinkSync(seed, join(root, '.exact/checkout'));
  expect(patch(root, { EXACT: other }).status).toBe(0);
  expect(text(other)).toBe('new\n');
  expect(text(seed)).toBe('old\n');
  expect(patch(root, { EXACT: other }).status).toBe(0);
  expect(text(other)).toBe('new\n');
});

test('without EXACT= the linked checkout gets them (CI links it before building)', () => {
  const { root, seed } = app();
  mkdirSync(join(root, '.exact'));
  symlinkSync(seed, join(root, '.exact/checkout'));
  expect(patch(root).status).toBe(0);
  expect(text(seed)).toBe('new\n');
});

test('a patch that applies neither way stops the build and says which', () => {
  const { root, seed } = app();
  writeFileSync(join(seed, 'x.txt'), 'other\n');
  const r = patch(root, { EXACT: seed });
  expect(r.status).toBe(1);
  expect(r.stderr).toContain('patches/x.patch does not apply');
});

test('android.mjs builds through exact.mjs, against production only with --prod', () => {
  const { root } = app();
  const run = (...args: string[]) => {
    const { LIFT_CONVEX: _ignored, ...rest } = process.env;
    expect(spawnSync('node', [join(root, 'tools/android.mjs'), ...args], { cwd: root, env: rest }).status).toBe(0);
    return JSON.parse(readFileSync(join(root, 'run.json'), 'utf8'));
  };
  expect(run('--no-install')).toEqual({ args: ['android', '--no-install'], convex: '' });
  expect(run('--prod', '--release')).toEqual({
    args: ['android', '--release'],
    convex: 'wss://ardent-butterfly-982.convex.cloud',
  });
});
