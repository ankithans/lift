import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const tools = dirname(fileURLToPath(import.meta.url));
const GB = 1024 * 1024;
const FAT_LTO_GB = 7;
const THIN_LTO_GB = 5;

function availableGb({ LIFT_AVAILABLE_GB: said }) {
  if (said) return Number(said);
  try {
    return Number(/^MemAvailable:\s+(\d+)/m.exec(readFileSync('/proc/meminfo', 'utf8'))[1]) / GB;
  } catch {
    return Infinity;
  }
}

export function releaseEnv(env, thin) {
  const available = availableGb(env);
  const needed = thin ? THIN_LTO_GB : FAT_LTO_GB;
  if (available < needed)
    throw new Error(
      `this release build needs about ${needed} GB of memory and ${available.toFixed(1)} GB is available: ` +
        (thin
          ? 'close something first'
          : `close something first, or add --thin-lto (${THIN_LTO_GB} GB, for an app about 9 MB larger)`),
    );
  if (!thin) return env;
  const tmpOutsideAnyCheckout = join(homedir(), '.cache/lift/build-tmp');
  mkdirSync(tmpOutsideAnyCheckout, { recursive: true });
  return {
    CARGO_BUILD_JOBS: '2',
    ...env,
    TMPDIR: tmpOutsideAnyCheckout,
    PATH: [join(tools, 'thin-lto'), env.PATH].filter(Boolean).join(delimiter),
  };
}
