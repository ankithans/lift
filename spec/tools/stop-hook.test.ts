// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

// A new worktree of a small repository that holds the real hook and rules that fail unless `node_modules/good` exists.
let dir: string;
let checkout: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' });
const stop = () => spawnSync('node', [join(checkout, 'tools/stop-hook.mjs')], { encoding: 'utf8' });
const write = (file: string) => writeFileSync(join(checkout, file), 'changed');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lift-stop-hook-'));
  const main = join(dir, 'main');
  mkdirSync(join(main, 'tools'), { recursive: true });
  cpSync('tools/stop-hook.mjs', join(main, 'tools/stop-hook.mjs'));
  writeFileSync(
    join(main, 'tools/check.mjs'),
    `import { existsSync } from 'node:fs';
     if (!process.argv.includes('--fast') || !existsSync('node_modules/good')) throw 'a rule is broken';`,
  );
  writeFileSync(join(main, '.gitignore'), 'node_modules\n*.log');
  git(dir, 'init', '-q', main);
  writeFileSync(join(main, 'kept.log'), 'committed, though .gitignore names it');
  git(main, 'add', '--force', '.');
  git(main, 'commit', '-qm', 'start');
  checkout = join(dir, 'worktree');
  git(main, 'worktree', 'add', '-q', '--detach', checkout);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

test('an agent may stop where nothing is installed and nothing changed, with a line that says what was skipped', () => {
  const { status, stdout } = stop();
  expect(status).toBe(0);
  expect(JSON.parse(stdout).systemMessage).toMatch(/^Skipped .*check\.mjs/);
});

test.each([
  [
    'a new branch, renamed',
    [
      ['checkout', '-qb', 'one'],
      ['branch', '-m', 'two'],
    ],
  ],
  [
    'a branch set again',
    [
      ['checkout', '-qb', 'one'],
      ['checkout', '-qB', 'one', 'next'],
    ],
  ],
  ['a reset', [['reset', '-q', '--hard', 'next']]],
  ['a fast-forward merge', [['merge', '-q', '--ff-only', 'next']]],
  ['a fast-forward pull', [['pull', '-q', '--ff-only', '../main', 'next']]],
])('an agent may stop after only taking commits that already existed: %s', (_, moves) => {
  git(join(dir, 'main'), 'checkout', '-qb', 'next');
  git(join(dir, 'main'), 'commit', '-q', '--allow-empty', '-m', 'made elsewhere');
  for (const move of moves) git(checkout, ...move);
  expect(stop().status).toBe(0);
});

test('an agent may stop in a repository that was set up by hand', () => {
  checkout = join(dir, 'by-hand');
  git(dir, 'init', '-q', '-b', 'main', checkout);
  git(checkout, 'fetch', '-q', join(dir, 'main'), 'HEAD');
  git(checkout, 'checkout', '-qb', 'main', 'FETCH_HEAD');
  expect(stop().status).toBe(0);
});

test.each([
  ['a new file', () => write('code.ts')],
  ['an edited file', () => write('.gitignore')],
  [
    'a commit made here',
    () => (write('code.ts'), git(checkout, 'add', '.'), git(checkout, 'commit', '-qm', 'Fast-forward')),
  ],
  ['an edited file that .gitignore names', () => write('kept.log')],
  ['a deleted file', () => rmSync(join(checkout, 'kept.log'))],
  ['no record of what was done here', () => git(checkout, 'reflog', 'expire', '--expire=now', '--all')],
  [
    'a new file that git is set to hide',
    () => (git(checkout, 'config', 'status.showUntrackedFiles', 'no'), write('code.ts')),
  ],
  [
    'a commit under a name of its own',
    () => {
      write('code.ts');
      git(checkout, 'add', '.');
      vi.stubEnv('GIT_REFLOG_ACTION', 'automation');
      git(checkout, 'commit', '-qm', 'fix');
    },
  ],
  [
    'an edit hidden with --assume-unchanged',
    () => (git(checkout, 'update-index', '--assume-unchanged', '.gitignore'), write('.gitignore')),
  ],
  [
    'an edit hidden with --skip-worktree',
    () => (git(checkout, 'update-index', '--skip-worktree', '.gitignore'), write('.gitignore')),
  ],
])('an agent is told what to run once, then may stop, where nothing is installed: %s', (_, arrange) => {
  arrange();
  const { status, stderr } = stop();
  expect(status).toBe(2);
  expect(stderr).toContain(`cd '${checkout}' && bun install --frozen-lockfile && node tools/check.mjs --fast`);
  expect(stop().status).toBe(0);
  writeFileSync(join(checkout, 'code.ts'), 'changed again');
  expect(stop().status).toBe(2);
  expect(stop().status).toBe(0);
});

test('with packages, an agent is sent back every time the rules fail, and may stop when they pass', () => {
  mkdirSync(join(checkout, 'node_modules'));
  for (const _ of [1, 2]) {
    expect(stop().status).toBe(2);
    expect(stop().stderr).toContain('a rule is broken');
  }
  mkdirSync(join(checkout, 'node_modules/good'));
  write('code.ts');
  expect(stop().status).toBe(0);
});
