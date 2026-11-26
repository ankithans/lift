/**
 * Day-planner board logic shared by the server (get_tasks) and the app.
 * Dates are the user's local calendar dates as `YYYY-MM-DD` strings.
 */

/** Unfinished tasks from this many past days still show on today. */
export const CARRY_DAYS = 2;
/** The first few tasks of today are the focus. */
export const FOCUS_COUNT = 3;
/** A forgotten focus timer stops counting after this long. */
export const MAX_SESSION_SEC = 4 * 3600;

export function shiftDate(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type BoardTask = { _id: string; status: "open" | "done"; when: string; order: number; doneAt?: number | null };

const byOrder = (a: BoardTask, b: BoardTask) => a.order - b.order || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0);

/** Split tasks into today, upcoming dates, Later, and done today. */
export function groupTasks<T extends BoardTask>(tasks: T[], today: string) {
  const oldest = shiftDate(today, -CARRY_DAYS);
  const board = { today: [] as T[], upcoming: [] as T[], later: [] as T[], done: [] as T[] };
  for (const t of tasks) {
    if (t.status === "done") {
      if (t.when === today) board.done.push(t);
    } else if (t.when === "later" || t.when < oldest) board.later.push(t);
    else if (t.when <= today) board.today.push(t);
    else board.upcoming.push(t);
  }
  board.today.sort(byOrder);
  board.later.sort(byOrder);
  board.upcoming.sort((a, b) => (a.when === b.when ? byOrder(a, b) : a.when < b.when ? -1 : 1));
  board.done.sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0));
  return board;
}

/** Total focus time on a task, including a session that is still running. */
export function focusSeconds(t: { startedAt: number | null; spentSec: number }, now: number) {
  const running = t.startedAt ? Math.min(MAX_SESSION_SEC, Math.max(0, (now - t.startedAt) / 1000)) : 0;
  return Math.round(t.spentSec + running);
}
