import { v } from 'convex/values';
import { writeJournal } from './core/notes';
import * as c from './core/planner';
import { userMutation, userQuery } from './lib/commands';

export const day = userQuery(c.getDay);
export const week = userQuery(c.getWeek);
export const rhythm = userQuery(c.getRhythm);
export const addBlock = userMutation(c.addBlock);
export const updateBlock = userMutation(c.updateBlock);
export const removeBlock = userMutation(c.removeBlock);
export const shiftDay = userMutation(c.shiftDay);
export const extendBlock = userMutation(c.extendBlock);
export const setDayMode = userMutation(c.setDayMode);
export const resetDay = userMutation(c.resetDay);
export const swapBlocks = userMutation(c.swapBlocks);
export const restoreDay = userMutation(c.restoreDay);
export const checkIn = userMutation(c.checkIn);
// Only the signed-in app can include journal answers. The MCP close_day command stays plan-only.
export const closeout = userMutation({
  ...c.closeout,
  args: { ...c.closeout.args, journal: v.optional(v.object(writeJournal.args).omit('date')) },
  run: async (ctx, caller, { journal, ...plan }) => {
    await c.closeout.run(ctx, caller, plan);
    if (journal) await writeJournal.run(ctx, caller, { ...journal, date: plan.date });
    return null;
  },
});
export const setRhythmBlock = userMutation(c.upsertRhythmBlock);
export const removeRhythmBlock = userMutation(c.removeRhythmBlock);
export const applyRhythmToDay = userMutation(c.applyRhythmToDay);
export const setArea = userMutation(c.upsertArea);
export const setup = userMutation(c.setupPlanner);
