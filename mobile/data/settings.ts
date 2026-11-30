// Settings's data: the profile and its preferences, AI access tokens, WHOOP and Google Calendar,
// each answered from Lift's MCP tools (convex/core/*.ts). Times come back as epoch ms: the view
// words them against its clock (the data module never reads one).
import type { Result, Sources } from '../app.contract.d.ts';
import { CONVEX, isBake, legacyTool, legacyWrite, legacyWriteWith } from './core.ts';

type ProfileT = {
  name?: string | null; email?: string | null; image?: string | null;
  profile?: {
    displayName?: string; unit?: string; weekStartsOn?: number; defaultRestSec?: number;
    clockFace?: string; screenFace?: string; activeProgramId?: string | null;
  } | null;
};

const PROD = 'wss://ardent-butterfly-982.convex.cloud';
/** The public MCP endpoint agents connect to (the web proxies it at lift.ankithans.com/mcp). */
const MCP_URL = CONVEX === PROD ? 'https://lift.ankithans.com/mcp' : `${CONVEX.replace(/^wss?:/, 'https:').replace('.convex.cloud', '.convex.site')}/mcp`;
const WEB = 'https://lift.ankithans.com';

export const sources: Pick<
  Sources,
  | 'settingsProfile' | 'settingsSave' | 'settingsTokens' | 'settingsRevoke'
  | 'settingsWhoop' | 'settingsWhoopConnect' | 'settingsWhoopSync' | 'settingsWhoopDisconnect'
  | 'settingsCalendar' | 'settingsCalendarSync' | 'settingsCalendarDisconnect' | 'settingsCalendarConnect'
  | 'settingsScreen' | 'settingsScreenCreate' | 'settingsScreenRevoke' | 'settingsScreenControl' | 'settingsScreenNote'
