import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

export const NUTRITION_KINDS = ['meal', 'supplement', 'caffeine', 'alcohol'] as const;
export const nutritionKind = v.union(
  v.literal('meal'),
  v.literal('supplement'),
  v.literal('caffeine'),
  v.literal('alcohol'),
);
export type NutritionKind = Infer<typeof nutritionKind>;

export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export const mealSlot = v.union(v.literal('breakfast'), v.literal('lunch'), v.literal('dinner'), v.literal('snack'));
export type MealSlot = Infer<typeof mealSlot>;

const nutritionActor = v.union(v.literal('user'), v.literal('agent'), v.literal('import'), v.literal('system'));

export const nutritionTables = {
  nutritionTargets: defineTable({
    userId: v.id('users'),
    calories: v.optional(v.number()),
    proteinG: v.optional(v.number()),
    carbsG: v.optional(v.number()),
    fatG: v.optional(v.number()),
    fiberG: v.optional(v.number()),
    caffeineMaxMg: v.optional(v.number()),
    waterMl: v.optional(v.number()),
    notes: v.optional(v.string()),
    updatedAt: v.number(),
  }).index('by_userId', ['userId']),

  nutritionEntries: defineTable({
    userId: v.id('users'),
    date: v.string(),
    kind: nutritionKind,
    name: v.string(),
    loggedAt: v.number(),
    mealSlot: v.optional(mealSlot),
    calories: v.optional(v.number()),
    proteinG: v.optional(v.number()),
    carbsG: v.optional(v.number()),
    fatG: v.optional(v.number()),
    fiberG: v.optional(v.number()),
    dose: v.optional(v.string()),
    caffeineMg: v.optional(v.number()),
    alcoholDrinks: v.optional(v.number()),
    notes: v.optional(v.string()),
    source: nutritionActor,
  })
    .index('by_userId_and_date_and_loggedAt', ['userId', 'date', 'loggedAt'])
    .index('by_userId_and_kind_and_date', ['userId', 'kind', 'date']),
};
