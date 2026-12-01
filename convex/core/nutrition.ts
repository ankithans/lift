import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import { addDays } from '../calendar/render';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';
import { dayLabel, quoted } from '../lib/sentence';
import { isDate, localDate } from '../lib/time';
import { fail, own, round1, type Ctx } from '../lib/util';
import { mealSlot, nutritionKind } from '../nutrition/model';
import schema from '../schema';
import { getProfile } from './profile';

const DAY_MS = 86_400_000;

const targetView = v.object({
  calories: v.union(v.number(), v.null()),
  proteinG: v.union(v.number(), v.null()),
  carbsG: v.union(v.number(), v.null()),
  fatG: v.union(v.number(), v.null()),
  fiberG: v.union(v.number(), v.null()),
  caffeineMaxMg: v.union(v.number(), v.null()),
  waterMl: v.union(v.number(), v.null()),
  notes: v.union(v.string(), v.null()),
  updatedAt: v.number(),
});

const totalsView = v.object({
  calories: v.number(),
  proteinG: v.number(),
  carbsG: v.number(),
  fatG: v.number(),
  fiberG: v.number(),
  caffeineMg: v.number(),
  alcoholDrinks: v.number(),
  mealCount: v.number(),
  supplementCount: v.number(),
});

const remainingView = v.object({
  calories: v.union(v.number(), v.null()),
  proteinG: v.union(v.number(), v.null()),
  carbsG: v.union(v.number(), v.null()),
  fatG: v.union(v.number(), v.null()),
  fiberG: v.union(v.number(), v.null()),
  caffeineMg: v.union(v.number(), v.null()),
});

function formatTargets(t: Doc<'nutritionTargets'> | null) {
  if (!t) return null;
  return {
    calories: t.calories ?? null,
    proteinG: t.proteinG ?? null,
    carbsG: t.carbsG ?? null,
    fatG: t.fatG ?? null,
    fiberG: t.fiberG ?? null,
    caffeineMaxMg: t.caffeineMaxMg ?? null,
    waterMl: t.waterMl ?? null,
    notes: t.notes ?? null,
    updatedAt: t.updatedAt,
  };
}

function summarizeEntries(entries: readonly Doc<'nutritionEntries'>[]) {
  let calories = 0;
  let proteinG = 0;
  let carbsG = 0;
  let fatG = 0;
  let fiberG = 0;
  let caffeineMg = 0;
  let alcoholDrinks = 0;
  let mealCount = 0;
  let supplementCount = 0;
  for (const e of entries) {
    if (e.calories !== undefined) calories += e.calories;
    if (e.proteinG !== undefined) proteinG += e.proteinG;
    if (e.carbsG !== undefined) carbsG += e.carbsG;
    if (e.fatG !== undefined) fatG += e.fatG;
    if (e.fiberG !== undefined) fiberG += e.fiberG;
    if (e.caffeineMg !== undefined) caffeineMg += e.caffeineMg;
    if (e.alcoholDrinks !== undefined) alcoholDrinks += e.alcoholDrinks;
    if (e.kind === 'meal') mealCount++;
    if (e.kind === 'supplement') supplementCount++;
  }
  return {
    calories: Math.round(calories),
    proteinG: round1(proteinG),
    carbsG: round1(carbsG),
    fatG: round1(fatG),
    fiberG: round1(fiberG),
    caffeineMg: Math.round(caffeineMg),
    alcoholDrinks: round1(alcoholDrinks),
    mealCount,
    supplementCount,
  };
}

function diffOrNull(target: number | null | undefined, actual: number, whole: boolean) {
  if (target === null || target === undefined) return null;
  const diff = target - actual;
  return whole ? Math.round(diff) : round1(diff);
}

async function todayOf(ctx: Ctx, userId: Id<'users'>) {
  const profile = await getProfile(ctx, userId);
  return localDate(Date.now(), profile?.timezone ?? 'Asia/Kolkata');
}

function nonNeg(value: number | undefined, max: number, label: string, whole = false): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value < 0 || value > max) fail(`${label} must be between 0 and ${max}.`);
  return whole ? Math.round(value) : round1(value);
}

function optTarget(value: number | null | undefined, max: number, label: string, whole = false) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Number.isFinite(value) || value <= 0 || value > max) fail(`${label} must be between 1 and ${max}.`);
  return whole ? Math.round(value) : round1(value);
}

