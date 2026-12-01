import * as c from './core/connections';
import { userAction, userMutation, userQuery } from './lib/commands';

export const list = userQuery(c.listConnectedApps);
export const disconnect = userMutation(c.disconnectApp);
export const approve = userAction(c.approveConnection);
export const deny = userMutation(c.denyConnection);
