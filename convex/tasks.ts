import * as c from "./core/tasks";
import { userMutation, userQuery } from "./lib/commands";

export const board = userQuery(c.getTasks);
export const listDone = userQuery(c.listDone);
export const add = userMutation(c.addTask);
export const update = userMutation(c.updateTask);
export const complete = userMutation(c.completeTask);
export const start = userMutation(c.startTask);
export const stop = userMutation(c.stopTask);
export const move = userMutation(c.moveTask);
export const remove = userMutation(c.deleteTask);
