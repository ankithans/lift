import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const HABIT_ICONS = [
  'check',
  'dumbbell',
  'footprints',
  'bike',
  'book-open',
  'notebook-pen',
  'moon',
  'sun',
  'coffee',
  'heart',
  'sparkles',
  'flame',
  'timer',
  'zap',
  'music-2',
  'activity',
] as const;
export type HabitIcon = (typeof HABIT_ICONS)[number];

export const HABIT_COLORS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'] as const;

export const habitLink = v.literal('workout');

export const habitSchedule = v.object({ days: v.array(v.number()) });

export const habitTables = {
  habits: defineTable({
    userId: v.id('users'),
    name: v.string(),
    icon: v.string(),
    colorId: v.string(),
    order: v.number(),
    schedule: habitSchedule,
    link: v.optional(habitLink),
    startDate: v.string(),
    endDate: v.optional(v.string()),
  }).index('by_userId_and_order', ['userId', 'order']),

  habitCheckins: defineTable({
    userId: v.id('users'),
    habitId: v.id('habits'),
    date: v.string(),
    at: v.number(),
  })
    .index('by_userId_and_date', ['userId', 'date'])
    .index('by_habitId_and_date', ['habitId', 'date']),
};
