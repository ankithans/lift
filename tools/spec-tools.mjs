// The pinned tools the formal specs need (spec/README.md), fetched once per machine into ~/.cache/lift/spec-tools
// (LIFT_SPEC_TOOLS moves it), so neither needs sudo: a Java runtime and TLA+'s tools for tools/tla.mjs, and
// Lean for tools/lean.mjs. Each is checked against the SHA-256 here, built beside its place and moved there whole.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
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
const JRE = {
  release: 'jdk-21.0.5+11',
  file: '21.0.5_11',
  sha256: {
    aarch64_linux: 'e4d02c33aeaf8e1148c1c505e129a709c5bc1889e855d4fb4f001b1780db42b4',
    x64_linux: '553dda64b3b1c3c16f8afe402377ffebe64fb4a1721a46ed426a91fd18185e62',
    aarch64_mac: '12249a1c5386957c93fc372260c483ae921b1ec6248a5136725eabd0abc07f93',
    x64_mac: '0e0dcb571f7bf7786c111fe066932066d9eab080c9f86d8178da3e564324ee81',
  },
};
// The version is spec/lean/lean-toolchain's too. `gh api repos/leanprover/lean4/releases/tags/v<version>` gives the
// hashes of a new one.
const LEAN = {
  version: '4.35.0',
  sha256: {
    linux_aarch64: 'c8f0f8a3920e839718b1343e6781fd80a3e9b1024fbcd7078eb30f54e806b028',
    linux: '7289597a44543246c9227b8cae501767e095ce17f6d448b95fc4a8dc97268f6d',
    darwin_aarch64: 'c0c6f34f35ba1dcc5c4a5fd106fefab9eb5e8469712624dd2c868d51b63177c2',
    darwin: '0b43be5c7ecfb36016566a41005ab62bdb04743e6bfd5837e45f796ef4750b4e',
  },
};

const arch = () => {
  if (process.arch === 'arm64') return { jre: 'aarch64', lean: '_aarch64' };
  if (process.arch === 'x64') return { jre: 'x64', lean: '' };
  throw new Error(`spec tools: no download for ${process.arch}`);
};
const os = () => {
  if (process.platform === 'linux') return { jre: 'linux', lean: 'linux' };
  if (process.platform === 'darwin') return { jre: 'mac', lean: 'darwin' };
  throw new Error(`spec tools: no download for ${process.platform}`);
};

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`spec tools: ${cmd} ${args.join(' ')} failed`);
}

/** Read in pieces: Lean's archive is 600 MB. */
function sha256(file) {
  const hash = createHash('sha256');
  const piece = Buffer.allocUnsafe(1 << 20);
  const fd = openSync(file, 'r');
  try {
    for (let n; (n = readSync(fd, piece)) > 0;) hash.update(piece.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/** Whether `file` has this SHA-256. A file that is not there, or is moved away right now, does not. */
export function holds(file, expected) {
  try {
    return sha256(file) === expected;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}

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

/**
 * Waits until no other process holds `name`'s lock, takes it, and returns what lets it go. It is SQLite's lock on an
 * empty file, which the system frees when its process ends, even a killed one.
 */
function lock(name) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(toolsDir, `.lock-${name}`));
  try {
    try {
      db.exec('PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE');
    } catch (e) {
      const SQLITE_BUSY = 5;
      if (e.errcode !== SQLITE_BUSY) throw e;
      console.log(`spec tools: waiting for another checkout to fetch ${name}`);
      db.exec('PRAGMA busy_timeout = 1800000; BEGIN EXCLUSIVE');
    }
  } catch (e) {
    db.close();
    throw e;
  }
  return () => db.close();
}

/**
 * The tool called `name`, made by `make(folder, into)` when it is not there yet or not `whole`. Only the lock's holder
 * moves a tool, and never a whole one, so nothing takes away a tool another checkout is using.
 */
export function once(name, make, whole) {
  const place = join(toolsDir, name);
  if (whole(place)) return place;
  mkdirSync(toolsDir, { recursive: true });
  const unlock = lock(name);
  try {
    if (whole(place)) return place;
    const folder = scratch('.making-');
    try {
      const into = join(folder, 'out');
      make(folder, into);
      if (!whole(into)) throw new Error(`spec tools: ${name} was fetched, but its programs are not there`);
      if (existsSync(place)) renameSync(place, join(folder, 'broken'));
      renameSync(into, place);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    return place;
  } finally {
    unlock();
  }
}

export const tlaJar = () =>
  once(
    `tla2tools-${TLA_JAR.sha256.slice(0, 12)}.jar`,
    (_, into) => download(TLA_JAR.url, into, TLA_JAR.sha256),
    (jar) => holds(jar, TLA_JAR.sha256),
  );

const runs = (file) => {
  const found = statSync(file, { throwIfNoEntry: false });
  return Boolean(found?.isFile() && found.mode & 0o111);
};

const javaIn = (home) => [join(home, 'bin/java'), join(home, 'Contents/Home/bin/java')].find(runs);

/** Temurin's JRE. */
export function java() {
  const make = (folder, into) => {
    const target = `${arch().jre}_${os().jre}`;
    const name = `OpenJDK21U-jre_${target}_hotspot_${JRE.file}.tar.gz`;
    const url = `https://github.com/adoptium/temurin21-binaries/releases/download/${encodeURIComponent(JRE.release)}/${name}`;
    download(url, join(folder, name), JRE.sha256[target]);
    mkdirSync(into);
    run('tar', ['-xzf', join(folder, name), '-C', into, '--strip-components=1']);
  };
  return javaIn(once(`jre-${JRE.file}`, make, javaIn));
}

// Node's own zstd, since macOS's tar has none.
const UNZSTD = `require('node:stream').pipeline(require('node:fs').createReadStream(process.argv[1]),
  require('node:zlib').createZstdDecompress(), process.stdout, (e) => { if (e) throw e; })`;

/** The environment with the Lean that spec/lean/lean-toolchain names first on PATH. */
export function lean() {
  const named = readFileSync(join(root, 'spec/lean/lean-toolchain'), 'utf8').trim();
  if (named !== `leanprover/lean4:v${LEAN.version}`)
    throw new Error(
      `spec tools: lean-toolchain names ${named}; put its version and hashes in LEAN (tools/spec-tools.mjs)`,
    );
  const make = (folder, into) => {
    const target = `${os().lean}${arch().lean}`;
    const url = `https://github.com/leanprover/lean4/releases/download/v${LEAN.version}/lean-${LEAN.version}-${target}.tar.zst`;
    const archive = join(folder, 'lean.tar.zst');
    download(url, archive, LEAN.sha256[target]);
    mkdirSync(into);
    const unpack = '"$0" -e "$1" "$2" | tar -xf - -C "$3" --strip-components=1';
    run('sh', ['-c', unpack, process.execPath, UNZSTD, archive, into]);
  };
  const whole = (home) => ['lean', 'lake'].every((name) => runs(join(home, 'bin', name)));
  const home = once(`lean-${LEAN.version}`, make, whole);
  return { ...process.env, PATH: `${join(home, 'bin')}:${process.env.PATH}` };
}
