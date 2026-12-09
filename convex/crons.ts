import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';
const crons = cronJobs();
crons.interval('Sync WHOOP every 30 minutes', { minutes: 30 }, internal.whoopStore.sweep, {});
crons.interval('Expire music OAuth state and library cache', { hours: 1 }, internal.musicStore.cleanup, {});
crons.interval('Google Calendar: roll the window, pick up clashes', { hours: 1 }, internal.calendarSync.sweep, {});
crons.interval('OAuth: drop expired codes, tokens and requests', { hours: 1 }, internal.oauth.cleanup, {});
crons.interval('Forget the undo of agent changes after two days', { hours: 6 }, internal.activity.prune, {});
crons.interval(
  'Money: delete statement originals past their retention window',
  { hours: 1 },
  internal.moneyStore.dropExpiredRaw,
  {},
);
crons.interval('Partners: drop expired invites', { hours: 6 }, internal.partners.sweep, {});
crons.interval('Notes: empty Recently deleted after 30 days', { hours: 6 }, internal.notesStore.purgeDeleted, {});
export default crons;
