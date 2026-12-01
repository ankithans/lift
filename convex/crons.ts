import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';
const crons = cronJobs();
crons.interval('Sync WHOOP every 30 minutes', { minutes: 30 }, internal.whoopStore.sweep, {});
crons.interval('Expire music OAuth state and library cache', { hours: 1 }, internal.musicStore.cleanup, {});
crons.interval('Google Calendar: roll the window, pick up clashes', { hours: 1 }, internal.calendarSync.sweep, {});
crons.interval(
  'Money: delete statement originals past their retention window',
  { hours: 1 },
  internal.moneyStore.dropExpiredRaw,
  {},
);
export default crons;
