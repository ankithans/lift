// The pinned tools the formal specs need (spec/README.md), fetched into spec/.tools (git-ignored)
// the first time they are asked for, so neither needs sudo: a Java runtime and TLA+'s tools for
// tools/tla.mjs, and elan (Lean's installer) for tools/lean.mjs.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const toolsDir = join(root, 'spec/.tools');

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

/** Downloads `url` to `dest` and checks its SHA-256, leaving nothing behind when it fails. */
function download(url, dest, expected) {
  mkdirSync(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  console.log(`spec tools: fetching ${url}`);
  run('curl', ['-fsSL', '--retry', '3', '-o', part, url]);
  const got = sha256(part);
  if (got !== expected) {
    rmSync(part, { force: true });
    throw new Error(`spec tools: ${url} has SHA-256 ${got}, expected ${expected}`);
  }
  renameSync(part, dest);
}

/** A published checksum file's hash (`<hex>  <name>`). */
function publishedSha(url) {
  const r = spawnSync('curl', ['-fsSL', '--retry', '3', url], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`spec tools: could not fetch ${url}`);
  return r.stdout.trim().split(/\s+/)[0];
}

/** The pinned jar: one already here from an older pin is fetched again. */
export function tlaJar() {
  const jar = join(toolsDir, 'tla2tools.jar');
  if (!existsSync(jar) || sha256(jar) !== TLA_JAR.sha256) download(TLA_JAR.url, jar, TLA_JAR.sha256);
  return jar;
}

/** Temurin's JRE, unpacked into spec/.tools/jre. */
export function java() {
  const home = join(toolsDir, 'jre');
  const bin = [join(home, 'bin/java'), join(home, 'Contents/Home/bin/java')].find((p) => existsSync(p));
  if (bin) return bin;
  const name = `OpenJDK21U-jre_${arch().jre}_${os().jre}_hotspot_${JRE.file}.tar.gz`;
  const url = `https://github.com/adoptium/temurin21-binaries/releases/download/${encodeURIComponent(JRE.release)}/${name}`;
  const tarball = join(toolsDir, name);
  download(url, tarball, publishedSha(`${url}.sha256.txt`));
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', home, '--strip-components=1']);
  rmSync(tarball);
  return java();
}

/** elan in spec/.tools/elan; it installs the Lean that spec/lean/lean-toolchain names on first use. */
export function elan() {
  const home = join(toolsDir, 'elan');
  const env = { ...process.env, ELAN_HOME: home, PATH: `${join(home, 'bin')}:${process.env.PATH}` };
  if (existsSync(join(home, 'bin/lake'))) return env;
  const target = `${arch().elan}-${os().elan}`;
  const url = `https://github.com/leanprover/elan/releases/download/${ELAN.release}/elan-${target}.tar.gz`;
  const tarball = join(toolsDir, `elan-${target}.tar.gz`);
  download(url, tarball, ELAN.sha256[target]);
  const unpack = join(toolsDir, 'elan-init');
  mkdirSync(unpack, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', unpack]);
  run(join(unpack, 'elan-init'), ['-y', '--no-modify-path', '--default-toolchain', 'none'], { env });
  rmSync(unpack, { recursive: true });
  rmSync(tarball);
  return env;
}
