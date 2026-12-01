import * as c from './core/nutrition';
import { userMutation, userQuery } from './lib/commands';

export const day = userQuery(c.getNutritionDay);
export const days = userQuery(c.listNutritionDays);
export const targets = userQuery(c.getNutritionTargets);
export const setTargets = userMutation(c.setNutritionTargets);
export const log = userMutation(c.logNutritionEntry);
export const update = userMutation(c.updateNutritionEntry);
export const remove = userMutation(c.deleteNutritionEntry);
