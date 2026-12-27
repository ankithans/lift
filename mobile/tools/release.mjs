import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseEnv } from './memory.mjs';

const USAGE = `Store builds of Lift's native app, through Exact's own release path (no EAS): docs/launch/RUNBOOK.md.

  node tools/release.mjs check [android|ios]   what a store build still lacks (names only, never a secret's value)
  node tools/release.mjs android [--build N]   a signed Android App Bundle (.aab) for Google Play  (Linux or Mac)
  node tools/release.mjs android --apk         a signed APK of the same build, to sideload        (Linux or Mac)
  node tools/release.mjs android --thin-lto    …with 5 GB of memory free instead of 7; about 9 MB larger
  node tools/release.mjs ios [--build N]       a signed App Store .ipa                            (Mac only)
  node tools/release.mjs ios --upload          …and upload it to App Store Connect with an API key (Mac only)
  node tools/release.mjs number                the build number a build made now would get

Every build here talks to production (release.json \`convex\`), takes \`version\` from release.json and a build
number from the clock (UTC yyMMddHH and the minute's tenth: 261201153 at 15:30 on 1 Dec 2026), which only rises,
fits Play's limit (2,100,000,000) and is unique per six minutes. --build N overrides it; it must still rise.

Secrets stay outside the repository. They come from the environment, or from ~/.config/lift/release.env
(KEY=value lines, chmod 600), which this script reads when it exists:
  Android upload key: EXACT_KEYSTORE (a file path), EXACT_KEYSTORE_PASSWORD, EXACT_KEY_ALIAS, EXACT_KEY_PASSWORD
  Apple signing:      EXACT_IDENTITY (the Apple Distribution certificate's SHA-1, in the login keychain) and
                      EXACT_PROFILE (the app's App Store .mobileprovision); the widgets extension's profile
                      (<bundle id>.widgets) installed in ~/Library/MobileDevice/Provisioning Profiles
  App Store upload:   EXACT_ASC_KEY_ID, EXACT_ASC_ISSUER_ID and ~/.appstoreconnect/private_keys/AuthKey_<id>.p8`;

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const release = JSON.parse(readFileSync(join(app, 'release.json'), 'utf8'));
const [verb = 'help', ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(name);
const option = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};

function secretsFromReleaseEnv() {
  const file = join(homedir(), '.config/lift/release.env');
  const env = {};
  if (!existsSync(file)) return env;
  if (process.platform !== 'win32' && (statSync(file).mode & 0o077) !== 0)
    console.error(`release: ${file} is readable by others; run chmod 600 on it`);
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#'))
      env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2').replace(/^~(?=\/)/, homedir());
  }
  return env;
}
const env = { ...secretsFromReleaseEnv(), ...process.env };

