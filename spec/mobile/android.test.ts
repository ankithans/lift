import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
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

const script = new URL('../../mobile/tools/android.mjs', import.meta.url);

const FAKE_EXACT = `import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const app = import.meta.dir;
const link = join(app, '.exact/checkout');
const chosen = realpathSync(process.env.EXACT ?? join(app, 'seed'));
mkdirSync(join(app, '.exact'), { recursive: true });
try { if (lstatSync(link)) rmSync(link); } catch {}
symlinkSync(chosen, link);
if (process.argv.includes('android'))
  writeFileSync(join(app, 'android-run.json'), JSON.stringify({ exact: process.env.EXACT, link: realpathSync(link) }));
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
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lift-android-')));
  made.push(root);
  mkdirSync(join(root, 'tools'));
  mkdirSync(join(root, 'patches'));
  copyFileSync(script, join(root, 'tools/android.mjs'));
  writeFileSync(join(root, 'exact.mjs'), FAKE_EXACT);
  writeFileSync(join(root, 'patches/x.patch'), PATCH);
  return { root, seed: checkout(root, 'seed'), other: checkout(root, 'other') };
}

const build = (root: string, env: Record<string, string> = {}) => {
  const { EXACT: _ignored, ...rest } = process.env;
  return spawnSync('node', [join(root, 'tools/android.mjs'), '--no-install'], {
    cwd: root,
    env: { ...rest, ...env },
    encoding: 'utf8',
  });
};
const ran = (root: string) => JSON.parse(readFileSync(join(root, 'android-run.json'), 'utf8'));
const text = (dir: string) => readFileSync(join(dir, 'x.txt'), 'utf8');

test('with no checkout linked yet, exact.mjs links one first and the patches go on it', () => {
  const { root, seed } = app();
  expect(existsSync(join(root, '.exact/checkout'))).toBe(false);
  const r = build(root);
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
  expect(text(seed)).toBe('new\n');
  expect(ran(root)).toEqual({ exact: seed, link: seed });
});

test('EXACT= naming another checkout gets the patches, and the build runs against it', () => {
  const { root, seed, other } = app();
  mkdirSync(join(root, '.exact'));
  symlinkSync(seed, join(root, '.exact/checkout'));
  const r = build(root, { EXACT: other });
  expect(r.status).toBe(0);
  expect(text(other)).toBe('new\n');
  expect(text(seed)).toBe('old\n');
  expect(ran(root)).toEqual({ exact: other, link: other });
});
