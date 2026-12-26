// Claude Code's Stop hook (.claude/settings.json): an agent that is about to stop runs the fast rules first, and exit 2
// sends it back with what failed. The rules need this checkout's packages. Without them, an agent is told what to run,
// once for each state of the files and commits here; it may stop where nothing was changed, since it worked elsewhere.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (args, env = {}) =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

/** The files here as Git would commit them all. An index of its own sees what this checkout's index was told to hide. */
function filesNow() {
  const dir = mkdtempSync(join(tmpdir(), 'lift-stop-hook-'));
  try {
    const env = { GIT_INDEX_FILE: join(dir, 'index') };
    git(['read-tree', 'HEAD'], env); // Files that are committed and in .gitignore too.
    git(['add', '--all', '.'], env);
    return git(['write-tree'], env).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Whether HEAD ever moved here by more than taking a commit that already existed. */
function commitsMade() {
  const took =
    /^((checkout|reset): moving .*|branch: (Reset to|Created from) .*|Branch: renamed .*|clone: from .*|(pull|merge)\b.*: Fast-forward)?$/;
  const moves = git(['reflog', '--format=%gs']); // A new worktree has one empty line; nothing at all means no record.
  return moves === '' || !moves.split('\n').every((move) => took.test(move));
}

function skip(why) {
  console.log(
    JSON.stringify({ systemMessage: `Skipped tools/check.mjs: no packages are installed here, and ${why}.` }),
  );
  process.exit(0);
}

if (!existsSync(join(root, 'node_modules'))) {
  const [head, committed] = git(['rev-parse', 'HEAD', 'HEAD^{tree}']).split('\n');
  const files = filesNow();
  if (files === committed && !commitsMade()) skip('nothing changed here');
  const told = resolve(root, git(['rev-parse', '--git-path', 'lift-stop-hook']).trim());
  const state = `${head} ${files}`;
  if (existsSync(told) && readFileSync(told, 'utf8') === state) skip('an agent was already told to check what changed');
  writeFileSync(told, state);
  console.error(
    `This checkout has changes or commits of its own, and no packages to check them with. Run this, and fix what it reports:\n  cd '${root}' && bun install --frozen-lockfile && node tools/check.mjs --fast\nIf you changed nothing here, you may stop.`,
  );
  process.exit(2);
}

const { status, stdout, stderr } = spawnSync(process.execPath, ['tools/check.mjs', '--fast'], {
  cwd: root,
  encoding: 'utf8',
});
if (status !== 0) {
  console.error(`${stdout}${stderr}\ntools/check.mjs fails: fix these before stopping (npm run gate is done).`);
  process.exit(2);
}
