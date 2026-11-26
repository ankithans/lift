import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { defineMutation, defineQuery } from "../lib/commands";
import { groupTasks, MAX_SESSION_SEC, shiftDate } from "../lib/taskBoard";
import { isDate, localDate } from "../lib/time";
import { fail, own, type Ctx } from "../lib/util";
import { getProfile } from "./profile";

const OPEN_LIMIT = 500;
const TITLE_MAX = 200;
const NOTE_MAX = 280;

const todayArg = v.optional(v.string());
const todayDoc = "`today` is the user's local date (YYYY-MM-DD); defaults to the date in their profile timezone.";

function view(t: Doc<"tasks">) {
  return {
    _id: t._id,
    title: t.title,
    note: t.note ?? null,
    status: t.status,
    when: t.when,
    order: t.order,
    doneAt: t.doneAt ?? null,
    startedAt: t.startedAt ?? null,
    spentSec: t.spentSec ?? 0,
  };
}
export type TaskView = ReturnType<typeof view>;

async function openTasks(ctx: Ctx, userId: Id<"users">) {
  return await ctx.db
    .query("tasks")
    .withIndex("by_userId_and_status_and_when", (q) => q.eq("userId", userId).eq("status", "open"))
    .take(OPEN_LIMIT);
}

async function resolveToday(ctx: Ctx, userId: Id<"users">, today: string | undefined) {
  if (today !== undefined) {
    if (!isDate(today)) fail("today must be YYYY-MM-DD");
    return today;
  }
  const profile = await getProfile(ctx, userId);
  return localDate(Date.now(), profile?.timezone);
}

function resolveWhen(when: string, today: string) {
  if (when === "today") return today;
  if (when === "tomorrow") return shiftDate(today, 1);
  if (when === "later") return "later";
  if (isDate(when)) return when;
  return fail('when must be "today", "tomorrow", "later" or YYYY-MM-DD');
}

function cleanTitle(title: string) {
  const t = title.replace(/\s+/g, " ").trim();
  if (!t) fail("Task needs a title");
  return t.slice(0, TITLE_MAX);
}

function cleanNote(note: string) {
  const n = note.replace(/\s+/g, " ").trim();
  return n ? n.slice(0, NOTE_MAX) : undefined;
}

/** Focus time including the running session, to bank when a session ends. */
function bankedSpent(t: Doc<"tasks">, now: number) {
  if (!t.startedAt) return t.spentSec;
  const session = Math.min(MAX_SESSION_SEC, Math.max(0, Math.round((now - t.startedAt) / 1000)));
  return (t.spentSec ?? 0) + session;
}

/** Only one task runs at a time: stop every other running one, keeping its time. */
async function stopRunning(ctx: MutationCtx, open: Doc<"tasks">[], except: Id<"tasks">) {
  const now = Date.now();
  for (const t of open) {
    if (t.startedAt && t._id !== except) await ctx.db.patch(t._id, { startedAt: undefined, spentSec: bankedSpent(t, now) });
  }
}

/** An order value before the first or after the last open task. */
const edge = (open: Doc<"tasks">[], end: "top" | "bottom") => {
  if (open.length === 0) return 0;
  const orders = open.map((t) => t.order);
  return end === "top" ? Math.min(...orders) - 1 : Math.max(...orders) + 1;
};

export const getTasks = defineQuery({
  name: "get_tasks",
  description:
    "The day planner. Returns { today, upcoming, later, done }: today's ordered list (unfinished tasks from the last two days carry over; the first three are the focus), tasks planned for later dates, the Later list, and tasks finished today. A task with startedAt is the one being worked on now; spentSec is focus time. `today` is the user's local date YYYY-MM-DD (required).",
  args: { today: v.string() },
  run: async (ctx, { userId }, { today }) => {
    if (!isDate(today)) fail("today must be YYYY-MM-DD");
    const open = await openTasks(ctx, userId);
    const done = await ctx.db
      .query("tasks")
      .withIndex("by_userId_and_status_and_when", (q) => q.eq("userId", userId).eq("status", "done").eq("when", today))
      .take(200);
    return groupTasks([...open, ...done].map(view), today);
  },
});

