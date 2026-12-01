// Settings's data: the profile and its preferences, AI access tokens, WHOOP, Google Calendar and
// the display screen. Reads are live queries; connecting WHOOP, Google or a screen link is an
// action (it mints a link on Lift's server). Times come back as epoch ms: the view words them
// against its clock (the data module never reads one).
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { act, api, CONVEX, explain, isBake, read, refusal, replyOf, write, type Reply } from './core.ts';

const PROD = 'wss://ardent-butterfly-982.convex.cloud';
/** The public MCP endpoint agents connect to (the web proxies it at lift.ankithans.com/mcp). */
const MCP_URL =
  CONVEX === PROD
    ? 'https://lift.ankithans.com/mcp'
    : `${CONVEX.replace(/^wss?:/, 'https:').replace('.convex.cloud', '.convex.site')}/mcp`;
const WEB = 'https://lift.ankithans.com';

type Link = Result<'settingsWhoopConnect'>;
/** A link the person opens to approve access, or the reason there is none ("" when Lift gave none). */
async function linkOf(pending: Promise<{ url: string }>, words: (error: string) => string): Promise<Link> {
  try {
    const { url } = await pending;
    return url ? { ok: true, error: '', url } : { ok: false, error: words(''), url: '' };
  } catch (e) {
    if (isBake(e)) throw e;
    const why = explain(e);
    return { ok: false, error: words(why.code === 'server' ? '' : why.message), url: '' };
  }
}

type ScreenControl = FunctionArgs<typeof api.screen.control>;
export type ScreenLink = NonNullable<FunctionReturnType<typeof api.screen.myLink>>;
const MODES = ['clock', 'day', 'week', 'focus', 'health', 'recovery', 'sleep', 'strain', 'trends', 'training'] as const;
const THEMES = ['auto', 'dark', 'light'] as const;
const HOST_FRESH_MS = 10 * 60_000;
const TONES = ['focus', 'call', 'gym', 'dnd', 'custom'] as const;
export const screenHosted = (l: ScreenLink | null, minute: number) =>
  l?.hostSeenAt != null && minute * 60_000 - l.hostSeenAt < HOST_FRESH_MS;
type Export = Result<'settingsExport'>;
type Deleted = Result<'settingsDeleteAccount'>;
const oneOf = <T extends string>(list: readonly T[], value: string): T | undefined => list.find((x) => x === value);

export const sources: Pick<
  Sources,
  | 'settingsProfile'
  | 'settingsProgram'
  | 'settingsSave'
  | 'settingsTokens'
  | 'settingsRevoke'
  | 'settingsWhoop'
  | 'settingsWhoopConnect'
  | 'settingsWhoopSync'
  | 'settingsWhoopDisconnect'
  | 'settingsCalendar'
  | 'settingsCalendarSync'
  | 'settingsCalendarDisconnect'
  | 'settingsCalendarConnect'
  | 'settingsScreen'
  | 'settingsScreenCreate'
  | 'settingsScreenRevoke'
  | 'settingsScreenControl'
  | 'settingsScreenNote'
  | 'settingsAccount'
  | 'settingsExport'
  | 'settingsDeleteAccount'
