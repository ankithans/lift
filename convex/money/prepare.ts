import { sha256Hex } from '../lib/crypto';
import { categoryOf, KEYWORD_RULES } from './categories';
import { cleanNarration, maskText, type Channel } from './merchant';
import type { Parsed, ParsedLine } from './statement';

export type Rule = { match: 'merchant' | 'vpa' | 'keyword'; pattern: string; categoryKey: string };

export type Prepared = {
  date: string;
  amountPaise: number;
  direction: 'debit' | 'credit';
  merchant: string;
  named: boolean;
  narration: string;
  vpa?: string;
  channel: Channel;
  categoryKey: string;
  dedupHash: string;
  upiRef?: string;
  balancePaise?: number;
};

export function categorize(
  t: {
    merchant: string;
    narration: string;
    vpa?: string;
    direction: 'debit' | 'credit';
    channel: Channel;
    category?: string;
    named?: boolean;
  },
  rules: Rule[],
): string {
  const merchant = t.merchant.toLowerCase();
  const narration = t.narration.toLowerCase();
  for (const r of rules) {
    const matches =
      (r.match === 'merchant' && r.pattern === merchant) ||
      (r.match === 'vpa' && t.vpa && r.pattern === t.vpa.toLowerCase()) ||
      (r.match === 'keyword' && narration.includes(r.pattern));
    if (!matches) continue;
    const kind = categoryOf(r.categoryKey)?.kind;
    if ((kind === 'spend' && t.direction === 'credit') || (kind === 'income' && t.direction === 'debit')) continue;
    return r.categoryKey;
  }
  if (t.category) {
    if (t.direction === 'credit' && t.category !== 'invest' && t.category !== 'cardbill') return 'refund';
    return t.category;
  }
  for (const k of KEYWORD_RULES) {
    if (k.direction && k.direction !== t.direction) continue;
    if (k.words.some((w) => narration.includes(w))) return k.category;
  }
  if (t.channel === 'atm') return t.direction === 'debit' ? 'cash' : 'income';
  if (t.channel === 'interest') return 'interest';
  if (t.channel === 'charge' && t.direction === 'debit') return 'charges';
  if (t.channel === 'upi' || t.channel === 'imps' || t.channel === 'neft')
    return t.direction === 'debit' ? 'upi' : 'income';
  return t.direction === 'credit' ? 'income' : 'other';
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9@]+/g, ' ')
    .trim();

export function dedupKey(account: { institution: string; last4: string }, l: ParsedLine): string {
  return [
    account.institution,
    account.last4,
    l.date,
    l.direction,
    l.amountPaise,
    norm(l.narration),
    norm(l.ref ?? ''),
  ].join('|');
}

export async function prepareLines(parsed: Parsed, rules: Rule[]): Promise<Prepared[]> {
  const seen = new Map<string, number>();
  const out: Prepared[] = [];
  for (const l of parsed.lines) {
    const key = dedupKey(parsed, l);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const cleaned = cleanNarration(l.narration, l.vpa);
    const upiRef = cleaned.upiRef ?? (l.ref && /^\d{12}$/.test(l.ref) ? l.ref : undefined);
    const narration = maskText(l.narration).slice(0, 300);
    out.push({
      date: l.date,
      amountPaise: l.amountPaise,
      direction: l.direction,
      merchant: cleaned.merchant,
      named: cleaned.named,
      narration,
      ...(cleaned.vpa ? { vpa: cleaned.vpa } : {}),
      channel: cleaned.channel,
      categoryKey: categorize({ ...cleaned, narration: l.narration, direction: l.direction }, rules),
      dedupHash: await sha256Hex(`${key}#${n}`),
      ...(upiRef ? { upiRef } : {}),
      ...(l.balancePaise !== undefined ? { balancePaise: l.balancePaise } : {}),
    });
  }
  return out;
}
