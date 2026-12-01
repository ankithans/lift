import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { addDays, api, clock, dayKeyOf, explain, isBake, localDay, mutate, read, whenLabel, write } from './core.ts';

type RawItem = FunctionReturnType<typeof api.inbox.list>[number];
type Kind = 'note' | 'task' | 'reminder' | 'link';
type TriageTarget = 'inbox' | 'kept' | 'done' | 'dismissed';
type View = 'inbox' | 'kept' | 'done';

const KIND_LABELS: Record<Kind, string> = {
  note: 'Note',
  task: 'Task',
  reminder: 'Reminder',
  link: 'Link',
};

const KIND_ICONS: Record<Kind, string> = {
  note: 'symbol:icon.notebook-pen',
  task: 'symbol:icon.check',
  reminder: 'symbol:icon.clock',
  link: 'symbol:icon.link-2',
};

const isKind = (k: string): k is Kind => k === 'note' || k === 'task' || k === 'reminder' || k === 'link';
const isView = (v: string): v is View => v === 'inbox' || v === 'kept' || v === 'done';
const isTriage = (t: string): t is TriageTarget => t === 'inbox' || t === 'kept' || t === 'done' || t === 'dismissed';
const isItemId = (id: string): id is Id<'items'> => id.length > 0;
const isAreaId = (id: string): id is Id<'areas'> => id.length > 0;

function dayText(ms: number, today: string): string {
  const key = dayKeyOf(ms);
  if (key === today) return 'Today';
  if (key === addDays(today, -1)) return 'Yesterday';
  if (key === addDays(today, 1)) return 'Tomorrow';
  return whenLabel(ms);
}

function dueText(ms: number | null, today: string): string {
  if (ms === null) return '';
  return `Due ${dayText(ms, today)} ${clock(localDay(ms).minutes)}`;
}

function hostOf(raw: string | null): string {
  if (!raw) return '';
  try {
    return new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    return raw;
  }
}

function itemOf(item: RawItem, today: string): Result<'inboxList'>[number] {
  const blockDate = item.block?.date ?? '';
  const blockKey = item.block?.key ?? '';
  const blockLabel =
    blockDate === ''
      ? ''
      : blockDate === today
        ? 'Scheduled · Today'
        : blockDate === addDays(today, 1)
          ? 'Scheduled · Tomorrow'
          : `Scheduled · ${blockDate}`;
  return {
    id: item._id,
    kind: item.kind,
    kindLabel: KIND_LABELS[item.kind],
    icon: KIND_ICONS[item.kind],
    title: item.title,
    summary: item.summary ?? '',
    source: item.source,
    status: item.status,
    when: dayText(item.occurredAt, today),
    due: dueText(item.dueAt, today),
    url: item.url ?? '',
    host: hostOf(item.url),
    blockDate,
    blockKey,
    blockLabel,
  };
}

export const sources: Pick<
  Sources,
  'inboxSummary' | 'inboxList' | 'inboxCapture' | 'inboxTriage' | 'inboxSchedule' | 'inboxUnschedule'
> = {
  inboxSummary: ([rev]) =>
    read(rev, api.inbox.summary, {}, (s) => ({
      waiting: s.waiting,
      more: s.more,
      kept: s.kept,
      dueToday: s.dueToday,
      preview: s.newest.map((n) => n.title).join(' · '),
      has: s.waiting > 0 || s.kept > 0,
    })),

  inboxList: ([view, today, rev]) =>
    read(rev, api.inbox.list, { view: isView(view) ? view : 'inbox' }, (items) =>
      items.map((item) => itemOf(item, today)),
    ),

  inboxCapture: async ([text, kind, dueAt, url, source]) => {
    try {
      const r = await mutate(api.inbox.capture, {
        text,
        ...(isKind(kind) ? { kind } : {}),
        ...(dueAt > 0 ? { dueAt } : {}),
        ...(url.trim() !== '' ? { url: url.trim() } : {}),
        ...(source === 'share' ? { source: 'share' as const } : {}),
      });
      return { ok: true, error: '', duplicate: r.duplicate, id: r.id, kind: r.kind };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, duplicate: false, id: '', kind: '' };
    }
  },

  inboxTriage: async ([id, to]) => {
    if (!isItemId(id) || !isTriage(to)) return { ok: false, error: 'Pick an item first.', status: '', was: '' };
    try {
      const r = await mutate(api.inbox.triage, { id, to });
      return { ok: true, error: '', status: r.status, was: r.was };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, status: '', was: '' };
    }
  },

  inboxSchedule: async ([id, date, minutes, areaId]) => {
    if (!isItemId(id)) return { ok: false, error: 'Pick an item first.', date: '', key: '', span: '' };
    try {
      const r = await mutate(api.inbox.schedule, {
        id,
        date,
        minutes,
        ...(isAreaId(areaId) ? { areaId } : {}),
      });
      return {
        ok: true,
        error: '',
        date: r.date,
        key: r.key,
        span: `${clock(r.start)}–${clock(r.end)}`,
      };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, date: '', key: '', span: '' };
    }
  },

  inboxUnschedule: ([id]) => {
    if (!isItemId(id)) return Promise.resolve({ ok: false, error: 'Pick an item first.' });
    return write(api.inbox.unschedule, { id });
  },
};
