import { mkdirSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const tools = dirname(fileURLToPath(import.meta.url));
const GB = 1024 * 1024;
const FAT_LTO_GB = 7;

function availableGb() {
  try {
    return Number(/^MemAvailable:\s+(\d+)/m.exec(readFileSync('/proc/meminfo', 'utf8'))[1]) / GB;
  } catch {
    return Infinity;
  }
}

export function releaseEnv(env, thin) {
  const available = availableGb();
  if (!thin && available < FAT_LTO_GB)
    throw new Error(
      `a release build needs about ${FAT_LTO_GB} GB of memory and ${available.toFixed(1)} GB is available: ` +
        'close something first, or add --thin-lto (about 4.5 GB, for an app about 9 MB larger)',
    );
  if (!thin) return env;
  const tmp = join(tools, '../target/tmp');
  mkdirSync(tmp, { recursive: true });
  return {
    CARGO_BUILD_JOBS: '2',
    TMPDIR: tmp,
    ...env,
    PATH: `${join(tools, 'thin-lto')}${delimiter}${env.PATH}`,
  };
}
