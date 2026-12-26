// Lift's rules that a compiler does not already enforce, as checks, for the whole repository:
// the backend (convex/), the web (src/) and the native app (mobile/). AGENTS.md names
// only those worth knowing before they fail. Every failure is reported in one run, and each names its fix.
//
// A rule old code still breaks is a ratchet: tools/check-baseline.json holds its count, which may
// fall and never rise. When a count falls, `--ratchet` writes the new floor.
//
//   node tools/check.mjs                  check everything (with ESLint)
//   node tools/check.mjs --fast           without ESLint (the pre-commit hook)
//   node tools/check.mjs --show <rule>    list every line a rule counts
//   node tools/check.mjs --ratchet        lower the baseline to today's counts (never raises it)
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const baselineFile = join(root, 'tools/check-baseline.json');
const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
const args = process.argv.slice(2);
const show = args.includes('--show') ? args[args.indexOf('--show') + 1] : null;
const fast = args.includes('--fast');

// --- What is checked -------------------------------------------------------------------------

const SKIP_DIRS = new Set([
  'node_modules',
  '_generated',
  '.exact',
  'target',
  'dist',
  '.output',
  '.wrangler',
  'patches',
]);
const GENERATED = new Set([
  'src/routeTree.gen.ts',
  'mobile/data/api.gen.ts',
  'mobile/data/shared.gen.ts',
  'mobile/app.contract.d.ts',
]);
function walk(dir) {
  const out = [];
  if (!existsSync(join(root, dir))) return out;
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.') && !e.name.startsWith('dist')) out.push(...walk(path));
    } else if (/\.(ts|tsx|mjs|contract)$/.test(e.name) && !GENERATED.has(path) && !e.name.endsWith('.d.ts')) {
      out.push(path);
    }
  }
  return out;
}
const all = [
  ...walk('convex'),
  ...walk('src'),
  ...walk('mobile'),
  ...walk('tools'),
  ...walk('shared'),
  ...walk('screen-host'),
];
const is = (prefix) => (f) => f.startsWith(prefix);
const test = (f) => /\.test\.ts$/.test(f);
const backend = all.filter((f) => is('convex/')(f) && !test(f));
const web = all.filter((f) => is('src/')(f) && /\.tsx?$/.test(f));
const webProduct = web.filter((f) => is('src/routes/')(f) || is('src/components/')(f));
const contracts = all.filter((f) => f.endsWith('.contract'));
const mobileData = all.filter(
  (f) => (is('mobile/data/')(f) || /^mobile\/[^/]+\.ts$/.test(f)) && f !== 'mobile/server.ts',
);
const code = all.filter((f) => /\.(ts|tsx)$/.test(f));

const cache = new Map();
const read = (f) => cache.get(f) ?? (cache.set(f, readFileSync(join(root, f), 'utf8')), cache.get(f));

// --- How rules count -------------------------------------------------------------------------

const failures = [];
const counts = {};
const listed = [];

/** The lines inside an `svg` (in a contract), whose sizes are the drawing's own units. */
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

/** Every line of `files` that `match` picks, as `file:line`. */
function hits(files, match) {
  const out = [];
  for (const file of files) {
    const lines = read(file).split('\n');
    const svg = file.endsWith('.contract') ? inSvg(lines) : [];
    lines.forEach((line, i) => {
      if (match(line, file, { svg: svg[i], lines, i })) out.push(`${file}:${i + 1}`);
    });
  }
  return out;
}

/** A rule every line must keep: each breach fails, naming the fix. */
function rule(id, files, match, fix) {
  const found = hits(files, match);
  if (show === id) listed.push(...found);
  for (const at of found) failures.push(`${at}: ${id}: ${fix}`);
}

/** A rule old code still breaks: the count may not rise past the baseline. */
function ratchet(id, found, fix) {
  if (show === id) listed.push(...found);
  counts[id] = found.length;
  const allowed = baseline[id] ?? 0;
  if (found.length > allowed) {
    failures.push(
      `${id}: ${found.length} now, ${allowed} allowed: ${fix}\n    (node tools/check.mjs --show ${id} lists them)`,
    );
  }
}

