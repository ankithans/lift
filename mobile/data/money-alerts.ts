import type { FunctionReturnType } from 'convex/server';
import type { NativeModule, Result, Sources } from '../app.contract.d.ts';
import { act, api, explain, isBake, localDay, MONTHS, pad2, read, write } from './core.ts';
import { inr } from './money.ts';
import { isBankAlert, SMS_BODY_BANKS, SMS_SENDERS } from './money-sms.ts';

type RawCapture = FunctionReturnType<typeof api.money.alertCapture>;

const STATUS_WORDS: Record<string, string> = {
  added: 'Added',
  confirmed: 'Added after review',
  review: 'Waiting for review',
  duplicate: 'Already in Lift',
  dismissed: 'Left out',
  unread: 'Couldn’t read',
};

function whenOf(ms: number) {
  if (ms <= 0) return '';
  const { m, d, minutes } = localDay(ms);
  return `${d} ${MONTHS[m - 1]}, ${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
}

function captureOf(c: RawCapture): Result<'moneyAlertCapture'> {
  return {
    found: true,
    android: c.android,
    shortcut: c.shortcut,
    keyHint: c.keyHint,
    autoAdd: c.autoAdd,
    aiAssist: c.aiAssist,
    aiAvailable: c.aiAvailable,
    endpoint: c.endpoint,
    lastAt: c.lastAt,
    last: c.lastAt > 0 ? `Last alert ${whenOf(c.lastAt)}` : 'No alerts yet',
    scanFrom: c.scanFrom,
    added: c.counts.added,
    review: c.counts.review,
    duplicate: c.counts.duplicate,
    unread: c.counts.unread,
    recent: c.recent.map((a) => ({
      id: a.id,
      bank: a.bank,
      status: a.status,
      label: STATUS_WORDS[a.status] ?? a.status,
      amount: a.amountPaise > 0 ? inr(a.amountPaise, a.direction === 'credit' ? '+' : '−') : '',
      credit: a.direction === 'credit',
      when: whenOf(a.receivedAt),
      via: a.via === 'android' ? 'SMS' : 'Shortcut',
    })),
  };
}

const noCapture: Result<'moneyAlertCapture'> = {
  found: false,
  android: false,
  shortcut: false,
  keyHint: '',
  autoAdd: true,
  aiAssist: false,
  aiAvailable: false,
  endpoint: '',
  lastAt: 0,
  last: '',
  scanFrom: 0,
  added: 0,
  review: 0,
  duplicate: 0,
  unread: 0,
  recent: [],
};

type SmsState = { available: boolean; granted: boolean; blocked: boolean };
type Scanned = { messages: { sender: string; body: string; receivedAt: number }[]; scannedTo: number };

const isSmsState = (x: unknown): x is { granted: boolean; blocked: boolean } =>
  typeof x === 'object' && x !== null && 'granted' in x && typeof x.granted === 'boolean';

const isScanned = (x: unknown): x is Scanned =>
  typeof x === 'object' && x !== null && 'messages' in x && Array.isArray(x.messages) && 'scannedTo' in x;

async function smsState(native: NativeModule | null | undefined, op: 'status' | 'ask' | 'settings'): Promise<SmsState> {
  if (!native?.available) return { available: false, granted: false, blocked: false };
  const r: unknown = await native.later({ op });
  return isSmsState(r)
    ? { available: true, granted: r.granted, blocked: 'blocked' in r && r.blocked === true }
    : { available: true, granted: false, blocked: false };
}

export function smsSummary(r: { added: number; review: number; duplicate: number; unread: number }, found: number) {
  if (found === 0) return 'No new bank alerts on this phone.';
  const parts = [
    r.added > 0 ? `${r.added} added` : '',
    r.review > 0 ? `${r.review} to review` : '',
    r.duplicate > 0 ? `${r.duplicate} already in Lift` : '',
    r.unread > 0 ? `${r.unread} Lift couldn’t read` : '',
  ].filter((p) => p !== '');
  return parts.length > 0 ? parts.join(' · ') : 'Nothing new to add.';
}

export const sources: Pick<
  Sources,
  | 'moneyAlertCapture'
  | 'moneyAlertSet'
  | 'moneyAlertKey'
  | 'moneyAlertStop'
  | 'moneySmsState'
  | 'moneySmsAsk'
  | 'moneySmsSettings'
  | 'moneySmsScan'
> = {
  moneyAlertCapture: async ([rev]) => {
    try {
      return await read(rev, api.money.alertCapture, {}, captureOf);
    } catch (e) {
      if (isBake(e)) throw e;
      return noCapture;
    }
  },
  moneyAlertSet: async ([field, on]) =>
    write(
      api.money.setAlertCapture,
      field === 'android' ? { android: on } : field === 'ai' ? { aiAssist: on } : { autoAdd: on },
    ),
  moneyAlertStop: async () => write(api.money.setAlertCapture, { stopShortcut: true }),
  moneyAlertKey: async () => {
    try {
      const r = await act(api.money.createAlertKey, {});
      return { ok: true, error: '', key: r.key, endpoint: r.endpoint };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, key: '', endpoint: '' };
    }
  },
  moneySmsState: async ([_tick], _store, _storage, native) => await smsState(native, 'status'),
  moneySmsAsk: async (_args, _store, _storage, native) => await smsState(native, 'ask'),
  moneySmsSettings: async (_args, _store, _storage, native) => await smsState(native, 'settings'),
  moneySmsScan: async ([since], _store, _storage, native) => {
    try {
      if (!native?.available) return { ok: false, error: 'Reading SMS works in the Android app.', summary: '' };
      const raw: unknown = await native.later({
        op: 'scan',
        since,
        max: 200,
        senders: SMS_SENDERS,
        bodyBanks: SMS_BODY_BANKS,
      });
      if (!isScanned(raw)) return { ok: false, error: 'Lift couldn’t read your messages.', summary: '' };
      const alerts = raw.messages.filter((m) => isBankAlert(m.sender, m.body));
      let total = { added: 0, review: 0, duplicate: 0, unread: 0 };
      for (let i = 0; i < Math.max(1, alerts.length); i += 50) {
        const batch = alerts.slice(i, i + 50);
        const last = i + 50 >= alerts.length;
        const r = await act(api.money.captureAlerts, {
          messages: batch,
          ...(last ? { scannedTo: raw.scannedTo } : {}),
        });
        total = {
          added: total.added + r.added,
          review: total.review + r.review,
          duplicate: total.duplicate + r.duplicate,
          unread: total.unread + r.unread,
        };
      }
      return { ok: true, error: '', summary: smsSummary(total, alerts.length) };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, summary: '' };
    }
  },
};
