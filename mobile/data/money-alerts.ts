import type { FunctionReturnType } from 'convex/server';
import type { NativeModule, Result, Sources, Store } from '../app.contract.d.ts';
import { SMS_OWNER, thisSignIn } from './account.ts';
import { act, api, explain, isBake, LiftError, localDay, MONTHS, pad2, read, write } from './core.ts';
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

type SmsState = { available: boolean; granted: boolean; blocked: boolean };
const ownsSms = (store: Store, userId: string) => Boolean(userId) && store.get(SMS_OWNER) === userId;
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
  moneyAlertCapture: ([rev]) => read(rev, api.money.alertCapture, {}, captureOf),
  moneyAlertSet: async ([field, on], store) => {
    if (field === 'android' && !on) store.forget(SMS_OWNER);
    return write(
      api.money.setAlertCapture,
      field === 'android' ? { android: on } : field === 'ai' ? { aiAssist: on } : { autoAdd: on },
    );
  },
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
  moneySmsState: async ([userId], store, _storage, native) => {
    const status = await smsState(native, 'status');
    return { ...status, granted: status.granted && ownsSms(store, userId) };
  },
  moneySmsAsk: async ([userId], store, _storage, native) => {
    const stillSignedIn = thisSignIn();
    const status = await smsState(native, 'ask');
    if (!status.granted || !userId || !stillSignedIn()) return { ...status, granted: false };
    store.set(SMS_OWNER, userId);
    return status;
  },
  moneySmsSettings: async (_args, _store, _storage, native) => await smsState(native, 'settings'),
  moneySmsScan: async ([since, userId], store, _storage, native) => {
    try {
      if (!native?.available) return { ok: false, error: 'Reading SMS works in the Android app.', summary: '' };
      const stillSignedIn = thisSignIn();
      const denied = { ok: false, error: 'Allow bank alerts for this account on this phone first.', summary: '' };
      if (!ownsSms(store, userId)) return denied;
      const raw: unknown = await native.later({
        op: 'scan',
        since,
        max: 200,
        senders: SMS_SENDERS,
        bodyBanks: SMS_BODY_BANKS,
      });
      if (!ownsSms(store, userId)) return denied;
      if (!isScanned(raw)) return { ok: false, error: 'Lift couldn’t read your messages.', summary: '' };
      const alerts = raw.messages.filter((m) => isBankAlert(m.sender, m.body));
      let end = Math.min(50, alerts.length);
      while (end > 0 && alerts[end - 1].receivedAt === alerts[end]?.receivedAt) end--;
      if (end === 0 && alerts.length > 0)
        return { ok: false, error: 'Too many alerts share one timestamp. Import your statement instead.', summary: '' };
      const messages = alerts.slice(0, end);
      const more = end < alerts.length;
      const scannedTo = more ? messages[end - 1].receivedAt : raw.scannedTo;
      const result = await act(api.money.captureAlerts, { messages, scannedTo }, () => {
        if (!stillSignedIn()) throw new LiftError('refused', denied.error);
      });
      const summary = smsSummary(result, end);
      return {
        ok: true,
        error: '',
        summary: more || raw.messages.length === 200 ? `${summary} Check again in a minute to continue.` : summary,
      };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, summary: '' };
    }
  },
};
