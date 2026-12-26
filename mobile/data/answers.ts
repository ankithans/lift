import { convexToJson, jsonToConvex, type Value } from 'convex/values';
import type { Storage } from '../app.contract.d.ts';

export const ANSWERS_FILE = 'app:/data/answers.json';
const MOST_ANSWERS = 80;
const MOST_CHARS = 1_500_000;
const CLOCK_ARGS = new Set(['now', 'nowMin']);

const KEPT = new Set([
  'activity:marks',
  'calendar:status',
  'habits:list',
  'habits:week',
  'inbox:list',
  'inbox:summary',
  'library:get',
  'library:recent',
  'planner:day',
  'planner:rhythm',
  'planner:week',
  'profile:me',
  'programs:active',
  'programs:day',
  'programs:templates',
  'programs:week',
  'progress:bodyMetrics',
  'progress:bodyMetricTargets',
  'progress:muscles',
  'progress:prs',
  'progress:summary',
  'progress:weeks',
  'screen:myLink',
  'whoop:summary',
  'workouts:active',
  'workouts:get',
  'workouts:list',
]);

type Kept = { text: string } | { value: unknown; text?: string };
type File = { v: 1; session: string; rows: [string, string][] };
const ERASED = JSON.stringify({ v: 1, session: '', rows: [] } satisfies File);
const ME = answerKey('profile:me', {});

const answers = new Map<string, Kept>();
let changed = false;
let generation = 0;
let queue: Promise<unknown> = Promise.resolve();

function serially<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function answerKey(name: string, args: Record<string, unknown>): string {
  if (!KEPT.has(name)) return '';
  const asked = Object.entries(args).filter(([k, v]) => v !== undefined && !CLOCK_ARGS.has(k));
  return `${name} ${JSON.stringify(asked.sort(([a], [b]) => (a < b ? -1 : 1)))}`;
}

export const answersFor = () => generation;

export function keepAnswer(key: string, value: unknown, asked: number) {
  if (!key || asked !== generation) return;
  const before = answers.get(key);
  answers.delete(key);
  if (before && 'value' in before && before.value === value) {
    answers.set(key, before);
    return;
  }
  answers.set(key, { value });
  changed = true;
}

export function keptAnswer(key: string): { value: unknown } | null {
  const kept = answers.get(key);
  if (!kept) return null;
  if ('value' in kept) return kept;
  const read = { value: jsonToConvex(JSON.parse(kept.text)), text: kept.text };
  answers.set(key, read);
  return read;
}

export const dropAnswer = (key: string) => answers.delete(key);

const isFile = (x: unknown): x is File =>
  typeof x === 'object' && x !== null && 'v' in x && x.v === 1 && 'rows' in x && Array.isArray(x.rows);

export async function loadAnswers(storage: Storage, session: string): Promise<boolean> {
  const asked = generation;
  if (!session) return false;
  const bytes = await storage.fs.readFile(ANSWERS_FILE);
  if (asked !== generation) return false;
  const file: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!isFile(file) || file.session !== session) return false;
  for (const [key, text] of file.rows) if (!answers.has(key)) answers.set(key, { text });
  return answers.has(ME);
}

const textOf = (kept: Kept): string => {
  if (kept.text === undefined && 'value' in kept) kept.text = JSON.stringify(convexToJson(kept.value as Value));
  return kept.text ?? 'null';
};

export function saveAnswers(storage: Storage, session: string): Promise<boolean> {
  const asked = generation;
  return serially(async () => {
    if (!changed || !session || asked !== generation) return false;
    changed = false;
    const rows: [string, string][] = [];
    let chars = 0;
    const newest = [...answers].reverse();
    const whoFirst = [...newest.filter(([key]) => key === ME), ...newest.filter(([key]) => key !== ME)];
    for (const [key, kept] of whoFirst) {
      const text = textOf(kept);
      chars += key.length + text.length;
      if (rows.length === MOST_ANSWERS || chars > MOST_CHARS) break;
      rows.push([key, text]);
    }
    const file: File = { v: 1, session, rows: rows.reverse() };
    try {
      await storage.fs.atomicWriteFile(ANSWERS_FILE, new TextEncoder().encode(JSON.stringify(file)));
      return true;
    } catch (e) {
      changed = true;
      throw e;
    }
  });
}

export function forgetAnswers() {
  generation++;
  answers.clear();
  changed = false;
}

export function eraseAnswers(storage: Storage): Promise<void> {
  return serially(async () => {
    try {
      if (new TextDecoder().decode(await storage.fs.readFile(ANSWERS_FILE)) === ERASED) return;
    } catch (e) {
      if (typeof e === 'object' && e !== null && 'code' in e && e.code === 'ENOENT') return;
      throw e;
    }
    await storage.fs.atomicWriteFile(ANSWERS_FILE, new TextEncoder().encode(ERASED));
  });
}
