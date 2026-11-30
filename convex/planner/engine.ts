/**
 * Pure planner logic: resolve a date from the Rhythm, bend a day (push the rest,
 * minimum day, day off), and find what's on now. No database access.
 */
import type { Doc } from '../_generated/dataModel';
import type { Block, DayMode } from './model';

export const DAY_END = 24 * 60;
/** Latest a pushed block may end (sleep guard). */
export const PUSH_LIMIT = 23 * 60 + 30;
export const SNAP = 5;

export const snap = (m: number) => Math.round(m / SNAP) * SNAP;
export const clampMin = (m: number) => Math.max(0, Math.min(DAY_END, m));

export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export function byStart(a: { start: number; end: number }, b: { start: number; end: number }) {
  return a.start - b.start || a.end - b.end;
}

/** The Rhythm's blocks for one weekday and variant, as day blocks. */
export function fromRhythm(rows: Doc<'rhythmBlocks'>[], weekday: number, variant: 'standard' | 'minimum'): Block[] {
  return rows
    .filter((r) => r.variant === variant && r.weekdays.includes(weekday))
    .map((r) => ({
      key: r._id as string,
      areaId: r.areaId,
      title: r.title,
      start: r.start,
      end: r.end,
      kind: r.kind,
      fixed: r.fixed,
      ...(r.intent ? { intent: r.intent } : {}),
      ...(r.remindMin !== undefined ? { remindMin: r.remindMin } : {}),
      status: 'planned' as const,
    }))
    .sort(byStart);
}

export type ResolvedDay = {
  date: string;
  mode: DayMode;
  blocks: Block[];
  custom: boolean;
  energy?: number;
  closedAt?: number;
  note?: string;
};

/** A date's plan: its own row if it was ever changed, otherwise the Rhythm. */
export function resolveDay(date: string, rhythm: Doc<'rhythmBlocks'>[], row: Doc<'planDays'> | null): ResolvedDay {
  if (row) {
    return {
      date,
      mode: row.mode,
      blocks: [...row.blocks].sort(byStart),
      custom: true,
      energy: row.energy,
      closedAt: row.closedAt,
      note: row.note,
    };
  }
  return { date, mode: 'normal', blocks: fromRhythm(rhythm, weekdayOf(date), 'standard'), custom: false };
}

/**
 * "Running late": move every planned, non-fixed block that starts at or after
 * `from` by `delta` minutes, keeping order and never overlapping fixed or done
 * blocks: a block that runs into one is shortened to end where it starts (if at
 * least 30 minutes remain), otherwise it hops past it. Blocks pushed beyond the
 * sleep guard are returned in `overflow` (and left out of `blocks`).
 */
export function pushRest(blocks: Block[], from: number, delta: number) {
  const sorted = [...blocks].sort(byStart);
  const moving = sorted.filter((b) => b.status === 'planned' && !b.fixed && b.start >= from);
  const anchors = sorted.filter((b) => !moving.includes(b) && b.status !== 'skipped');
  const placed: Block[] = [];
  const overflow: Block[] = [];
  let cursor = from;
  for (const b of moving) {
    let length = b.end - b.start;
    let start = Math.max(b.start + delta, cursor);
    for (;;) {
      const hit = anchors.find((a) => a.start < start + length && a.end > start);
      if (!hit) break;
      // Enough room before the fixed block? Shorten to fit (a late DSA still happens before work).
      const room = hit.start - start;
      if (room >= Math.min(30, length)) {
        length = room;
        break;
      }
      start = hit.end;
    }
    if (start + length > PUSH_LIMIT) {
      overflow.push(b);
      continue;
    }
    placed.push({ ...b, start, end: start + length });
    cursor = start + length;
  }
  return { blocks: [...anchors, ...placed, ...sorted.filter((b) => b.status === 'skipped')].sort(byStart), overflow };
}

/**
 * Switch the rest of a day to another plan (minimum day, back to normal, day
 * off). What already happened (ended, done) stays; what's ahead is replaced.
 */
export function switchRest(blocks: Block[], replacement: Block[], nowMin: number) {
  const kept = blocks.filter(
    (b) => b.end <= nowMin || b.status === 'done' || (b.start < nowMin && b.status !== 'skipped'),
  );
  const keys = new Set(kept.map((b) => b.key));
  const ahead = replacement.filter(
    (b) => b.start >= nowMin && !keys.has(b.key) && !kept.some((k) => k.start < b.end && k.end > b.start),
  );
  return [...kept, ...ahead].sort(byStart);
}

/** What's on at `nowMin`, and what comes next. Skipped blocks don't count. */
export function nowAndNext(blocks: Block[], nowMin: number) {
  const live = blocks.filter((b) => b.status !== 'skipped').sort(byStart);
  const now = live.find((b) => b.start <= nowMin && b.end > nowMin) ?? null;
  const next =
    live.find((b) => b.start >= (now ? now.end : nowMin) && b !== now) ?? live.find((b) => b.start > nowMin) ?? null;
  return { now, next };
}

/**
 * Planned and done minutes per area. A block counts as done once it is marked
 * done, or once it has ended without being skipped (plans are bent when they
 * break, so an ended block is assumed to have happened).
 */
export function areaMinutes(days: { date: string; blocks: Block[] }[], today: string, nowMin: number) {
  const out = new Map<string, { planned: number; done: number }>();
  for (const d of days) {
    for (const b of d.blocks) {
      if (b.status === 'skipped') continue;
      const m = out.get(b.areaId) ?? { planned: 0, done: 0 };
      const len = b.end - b.start;
      m.planned += len;
      if (b.status === 'done' || d.date < today || (d.date === today && b.end <= nowMin)) m.done += len;
      out.set(b.areaId, m);
    }
  }
  return out;
}

export function validRange(start: number, end: number) {
  return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end <= DAY_END && end - start >= SNAP;
}

export function newKey() {
  return `x${[...crypto.getRandomValues(new Uint8Array(6))].map((n) => n.toString(36).padStart(2, '0')).join('')}`;
}

export const hhmm = (m: number) =>
  `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
