import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const shared = join(app, '..', 'shared');
const out = join(app, 'data/shared.gen.ts');

const files = readdirSync(shared)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .sort();
for (const f of files) {
  if (/^import\s/m.test(readFileSync(join(shared, f), 'utf8')))
    throw new Error(`shared/${f} imports another module: shared code stands alone, so the app can copy it`);
}
const text = files.map((f) => readFileSync(join(shared, f), 'utf8').trimEnd()).join('\n\n') + '\n';

if (process.argv.includes('--check')) {
  if ((existsSync(out) ? readFileSync(out, 'utf8') : '') !== text) {
    console.error('mobile/data/shared.gen.ts is stale: run node mobile/tools/shared.mjs');
    process.exit(1);
  }
} else {
  writeFileSync(out, text);
}
