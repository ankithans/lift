// Claude Code's Stop hook (.claude/settings.json): an agent that is about to stop runs the fast rules first, and exit 2
// sends it back with what failed. The rules need this checkout's packages. Without them the hook cannot tell good code
// from bad, so it says what to run and, the next time, lets the agent go: it may have worked somewhere else.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Claude Code's word that a Stop hook has already sent this agent back since it was last asked for something. */
function sentBack() {
  try {
    return JSON.parse(readFileSync(0, 'utf8')).stop_hook_active === true;
  } catch {
    return false;
  }
}

if (!existsSync(join(root, 'node_modules'))) {
  if (sentBack()) {
    console.log(JSON.stringify({ systemMessage: 'Skipped tools/check.mjs: no packages are installed here.' }));
    process.exit(0);
  }
  console.error(
    `No packages are installed here, so nothing was checked. If you changed or committed a file in this checkout, run this and fix what it reports:\n  cd '${root}' && bun install --frozen-lockfile && node tools/check.mjs --fast\nIf you changed nothing here, just stop.`,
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
