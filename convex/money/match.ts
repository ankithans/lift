import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { DAY_MS } from './store';

export const MATCH_WINDOW_DAYS = 2;

export type Probe = {
  date: string;
  amountPaise: number;
  direction: 'debit' | 'credit';
  accountId?: Id<'moneyAccounts'>;
  upiRef?: string;
};

export type Twin = { strength: 'same' | 'likely' | 'weak'; txn: Doc<'moneyTransactions'> };

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const gap = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS;

const refOf = (t: { upiRef?: string }) => (t.upiRef && t.upiRef.length >= 9 ? t.upiRef : undefined);

type Comparable = Pick<Doc<'moneyTransactions'>, 'amountPaise' | 'direction' | 'date' | 'upiRef' | 'accountId'>;

export function strengthOf(probe: Probe, t: Comparable): Twin['strength'] | null {
  if (t.amountPaise !== probe.amountPaise || t.direction !== probe.direction) return null;
  if (gap(t.date, probe.date) > MATCH_WINDOW_DAYS) return null;
  const a = refOf(probe);
  const b = refOf(t);
  if (a && b) return a === b ? 'same' : null;
  if (probe.accountId && t.accountId) return probe.accountId === t.accountId ? 'likely' : null;
  return 'weak';
}

const RANK = { same: 0, likely: 1, weak: 2 } as const;

export type AlertTwin = 'same' | 'another-day' | 'unsure';

export function alertTwin(
  probe: Probe,
  dedupHash: string,
  t: Comparable & { dedupHash: string },
  strength: Twin['strength'],
): AlertTwin {
  if (strength === 'same' || t.dedupHash === dedupHash) return 'same';
  return t.date === probe.date ? 'unsure' : 'another-day';
}

export async function findTwin(
  ctx: QueryCtx,
  userId: Id<'users'>,
  probe: Probe,
  opts: {
    sources?: Doc<'moneyTransactions'>['source'][];
    exclude?: Set<string>;
    distinct?: (t: Doc<'moneyTransactions'>, strength: Twin['strength']) => boolean;
  } = {},
): Promise<Twin | null> {
  const rows = await ctx.db
    .query('moneyTransactions')
    .withIndex('by_userId_and_date', (q) =>
      q
        .eq('userId', userId)
        .gte('date', shift(probe.date, -MATCH_WINDOW_DAYS))
        .lte('date', shift(probe.date, MATCH_WINDOW_DAYS)),
    )
    .take(400);
  let best: Twin | null = null;
  for (const t of rows) {
    if (opts.sources && !opts.sources.includes(t.source)) continue;
    if (opts.exclude?.has(t._id)) continue;
    const strength = strengthOf(probe, t);
    if (!strength || opts.distinct?.(t, strength)) continue;
    const better =
      !best ||
      RANK[strength] < RANK[best.strength] ||
      (RANK[strength] === RANK[best.strength] && gap(t.date, probe.date) < gap(best.txn.date, probe.date));
    if (better) best = { strength, txn: t };
  }
  return best;
}
