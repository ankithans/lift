import type { Doc, Id, TableNames } from '../_generated/dataModel';

export type Look = {
  get<T extends TableNames>(id: Id<T>): Promise<Doc<T> | null>;
  planDay(date: string): Promise<Doc<'planDays'> | null>;
  rhythm(key: string): Promise<Doc<'rhythmBlocks'> | null>;
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function dayLabel(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${WEEKDAYS[at.getUTCDay()]} ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}`;
}

export const weekdayLabel = (weekday: number | null | undefined) =>
  weekday === null || weekday === undefined ? 'no fixed day' : (WEEKDAYS_LONG[weekday] ?? 'no fixed day');

export function timeLabel(minutes: number): string {
  const whole = Math.round(minutes);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export const quoted = (s: string | null | undefined) => `“${(s ?? '').trim() || 'untitled'}”`;

export async function blockTitle(look: Look, date: string, key: string) {
  const day = await look.planDay(date);
  const b = day?.blocks.find((x) => x.key === key);
  if (b) return quoted(b.title);
  const rhythm = await look.rhythm(key);
  return rhythm ? quoted(rhythm.title) : 'a block';
}

export async function programDayTitle(look: Look, id: Id<'programDays'>) {
  const d = await look.get(id);
  return d?.title ?? 'a program day';
}

export async function exerciseName(look: Look, id: Id<'exercises'> | null | undefined) {
  const e = id ? await look.get(id) : null;
  return e?.name ?? 'an exercise';
}

export async function slotLabel(look: Look, id: Id<'programExercises'>) {
  const s = await look.get(id);
  if (!s) return { exercise: 'an exercise', day: 'a program day' };
  return { exercise: await exerciseName(look, s.exerciseId), day: await programDayTitle(look, s.programDayId) };
}

export async function exerciseToDay(look: Look, exerciseId: Id<'exercises'>, dayId: Id<'programDays'>) {
  return `added ${await exerciseName(look, exerciseId)} to ${await programDayTitle(look, dayId)}`;
}

export async function slotSentence(
  look: Look,
  id: Id<'programExercises'>,
  say: (exercise: string, day: string) => string,
) {
  const { exercise, day } = await slotLabel(look, id);
  return say(exercise, day);
}

export async function slotSwap(look: Look, id: Id<'programExercises'>, exerciseId: Id<'exercises'>) {
  const to = await exerciseName(look, exerciseId);
  return await slotSentence(look, id, (e, d) => `swapped ${e} for ${to} on ${d}`);
}

export async function programDayChange(
  look: Look,
  a: { dayId: Id<'programDays'>; title?: string; weekday?: number | null; kind?: 'workout' | 'rest' },
) {
  const day = await programDayTitle(look, a.dayId);
  if (a.weekday !== undefined) return `moved ${day} to ${weekdayLabel(a.weekday)}`;
  if (a.title !== undefined) return `renamed ${day} to ${quoted(a.title)}`;
  if (a.kind === 'rest') return `made ${day} a rest day`;
  if (a.kind === 'workout') return `made ${day} a workout day`;
  return `changed the notes on ${day}`;
}

export async function weekArrangement(look: Look, slots: { weekday: number; dayId: Id<'programDays'> | null }[]) {
  const named: string[] = [];
  for (const s of slots)
    if (s.dayId) named.push(`${await programDayTitle(look, s.dayId)} to ${weekdayLabel(s.weekday)}`);
  if (named.length === 1) return `moved ${named[0]}`;
  return `rearranged the week: ${named.slice(0, 3).join(', ')}${named.length > 3 ? '…' : ''}`;
}

export async function slotChange(
  look: Look,
  a: {
    slotId: Id<'programExercises'>;
    sets?: number;
    repLow?: number;
    repHigh?: number;
    restSec?: number;
    linkNext?: boolean;
  },
) {
  const { exercise, day } = await slotLabel(look, a.slotId);
  if (a.linkNext) return `paired ${exercise} with the next exercise on ${day}`;
  const parts = [
    a.sets !== undefined ? `${Math.round(a.sets)} sets` : null,
    a.repLow !== undefined || a.repHigh !== undefined ? `${a.repLow ?? '?'}–${a.repHigh ?? '?'} reps` : null,
    a.restSec !== undefined ? `${Math.round(a.restSec)} s rest` : null,
  ].filter((p) => p !== null);
  return parts.length ? `set ${exercise} on ${day} to ${parts.join(', ')}` : `changed ${exercise} on ${day}`;
}

export async function workoutTitle(look: Look, id: Id<'workouts'> | null | undefined) {
  const w = id ? await look.get(id) : null;
  return w?.title ?? 'a workout';
}

export async function setLabel(look: Look, id: Id<'sets'>) {
  const s = await look.get(id);
  const we = s ? await look.get(s.workoutExerciseId) : null;
  return { exercise: await exerciseName(look, we?.exerciseId), set: s ? `set ${s.order + 1}` : 'a set' };
}

export async function workoutExerciseName(look: Look, id: Id<'workoutExercises'>) {
  const we = await look.get(id);
  return await exerciseName(look, we?.exerciseId);
}

const AGENTS: [RegExp, string][] = [
  [/claude/i, 'Claude'],
  [/chat\s*gpt|openai|\bgpt/i, 'ChatGPT'],
  [/gemini/i, 'Gemini'],
  [/cursor/i, 'Cursor'],
  [/copilot/i, 'Copilot'],
];

export function agentLabel(name: string | undefined): string {
  const clean = (name ?? '').replace(/\s+/g, ' ').trim();
  for (const [re, label] of AGENTS) if (re.test(clean)) return label;
  return clean ? clean.slice(0, 24) : 'An agent';
}

const PROPER = /^(Spotify|Google|WHOOP|YouTube|Lift|I)\b/;

export function asClause(summary: string): string {
  const first = summary.split(' ')[0] ?? '';
  if (PROPER.test(summary) || !/^[A-Z][a-z]+$/.test(first)) return summary;
  return summary[0].toLowerCase() + summary.slice(1);
}

export function sentence(by: string, summary: string): string {
  return `${by} ${asClause(summary)}`;
}

export function readClause(command: string): string {
  const noun = command.replace(/^(get|list|search|browse)_/, '').replace(/_/g, ' ');
  return `looked at your ${noun}`;
}
