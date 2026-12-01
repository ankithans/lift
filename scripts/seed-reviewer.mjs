// The directory reviewers' demo account (docs/launch/connectors/reviewer-account.md): signs it up
// with email and password (no 2FA, no WHOOP), then fills it with a program, three weeks of
// workouts, body weight and a day plan (convex/reviewer.ts). Safe to run again.
//
//   REVIEWER_PASSWORD=… node scripts/seed-reviewer.mjs            the deployment in .env.local (dev)
//   REVIEWER_PASSWORD=… node scripts/seed-reviewer.mjs --prod     production, only with Ankit's go-ahead
//
// REVIEWER_EMAIL picks the address (default review@lift.ankithans.com). The password is read from the
// environment and never printed.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { ConvexHttpClient } from 'convex/browser';

const PROD = 'https://ardent-butterfly-982.convex.cloud';
const prod = process.argv.includes('--prod');
const email = (process.env.REVIEWER_EMAIL ?? 'review@lift.ankithans.com').trim().toLowerCase();
const password = process.env.REVIEWER_PASSWORD ?? '';
if (password.length < 12) {
  console.error('Set REVIEWER_PASSWORD (12+ characters) in the environment.');
  process.exit(1);
}

const local = (() => {
  try {
    return Object.fromEntries(
      readFileSync('.env.local', 'utf8')
        .split('\n')
        .filter((l) => l.includes('=') && !l.startsWith('#'))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
    );
  } catch {
    return {};
  }
})();
const url = prod ? PROD : (process.env.CONVEX_URL ?? local.VITE_CONVEX_URL);
if (!url) {
  console.error('No deployment: run from the repo root with .env.local, or set CONVEX_URL.');
  process.exit(1);
}
if (!prod && url.includes('ardent-butterfly-982')) {
  console.error('That is production. Pass --prod to mean it.');
  process.exit(1);
}

const client = new ConvexHttpClient(url);
const signIn = (flow) =>
  client.action('auth:signIn', { provider: 'password', params: { email, password, flow, name: 'Riley' } });
try {
  await signIn('signUp');
} catch (e) {
  if (!/already exists/i.test(String(e?.message ?? e))) throw e;
  await signIn('signIn');
}
console.log(`${email} signs in on ${url}`);

const run = spawnSync(
  'npx',
  ['convex', 'run', 'reviewer:seed', JSON.stringify({ email }), ...(prod ? ['--prod'] : [])],
  {
    stdio: 'inherit',
  },
);
process.exit(run.status ?? 1);
