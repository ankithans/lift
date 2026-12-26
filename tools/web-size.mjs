import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';

const KB = 1000;
const BUDGET = { '/signin': 156 * KB, '/_app/': 240 * KB };

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = process.argv.includes('--built');
if (!built) {
  const build = spawnSync('npx', ['vite', 'build', '--logLevel', 'error'], { cwd: root, encoding: 'utf8' });
  if (build.status !== 0) {
    console.log(build.stdout + build.stderr);
    process.exit(1);
  }
}
const client = join(root, 'dist/client');
const server = join(root, 'dist/server/assets');
const manifest = readdirSync(server).find((f) => /^_tanstack-start-manifest.*\.js$/.test(f));
const { tsrStartManifest } = await import(pathToFileURL(join(server, manifest)));
const { routes } = tsrStartManifest();
const parentOf = (id) => Object.keys(routes).find((p) => routes[p].children?.includes(id));
const chainOf = (id) => (id ? [...chainOf(parentOf(id)), id] : []);
const wire = (href) =>
  brotliCompressSync(readFileSync(join(client, href)), { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).length;

let over = false;
for (const [route, budget] of Object.entries(BUDGET)) {
  const files = [...new Set(chainOf(route).flatMap((id) => routes[id].preloads ?? []))];
  const sized = files.map((href) => ({ href, bytes: wire(href) })).sort((a, b) => b.bytes - a.bytes);
  const total = sized.reduce((sum, f) => sum + f.bytes, 0);
  const kb = (n) => `${(n / KB).toFixed(1)} KB`;
  console.log(`${route}: ${kb(total)} of code to open it, ${kb(budget)} allowed`);
  if (total > budget || process.argv.includes('--list'))
    for (const f of sized.slice(0, 15)) console.log(`  ${kb(f.bytes)} ${f.href}`);
  over ||= total > budget;
}
if (over) {
  console.log('Load what the first screen does not show when it is opened: import() it.');
  process.exit(1);
}
