// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

// A new worktree of a small repository that holds the real hook and rules that always fail, as they do without packages.
let dir: string;
let checkout: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' });
const stop = () => spawnSync('node', [join(checkout, 'tools/stop-hook.mjs')], { encoding: 'utf8' });
const edit = () => writeFileSync(join(checkout, 'code.ts'), 'changed');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lift-stop-hook-'));
  const main = join(dir, 'main');
  mkdirSync(join(main, 'tools'), { recursive: true });
  cpSync('tools/stop-hook.mjs', join(main, 'tools/stop-hook.mjs'));
  writeFileSync(join(main, 'tools/check.mjs'), 'console.log("a rule is broken"); process.exit(1);');
  writeFileSync(join(main, '.gitignore'), 'node_modules');
  git(dir, 'init', '-q', main);
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'start');
  checkout = join(dir, 'worktree');
  git(main, 'worktree', 'add', '-q', '--detach', checkout);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('an agent may stop where nothing is installed and nothing changed, and hears what was skipped', () => {
  const { status, stdout } = stop();
  expect(status).toBe(0);
  expect(JSON.parse(stdout).systemMessage).toMatch(/^Skipped .*check\.mjs/);
});

test.each([
  ['a new or edited file', edit],
  ['a commit made here', () => (edit(), git(checkout, 'add', '.'), git(checkout, 'commit', '-qm', 'unchecked'))],
  ['packages installed', () => mkdirSync(join(checkout, 'node_modules'))],
])('an agent is sent back when the rules fail: %s', (_, arrange) => {
  arrange();
  const { status, stderr } = stop();
  expect(status).toBe(2);
  expect(stderr).toContain('a rule is broken');
});