> = {
  settingsProfile: async (_args, store) => {
    const me = await legacyTool<ProfileT>(store, 'get_profile');
    const p = me.profile ?? {};
    let program = '';
    if (p.activeProgramId) {
      try {
        program = (await legacyTool<{ name?: string } | null>(store, 'get_program'))?.name ?? '';
      } catch (e) {
        if (isBake(e)) throw e;
      }
    }
    const out: Result<'settingsProfile'> = {
      name: p.displayName || me.name || '',
      email: me.email ?? '',
      image: me.image ?? '',
      unit: p.unit ?? 'kg',
      weekStartsOn: p.weekStartsOn ?? 1,
      restSec: p.defaultRestSec ?? 120,
      clockFace: p.clockFace || 'classic',
      screenFace: p.screenFace || 'classic',
      program,
      mcpUrl: MCP_URL,
      web: WEB,
    };
    return out;
  },

  // One preference: displayName, unit, clockFace, screenFace as text; weekStartsOn,
  // defaultRestSec as numbers.
  settingsSave: async ([key, value], store) => {
    const numeric = key === 'weekStartsOn' || key === 'defaultRestSec';
    if (key === 'displayName' && !value.trim()) return { ok: false, error: 'Your name can’t be empty.' };
    return legacyWrite(store, 'update_profile', { [key]: numeric ? Number(value) : key === 'displayName' ? value.trim() : value });
  },

  settingsTokens: async (_args, store) => {
    type T = { _id: string; name: string; prefix: string; createdAt: number; lastUsedAt?: number | null };
    const listed = await legacyTool<T[] | { tokens: T[] }>(store, 'list_api_tokens');
    const tokens = Array.isArray(listed) ? listed : listed.tokens ?? [];
    return tokens.map((t) => ({
      id: t._id,
      name: t.name,
      prefix: t.prefix,
      createdAt: Math.round(t.createdAt),
      lastUsedAt: t.lastUsedAt ? Math.round(t.lastUsedAt) : 0,
      mine: false,
    }));
  },

  settingsRevoke: async ([id], store) => legacyWrite(store, 'revoke_api_token', { tokenId: id }),

  // `today` is the person's local date, YYYY-MM-DD (WHOOP's status rides on its readings).
  settingsWhoop: async ([today], store) => {
    const w = await legacyTool<{ status?: string; lastSyncedAt?: number | null; error?: string | null }>(store, 'get_whoop', { from: today, to: today });
    return { status: w.status ?? 'disconnected', lastSyncedAt: w.lastSyncedAt ?? 0, error: w.error ?? '' };
  },
  settingsWhoopConnect: async (_args, store) => {
    const r = await legacyWriteWith<string | { url: string }>(store, 'connect_whoop', {});
    if (!r.ok) {
      return { ok: false, error: /not configured/i.test(r.error) ? 'WHOOP setup is still being completed. Try again shortly.' : r.error, url: '' };
    }
    const url = typeof r.value === 'string' ? r.value : r.value?.url ?? '';
    return url ? { ok: true, error: '', url } : { ok: false, error: 'Could not open WHOOP. Try again shortly.', url: '' };
  },
  settingsWhoopSync: async (_args, store) => legacyWrite(store, 'sync_whoop', {}),
  settingsWhoopDisconnect: async (_args, store) => legacyWrite(store, 'disconnect_whoop', {}),

  settingsCalendar: async (_args, store) => {
    const c = await legacyTool<{ connected?: boolean; email?: string | null; status?: string; syncing?: boolean; lastSyncedAt?: number | null; error?: string | null }>(store, 'get_calendar_sync');
    return {
      connected: !!c.connected,
      email: c.email ?? '',
      status: c.status ?? (c.connected ? 'connected' : 'disconnected'),
      syncing: !!c.syncing,
      lastSyncedAt: c.lastSyncedAt ?? 0,
      error: c.error ?? '',
    };
  },
  settingsCalendarConnect: async ([timezone], store) => {
    const r = await legacyWriteWith<{ url?: string }>(store, 'connect_google_calendar', timezone ? { timezone } : {});
    if (!r.ok) return { ok: false, error: r.error || 'Could not open Google. Try again shortly.', url: '' };
    return r.value?.url ? { ok: true, error: '', url: r.value.url } : { ok: false, error: 'Could not open Google. Try again shortly.', url: '' };
  },
  settingsCalendarSync: async (_args, store) => legacyWrite(store, 'sync_calendar', {}),
  settingsCalendarDisconnect: async (_args, store) => legacyWrite(store, 'disconnect_google_calendar', {}),

  // The display screen (the web's ScreenLinkRow): its link and what the remote has it showing.
  // Absent values are "" / 0 (mode "" = cycling, cycleSec 0 = no rotation, noteUntil 0 = until cleared).
  settingsScreen: async (_args, store) => {
    type L = {
      url: string; mode?: string | null; cycleSec?: number | null; dim?: boolean; note?: string | null; noteTone?: string | null;
      noteUntil?: number | null; fullscreen?: boolean; seenAt?: number | null; seenMode?: string | null; seenFullscreen?: boolean;
    } | null;
    const l = await legacyTool<L>(store, 'get_screen_link');
    return {
      has: !!l,
      url: l?.url ?? '',
      mode: l?.mode ?? '',
      cycleSec: l?.cycleSec ?? 0,
      dim: !!l?.dim,
      note: l?.note ?? '',
      noteTone: l?.noteTone ?? '',
      noteUntil: l?.noteUntil ?? 0,
      fullscreen: !!l?.fullscreen,
      seenAt: l?.seenAt ?? 0,
      seenMode: l?.seenMode ?? '',
      seenFullscreen: !!l?.seenFullscreen,
    };
  },
  settingsScreenCreate: async (_args, store) => legacyWrite(store, 'create_screen_link', {}),
  settingsScreenRevoke: async (_args, store) => legacyWrite(store, 'revoke_screen_link', {}),
  // One remote change: mode (clock|day|week), cycleSec ("" stops rotating), dim, fullscreen, reload.
  settingsScreenControl: async ([key, value], store) => {
    const arg = key === 'mode' ? value
      : key === 'cycleSec' ? (value === '' ? null : Number(value))
      : value === 'true';
    return legacyWrite(store, 'control_screen', { [key]: arg });
  },
  // The status note: "" clears it; `until` is epoch ms, 0 for until cleared.
  settingsScreenNote: async ([note, tone, until], store) =>
    legacyWrite(store, 'control_screen', note.trim() ? { note: note.trim(), noteTone: tone || 'custom', noteUntil: until > 0 ? until : null } : { note: null }),
};
