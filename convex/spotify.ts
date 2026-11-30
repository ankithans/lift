import * as c from './core/music';
import { userAction } from './lib/commands';

export const playback = userAction(c.getSpotifyPlayback);
export const devices = userAction(c.listSpotifyDevices);
export const queue = userAction(c.getSpotifyQueue);
export const control = userAction(c.controlSpotify);
export const sdkToken = userAction(c.getSpotifySdkToken);
