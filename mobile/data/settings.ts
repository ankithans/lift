// Settings's data: the profile and its preferences, AI access tokens, WHOOP and Google Calendar,
// each answered from Lift's MCP tools (convex/core/*.ts). Times come back as epoch ms: the view
// words them against its clock (the data module never reads one).
import type { Result, Sources } from '../app.contract.d.ts';
import { isBake, SITE, tokenOf, tool, write, writeWith } from './core.ts';

type ProfileT = {
  name?: string | null; email?: string | null; image?: string | null;
  profile?: {
    displayName?: string; unit?: string; weekStartsOn?: number; defaultRestSec?: number;
    clockFace?: string; screenFace?: string; activeProgramId?: string | null;
  } | null;
};

const PROD = 'https://ardent-butterfly-982.convex.site';
/** The public MCP endpoint agents connect to (the web proxies it at lift.ankithans.com/mcp). */
const MCP_URL = SITE === PROD ? 'https://lift.ankithans.com/mcp' : `${SITE}/mcp`;
const WEB = 'https://lift.ankithans.com';

export const sources: Pick<
  Sources,
  | 'settingsProfile' | 'settingsSave' | 'settingsTokens' | 'settingsRevoke'
  | 'settingsWhoop' | 'settingsWhoopConnect' | 'settingsWhoopSync' | 'settingsWhoopDisconnect'
  | 'settingsCalendar' | 'settingsCalendarSync' | 'settingsCalendarDisconnect'
> = {
  settingsProfile: async (_args, store) => {
    const me = await tool<ProfileT>(store, 'get_profile');
    const p = me.profile ?? {};
    let program = '';
    if (p.activeProgramId) {
      try {
        program = (await tool<{ name?: string } | null>(store, 'get_program'))?.name ?? '';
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
    return write(store, 'update_profile', { [key]: numeric ? Number(value) : key === 'displayName' ? value.trim() : value });
  },

  settingsTokens: async (_args, store) => {
    type T = { _id: string; name: string; prefix: string; createdAt: number; lastUsedAt?: number | null };
    const listed = await tool<T[] | { tokens: T[] }>(store, 'list_api_tokens');
    const tokens = Array.isArray(listed) ? listed : listed.tokens ?? [];
    const mine = tokenOf(store)?.slice(0, 10) ?? '';
    return tokens.map((t) => ({
      id: t._id,
      name: t.name,
      prefix: t.prefix,
      createdAt: Math.round(t.createdAt),
      lastUsedAt: t.lastUsedAt ? Math.round(t.lastUsedAt) : 0,
      mine: t.prefix === mine,
    }));
  },

  settingsRevoke: async ([id], store) => write(store, 'revoke_api_token', { tokenId: id }),

  // `today` is the person's local date, YYYY-MM-DD (WHOOP's status rides on its readings).
  settingsWhoop: async ([today], store) => {
    const w = await tool<{ status?: string; lastSyncedAt?: number | null; error?: string | null }>(store, 'get_whoop', { from: today, to: today });
    return { status: w.status ?? 'disconnected', lastSyncedAt: w.lastSyncedAt ?? 0, error: w.error ?? '' };
  },
  settingsWhoopConnect: async (_args, store) => {
    const r = await writeWith<string | { url: string }>(store, 'connect_whoop', {});
    if (!r.ok) {
      return { ok: false, error: /not configured/i.test(r.error) ? 'WHOOP setup is still being completed. Try again shortly.' : r.error, url: '' };
    }
    const url = typeof r.value === 'string' ? r.value : r.value?.url ?? '';
    return url ? { ok: true, error: '', url } : { ok: false, error: 'Could not open WHOOP. Try again shortly.', url: '' };
  },
  settingsWhoopSync: async (_args, store) => write(store, 'sync_whoop', {}),
  settingsWhoopDisconnect: async (_args, store) => write(store, 'disconnect_whoop', {}),

  settingsCalendar: async (_args, store) => {
    const c = await tool<{ connected?: boolean; email?: string | null; status?: string; syncing?: boolean; lastSyncedAt?: number | null; error?: string | null }>(store, 'get_calendar_sync');
    return {
      connected: !!c.connected,
      email: c.email ?? '',
      status: c.status ?? (c.connected ? 'connected' : 'disconnected'),
      syncing: !!c.syncing,
      lastSyncedAt: c.lastSyncedAt ?? 0,
      error: c.error ?? '',
    };
  },
  settingsCalendarSync: async (_args, store) => write(store, 'sync_calendar', {}),
  settingsCalendarDisconnect: async (_args, store) => write(store, 'disconnect_google_calendar', {}),
};
