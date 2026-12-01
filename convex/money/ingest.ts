import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { ActionCtx } from '../_generated/server';
import { fingerprint } from '../lib/vault';
import { fail } from '../lib/util';
import { aiAvailable, readWithAi } from './ai';
import { bankInBody, parseSms, receivedDate, senderBank, senderHeader, type Alert } from './sms';

export const MAX_BATCH = 50;
export const MAX_BODY = 1000;

export type Message = { sender: string; body: string; receivedAt?: number };
export type Counts = { added: number; review: number; duplicate: number; unread: number; ignored: number };

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

export async function messagePrint(userId: Id<'users'>, m: Message) {
  return await fingerprint(userId, 'money-alert', `${senderHeader(m.sender)}|${oneLine(m.body)}`);
}

export async function ingest(
  ctx: ActionCtx,
  userId: Id<'users'>,
  via: 'android' | 'shortcut',
  messages: Message[],
  scannedTo?: number,
): Promise<Counts> {
  if (messages.length > MAX_BATCH) fail(`Send at most ${MAX_BATCH} messages at a time.`);
  const now = Date.now();
  const clean = messages.map((m) => ({
    sender: String(m.sender ?? '').slice(0, 40),
    body: String(m.body ?? '').slice(0, MAX_BODY),
    receivedAt:
      typeof m.receivedAt === 'number' && Number.isFinite(m.receivedAt) && m.receivedAt <= now + 60_000
        ? Math.round(m.receivedAt)
        : now,
  }));
  const prints = await Promise.all(clean.map((m) => messagePrint(userId, m)));
  const setup: { on: boolean; aiAssist: boolean; timeZone: string; known: string[] } = await ctx.runQuery(
    internal.moneyCapture.context,
    { userId, via, messages: clean.map((m, i) => ({ fingerprint: prints[i], receivedAt: m.receivedAt })) },
  );
  if (!setup.on) fail('Alert capture is off. Turn it on in Lift → Money → Bank alerts.');
  const allowed: boolean = await ctx.runMutation(internal.moneyCapture.spend, { userId, count: clean.length });
  if (!allowed) fail('Too many alerts at once. Lift will take the rest in a few minutes.');
  const known = new Set(setup.known);
  const useAi = setup.aiAssist && aiAvailable();
  const items: { fingerprint: string; bank: string; receivedAt: number; alert?: Alert }[] = [];
  let ignored = 0;
  let repeats = 0;
  for (const [i, m] of clean.entries()) {
    if (known.has(prints[i])) {
      repeats++;
      continue;
    }
    const received = receivedDate(m.receivedAt, setup.timeZone);
    const verdict = parseSms(m.sender, m.body, received);
    const bank = senderBank(m.sender) ?? bankInBody(m.body) ?? 'other';
    if (verdict.kind === 'skip' && verdict.reason !== 'unreadable') {
      ignored++;
      continue;
    }
    let alert: Alert | null = verdict.kind === 'alert' ? verdict.alert : null;
    if (useAi && !alert?.confident) {
      try {
        alert = (await readWithAi(m.body, bank, received)) ?? alert;
      } catch (e) {
        console.warn('An alert could not be read with AI:', e instanceof Error ? e.name : 'unknown error');
      }
    }
    items.push({ fingerprint: prints[i], bank, receivedAt: m.receivedAt, ...(alert ? { alert } : {}) });
  }
  const counts: Counts = await ctx.runMutation(internal.moneyCapture.record, {
    userId,
    via,
    ignored,
    items,
    ...(scannedTo !== undefined ? { scannedTo } : {}),
  });
  return { ...counts, duplicate: counts.duplicate + repeats };
}
