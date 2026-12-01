// Applies patches/ to the Exact checkout (EXACT=, else .exact/checkout): app.json's before_build runs it before
// every build verb, and CI once Exact is cloned. An applied patch is skipped; one that applies neither way stops it.
import { execFileSync } from 'node:child_process';
import { readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function applyPatches(app, checkout) {
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'pipe' });
  const names = readdirSync(join(app, 'patches'))
    .filter((f) => f.endsWith('.patch'))
    .sort();
  for (const name of names) {
    const patch = join(app, 'patches', name);
    try {
      git('apply', '--reverse', '--check', patch);
      continue;
    } catch {
      console.error(`patches/${name} is not on the Exact checkout yet`);
    }
    try {
      git('apply', patch);
      console.error(`applied patches/${name} to the Exact checkout`);
    } catch (e) {
      throw new Error(
        `patches/${name} does not apply to the Exact checkout (${checkout}): ${String(e.stderr).trim()}\nUpdate the patch, or drop it if Exact has taken the fix.`,
        { cause: e },
      );
    }
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const app = join(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    applyPatches(app, realpathSync(process.env.EXACT || join(app, '.exact/checkout')));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
