// The pinned tools the formal specs need (spec/README.md), fetched once per machine into ~/.cache/lift/spec-tools
// (LIFT_SPEC_TOOLS moves it), so neither needs sudo: a Java runtime and TLA+'s tools for tools/tla.mjs, and
// elan with the pinned Lean for tools/lean.mjs. Each is built beside its place and moved there whole.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const toolsDir = resolve(process.env.LIFT_SPEC_TOOLS || join(homedir(), '.cache/lift/spec-tools'));

// The newest finished release. v1.8.0 is upstream's rolling build: its jar is replaced under the same URL. The release
// notes give this one's SHA-1, bee4a54f3ee3d4afc347c3240ec2d9e93b075104; the SHA-256 is of the file with that SHA-1.
const TLA_JAR = {
  url: 'https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar',
  sha256: '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88',
};
const JRE = { release: 'jdk-21.0.5+11', file: '21.0.5_11' };
const ELAN = {
  release: 'v4.4.0',
  sha256: {
    'aarch64-unknown-linux-gnu': '45cde3006f82f98804c94cf2ca4949d117060a5f3cc8afa62f523759947ee21f',
    'x86_64-unknown-linux-gnu': '0e8250aa2be86c7af929ade68db617af9edc8b9ccf6eaf5ece228250d0d032e2',
    'aarch64-apple-darwin': '27af24edeace839730e8c9119783f12d5f694327d4771605021ca09db1ab0a87',
    'x86_64-apple-darwin': 'a5123096d662216ceaf69d68d6bbabb118c024d20d270bf0d639a830dd4ff97e',
  },
};

const arch = () => {
  if (process.arch === 'arm64') return { jre: 'aarch64', elan: 'aarch64' };
  if (process.arch === 'x64') return { jre: 'x64', elan: 'x86_64' };
  throw new Error(`spec tools: no download for ${process.arch}`);
};
const os = () => {
  if (process.platform === 'linux') return { jre: 'linux', elan: 'unknown-linux-gnu' };
  if (process.platform === 'darwin') return { jre: 'mac', elan: 'apple-darwin' };
  throw new Error(`spec tools: no download for ${process.platform}`);
};

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`spec tools: ${cmd} ${args.join(' ')} failed`);
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Downloads `url` to `dest` and checks its SHA-256. */
function download(url, dest, expected) {
  console.log(`spec tools: fetching ${url}`);
  run('curl', ['-fsSL', '--retry', '3', '-o', dest, url]);
  const got = sha256(dest);
  if (got !== expected) throw new Error(`spec tools: ${url} has SHA-256 ${got}, expected ${expected}`);
}

/** A new temporary folder beside the tools. Those a killed run left are removed after a day. */
export function scratch(prefix) {
  mkdirSync(toolsDir, { recursive: true });
  for (const left of readdirSync(toolsDir).filter((f) => f.startsWith(prefix))) {
    const old = join(toolsDir, left);
    if (Date.now() - (statSync(old, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > 86_400_000)
      rmSync(old, { recursive: true, force: true });
  }
  return mkdtempSync(join(toolsDir, prefix));
}

/** The tool called `name`, made by `make(folder, into)` when it is not there yet or not `whole`. */
function once(name, make, whole = existsSync) {
  const place = join(toolsDir, name);
  if (existsSync(place) && whole(place)) return place;
  const folder = scratch('.making-');
  try {
    const into = join(folder, 'out');
    make(folder, into);
    try {
      if (existsSync(place) && !whole(place)) renameSync(place, join(folder, 'broken'));
      renameSync(into, place);
    } catch (e) {
      if (!existsSync(place) || !whole(place)) throw e;
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return place;
}

/** A published checksum file's hash (`<hex>  <name>`). */
function publishedSha(url) {
  const r = spawnSync('curl', ['-fsSL', '--retry', '3', url], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`spec tools: could not fetch ${url}`);
  return r.stdout.trim().split(/\s+/)[0];
}

export const tlaJar = () =>
  once(
    `tla2tools-${TLA_JAR.sha256.slice(0, 12)}.jar`,
    (_, into) => download(TLA_JAR.url, into, TLA_JAR.sha256),
    (jar) => sha256(jar) === TLA_JAR.sha256,
  );

const runs = (file) => {
  const found = statSync(file, { throwIfNoEntry: false });
  return Boolean(found?.isFile() && found.mode & 0o111);
};

const javaIn = (home) => [join(home, 'bin/java'), join(home, 'Contents/Home/bin/java')].find(runs);

/** Temurin's JRE. */
export function java() {
  const make = (folder, into) => {
    const name = `OpenJDK21U-jre_${arch().jre}_${os().jre}_hotspot_${JRE.file}.tar.gz`;
    const url = `https://github.com/adoptium/temurin21-binaries/releases/download/${encodeURIComponent(JRE.release)}/${name}`;
    download(url, join(folder, name), publishedSha(`${url}.sha256.txt`));
    mkdirSync(into);
    run('tar', ['-xzf', join(folder, name), '-C', into, '--strip-components=1']);
  };
  return javaIn(once(`jre-${JRE.file}`, make, javaIn));
}

const elanEnv = (home) => ({ ...process.env, ELAN_HOME: home, PATH: `${join(home, 'bin')}:${process.env.PATH}` });

/** elan with the Lean that spec/lean/lean-toolchain names. */
export function elan() {
  const lean = readFileSync(join(root, 'spec/lean/lean-toolchain'), 'utf8').trim();
  const make = (folder, into) => {
    const target = `${arch().elan}-${os().elan}`;
    const url = `https://github.com/leanprover/elan/releases/download/${ELAN.release}/elan-${target}.tar.gz`;
    const tarball = join(folder, 'elan.tar.gz');
    download(url, tarball, ELAN.sha256[target]);
    run('tar', ['-xzf', tarball, '-C', folder]);
    const env = elanEnv(into);
    run(join(folder, 'elan-init'), ['-y', '--no-modify-path', '--default-toolchain', 'none'], { env });
    run('elan', ['toolchain', 'install', lean], { env });
  };
  const whole = (home) => ['elan', 'lake', 'lean'].every((name) => runs(join(home, 'bin', name)));
  return elanEnv(once(`elan-${ELAN.release}-${lean.replace(/\W+/g, '-')}`, make, whole));
}
