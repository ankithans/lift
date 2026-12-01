import * as c from './core/music';
import { userAction, userMutation, userQuery } from './lib/commands';

export const connections = userQuery(c.getMusicConnections);
export const connect = userAction(c.connectMusic);
export const disconnect = userMutation(c.disconnectMusicTool);
export const browse = userAction(c.browseMusic);
