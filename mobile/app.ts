// Lift's data, for every host: every source asks Lift's Convex functions (the web app's own) over
// one socket, signed in with this device's session (data/account.ts).
// Each area's sources live in data/<area>.ts; data/core.ts holds what they share.
import type { Answer, Args, Overlay, Result, Source, Sources, Write } from './app.contract.d.ts';
import { CONVEX } from './data/core.ts';
import { ANSWERS_FILE } from './data/answers.ts';
import { PAIR, SESSION, SMS_OWNER, sources as account } from './data/account.ts';
import { APPLE_SERVICES_ID, GOOGLE_WEB_CLIENT, sources as signin } from './data/signin.ts';
import { overlays as todayOverlays, sources as today } from './data/today.ts';
import { sources as plan } from './data/plan.ts';
import { sources as train } from './data/train.ts';
import { sources as workout } from './data/workout.ts';
import { sources as progress } from './data/progress.ts';
import { sources as history } from './data/history.ts';
import { sources as library } from './data/library.ts';
import { sources as settings } from './data/settings.ts';
import { sources as music } from './data/music.ts';
import { LIVE_PICS, sources as notify } from './data/notify.ts';
import { PICKED, sources as money } from './data/money.ts';
import { sources as moneyLinks } from './data/money-links.ts';
import { sources as moneyAlerts } from './data/money-alerts.ts';
import { sources as inbox } from './data/inbox.ts';
import { overlays as habitsOverlays, sources as habits } from './data/habits.ts';
import { sources as notes } from './data/notes.ts';
import { sources as photos } from './data/photos.ts';
import { sources as nutrition } from './data/nutrition.ts';
import { sources as medical } from './data/medical.ts';
import { sources as partners } from './data/partners.ts';
import { WIDGETS_FILE, sources as widgets } from './data/widgets.ts';

export const grants = [
  `net.websocket ${CONVEX}`,
  `secret.keep ${SESSION}`,
  `secret.keep ${PAIR}`,
  `secret.keep ${SMS_OWNER}`,
  `auth.apple ${APPLE_SERVICES_ID}`,
  `auth.google ${GOOGLE_WEB_CLIENT}`,
  // The workout's set outbox (data/workout.ts), so sets logged offline survive a relaunch.
  'fs.read app:/data/workout-outbox.json',
  'fs.write app:/data/workout-outbox.json',
  `fs.read ${ANSWERS_FILE}`,
  `fs.write ${ANSWERS_FILE}`,
  // "Rest over" alerts (screens/workout.contract).
  'device.notifications notificationsPurpose',
  `fs.read ${WIDGETS_FILE}`,
  `fs.write ${WIDGETS_FILE}`,
  `fs.read ${PICKED}`,
  'net.fetch https://app-static.builtwithscience.com',
  'net.fetch https://d1galkkj45ewjs.cloudfront.net',
  `fs.read ${LIVE_PICS}`,
  `fs.write ${LIVE_PICS}`,
].join('\n');

const sources: Sources = {
  ...account,
  ...signin,
  ...today,
  ...plan,
  ...train,
  ...workout,
  ...progress,
  ...history,
  ...library,
  ...settings,
  ...music,
  ...notify,
  ...widgets,
  ...money,
  ...moneyAlerts,
  ...moneyLinks,
  ...inbox,
  ...habits,
  ...notes,
  ...photos,
  ...nutrition,
  ...medical,
  ...partners,
};

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);

type Overlays = { [S in Source]?: (args: Args<S>, answer: Result<S>, writes: readonly Write[]) => Result<S> };
const overlays: Overlays = { ...todayOverlays, ...habitsOverlays };

export const overlay: Overlay = (source, args, answer, writes) => overlays[source]?.(args, answer, writes);