export const listDone = defineQuery({
  name: "list_done_tasks",
  description:
    "Tasks finished between two local dates (inclusive, YYYY-MM-DD), oldest first, with focus time. Use for 'what did I get done this week?'.",
  args: { from: v.string(), to: v.string() },
  run: async (ctx, { userId }, { from, to }) => {
    if (!isDate(from) || !isDate(to)) fail("from and to must be YYYY-MM-DD");
    const done = await ctx.db
      .query("tasks")
      .withIndex("by_userId_and_status_and_when", (q) => q.eq("userId", userId).eq("status", "done").gte("when", from).lte("when", to))
      .take(500);
    return done.map(view);
  },
});

export const addTask = defineMutation({
  name: "add_task",
  description:
    'Add a task. `when` is "today" (default), "tomorrow", "later" or a date YYYY-MM-DD. `top: true` puts it first (it becomes the next thing to do); otherwise it goes last. `note` is an optional one-line first step. ' +
    todayDoc,
  args: {
    title: v.string(),
    when: v.optional(v.string()),
    top: v.optional(v.boolean()),
    note: v.optional(v.string()),
    today: todayArg,
  },
  run: async (ctx, { userId }, args) => {
    const today = await resolveToday(ctx, userId, args.today);
    const open = await openTasks(ctx, userId);
    return await ctx.db.insert("tasks", {
      userId,
      title: cleanTitle(args.title),
      note: args.note !== undefined ? cleanNote(args.note) : undefined,
      status: "open",
      when: resolveWhen(args.when ?? "today", today),
      order: edge(open, args.top ? "top" : "bottom"),
    });
  },
  summarize: (args) => `Added "${args.title}"`,
});

export const updateTask = defineMutation({
  name: "update_task",
  description:
    'Rename a task, set its one-line first step (`note`, empty string clears it), or move it: `when` is "today", "tomorrow", "later" or YYYY-MM-DD. A moved task goes to the end of its new list. ' +
    todayDoc,
  args: {
    taskId: v.id("tasks"),
    title: v.optional(v.string()),
    note: v.optional(v.string()),
    when: v.optional(v.string()),
    today: todayArg,
  },
  run: async (ctx, { userId }, args) => {
    const task = await own(ctx, userId, "tasks", args.taskId);
    const patch: Partial<Doc<"tasks">> = {};
    if (args.title !== undefined) patch.title = cleanTitle(args.title);
    if (args.note !== undefined) patch.note = cleanNote(args.note);
    if (args.when !== undefined) {
      if (task.status === "done") fail("Reopen the task before moving it");
      const today = await resolveToday(ctx, userId, args.today);
      const when = resolveWhen(args.when, today);
      if (when !== task.when) {
        patch.when = when;
        patch.order = edge(await openTasks(ctx, userId), "bottom");
        // A running task moved off today stops its timer.
        if (task.startedAt && when !== today) {
          patch.startedAt = undefined;
          patch.spentSec = bankedSpent(task, Date.now());
        }
      }
    }
    await ctx.db.patch(task._id, patch);
    return null;
  },
  summarize: (args) => (args.when ? `Moved a task to ${args.when}` : "Edited a task"),
});

