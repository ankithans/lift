// Claude Code's Stop hook (.claude/settings.json): an agent that is about to stop runs the fast rules first, and exit 2
// sends it back with what failed. The rules need this checkout's packages. Where none are installed and nothing was
// changed here, the agent worked somewhere else: it may stop, and a line says what was skipped.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });

/** Whether a file here differs from HEAD, or HEAD ever moved here by more than taking a commit that already existed. */
function changed() {
  const took =
    /^((checkout|reset): moving .*|branch: (Reset to|Created from) .*|Branch: renamed .*|clone: from .*|(pull|merge)\b.*: Fast-forward)?$/;
  const moves = git('reflog', '--format=%gs'); // A new worktree has one empty line; nothing at all means no record.
  return (
    moves === '' ||
    !moves.split('\n').every((move) => took.test(move)) ||
    git('status', '--porcelain', '--untracked-files=normal') !== '' ||
    /^[^H]/m.test(git('ls-files', '-v')) // Git was told not to look at a file.
  );
}

const installed = existsSync(join(root, 'node_modules'));
if (!installed && !changed()) {
  console.log(
    JSON.stringify({ systemMessage: 'Skipped tools/check.mjs: no packages installed and nothing changed here.' }),
  );
} else {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['tools/check.mjs', '--fast'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (status !== 0) {
    if (!installed) console.error('No packages are installed here: run `bun install --frozen-lockfile` first.');
    console.error(`${stdout}${stderr}\ntools/check.mjs fails: fix these before stopping (npm run gate is done).`);
    process.exit(2);
  }
}