export const getNutritionTargets = defineQuery(access('nutrition', 'read'), {
  name: 'get_nutrition_targets',
  description:
    'Daily nutrition targets: calories (kcal), protein/carbs/fat/fiber (g), caffeine cap (mg), water (ml), notes.',
  args: {},
  returns: v.union(targetView, v.null()),
  run: async (ctx, { userId }) => {
    const row = await ctx.db
      .query('nutritionTargets')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .unique();
    return formatTargets(row);
  },
});

export const setNutritionTargets = defineMutation(access('nutrition', 'write'), {
  name: 'set_nutrition_targets',
  description:
    'Set or update daily nutrition targets: calories (kcal), proteinG, carbsG, fatG, fiberG (grams), caffeineMaxMg (mg), waterMl (ml), notes. Pass null to clear a field.',
  args: {
    calories: v.optional(v.union(v.number(), v.null())),
    proteinG: v.optional(v.union(v.number(), v.null())),
    carbsG: v.optional(v.union(v.number(), v.null())),
    fatG: v.optional(v.union(v.number(), v.null())),
    fiberG: v.optional(v.union(v.number(), v.null())),
    caffeineMaxMg: v.optional(v.union(v.number(), v.null())),
    waterMl: v.optional(v.union(v.number(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
  },
  audit: true,
  returns: v.id('nutritionTargets'),
  run: async (ctx, { userId }, a) => {
    const calories = optTarget(a.calories, 15000, 'calories', true);
    const proteinG = optTarget(a.proteinG, 1000, 'proteinG');
    const carbsG = optTarget(a.carbsG, 2000, 'carbsG');
    const fatG = optTarget(a.fatG, 1000, 'fatG');
    const fiberG = optTarget(a.fiberG, 300, 'fiberG');
    const caffeineMaxMg = optTarget(a.caffeineMaxMg, 2000, 'caffeineMaxMg', true);
    const waterMl = optTarget(a.waterMl, 20000, 'waterMl', true);
    const patch: Partial<{
      calories: number | undefined;
      proteinG: number | undefined;
      carbsG: number | undefined;
      fatG: number | undefined;
      fiberG: number | undefined;
      caffeineMaxMg: number | undefined;
      waterMl: number | undefined;
      notes: string | undefined;
      updatedAt: number;
    }> = { updatedAt: Date.now() };
    if (calories !== undefined) patch.calories = calories ?? undefined;
    if (proteinG !== undefined) patch.proteinG = proteinG ?? undefined;
    if (carbsG !== undefined) patch.carbsG = carbsG ?? undefined;
    if (fatG !== undefined) patch.fatG = fatG ?? undefined;
    if (fiberG !== undefined) patch.fiberG = fiberG ?? undefined;
    if (caffeineMaxMg !== undefined) patch.caffeineMaxMg = caffeineMaxMg ?? undefined;
    if (waterMl !== undefined) patch.waterMl = waterMl ?? undefined;
    if (a.notes !== undefined) {
      const trimmed = a.notes === null ? '' : a.notes.trim().slice(0, 500);
      patch.notes = trimmed === '' ? undefined : trimmed;
    }
    const existing = await ctx.db
      .query('nutritionTargets')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return await ctx.db.insert('nutritionTargets', {
      userId,
      ...(patch.calories !== undefined ? { calories: patch.calories } : {}),
      ...(patch.proteinG !== undefined ? { proteinG: patch.proteinG } : {}),
      ...(patch.carbsG !== undefined ? { carbsG: patch.carbsG } : {}),
      ...(patch.fatG !== undefined ? { fatG: patch.fatG } : {}),
      ...(patch.fiberG !== undefined ? { fiberG: patch.fiberG } : {}),
      ...(patch.caffeineMaxMg !== undefined ? { caffeineMaxMg: patch.caffeineMaxMg } : {}),
      ...(patch.waterMl !== undefined ? { waterMl: patch.waterMl } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      updatedAt: patch.updatedAt!,
    });
  },
  summarize: (a) => {
    const parts = [
      typeof a.calories === 'number' ? `${Math.round(a.calories)} kcal` : null,
      typeof a.proteinG === 'number' ? `${round1(a.proteinG)} g protein` : null,
      typeof a.carbsG === 'number' ? `${round1(a.carbsG)} g carbs` : null,
      typeof a.fatG === 'number' ? `${round1(a.fatG)} g fat` : null,
    ].filter((x): x is string => x !== null);
    return parts.length ? `set your daily nutrition targets to ${parts.join(', ')}` : 'updated your nutrition targets';
  },
});

export const getNutritionDay = defineQuery(access('nutrition', 'read'), {
  name: 'get_nutrition_day',
  description:
    'Everything logged for one date (YYYY-MM-DD, defaults to today): daily targets, totals (calories, protein/carbs/fat/fiber, caffeine mg, alcohol drinks), remaining vs targets, and every meal, supplement, caffeine and alcohol entry.',
  args: { date: v.optional(v.string()) },
  returns: v.object({
    date: v.string(),
    targets: v.union(targetView, v.null()),
    totals: totalsView,
    remaining: remainingView,
    entries: v.array(schema.doc('nutritionEntries')),
  }),
  run: async (ctx, { userId }, a) => {
    const date = a.date ?? (await todayOf(ctx, userId));
    if (!isDate(date)) fail('date must be YYYY-MM-DD.');
    const targetRow = await ctx.db
      .query('nutritionTargets')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .unique();
    const entries = await ctx.db
      .query('nutritionEntries')
      .withIndex('by_userId_and_date_and_loggedAt', (q) => q.eq('userId', userId).eq('date', date))
      .order('asc')
      .take(200);
    const targets = formatTargets(targetRow);
    const totals = summarizeEntries(entries);
    return {
      date,
      targets,
      totals,
      remaining: {
        calories: diffOrNull(targets?.calories, totals.calories, true),
        proteinG: diffOrNull(targets?.proteinG, totals.proteinG, false),
        carbsG: diffOrNull(targets?.carbsG, totals.carbsG, false),
        fatG: diffOrNull(targets?.fatG, totals.fatG, false),
        fiberG: diffOrNull(targets?.fiberG, totals.fiberG, false),
        caffeineMg: diffOrNull(targets?.caffeineMaxMg, totals.caffeineMg, true),
      },
      entries,
    };
  },
});

export const listNutritionDays = defineQuery(access('nutrition', 'read'), {
  name: 'list_nutrition_days',
  description:
    'Daily nutrition summaries across a date range (YYYY-MM-DD inclusive, max 60 days; default last 7 days): calories, macros, supplements taken, caffeine mg, alcohol drinks per day, plus averages on logged days and current targets.',
  args: { from: v.optional(v.string()), to: v.optional(v.string()) },
  returns: v.object({
    from: v.string(),
    to: v.string(),
    targets: v.union(targetView, v.null()),
    days: v.array(
      v.object({
        date: v.string(),
        totals: totalsView,
        supplements: v.array(v.string()),
        entryCount: v.number(),
      }),
    ),
    averages: v.object({
      loggedDays: v.number(),
      calories: v.number(),
      proteinG: v.number(),
      carbsG: v.number(),
      fatG: v.number(),
      caffeineMg: v.number(),
      alcoholDrinks: v.number(),
    }),
  }),
  run: async (ctx, { userId }, a) => {
    const to = a.to ?? (await todayOf(ctx, userId));
    const from = a.from ?? addDays(to, -6);
    if (!isDate(from) || !isDate(to)) fail('from and to must be YYYY-MM-DD.');
    if (from > to) fail('from must be on or before to.');
    const spanDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
    if (spanDays > 60) fail('Ask for at most 60 days at a time.');
    const targetRow = await ctx.db
      .query('nutritionTargets')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .unique();
    const rows = await ctx.db
      .query('nutritionEntries')
      .withIndex('by_userId_and_date_and_loggedAt', (q) => q.eq('userId', userId).gte('date', from).lte('date', to))
      .order('asc')
      .take(2000);
    const byDate = new Map<string, Doc<'nutritionEntries'>[]>();
    for (const r of rows) {
      const list = byDate.get(r.date) ?? [];
      list.push(r);
      byDate.set(r.date, list);
    }
    const days = [...byDate.entries()]
      .sort(([d1], [d2]) => d1.localeCompare(d2))
      .map(([date, list]) => ({
        date,
        totals: summarizeEntries(list),
        supplements: list
          .filter((e) => e.kind === 'supplement')
          .map((e) => (e.dose ? `${e.name} (${e.dose})` : e.name)),
        entryCount: list.length,
      }));
    const n = days.length || 1;
    const sum = (pick: (d: (typeof days)[number]) => number) => days.reduce((acc, d) => acc + pick(d), 0);
    return {
      from,
      to,
      targets: formatTargets(targetRow),
      days,
      averages: {
        loggedDays: days.length,
        calories: days.length ? Math.round(sum((d) => d.totals.calories) / n) : 0,
        proteinG: days.length ? round1(sum((d) => d.totals.proteinG) / n) : 0,
        carbsG: days.length ? round1(sum((d) => d.totals.carbsG) / n) : 0,
        fatG: days.length ? round1(sum((d) => d.totals.fatG) / n) : 0,
        caffeineMg: days.length ? Math.round(sum((d) => d.totals.caffeineMg) / n) : 0,
        alcoholDrinks: days.length ? round1(sum((d) => d.totals.alcoholDrinks) / n) : 0,
      },
    };
  },
});

export const logNutritionEntry = defineMutation(access('nutrition', 'write'), {
  name: 'log_nutrition_entry',
  description:
    'Log a meal, supplement, caffeine or alcohol entry for a date (YYYY-MM-DD, defaults to today). For meals pass calories, proteinG, carbsG, fatG, optional fiberG and mealSlot (breakfast|lunch|dinner|snack). For supplements pass name and optional dose. For caffeine pass caffeineMg. For alcohol pass alcoholDrinks and optional calories.',
  args: {
    date: v.optional(v.string()),
    kind: nutritionKind,
    name: v.string(),
    mealSlot: v.optional(mealSlot),
    calories: v.optional(v.number()),
    proteinG: v.optional(v.number()),
    carbsG: v.optional(v.number()),
    fatG: v.optional(v.number()),
    fiberG: v.optional(v.number()),
    dose: v.optional(v.string()),
    caffeineMg: v.optional(v.number()),
    alcoholDrinks: v.optional(v.number()),
    loggedAt: v.optional(v.number()),
    notes: v.optional(v.string()),
  },
  audit: true,
  returns: v.id('nutritionEntries'),
  run: async (ctx, { userId, actor }, a) => {
    const date = a.date ?? (await todayOf(ctx, userId));
    if (!isDate(date)) fail('date must be YYYY-MM-DD.');
    const name = a.name.trim().slice(0, 160);
    if (!name) fail('Write a name for this entry.');
    const calories = nonNeg(a.calories, 10000, 'calories', true);
    const proteinG = nonNeg(a.proteinG, 500, 'proteinG');
    const carbsG = nonNeg(a.carbsG, 1000, 'carbsG');
    const fatG = nonNeg(a.fatG, 500, 'fatG');
    const fiberG = nonNeg(a.fiberG, 200, 'fiberG');
    const caffeineMg = nonNeg(a.caffeineMg, 2000, 'caffeineMg', true);
    const alcoholDrinks = nonNeg(a.alcoholDrinks, 40, 'alcoholDrinks');
    const dose = a.dose?.trim().slice(0, 80) || undefined;
    const notes = a.notes?.trim().slice(0, 500) || undefined;
    const loggedAt = a.loggedAt !== undefined && Number.isFinite(a.loggedAt) ? a.loggedAt : Date.now();
    return await ctx.db.insert('nutritionEntries', {
      userId,
      date,
      kind: a.kind,
      name,
      loggedAt,
      ...(a.mealSlot ? { mealSlot: a.mealSlot } : {}),
      ...(calories !== undefined ? { calories } : {}),
      ...(proteinG !== undefined ? { proteinG } : {}),
      ...(carbsG !== undefined ? { carbsG } : {}),
      ...(fatG !== undefined ? { fatG } : {}),
      ...(fiberG !== undefined ? { fiberG } : {}),
      ...(dose ? { dose } : {}),
      ...(caffeineMg !== undefined ? { caffeineMg } : {}),
      ...(alcoholDrinks !== undefined ? { alcoholDrinks } : {}),
      ...(notes ? { notes } : {}),
      source: actor,
    });
  },
  summarize: (a) => {
    const when = a.date ? ` for ${dayLabel(a.date)}` : '';
    if (a.kind === 'meal') {
      const detail = [
        a.calories !== undefined ? `${Math.round(a.calories)} kcal` : null,
        a.proteinG !== undefined ? `${round1(a.proteinG)} g protein` : null,
      ]
        .filter(Boolean)
        .join(', ');
      return `logged meal ${quoted(a.name)}${detail ? ` (${detail})` : ''}${when}`;
    }
    if (a.kind === 'supplement') {
      return `logged supplement ${quoted(a.name)}${a.dose ? ` (${a.dose.trim()})` : ''}${when}`;
    }
    if (a.kind === 'caffeine') {
      return `logged ${a.caffeineMg !== undefined ? `${Math.round(a.caffeineMg)} mg caffeine (` : ''}${quoted(a.name)}${a.caffeineMg !== undefined ? ')' : ''}${when}`;
    }
    return `logged ${a.alcoholDrinks !== undefined ? `${round1(a.alcoholDrinks)} drinks (` : ''}${quoted(a.name)}${a.alcoholDrinks !== undefined ? ')' : ''}${when}`;
  },
});

export const updateNutritionEntry = defineMutation(access('nutrition', 'write'), {
  name: 'update_nutrition_entry',
  description: 'Edit an existing nutrition entry (name, date, macros, dose, caffeineMg, alcoholDrinks, notes).',
  args: {
    entryId: v.id('nutritionEntries'),
    date: v.optional(v.string()),
    name: v.optional(v.string()),
    mealSlot: v.optional(v.union(mealSlot, v.null())),
    calories: v.optional(v.union(v.number(), v.null())),
    proteinG: v.optional(v.union(v.number(), v.null())),
    carbsG: v.optional(v.union(v.number(), v.null())),
    fatG: v.optional(v.union(v.number(), v.null())),
    fiberG: v.optional(v.union(v.number(), v.null())),
    dose: v.optional(v.union(v.string(), v.null())),
    caffeineMg: v.optional(v.union(v.number(), v.null())),
    alcoholDrinks: v.optional(v.union(v.number(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  run: async (ctx, { userId }, a) => {
    const row = await own(ctx, userId, 'nutritionEntries', a.entryId);
    if (a.date !== undefined && !isDate(a.date)) fail('date must be YYYY-MM-DD.');
    const patch: Partial<{
      date: string;
      name: string;
      mealSlot: 'breakfast' | 'lunch' | 'dinner' | 'snack' | undefined;
      calories: number | undefined;
      proteinG: number | undefined;
      carbsG: number | undefined;
      fatG: number | undefined;
      fiberG: number | undefined;
      dose: string | undefined;
      caffeineMg: number | undefined;
      alcoholDrinks: number | undefined;
      notes: string | undefined;
    }> = {};
    if (a.date !== undefined) patch.date = a.date;
    if (a.name !== undefined) {
      const name = a.name.trim().slice(0, 160);
      if (!name) fail('Write a name for this entry.');
      patch.name = name;
    }
    if (a.mealSlot !== undefined) patch.mealSlot = a.mealSlot ?? undefined;
    if (a.calories !== undefined)
      patch.calories = a.calories === null ? undefined : nonNeg(a.calories, 10000, 'calories', true);
    if (a.proteinG !== undefined)
      patch.proteinG = a.proteinG === null ? undefined : nonNeg(a.proteinG, 500, 'proteinG');
    if (a.carbsG !== undefined) patch.carbsG = a.carbsG === null ? undefined : nonNeg(a.carbsG, 1000, 'carbsG');
    if (a.fatG !== undefined) patch.fatG = a.fatG === null ? undefined : nonNeg(a.fatG, 500, 'fatG');
    if (a.fiberG !== undefined) patch.fiberG = a.fiberG === null ? undefined : nonNeg(a.fiberG, 200, 'fiberG');
    if (a.dose !== undefined) {
      const trimmed = a.dose === null ? '' : a.dose.trim().slice(0, 80);
      patch.dose = trimmed === '' ? undefined : trimmed;
    }
    if (a.caffeineMg !== undefined)
      patch.caffeineMg = a.caffeineMg === null ? undefined : nonNeg(a.caffeineMg, 2000, 'caffeineMg', true);
    if (a.alcoholDrinks !== undefined)
      patch.alcoholDrinks = a.alcoholDrinks === null ? undefined : nonNeg(a.alcoholDrinks, 40, 'alcoholDrinks');
    if (a.notes !== undefined) {
      const trimmed = a.notes === null ? '' : a.notes.trim().slice(0, 500);
      patch.notes = trimmed === '' ? undefined : trimmed;
    }
    await ctx.db.patch(row._id, patch);
    return null;
  },
  summarize: async (a, _r, look) => {
    const row = await look.get(a.entryId);
    return row ? `updated ${row.kind} ${quoted(a.name ?? row.name)}` : 'updated a nutrition entry';
  },
});

export const deleteNutritionEntry = defineMutation(access('nutrition', 'write'), {
  name: 'delete_nutrition_entry',
  description: 'Delete a logged meal, supplement, caffeine or alcohol entry.',
  args: { entryId: v.id('nutritionEntries') },
  returns: v.null(),
  run: async (ctx, { userId }, { entryId }) => {
    const row = await own(ctx, userId, 'nutritionEntries', entryId);
    await ctx.db.delete(row._id);
    return null;
  },
  summarize: async (a, _r, look) => {
    const row = await look.get(a.entryId);
    return row ? `deleted ${row.kind} ${quoted(row.name)} from ${dayLabel(row.date)}` : 'deleted a nutrition entry';
  },
});
