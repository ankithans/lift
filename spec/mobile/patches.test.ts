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
writeFileSync(join(import.meta.dir, 'run.json'), JSON.stringify({ args: process.argv.slice(2), convex: process.env.LIFT_CONVEX ?? '', path: process.env.PATH }));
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
  for (const f of ['patches.mjs', 'android.mjs', 'memory.mjs']) copyFileSync(new URL(f, tools), join(root, 'tools', f));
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

const android = (root: string, args: string[], availableGb = '16') => {
  const { LIFT_CONVEX: _ignored, ...rest } = process.env;
  const env = { ...rest, HOME: root, LIFT_AVAILABLE_GB: availableGb };
  const r = spawnSync('node', [join(root, 'tools/android.mjs'), ...args], { cwd: root, env, encoding: 'utf8' });
  const ran = r.status === 0 ? JSON.parse(readFileSync(join(root, 'run.json'), 'utf8')) : null;
  return { status: r.status, stderr: r.stderr, ran };
};

test('android.mjs builds through exact.mjs, against production only with --prod', () => {
  const { root } = app();
  expect(android(root, ['--no-install']).ran).toMatchObject({ args: ['android', '--no-install'], convex: '' });
  expect(android(root, ['--prod', '--release']).ran).toMatchObject({
    args: ['android', '--release'],
    convex: 'wss://ardent-butterfly-982.convex.cloud',
  });
});

test('a release that does not fit in memory is refused before it starts; --thin-lto needs less', () => {
  const { root } = app();
  for (const kind of ['--release', '--bundle']) {
    const refused = android(root, [kind], '6');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('--thin-lto');
    expect(android(root, [kind, '--thin-lto'], '4').status).toBe(1);
    const thin = android(root, [kind, '--thin-lto'], '6').ran;
    expect(thin.args).toEqual(['android', kind]);
    expect(thin.path.split(':')[0]).toBe(join(root, 'tools/thin-lto'));
    expect(android(root, [kind]).ran.path).not.toContain('thin-lto');
  }
  expect(android(root, ['--no-install'], '1').status).toBe(0);
});

test('the thin build’s cargo changes only the two settings, and runs the real cargo', () => {
  const { root } = app();
  const real = join(root, 'real');
  mkdirSync(real);
  writeFileSync(join(real, 'cargo'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const wrapper = new URL('thin-lto', tools).pathname;
  const settings = ['profile.release.lto="fat"', 'profile.release.codegen-units=1', 'profile.release.codegen-units=16'];
  const out = execFileSync('cargo', ['build', ...settings, 'a b'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${wrapper}/:${wrapper}:${real}:${process.env.PATH}` },
  });
  expect(out.trim().split('\n')).toEqual([
    'build',
    'profile.release.lto="thin"',
    'profile.release.codegen-units=16',
    'profile.release.codegen-units=16',
    'a b',
  ]);
});