export const completeTask = defineMutation({
  name: "complete_task",
  description:
    "Mark a task done (`done: true`) or reopen it (`done: false`, it returns to today). A running focus session is banked. " + todayDoc,
  args: { taskId: v.id("tasks"), done: v.boolean(), today: todayArg },
  run: async (ctx, { userId }, { taskId, done, today }) => {
    const task = await own(ctx, userId, "tasks", taskId);
    const todayIn = await resolveToday(ctx, userId, today);
    if (done) {
      if (task.status === "done") return null;
      const now = Date.now();
      await ctx.db.patch(task._id, {
        status: "done",
        when: todayIn,
        doneAt: now,
        startedAt: undefined,
        spentSec: bankedSpent(task, now),
      });
    } else {
      if (task.status === "open") return null;
      const open = await openTasks(ctx, userId);
      const order = open.some((t) => t.order === task.order) ? edge(open, "bottom") : task.order;
      await ctx.db.patch(task._id, { status: "open", when: todayIn, doneAt: undefined, order });
    }
    return null;
  },
  summarize: (args) => (args.done ? "Finished a task" : "Reopened a task"),
});

export const startTask = defineMutation({
  name: "start_task",
  description:
    "Focus on a task now: it moves to the top of today and its timer starts. Any other running task stops (its time is kept). " + todayDoc,
  args: { taskId: v.id("tasks"), today: todayArg },
  run: async (ctx, { userId }, { taskId, today }) => {
    const task = await own(ctx, userId, "tasks", taskId);
    if (task.status === "done") fail("Reopen the task first");
    const open = await openTasks(ctx, userId);
    await stopRunning(ctx, open, task._id);
    const others = open.filter((t) => t._id !== task._id);
    await ctx.db.patch(task._id, {
      when: await resolveToday(ctx, userId, today),
      order: Math.min(task.order, edge(others, "top")),
      startedAt: task.startedAt ?? Date.now(),
    });
    return null;
  },
  summarize: () => "Started a task",
});

export const stopTask = defineMutation({
  name: "stop_task",
  description: "Pause the focus timer on a task, keeping the time spent so far.",
  args: { taskId: v.id("tasks") },
  run: async (ctx, { userId }, { taskId }) => {
    const task = await own(ctx, userId, "tasks", taskId);
    if (task.startedAt) await ctx.db.patch(task._id, { startedAt: undefined, spentSec: bankedSpent(task, Date.now()) });
    return null;
  },
  summarize: () => "Paused a task",
});

export const moveTask = defineMutation({
  name: "move_task",
  description:
    "Reorder: place a task right after `afterId` in its list, or first when `afterId` is null. Use update_task to move it to another day or Later.",
  args: { taskId: v.id("tasks"), afterId: v.union(v.id("tasks"), v.null()) },
  run: async (ctx, { userId }, { taskId, afterId }) => {
    const task = await own(ctx, userId, "tasks", taskId);
    if (task.status === "done") return null;
    let open = (await openTasks(ctx, userId)).filter((t) => t._id !== task._id);
    let order: number;
    if (afterId === null) {
      order = edge(open, "top");
    } else {
      await own(ctx, userId, "tasks", afterId);
      const place = () => {
        const after = open.find((t) => t._id === afterId);
        if (!after) return fail("Can only place a task after an open task");
        const next = open.filter((t) => t.order > after.order).reduce((m, t) => Math.min(m, t.order), Infinity);
        return { after: after.order, next };
      };
      let { after, next } = place();
      // Orders ran out of room between the two: renumber everything 0, 1, 2… and retry.
      if (next !== Infinity && next - after < 1e-6) {
        open = [...open].sort((a, b) => a.order - b.order || (a._id < b._id ? -1 : 1));
        for (const [i, t] of open.entries()) {
          if (t.order !== i) await ctx.db.patch(t._id, { order: i });
          t.order = i;
        }
        ({ after, next } = place());
      }
      order = next === Infinity ? after + 1 : (after + next) / 2;
    }
    await ctx.db.patch(task._id, { order });
    return null;
  },
  summarize: () => "Reordered tasks",
});

export const deleteTask = defineMutation({
  name: "delete_task",
  description: "Delete a task for good.",
  args: { taskId: v.id("tasks") },
  run: async (ctx, { userId }, { taskId }) => {
    const task = await own(ctx, userId, "tasks", taskId);
    await ctx.db.delete(task._id);
    return null;
  },
  summarize: () => "Deleted a task",
});
