import * as c from './core/medical';
import { userMutation, userQuery } from './lib/commands';

export const list = userQuery(c.listHealthRecords);
export const get = userQuery(c.getHealthRecord);
export const add = userMutation(c.addHealthRecord);
export const update = userMutation(c.updateHealthRecord);
export const remove = userMutation(c.deleteHealthRecord);
