/**
 * The commands the native app (mobile/) calls whose web screens use bespoke functions instead
 * (whoop.ts, music.ts, spotify.ts, tokens.ts, screen.ts, calendar.ts). Each is the same command
 * as its MCP tool, run as the signed-in person (lib/commands.ts). Kept apart from those modules,
 * which core/ imports back.
 */
import * as music from './core/music';
import * as screen from './core/screen';
import * as tokens from './core/tokens';
import * as whoop from './core/whoop';
import { userAction, userMutation, userQuery } from './lib/commands';

export const whoopSummary = userQuery(whoop.getWhoop);
export const whoopForWorkout = userQuery(whoop.getWhoopForWorkout);
export const whoopSync = userMutation(whoop.syncWhoop);
export const whoopConnect = userAction(whoop.connectWhoop);
export const whoopDisconnect = userMutation(whoop.disconnectWhoopTool);

export const musicConnections = userQuery(music.getMusicConnections);
export const musicConnect = userAction(music.connectMusic);
export const musicDisconnect = userMutation(music.disconnectMusicTool);
export const musicBrowse = userAction(music.browseMusic);
export const spotifyPlayback = userAction(music.getSpotifyPlayback);
export const spotifyDevices = userAction(music.listSpotifyDevices);
export const spotifyQueue = userAction(music.getSpotifyQueue);
export const spotifyControl = userAction(music.controlSpotify);

export const tokensList = userQuery(tokens.listTokens);
export const tokensRevoke = userMutation(tokens.revokeToken);

export const screenLink = userQuery(screen.getScreenLink);
export const screenLinkCreate = userAction(screen.createScreenLink);
export const screenLinkRevoke = userMutation(screen.revokeScreenLink);
export const screenControl = userMutation(screen.controlScreenTool);

export const calendarConnect = userAction(screen.connectCalendar);