> = {
  settingsProfile: ([rev]) =>
    read(rev, api.profile.me, {}, (me) => {
      const p = me?.profile;
      return {
        name: p?.displayName || me?.name || '',
        email: me?.email ?? '',
        image: me?.image ?? '',
        unit: p?.unit ?? 'kg',
        weekStartsOn: p?.weekStartsOn ?? 1,
        restSec: p?.defaultRestSec ?? 120,
        clockFace: p?.clockFace || 'classic',
        screenFace: p?.screenFace || 'classic',
        goal: p?.goal ?? '',
        mcpUrl: MCP_URL,
        web: WEB,
      };
    }),

  settingsProgram: ([rev]) => read(rev, api.programs.active, {}, (p) => ({ name: p?.name ?? '' })),

  // One preference: displayName, unit, clockFace, screenFace as text; weekStartsOn,
  // defaultRestSec as numbers.
  settingsSave: async ([key, value]): Promise<Reply> => {
    switch (key) {
      case 'displayName':
        return value.trim()
          ? write(api.profile.update, { displayName: value.trim() })
          : refusal('Your name can’t be empty.');
      case 'unit':
        return value === 'kg' || value === 'lb'
          ? write(api.profile.update, { unit: value })
          : refusal('The unit is kg or lb.');
      case 'weekStartsOn':
        return write(api.profile.update, { weekStartsOn: Number(value) });
      case 'defaultRestSec':
        return write(api.profile.update, { defaultRestSec: Number(value) });
      case 'clockFace':
        return write(api.profile.update, { clockFace: value });
      case 'screenFace':
        return write(api.profile.update, { screenFace: value });
      case 'goal':
        return write(api.profile.update, { goal: value });
      case 'onboarded':
        return write(api.profile.finishOnboarding, {});
      default:
        return refusal('Lift can’t change that here.');
    }
  },

  // Every token this person has made on the web. This device holds a session, not a token.
  settingsTokens: ([rev]) =>
    read(rev, api.tokens.list, {}, (tokens) =>
      tokens.map((t) => ({
        id: t._id,
        name: t.name,
        prefix: t.prefix,
        createdAt: Math.round(t.createdAt),
        lastUsedAt: t.lastUsedAt ? Math.round(t.lastUsedAt) : 0,
      })),
    ),

  settingsRevoke: ([id]) => write(api.tokens.revoke, { tokenId: id as Id<'apiTokens'> }),

  // `today` is the person's local date, YYYY-MM-DD (WHOOP's status rides on its readings).
  settingsWhoop: ([today, rev]) =>
    read(rev, api.whoop.summary, { from: today, to: today }, (w) => ({
      status: w.status,
      lastSyncedAt: w.lastSyncedAt ?? 0,
      error: w.error ?? '',
    })),
  settingsWhoopConnect: () =>
    linkOf(act(api.whoop.connect, {}), (error) =>
      !error
        ? 'Could not open WHOOP. Try again shortly.'
        : /not configured/i.test(error)
          ? 'WHOOP setup is still being completed. Try again shortly.'
          : error,
    ),
  settingsWhoopSync: () => write(api.whoop.syncNow, {}),
  settingsWhoopDisconnect: () => write(api.whoop.disconnect, {}),

  settingsCalendar: ([rev]) =>
    read(rev, api.calendar.status, {}, (c) => ({
      connected: c.connected,
      email: c.email ?? '',
      status: c.status ?? (c.connected ? 'connected' : 'disconnected'),
      syncing: c.syncing,
      lastSyncedAt: c.lastSyncedAt ?? 0,
      error: c.error ?? '',
    })),
  settingsCalendarConnect: ([timezone]) =>
    linkOf(
      act(api.calendar.connect, timezone ? { timezone } : {}),
      (error) => error || 'Could not open Google. Try again shortly.',
    ),
  settingsCalendarSync: () => write(api.calendar.syncNow, {}),
  settingsCalendarDisconnect: () => write(api.calendar.disconnect, {}),

  // The display screen (the web's ScreenLinkRow), at the view's clock in epoch minutes. Absent values
  // are "" / 0 / -1 (mode "" = cycling, cycleSec 0 = no rotation, brightness -1 = never set).
  settingsScreen: ([rev, minute]) =>
    read(rev, api.screen.myLink, {}, (l) => ({
      has: !!l,
      url: l?.url ?? '',
      mode: l?.mode ?? '',
      cycleSec: l?.cycleSec ?? 0,
      cycleModes: MODES.filter((m) => l?.cycleModes.includes(m)),
      brightness: l?.brightness ?? -1,
      hostBrightness: l?.hostBrightness ?? -1,
      hosted: screenHosted(l, minute),
      theme: l?.theme ?? 'dark',
      note: l?.note ?? '',
      noteTone: l?.noteTone ?? '',
      noteUntil: l?.noteUntil ?? 0,
      fullscreen: !!l?.fullscreen,
      seenAt: l?.seenAt ?? 0,
      seenMode: l?.seenMode ?? '',
      seenFullscreen: !!l?.seenFullscreen,
    })),
  settingsScreenCreate: () => replyOf(act(api.screen.createLink, {})),
  settingsScreenRevoke: () => write(api.screen.revokeLink, {}),
  // One remote change: mode, cycleSec ("" stops), cycleModes (a,b,…), brightness, theme, fullscreen, reload.
  settingsScreenControl: async ([key, value]) => {
    let args: ScreenControl;
    if (key === 'mode') {
      const mode = oneOf(MODES, value);
      if (!mode) return refusal('The screen doesn’t have that view.');
      args = { mode };
    } else if (key === 'cycleSec') args = { cycleSec: value === '' ? null : Number(value) };
    else if (key === 'cycleModes') {
      const picked = value.split(',');
      const cycleModes = MODES.filter((m) => picked.includes(m));
      if (!cycleModes.length) return refusal('Keep at least one view in the rotation.');
      args = { cycleModes };
    } else if (key === 'brightness') {
      const level = Number(value);
      if (value === '' || !Number.isFinite(level)) return refusal('Brightness is a number from 0 to 100.');
      args = { brightness: level };
    } else if (key === 'theme') {
      const theme = oneOf(THEMES, value);
      if (!theme) return refusal('The screen is auto, dark or light.');
      args = { theme };
    } else if (key === 'fullscreen') args = { fullscreen: value === 'true' };
    else if (key === 'reload') args = { reload: true };
    else return refusal('Lift can’t change that on the screen.');
    return write(api.screen.control, args);
  },
  // The status note: "" clears it; `until` is epoch ms, 0 for until cleared.
  settingsScreenNote: ([note, tone, until]) =>
    write(
      api.screen.control,
      note.trim()
        ? { note: note.trim(), noteTone: oneOf(TONES, tone) ?? 'custom', noteUntil: until > 0 ? until : null }
        : { note: null },
    ),

  settingsAccount: ([rev]) =>
    read(rev, api.account.data, {}, (d) => ({
      workouts: d.workouts,
      programs: d.programs,
      bodyMetrics: d.bodyMetrics,
      planDays: d.planDays,
      tokens: d.tokens,
      connections: [...d.connections],
    })),
  settingsExport: async (): Promise<Export> => {
    try {
      const { fileName, json } = await act(api.account.exportData, {});
      return { ok: true, error: '', fileName, json };
    } catch (e) {
      if (isBake(e)) throw e;
      const why = explain(e);
      return {
        ok: false,
        error: why.code === 'server' ? 'The export didn’t finish. Try again.' : why.message,
        fileName: '',
        json: '',
      };
    }
  },
  settingsDeleteAccount: async ([confirm]): Promise<Deleted> => {
    try {
      const { deleted, revoked } = await act(api.account.deleteAccount, { confirm });
      return { ok: true, error: '', deleted, revoked };
    } catch (e) {
      if (isBake(e)) throw e;
      const why = explain(e);
      return {
        ok: false,
        error:
          why.code === 'server'
            ? 'Lift couldn’t finish deleting your account. Nothing more was removed; try again.'
            : why.message,
        deleted: 0,
        revoked: [],
      };
    }
  },
};
