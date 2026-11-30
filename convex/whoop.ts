import * as c from './core/whoop';
import { userAction, userMutation, userQuery } from './lib/commands';

export const week = userQuery(c.getWhoopWeek);
export const forWorkout = userQuery(c.getWhoopWorkoutRecords);
export const summary = userQuery(c.getWhoop);
export const workoutSummary = userQuery(c.getWhoopForWorkout);
export const syncNow = userMutation(c.syncWhoop);
export const connect = userAction(c.connectWhoop);
export const disconnect = userMutation(c.disconnectWhoopTool);
