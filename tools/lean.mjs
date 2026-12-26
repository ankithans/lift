// Checks the Lean proofs in spec/lean (spec/README.md): builds them, where any `sorry` or warning
// fails, then runs spec/lean/agree.test.ts, which holds the Lean model to the TypeScript it
// models. elan and the Lean that spec/lean/lean-toolchain names are fetched the first time
// (tools/spec-tools.mjs).
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { elan, root } from './spec-tools.mjs';

const dir = join(root, 'spec/lean');
const env = elan();
const build = spawnSync('lake', ['build'], { cwd: dir, env, stdio: 'inherit' });
if (build.status !== 0) {
  console.log('lean: FAILED (a proof does not check)');
  process.exit(1);
}
const agree = spawnSync('npx', ['vitest', 'run', '-c', 'spec/lean/vitest.config.ts'], {
  cwd: root,
  env: { ...process.env, LIFT_PUSHREST: join(dir, '.lake/build/bin/pushrest') },
  stdio: 'inherit',
});
console.log(agree.status === 0 ? 'lean: ok' : 'lean: FAILED (the model and the TypeScript disagree)');
process.exit(agree.status === 0 ? 0 : 1);
