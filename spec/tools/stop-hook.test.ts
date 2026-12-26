// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

// A checkout that holds the real hook, and rules that fail unless `node_modules/good` exists.
let checkout: string;
const stop = (input: string) =>
  spawnSync('node', [join(checkout, 'tools/stop-hook.mjs')], { encoding: 'utf8', input, cwd: tmpdir() });
const first = '{"stop_hook_active":false}';
const again = '{"stop_hook_active":true}';

beforeEach(() => {
  checkout = mkdtempSync(join(tmpdir(), 'lift-stop-hook-'));
  mkdirSync(join(checkout, 'tools'));
  cpSync('tools/stop-hook.mjs', join(checkout, 'tools/stop-hook.mjs'));
  writeFileSync(
    join(checkout, 'tools/check.mjs'),
    `import { existsSync } from 'node:fs';
     if (!process.argv.includes('--fast') || !existsSync('node_modules/good')) throw 'a rule is broken';`,
  );
});
afterEach(() => rmSync(checkout, { recursive: true, force: true }));

test('without packages an agent is told once what to run, then may stop, with a line that says what was skipped', () => {
  for (const input of [first, '', 'not JSON']) {
    const { status, stderr } = stop(input);
    expect(status).toBe(2);
    expect(stderr).toContain(`cd '${checkout}' && bun install --frozen-lockfile && node tools/check.mjs --fast`);
  }
  const { status, stdout } = stop(again);
  expect(status).toBe(0);
  expect(JSON.parse(stdout).systemMessage).toMatch(/^Skipped .*check\.mjs/);
});

test('with packages an agent is sent back every time the rules fail', () => {
  mkdirSync(join(checkout, 'node_modules'));
  for (const input of [first, again]) {
    const { status, stderr } = stop(input);
    expect(status).toBe(2);
    expect(stderr).toContain('a rule is broken');
  }
});

test('with packages an agent may stop when the rules pass', () => {
  mkdirSync(join(checkout, 'node_modules/good'), { recursive: true });
  for (const input of [first, again]) expect(stop(input).status).toBe(0);
});