const comment = (l) => /^\s*(\/\/|\/\*|\*|\{\/\*)/.test(l);

// --- The rules -------------------------------------------------------------------------------

// File size. Exact's own limit is 1,500 lines; past 800 a file is a candidate to split.
ratchet(
  'file-length',
  all.filter((f) => read(f).split('\n').length > 1500).map((f) => `${f}:1`),
  'over 1,500 lines: split it by screen or concern into its own files',
);
ratchet(
  'file-length-800',
  code
    .concat(contracts)
    .filter((f) => read(f).split('\n').length > 800)
    .map((f) => `${f}:1`),
  'past 800 lines a file holds more than one idea: split it',
);

// The backend speaks to people in words: a plain Error reaches the app as "Server Error" (cba86cc).
rule(
  'convex-error',
  backend,
  (l) => /\bthrow new Error\(/.test(l),
  'a plain Error reaches the app as "Server Error" (cba86cc): throw fail("what went wrong, in the person\'s words") from convex/lib/util.ts',
);
rule(
  'one-auth',
  backend.filter((f) => !/convex\/lib\/(commands|auth)\.ts$/.test(f) && f !== 'convex/auth.ts'),
  (l) => /\bgetAuthUserId\(/.test(l),
  'take the person from the command\'s caller, or requireUser(ctx) from convex/lib/auth.ts, which words "Not signed in" once',
);

// One door per feature: a public function is a command (convex/lib/commands.ts), so the web, the
// app, MCP, audit and calendar sync all get it at once.
const NOT_A_PERSON = {
  'convex/pairing.ts': 'signing in itself: a device with no session starts and watches a pairing',
  'convex/signin.ts': 'signing in itself: an Apple or Google sign-in asks for its nonce before anyone is signed in',
  'convex/screenView.ts':
    "opened by a secret screen link with no sign-in: the link's token is the caller, not a person",
  'convex/oauth.ts':
    "an app's OAuth authorize request is checked before anyone signs in; allowing it is a command (convex/core/connections.ts)",
  'convex/partnersDisplay.ts':
    "opened by a secret big-screen link with no sign-in: the link's token is the caller, read-only, scoped to its owner's partner view",
  'convex/beta.ts':
    'the beta waitlist: people join before they have an account, and only admins (LIFT_ADMINS) read it; agents never see it',
};
rule(
  'one-door-backend',
  backend.filter((f) => /^convex\/[^/]+\.ts$/.test(f) && !(f in NOT_A_PERSON)),
  (l) => /^export const \w+ = (query|mutation|action)\(/.test(l),
  'public functions are commands: define it in convex/core/ with defineQuery/defineMutation/defineAction and export it with userQuery/userMutation/userAction, so the web, the app, MCP, audit and calendar sync get it at once',
);
rule(
  'command-returns',
  backend.filter(is('convex/core/')),
  (l, f, { lines, i }) => {
    if (!/= define(Query|Mutation|Action)\(\{/.test(l)) return false;
    for (let j = i + 1; j < lines.length && !/^\}\);/.test(lines[j]); j++)
      if (/^\s+returns:/.test(lines[j])) return false;
    return true;
  },
  'give the command a `returns` validator, so its result is checked at run time, not just inferred',
);

// Partners: what a partner may never see (docs/partners.md) is not read by the code that answers them.
const PRIVATE_FROM_PARTNERS =
  /['"`](money[A-Z]\w*|notes|noteTerms|healthRecords|progressPhotos|nutrition[A-Z]\w*)['"`]|from '(\.\.?\/)+(core\/|convex\/)?(money|notes|medical|photos)\b/;
rule(
  'partners-private',
  backend.filter((f) => /^convex\/(partners\/.+|partners|partnersDisplay|core\/partners)\.ts$/.test(f)),
  (l) => PRIVATE_FROM_PARTNERS.test(l),
  'a partner never sees money, notes, the journal, health records or photos: partner code does not read those tables or import those modules, and reads nutrition only as the day totals of get_nutrition_day (convex/partners/gate.ts); there is no category for the rest (shared/partners.ts)',
);

// Types at the boundaries are told, not guessed.
rule(
  'no-any',
  code,
  (l) => /\bas unknown as\b|\bas any\b|:\s*any\b/.test(l) && !comment(l),
  "type it: the API (convex/_generated, mobile/data/api.gen.ts) has every result's type",
);
ratchet(
  'no-cast',
  hits(code, (l) => /\bas never\b|\bas Id</.test(l) && !comment(l)),
  'derive the type, or check it with a guard that proves it, instead of casting',
);

// The web: no effects in product code (React's own advice; poteto's team bans them).
ratchet(
  'use-effect',
  hits(webProduct, (l) => /\buse(Layout)?Effect\(/.test(l)),
  'derive during render, reset a form with key=, act in the event handler, or use a hook from src/lib/hooks/',
);

// Errors are handled or said, never swallowed; waits wait for a state, not for time.
ratchet(
  'no-swallow',
  hits(code, (l) => /\.catch\(\(\) => (\{\s*\}|undefined|null)\)|catch \{\s*\}|catch \(\w*\) \{\s*\}/.test(l)),
  'handle it, or call bestEffort(p, "why it may fail") so the reason is logged',
);
ratchet(
  'no-sleep',
  hits(code, (l) => /new Promise\(\(?\w*\)? => setTimeout\(/.test(l)),
  'wait for the state you need: poll the condition with a bound, or subscribe to it',
);

// One source for shared logic (units, time, workout view) in shared/, never ported copies.
ratchet(
  'one-source-units',
  hits(
    all.filter((f) => !f.startsWith('shared/')),
    (l) => /2\.2046/.test(l),
  ),
  'import kg/lb from shared/units.ts (mobile: data/shared.gen.ts)',
);
ratchet(
  'no-port-note',
  hits(all, (l) => comment(l) && /\b(the web's|as the web|ported (here|from)|mirrors? (the )?web)\b/i.test(l)),
  "don't port, share: move the logic to shared/ and import it",
);

// Comments: the code says what it does. Kept: directives, links, and a quirk of something outside
// the code, tagged `Vendor:`, `Platform:` or `Protocol:` so its reason is explicit.
const keep = (l) =>
  /eslint-|prettier-ignore|@ts-|exact-accept|<reference|https?:\/\/|\b(Vendor|Platform|Protocol):/.test(l);
ratchet(
  'no-divider',
  hits(all, (l) => /^\s*(\/\/|\{\/\*)\s*[-=]{3,}/.test(l)),
  'a divider means the file wants splitting: split it, or delete the line',
);
ratchet(
  'no-comment',
  hits(
    all.filter((f) => !f.startsWith('tools/')),
    (l) => (comment(l) || /[;,)\]}'"`]\s+\/\/\s/.test(l)) && !keep(l),
  ),
  'say it in code (a name, a type, a check) and delete the comment; keep only a tagged Vendor:/Platform:/Protocol: quirk or a link',
);

// Design tokens: colours and type come from the theme, in light and dark, and type scales.
// Widgets are drawn by the system, which takes literal colours only: each must be one of app.forma's.
const isWidgets = (f) => /^mobile\/widgets(-[a-z]+)?\.contract$/.test(f);
rule(
  'colour-token',
  contracts.filter((f) => !isWidgets(f)),
  (l) => /#[0-9a-fA-F]{3,8}\b|\brgba?\(/.test(l) && !comment(l),
  'name a colour token from mobile/app.forma (add one there, with its light and dark sides)',
);
const formaColours = new Set(
  read('mobile/app.forma')
    .toLowerCase()
    .match(/#[0-9a-f]{3,8}\b/g),
);
rule(
  'widget-colour',
  contracts.filter(isWidgets),
  (l) =>
    !comment(l) &&
    ((l.toLowerCase().match(/#[0-9a-f]{3,8}\b/g) ?? []).some((c) => !formaColours.has(c)) || /\brgba?\(/.test(l)),
  "a widget's colour is written out, as Exact requires, but it is one of mobile/app.forma's values: copy a token's light-dark() pair",
);
ratchet(
  'type-px',
  hits(contracts, (l, f, { svg }) => !svg && /\bfont-size=\d/.test(l) && !comment(l)),
  'say a text style (font="-exact-subheadline") or a size in rem',
);
ratchet(
  'web-colour',
  hits(web, (l) => /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![\w-])|\brgba?\(/.test(l) && !comment(l)),
  'use a theme colour from src/styles.css (@theme), adding one there with its dark side',
);
ratchet(
  'web-type-px',
  hits(web, (l) => /\btext-\[\d+(\.\d+)?px\]/.test(l)),
  'use a text style (text-sm, text-base …) or add a size to @theme',
);
rule(
  'svg-text-fill',
  contracts,
  (l, f, { svg }) => svg && /^\s*text\b.*fill="url\(/.test(l),
  'Android draws nothing for svg text filled with a gradient: fill it with a colour token',
);
rule(
  'svg-type',
  contracts,
  (l, f, { svg }) => svg && /font-size="[\d.]+rem"|font="-exact-/.test(l),
  "a size inside an svg is a number in the drawing's units (font-size=11); Android draws nothing for rem or a text style there",
);

// Round a time to whole minutes (or seconds) once, then split it: rounding the remainder after taking
// the hours showed 7:59:45 as "7h 00m" or "7:60" (PR #1, widget-health.ts sleepText).
rule(
  'minutes-carry',
  [...code, ...contracts],
  (l) => /\bround\([^()]*%\s*60\)|\bround\(\(\w+\s*%\s*1\)\s*\*\s*60\)/.test(l) && !comment(l),
  'round the whole count once and split it: hoursMinutes() (mobile/data/core.ts, src/components/plan/colors.ts), so 59.6 minutes is 1:00, not 0:60',
);

// A local day is 23 to 25 hours long: a day's end is the next day's midnight (localTime, midnightOf(addDays(…)),
// the week's next boundary), and a day before another is compared by date (PR #1, widget-health.ts dateAt).
rule(
  'local-day-end',
  code.filter((f) => !test(f)),
  (l) => /\b(midnight|start)\s*\+\s*(DAY_MS|DAY|86400000|86_400_000)\b/.test(l) && !comment(l),
  "a local day is 23 to 25 hours: take its end from the calendar (midnightOf(addDays(date, 1)), the snapshot's `end`, the week's next boundary) or compare dates",
);

// The native app reaches Lift through mobile/data/core.ts alone, and never production by default.
rule(
  'one-door',
  mobileData.filter((f) => f !== 'mobile/data/core.ts'),
  (l) => /\bfetch\(|\bcx\.(query|mutation|action)\(/.test(l),
  'call read/mutate/act/write from mobile/data/core.ts, which type the call and word its failure',
);
rule(
  'device-facts',
  mobileData,
  (l) => /resolvedOptions\(\)\.(timeZone|locale)|getTimezoneOffset\(|navigator\.language/.test(l),
  "read the device's zone and locale from exactTime() (time.timeZone, time.locale) in the contract, which tests pin; the platform's own answer follows the machine that runs them",
);
rule(
  'safe-default',
  ['mobile/data/core.ts'],
  (l) => /LIFT_CONVEX \?\?/.test(l) && !/127\.0\.0\.1/.test(l),
  'the default backend is the local stand-in; production is chosen explicitly (LIFT_CONVEX=wss://…)',
);
// Exact's patches go on through one helper, which app.json's before_build runs before every build verb:
// a path that applied them itself let `bun exact.mjs ios` build an unpatched Exact (PR #1).
if (JSON.stringify(JSON.parse(read('mobile/app.json')).before_build) !== '["node","tools/patches.mjs"]')
  failures.push(
    'mobile/app.json: patches-before-build: set "before_build": ["node", "tools/patches.mjs"], so ios, share, android, contract build and test all build a patched Exact',
  );
rule(
  'one-patcher',
  [...all.filter((f) => f !== 'mobile/tools/patches.mjs' && f !== 'tools/check.mjs'), '.github/workflows/ci.yml'],
  (l) => /\bgit\b.*\bapply\b|['"]apply['"]|\.patch\b.*\bapply\b/.test(l) && !comment(l),
  'apply mobile/patches only through mobile/tools/patches.mjs (applyPatches, or app.json before_build), never a copy',
);
rule(
  'no-refresh-counter',
  contracts,
  (l) => /\bchanged\b\s*(\(|$|=|:)/.test(l.trim()) && !comment(l),
  'delete it: a resource that takes `rev` (live.rev) shows the write when it lands',
);
rule(
  'lean-home',
  ['mobile/screens/today.contract', 'src/routes/_app/index.tsx', 'src/components/plan/Agenda.tsx'],
  (l) =>
    /overflow-x(-auto|-scroll|="(scroll|auto)")|snap-x|scroll-snap-type|swipeContent|TodayMoney|TodayNutrition|components\/money\//.test(
      l,
    ) && !comment(l),
  'keep Home to today (plan, habits, inbox): lay it out in a column, and reach Money and Nutrition from Settings',
);
const PREFIX = {
  'mobile/data/today.ts': ['today'],
  'mobile/data/plan.ts': ['plan', 'rhythm'],
  'mobile/data/train.ts': ['train', 'program', 'day'],
  'mobile/data/workout.ts': ['workout'],
  'mobile/data/progress.ts': ['progress'],
  'mobile/data/history.ts': ['history', 'session'],
  'mobile/data/library.ts': ['library', 'exercise'],
  'mobile/data/settings.ts': ['settings'],
  'mobile/data/music.ts': ['music'],
  'mobile/data/account.ts': ['account', 'live', 'activeBrief'],
  'mobile/data/signin.ts': ['signin'],
  'mobile/data/notify.ts': ['notify'],
  'mobile/data/widgets.ts': ['widgets'],
  'mobile/data/money.ts': ['money'],
  'mobile/data/money-spend.ts': ['money'],
  'mobile/data/money-alerts.ts': ['money'],
  'mobile/data/money-links.ts': ['money'],
  'mobile/data/inbox.ts': ['inbox'],
  'mobile/data/habits.ts': ['habits'],
  'mobile/data/partners.ts': ['partners'],
  'mobile/data/notes.ts': ['notes'],
  'mobile/data/photos.ts': ['photos'],
  'mobile/data/nutrition.ts': ['nutrition'],
  'mobile/data/medical.ts': ['medical'],
};
for (const file of mobileData.filter((f) => /Pick<\s*Sources/.test(read(f)))) {
  const prefixes = PREFIX[file];
  if (!prefixes) {
    failures.push(`${file}: source-prefix: add the file and its source prefixes to PREFIX in tools/check.mjs`);
    continue;
  }
  const pick = /Pick<\s*Sources,([^>]*)>/s.exec(read(file))?.[1] ?? '';
  for (const [, name] of pick.matchAll(/'(\w+)'/g)) {
    if (!prefixes.some((p) => name === p || name.startsWith(p)))
      failures.push(`${file}: source-prefix: '${name}' must start with ${prefixes.join(' or ')}`);
  }
}

// Generated files are current.
for (const [what, cmd] of [
  ['mobile/data/api.gen.ts', ['node', 'mobile/tools/api.mjs', '--check']],
  ['mobile/data/shared.gen.ts', ['node', 'mobile/tools/shared.mjs', '--check']],
  ['public/shortcuts/lift-bank-alerts.unsigned.shortcut', ['node', 'tools/shortcut.mjs', '--check']],
]) {
  try {
    execFileSync(cmd[0], cmd.slice(1), { cwd: root, stdio: 'pipe' });
  } catch (e) {
    failures.push(`${what}: stale: ${String(e.stderr || e.message).trim()}`);
  }
}

// ESLint's rules (TypeScript, React's hooks and compiler rules), counted per rule as ratchets.
if (!fast) {
  const lock = createHash('sha256')
    .update(readFileSync(join(root, 'bun.lock')))
    .digest('hex');
  const cacheFile = join(root, `node_modules/.cache/lift/eslint-${lock.slice(0, 16)}.json`);
  const ownCache = `${cacheFile}.${process.pid}`;
  mkdirSync(dirname(cacheFile), { recursive: true });
  rmSync(ownCache, { force: true });
  if (existsSync(cacheFile)) copyFileSync(cacheFile, ownCache);
  const started = Date.now() - 1000;
  const eslint = spawnSync(
    'npx',
    [
      ...['eslint', '--format', 'json', '--cache', '--cache-strategy', 'content', '--cache-location', ownCache],
      ...['src', 'convex', 'mobile/data', 'mobile/tools', 'tools'],
    ],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 },
  );
  let report;
  try {
    report = JSON.parse(eslint.stdout || '');
  } catch {
    rmSync(ownCache, { force: true });
    console.error(`eslint did not run: ${String(eslint.stderr || eslint.error?.message).trim()}`);
    process.exit(1);
  }
  const linted = [join(root, 'eslint.config.js'), ...report.map((file) => file.filePath)];
  const editedMeanwhile = linted.some((file) => !(statSync(file, { throwIfNoEntry: false })?.ctimeMs < started));
  if (editedMeanwhile || !existsSync(ownCache)) rmSync(ownCache, { force: true });
  else renameSync(ownCache, cacheFile);
  const byRule = {};
  for (const file of report) {
    for (const m of file.messages) {
      const id = `eslint:${m.ruleId ?? 'parse'}`;
      (byRule[id] ??= []).push(`${relative(root, file.filePath)}:${m.line}: ${m.message}`);
    }
  }
  for (const id of new Set([...Object.keys(byRule), ...Object.keys(baseline).filter((k) => k.startsWith('eslint:'))])) {
    ratchet(id, byRule[id] ?? [], 'see the rule in eslint.config.js; fix the line, never disable the rule');
  }
}

// --- Report ----------------------------------------------------------------------------------

if (show) {
  console.log(listed.join('\n') || `${show}: nothing (or no such rule)`);
  process.exit(0);
}
if (args.includes('--ratchet')) {
  for (const [id, n] of Object.entries(counts)) baseline[id] = Math.min(baseline[id] ?? n, n);
  for (const id of Object.keys(baseline))
    if (
      (counts[id] ?? (fast && id.startsWith('eslint:') ? baseline[id] : 0)) === 0 &&
      !(fast && id.startsWith('eslint:'))
    )
      delete baseline[id];
  writeFileSync(baselineFile, `${JSON.stringify(Object.fromEntries(Object.entries(baseline).sort()), null, 2)}\n`);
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
