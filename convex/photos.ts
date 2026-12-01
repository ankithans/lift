import * as c from './core/photos';
import { userAction, userMutation, userQuery } from './lib/commands';

export const list = userQuery(c.listProgressPhotos);
export const get = userQuery(c.getProgressPhoto);
export const add = userAction(c.addProgressPhoto);
export const update = userMutation(c.updateProgressPhoto);
export const remove = userMutation(c.deleteProgressPhoto);
