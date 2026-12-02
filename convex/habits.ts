import * as c from './core/habits';
import { userMutation, userQuery } from './lib/commands';

export const list = userQuery(c.listHabits);
export const week = userQuery(c.getHabitWeek);
export const check = userMutation(c.checkHabit);
export const uncheck = userMutation(c.uncheckHabit);
export const create = userMutation(c.createHabit);
export const update = userMutation(c.updateHabit);
export const remove = userMutation(c.deleteHabit);
export const reorder = userMutation(c.reorderHabits);