function buildNumber(at = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${p(at.getUTCFullYear() % 100)}${p(at.getUTCMonth() + 1)}${p(at.getUTCDate())}${p(at.getUTCHours())}`;
  return Number(stamp) * 10 + Math.floor(at.getUTCMinutes() / 6);
}

function number() {
  const given = option('--build');
  if (given === undefined) return buildNumber();
  const n = Number(given);
  if (!Number.isInteger(n) || n < 1 || n > 2_100_000_000)
    fail(`--build takes a whole number from 1 to 2100000000, not ${given}`);
  return n;
}

function fail(message) {
  console.error(`release: ${message}`);
  process.exit(1);
}

const installedProfiles = () => {
  const dir = join(homedir(), 'Library/MobileDevice/Provisioning Profiles');
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.mobileprovision'))
        .map((f) => join(dir, f))
    : [];
};
const installedProfileWhoseAppIdEndsWith = (bundleId) =>
  installedProfiles().find((f) => readFileSync(f, 'latin1').includes(`.${bundleId}</string>`));

function lacks(platform) {
  const rows = [];
  const set = (name, why) => rows.push([name, Boolean(env[name]), why]);
  if (platform === 'android') {
    set('EXACT_KEYSTORE', 'the upload keystore file (keytool -genkeypair …, RUNBOOK step A2)');
    if (env.EXACT_KEYSTORE) rows.push(['  file exists', existsSync(env.EXACT_KEYSTORE), env.EXACT_KEYSTORE]);
    set('EXACT_KEYSTORE_PASSWORD', "the keystore's password");
    set('EXACT_KEY_ALIAS', "the upload key's alias");
    set('EXACT_KEY_PASSWORD', "the upload key's password");
  } else {
    rows.push(['macOS', process.platform === 'darwin', 'Apple signing and upload need a Mac with Xcode 27.1+']);
    set('EXACT_IDENTITY', "the Apple Distribution certificate's SHA-1 (security find-identity -v -p codesigning)");
    set('EXACT_PROFILE', "the app's App Store provisioning profile (.mobileprovision)");
    if (env.EXACT_PROFILE) rows.push(['  file exists', existsSync(env.EXACT_PROFILE), env.EXACT_PROFILE]);
    if (process.platform === 'darwin')
      rows.push([
        `${release.widgetsBundleId} profile`,
        Boolean(installedProfileWhoseAppIdEndsWith(release.widgetsBundleId)),
        'installed in ~/Library/MobileDevice/Provisioning Profiles (double-click the downloaded profile)',
      ]);
    if (flag('--upload') || verb === 'check') {
      set('EXACT_ASC_KEY_ID', 'App Store Connect API key id (for --upload)');
      set('EXACT_ASC_ISSUER_ID', 'App Store Connect issuer id (for --upload)');
      if (env.EXACT_ASC_KEY_ID)
        rows.push([
          `  AuthKey_${env.EXACT_ASC_KEY_ID}.p8`,
          existsSync(join(homedir(), '.appstoreconnect/private_keys', `AuthKey_${env.EXACT_ASC_KEY_ID}.p8`)),
          '~/.appstoreconnect/private_keys/',
        ]);
    }
  }
  return rows;
}

function report(platform) {
  const rows = lacks(platform);
  console.log(
    `\n${platform}: Lift ${release.version}, build ${buildNumber()} (now), ${release.bundleId} → ${release.convex}`,
  );
  for (const [name, ok, why] of rows) console.log(`  ${ok ? 'ok     ' : 'MISSING'}  ${name}${ok ? '' : `: ${why}`}`);
  return rows.every(([, ok]) => ok);
}

function exact(args, extra) {
  const r = spawnSync('bun', ['exact.mjs', ...args], {
    cwd: app,
    env: { ...env, ...extra },
    stdio: ['inherit', 'pipe', 'inherit'],
    encoding: 'utf8',
  });
  const last = r.stdout.trim().split('\n').pop() ?? '';
  let out;
  try {
    out = JSON.parse(last);
  } catch {
    fail(`exact.mjs ${args[0]} printed no result (exit ${r.status})`);
  }
  if (r.status !== 0 || out.error) fail(`exact.mjs ${args[0]} failed: ${out.code ?? ''} ${out.error ?? ''}`);
  return out;
}

const baked = (build) => ({
  LIFT_CONVEX: release.convex,
  EXACT_VERSION: release.version,
  EXACT_BUILD_NUMBER: String(build),
});
const outDir = () => {
  const dir = join(app, 'dist/release');
  mkdirSync(dir, { recursive: true });
  return dir;
};

if (verb === 'number') console.log(buildNumber());
else if (verb === 'check') {
  const platforms = rest.length ? rest : ['android', 'ios'];
  const ok = platforms.map(report).every(Boolean);
  process.exit(ok ? 0 : 1);
} else if (verb === 'android') {
  if (!report('android')) fail('set what is MISSING above (RUNBOOK, part A), then run this again');
  const build = number();
  const apk = flag('--apk');
  let memory;
  try {
    memory = releaseEnv(env, flag('--thin-lto'));
  } catch (e) {
    fail(e.message);
  }
  const out = exact(apk ? ['android', '--release', '--no-install', '--json'] : ['android', '--bundle', '--json'], {
    ...memory,
    ...baked(build),
    ...(apk ? { EXACT_UPDATE_TRUST: 'production' } : {}),
  });
  const dest = join(outDir(), `lift-${release.version}-${build}.${apk ? 'apk' : 'aab'}`);
  copyFileSync(out.path, dest);
  console.log(JSON.stringify({ platform: 'android', version: release.version, build, path: dest, trust: out.trust }));
} else if (verb === 'ios') {
  if (process.platform !== 'darwin') fail('iOS store builds are signed and uploaded on a Mac (RUNBOOK, part B)');
  if (!report('ios')) fail('set what is MISSING above (RUNBOOK, part B), then run this again');
  const build = number();
  const dest = join(outDir(), `lift-${release.version}-${build}.ipa`);
  const out = exact(['ios', '--device', '--archive', dest, '--json'], {
    ...baked(build),
    EXACT_NON_EXEMPT_ENCRYPTION: String(release.nonExemptEncryption),
  });
  console.log(
    JSON.stringify({ platform: 'ios', version: release.version, build, path: out.path, signing: out.signing }),
  );
  if (flag('--upload')) {
    const r = spawnSync(
      'xcrun',
      [
        'altool',
        '--upload-app',
        '--type',
        'ios',
        '--file',
        out.path,
        '--apiKey',
        env.EXACT_ASC_KEY_ID,
        '--apiIssuer',
        env.EXACT_ASC_ISSUER_ID,
      ],
      { stdio: 'inherit', env },
    );
    if (r.status !== 0) fail('the upload failed; Transporter can upload the same .ipa');
  }
} else {
  console.log(USAGE);
}
