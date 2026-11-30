// The pinned tools the formal specs need (spec/README.md), fetched into spec/.tools (git-ignored)
// the first time they are asked for, so none needs sudo: a Java runtime and TLA+'s tools for
// tools/tla.mjs.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const toolsDir = join(root, 'spec/.tools');

const TLA_JAR = {
  url: 'https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar',
  sha256: 'df7cef5d37bcca879817424c001696e07fd094d68a72690449af3045fd972469',
};
const JRE = { release: 'jdk-21.0.5+11', file: '21.0.5_11' };

const arch = () => {
  if (process.arch === 'arm64') return { jre: 'aarch64' };
  if (process.arch === 'x64') return { jre: 'x64' };
  throw new Error(`spec tools: no download for ${process.arch}`);
};
const os = () => {
  if (process.platform === 'linux') return { jre: 'linux' };
  if (process.platform === 'darwin') return { jre: 'mac' };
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

export function tlaJar() {
  const jar = join(toolsDir, 'tla2tools.jar');
  if (!existsSync(jar)) download(TLA_JAR.url, jar, TLA_JAR.sha256);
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
