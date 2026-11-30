// The app's rules that a compiler does not already enforce, as checks (AGENTS.md lists each beside
// what enforces it). Every failure is reported in one run. A rule that existing code still breaks
// is a ratchet: tools/check-baseline.json holds the count, which may fall and never rise.
//
//   node tools/check.mjs            check
//   node tools/check.mjs --ratchet  lower the baseline to today's counts (never raises it)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const baselineFile = join(app, 'tools/check-baseline.json');
const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
const GENERATED = new Set(['data/api.gen.ts', 'app.contract.d.ts']);

const files = (dir, ext) =>
  readdirSync(join(app, dir), { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext))
    .map((e) => relative(app, join(app, dir, e.name)))
    .filter((f) => !GENERATED.has(f));
const contracts = [...files('.', '.contract'), ...files('screens', '.contract')];
const data = [...files('.', '.ts').filter((f) => f !== 'server.ts'), ...files('data', '.ts')];
const read = (f) => readFileSync(join(app, f), 'utf8');

const failures = [];
const counts = {};
/** A rule every line must keep: each breach fails, naming the fix. */
function rule(id, list, test, fix) {
  for (const file of list) {
    read(file)
      .split('\n')
      .forEach((line, i) => {
        if (test(line, file)) failures.push(`${file}:${i + 1}: ${id}: ${fix}`);
      });
  }
}
/** The lines inside an `svg`, whose sizes are the drawing's own units, not the page's type. */
function inSvg(lines) {
  let svg = -1;
  return lines.map((line) => {
    const indent = line.length - line.trimStart().length;
    if (svg >= 0 && line.trim() && indent <= svg) svg = -1;
    const inside = svg >= 0;
    if (/^\s*svg\b/.test(line)) svg = indent;
    return inside;
  });
}
/** A rule old code still breaks: the count may not rise past the baseline. */
function ratchet(id, list, test, fix) {
  const hits = [];
  for (const file of list) {
    const lines = read(file).split('\n'),
      svg = inSvg(lines);
    lines.forEach((line, i) => {
      if (!svg[i] && test(line, file)) hits.push(`${file}:${i + 1}`);
    });
  }
  counts[id] = hits.length;
  const allowed = baseline[id] ?? 0;
  if (hits.length > allowed)
    failures.push(
      `${id}: ${hits.length} now, ${allowed} allowed: ${fix}\n    ${hits.slice(-Math.min(5, hits.length - allowed)).join('\n    ')}`,
    );
}

// 1. Exact's own limit: a source file of at most 1,500 lines. Split by screen, into a new file.
for (const file of [...contracts, ...data, 'server.ts']) {
  const n = read(file).split('\n').length;
  if (n > 1500)
    failures.push(`${file}: file-length: ${n} lines, over 1,500: move a screen or a part into its own file`);
}

// 2. The app reaches Lift through data/core.ts alone: Convex's client, one socket, typed (api.gen.ts).
rule(
  'one-door',
  data.filter((f) => f !== 'data/core.ts'),
  (l) => /\bfetch\(|\bcx\.(query|mutation|action)\(/.test(l),
  'call read/mutate/act/write from data/core.ts, which type the call and word its failure',
);
rule(
  'no-legacy-tools',
  data,
  (l) => /\blegacy(Tool|Write|WriteWith)\b|\bLEGACY\b/.test(l),
  'MCP tool names are gone: call the Convex function from api.gen.ts with read/mutate/act/write',
);
rule(
  'no-escape-hatch',
  data,
  (l) => /\bas unknown as\b|\bas any\b|: any\b/.test(l),
  "type it: api.gen.ts has every result's type, Result<'source'> every reply's",
);

// 3. Sources are named for their area, so two files never declare the same one.
const PREFIX = {
  'data/today.ts': ['today'],
  'data/plan.ts': ['plan', 'rhythm'],
  'data/train.ts': ['train', 'program', 'day'],
  'data/workout.ts': ['workout'],
  'data/progress.ts': ['progress'],
  'data/history.ts': ['history', 'session'],
  'data/library.ts': ['library', 'exercise'],
  'data/settings.ts': ['settings'],
  'data/music.ts': ['music'],
  'data/account.ts': ['account', 'live', 'activeBrief'],
};
for (const [file, prefixes] of Object.entries(PREFIX)) {
  const pick = /Pick<\s*Sources,([^>]*)>/s.exec(read(file))?.[1] ?? '';
  for (const [, name] of pick.matchAll(/'(\w+)'/g)) {
    if (!prefixes.some((p) => name === p || name.startsWith(p)))
      failures.push(`${file}: source-prefix: '${name}' must start with ${prefixes.join(' or ')}`);
  }
}

// 4. Queries are live: nothing polls Lift and nothing bumps a refresh counter after a write.
rule(
  'no-refresh-counter',
  contracts,
  (l) => /\bchanged\b\s*(\(|$|=|:)/.test(l.trim()) && !/^\s*\/\//.test(l),
  'delete it: a resource that takes `rev` (live.rev) shows the write when it lands',
);

// 5. Colours name a token (app.forma), so light and dark both work.
rule(
  'colour-token',
  contracts,
  (l) => /#[0-9a-fA-F]{3,8}\b|\brgba?\(/.test(l) && !/^\s*\/\//.test(l),
  'name a colour token from app.forma (add one there, with its light and dark sides)',
);

// 6. Type follows the person's text size (Dynamic Type, Android's font scale): a style or rem, not px.
//    Text inside an `svg` is the exception: its size is in the drawing's units, and must be a number
//    (Android's SVG drawing drops a picture whose text says rem).
ratchet(
  'type-px',
  contracts,
  (l) => /\bfont-size=\d/.test(l) && !/^\s*\/\//.test(l),
  'say a text style (font="-exact-subheadline") or a size in rem (font-size="1.25rem")',
);

for (const file of contracts) {
  const lines = read(file).split('\n'),
    svg = inSvg(lines);
  lines.forEach((line, i) => {
    if (svg[i] && /^\s*text\b.*fill="url\(/.test(line)) {
      failures.push(
        `${file}:${i + 1}: svg-text-fill: Android draws nothing for svg text filled with a gradient: fill it with a colour token`,
      );
    }
    if (svg[i] && /font-size="[\d.]+rem"|font="-exact-/.test(line)) {
      failures.push(
        `${file}:${i + 1}: svg-type: a size inside an svg is a number in the drawing's units (font-size=11); Android draws nothing for rem or a text style there`,
      );
    }
  });
}

// 7. The typed API is current with convex/.
try {
  execFileSync('node', [join(app, 'tools/api.mjs'), '--check'], { stdio: 'pipe' });
} catch (e) {
  failures.push(String(e.stderr || e.message).trim());
}

if (process.argv.includes('--ratchet')) {
  for (const [id, n] of Object.entries(counts)) baseline[id] = Math.min(baseline[id] ?? n, n);
  writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);
}
for (const [id, n] of Object.entries(counts)) {
  if (n < (baseline[id] ?? 0))
    console.log(`${id}: down to ${n} (from ${baseline[id]}); run \`node tools/check.mjs --ratchet\` to keep it there`);
}
if (failures.length) {
  console.error(failures.join('\n'));
  console.error(`\n${failures.length} ${failures.length === 1 ? 'failure' : 'failures'}`);
  process.exit(1);
}
console.log('check: ok');
