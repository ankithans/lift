// Says when Convex's free month is being used too fast, long before it runs out: exits 1, so the scheduled run
// (.github/workflows/usage.yml) fails and GitHub mails about it. It reads Convex's own meter, which runs none of
// Lift's functions and costs no reads:
//
//   npx convex deployment usage --json | node tools/usage-watch.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LIMITS = [
  { name: 'database reads and writes', of: ['databaseIoGb'], limit: 1 },
  { name: 'function calls', of: ['functionCalls'], limit: 1_000_000 },
  { name: 'actions', of: ['actionComputeConvexGbHours', 'actionComputeNodeJsGbHours'], limit: 20 },
  { name: 'data egress', of: ['dataEgressGb'], limit: 1 },
  { name: 'search', of: ['searchQueryGb'], limit: 3000 },
];
const DAY_SHARE = 0.05;
const MONTH_SHARE = 0.5;
const PACE_SHARE = 0.6;
const PACE_AFTER_DAYS = 3;
const DAY_MS = 86_400_000;

const percent = (share) => `${(share * 100).toFixed(1)}%`;

export function watch(usage, now) {
  const at = new Date(now);
  const from = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
  const to = Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1);
  const days = (now - from) / DAY_MS;
  const lines =
    usage.seedStatus === 'complete' ? [] : [`Convex's history is ${usage.seedStatus}: the real numbers may be higher`];
  const warnings = [];
  for (const { name, of, limit } of LIMITS) {
    const share = (window) =>
      of.reduce((sum, metric) => {
        const value = usage.metrics[metric]?.usage[window];
        if (typeof value !== 'number') throw new Error(`Convex's meter no longer has ${metric} (${window})`);
        return sum + value;
      }, 0) / limit;
    const day = share('current_day');
    const month = share('current_month');
    const pace = days >= PACE_AFTER_DAYS ? (month / (now - from)) * (to - from) : null;
    const line = `${name}: ${percent(day)} of a free month today, ${percent(month)} so far${pace === null ? '' : `, ${percent(pace)} by the month's end at this pace`}`;
    lines.push(line);
    if (day >= DAY_SHARE || month >= MONTH_SHARE || (pace !== null && pace >= PACE_SHARE)) warnings.push(line);
  }
  return { lines, warnings };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { lines, warnings } = watch(JSON.parse(readFileSync(0, 'utf8')), Date.now());
  for (const line of lines) console.log(line);
  for (const line of warnings) console.log(`::error title=Convex's free month is going fast::${line}`);
  if (warnings.length) {
    console.log('What used it: the Convex dashboard, Usage, by function. What keeps it small: docs/convex-usage.md');
    process.exit(1);
  }
}
