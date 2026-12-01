import * as c from './core/account';
import { userAction, userQuery } from './lib/commands';

export const signInMethods = userQuery(c.signInMethods);
export const remove = userAction(c.deleteAccount);
export const exportData = userAction(c.exportAccount);
