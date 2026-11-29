// Lift's data, for every host: every source calls one of Lift's MCP tools (the same ones any
// agent uses, convex/tools/registry.ts) over HTTPS with this device's own API token. The token
// comes from device pairing (convex/pairing.ts) or a pasted token. Each area's sources live in
// data/<area>.ts; data/core.ts holds what they share.
import type { Answer, Sources } from './app.contract.d.ts';
import { PAIR, SITE, TOKEN } from './data/core.ts';
import { sources as account } from './data/account.ts';
import { sources as today } from './data/today.ts';
import { sources as plan } from './data/plan.ts';
import { sources as train } from './data/train.ts';
import { sources as workout } from './data/workout.ts';
import { sources as progress } from './data/progress.ts';
import { sources as history } from './data/history.ts';
import { sources as library } from './data/library.ts';
import { sources as settings } from './data/settings.ts';
import { sources as music } from './data/music.ts';

export const grants = [
  `net.fetch ${SITE}`,
  `secret.keep ${TOKEN}`,
  `secret.keep ${PAIR}`,
  // The workout's set outbox (data/workout.ts), so sets logged offline survive a relaunch.
  'fs.read app:/data/workout-outbox.json',
  'fs.write app:/data/workout-outbox.json',
  // "Rest over" alerts (screens/workout.contract).
  'device.notifications notificationsPurpose',
].join('\n');

const sources: Sources = { ...account, ...today, ...plan, ...train, ...workout, ...progress, ...history, ...library, ...settings, ...music };

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
