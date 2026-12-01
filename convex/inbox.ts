import * as c from './core/inbox';
import { userMutation, userQuery } from './lib/commands';

export const capture = userMutation(c.captureToInbox);
export const list = userQuery(c.listInbox);
export const summary = userQuery(c.inboxSummary);
export const triage = userMutation(c.triageInboxItem);
export const schedule = userMutation(c.scheduleInboxItem);
export const unschedule = userMutation(c.unscheduleInboxItem);
