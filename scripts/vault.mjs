// The vault on a real deployment (convex/lib/vault.ts). It never prints a token or a key.
//
//   node scripts/vault.mjs audit [--prod]     counts OAuth token fields still in plain text; exits 1 if any
//   node scripts/vault.mjs migrate [--prod]   seals them in place, then audits until none is left
//   node scripts/vault.mjs key [--prod]       makes a master key and sets LIFT_VAULT_KEY, if it is not set yet
//
// Without --prod it uses the dev deployment in .env.local (CONVEX_DEPLOYMENT); --prod uses production.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const [verb] = process.argv.slice(2);
const prod = process.argv.includes('--prod');
const target = prod ? ['--prod'] : [];
const convex = (args, input) =>
  execFileSync('npx', ['convex', ...args, ...target], {
    encoding: 'utf8',
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'inherit'],
  });

function audit() {
  const rows = JSON.parse(convex(['run', 'vault:audit', '{}']));
  for (const r of rows) console.log(`${r.table}: ${r.rows} rows, ${r.plaintextFields} plain-text token fields`);
  return rows.reduce((n, r) => n + r.plaintextFields, 0);
}

if (verb === 'audit') {
  const left = audit();
  console.log(
    left ? `vault: ${left} token fields are readable in plain text` : 'vault: no token is stored in plain text',
  );
  process.exit(left ? 1 : 0);
} else if (verb === 'migrate') {
  convex(['run', 'vault:migrate', '{}']);
  for (let i = 0; i < 30; i++) {
    if (audit() === 0) {
      console.log('vault: every token is sealed');
      process.exit(0);
    }
    execFileSync('sleep', ['2']);
  }
  console.error('vault: the migration has not finished; run `audit` again shortly');
  process.exit(1);
} else if (verb === 'key') {
  const set = convex(['env', 'list']);
  if (/^LIFT_VAULT_KEY=/m.test(set)) {
    console.log('vault: LIFT_VAULT_KEY is already set; changing it would make every sealed token unreadable');
    process.exit(0);
  }
  convex(['env', 'set', 'LIFT_VAULT_KEY', randomBytes(32).toString('base64')]);
  console.log(
    'vault: LIFT_VAULT_KEY set. Copy it to your password manager (npx convex env get LIFT_VAULT_KEY): without it no sealed token can be opened.',
  );
} else {
  console.error('usage: node scripts/vault.mjs audit|migrate|key [--prod]');
  process.exit(2);
}
