import { parseAmount } from './amount';
import { parseDate } from './dates';
import type { Cell, Row } from './table';
import { StatementError } from './errors';

export type Institution = 'hdfc' | 'icici' | 'sbi' | 'axis' | 'kotak' | 'phonepe' | 'gpay' | 'paytm' | 'other';
export type Kind = 'bank' | 'card' | 'upi';

export type ParsedLine = {
  date: string;
  amountPaise: number;
  direction: 'debit' | 'credit';
  narration: string;
  ref?: string;
  vpa?: string;
  balancePaise?: number;
};

export type Parsed = {
  institution: Institution;
  kind: Kind;
  last4: string;
  lines: ParsedLine[];
  from?: string;
  to?: string;
};

type Role = 'date' | 'narration' | 'ref' | 'debit' | 'credit' | 'amount' | 'drcr' | 'balance' | 'vpa' | 'time';

export function roleOf(header: string): Role | null {
  const h = header.toLowerCase().replace(/\s+/g, ' ').trim();
  if (h === '') return null;
  if (/value d(ate|t)/.test(h)) return null;
  if (
    /^(dr\/cr|cr\/dr|d\/c|c\/d|debit\/credit|credit\/debit|type|txntype|transactiontype)$/.test(h.replace(/[ .]/g, ''))
  )
    return 'drcr';
  if (/upi id|a\/c no|other transaction details/.test(h)) return 'vpa';
  if (/^time$/.test(h)) return 'time';
  if (/date/.test(h) || h === 'tran dt' || h === 'txn dt') return 'date';
  if (/narration|description|particulars|transaction details|remarks|details/.test(h)) return 'narration';
  if (/chq|cheque|ref|utr|transaction id|txn id/.test(h)) return 'ref';
  if (/withdrawal|debit|^dr\b|\(dr\)|^dr$/.test(h)) return 'debit';
  if (/deposit|credit|^cr\b|\(cr\)|^cr$/.test(h)) return 'credit';
  if (/balance|^bal$/.test(h)) return 'balance';
  if (/amount|amt/.test(h)) return 'amount';
  return null;
}

type Header = { index: number; roles: (Role | null)[]; cells: Cell[] };

function findHeader(rows: Row[]): Header | null {
  for (let i = 0; i < Math.min(rows.length, 400); i++) {
    const roles = rows[i].map((c) => roleOf(c.t));
    const has = (r: Role) => roles.includes(r);
    if (has('date') && has('narration') && (has('debit') || has('credit') || has('amount'))) {
      return { index: i, roles, cells: rows[i] };
    }
  }
  return null;
}

const PREAMBLE_BANKS: [RegExp, Institution][] = [
  [/phonepe/i, 'phonepe'],
  [/google pay|\bgpay\b/i, 'gpay'],
  [/paytm/i, 'paytm'],
  [/hdfc/i, 'hdfc'],
  [/icici/i, 'icici'],
  [/state bank of india|\bsbi\b/i, 'sbi'],
  [/axis/i, 'axis'],
  [/kotak/i, 'kotak'],
];

function institutionOf(preamble: string, header: string[], fileName: string): Institution {
  for (const [re, inst] of PREAMBLE_BANKS) if (re.test(preamble)) return inst;
  const h = header.join('|').toLowerCase();
  if (h.includes('withdrawal amt.') && h.includes('chq./ref.no.')) return 'hdfc';
  if (h.includes('transaction remarks')) return 'icici';
  if (h.includes('txn date') && h.includes('ref no./cheque no.')) return 'sbi';
  if (h.includes('particulars') && h.includes('chqno')) return 'axis';
  if (h.includes('withdrawal (dr)') || h.includes('deposit (cr)')) return 'kotak';
  if (h.includes('your account')) return 'paytm';
  for (const [re, inst] of PREAMBLE_BANKS) if (re.test(fileName)) return inst;
  return 'other';
}

function last4Of(preamble: string): string {
  const m =
    /(?:a\/?c|account|card)[ \t]*(?:no|number|num|#)?[ \t.:#-]*_?([x*•\d][x*•\d \t-]{5,})/i.exec(preamble) ??
    /\b(?:[x*]{4,}|\d{4}\s?[x*]{4,}\s?[x*]{0,4}\s?)(\d{4})\b/i.exec(preamble);
  if (!m) return '';
  const digits = m[1].replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : '';
}

function placeByPosition(header: Header, row: Row): string[] {
  const cols = header.cells.map((c) => ({ x: c.x ?? 0, x2: c.x2 ?? c.x ?? 0 }));
  const out = cols.map(() => '');
  for (const cell of row) {
    const x = cell.x ?? 0;
    const x2 = cell.x2 ?? x;
    let best = -1;
    let bestScore = -Infinity;
    cols.forEach((c, i) => {
      const overlap = Math.min(x2, c.x2) - Math.max(x, c.x);
      const score =
        overlap > 0 ? 1000 + overlap : -Math.min(Math.abs(x2 - c.x2), Math.abs((x + x2) / 2 - (c.x + c.x2) / 2));
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    if (best >= 0) out[best] = out[best] ? `${out[best]} ${cell.t}` : cell.t;
  }
  return out;
}

function joinWrapped(first: string, more: string): string {
  if (/^(transaction id|utr no|upi ref|paid by|credited to|debited from)\b/i.test(more)) return first;
  if (/statement summary|opening balance|closing balance|^page \d|computer generated/i.test(more)) return first;
  const lastLine = first.split(' / ').at(-1) ?? first;
  const cut = lastLine.length >= 40 && /[A-Za-z0-9@.-]$/.test(first) && /^[A-Za-z0-9@.-]/.test(more);
  return `${first}${cut ? '' : ' '}${more}`.trim();
}

function directionFrom(drcr: string, narration: string): 'debit' | 'credit' | null {
  const d = drcr.toLowerCase();
  if (/^(dr|debit|debited|withdrawal|paid|sent)\b|^d$|\b(withdrawal|debit)$/.test(d)) return 'debit';
  if (/^(cr|credit|credited|deposit|received)\b|^c$|\b(deposit|credit)$/.test(d)) return 'credit';
  const n = narration.toLowerCase();
  if (/^(paid to|paid for|money sent|sent to|transfer to)/.test(n)) return 'debit';
  if (/^(received from|money received|refund|cashback)/.test(n)) return 'credit';
  return null;
}

export function readStatement(rows: Row[], fileName: string, positional: boolean): Parsed {
  const header = findHeader(rows);
  if (!header) {
    throw new StatementError(
      'unsupported',
      'Lift couldn’t find the transactions table in that file. Try your bank’s CSV, XLS or PDF statement.',
    );
  }
  const preamble = rows
    .slice(0, header.index)
    .map((r) => r.map((c) => c.t).join(' '))
    .join('\n');
  const institution = institutionOf(
    preamble,
    header.cells.map((c) => c.t),
    fileName,
  );
  const kind: Kind = /credit card/i.test(preamble)
    ? 'card'
    : institution === 'phonepe' || institution === 'gpay' || institution === 'paytm'
      ? 'upi'
      : 'bank';
  const col = (r: Role) => header.roles.indexOf(r);
  const idx = {
    date: col('date'),
    narration: col('narration'),
    ref: col('ref'),
    debit: col('debit'),
    credit: col('credit'),
    amount: col('amount'),
    drcr: col('drcr'),
    balance: col('balance'),
    vpa: col('vpa'),
  };
  const lines: ParsedLine[] = [];
  let last: ParsedLine | null = null;
  for (let i = header.index + 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.every((c) => c.t === '')) continue;
    const cells = positional ? placeByPosition(header, row) : row.map((c) => c.t);
    const get = (j: number) => (j >= 0 ? (cells[j] ?? '').trim() : '');
    if (roleOf(get(idx.date)) === 'date' && roleOf(get(idx.narration)) === 'narration') continue;
    const date = parseDate(get(idx.date));
    const narration = get(idx.narration);
    if (!date) {
      const amounts = [idx.debit, idx.credit, idx.amount].some((j) => j >= 0 && parseAmount(get(j)));
      if (positional && last && narration && !amounts && lines.length > 0)
        last.narration = joinWrapped(last.narration, narration);
      continue;
    }
    let paise = 0;
    let direction: 'debit' | 'credit' | null = null;
    const debit = parseAmount(get(idx.debit));
    const credit = parseAmount(get(idx.credit));
    if (debit && debit.paise > 0) {
      paise = debit.paise;
      direction = 'debit';
    } else if (credit && credit.paise > 0) {
      paise = credit.paise;
      direction = 'credit';
    } else {
      const amount = parseAmount(get(idx.amount));
      if (amount && amount.paise > 0) {
        paise = amount.paise;
        direction =
          directionFrom(get(idx.drcr), narration) ??
          (amount.sign === -1 ? 'debit' : amount.sign === 1 ? 'credit' : null);
        if (!direction) direction = kind === 'card' || kind === 'upi' ? 'debit' : null;
      }
    }
    if (paise === 0 || !direction) continue;
    if (/^(opening|closing) balance/i.test(narration)) continue;
    const balance = parseAmount(get(idx.balance));
    const ref = get(idx.ref).replace(/^0+$/, '');
    const vpa = get(idx.vpa);
    const line: ParsedLine = {
      date,
      amountPaise: paise,
      direction,
      narration: narration || 'Transaction',
      ...(ref ? { ref } : {}),
      ...(vpa && vpa.includes('@') ? { vpa } : {}),
      ...(balance ? { balancePaise: balance.paise } : {}),
    };
    lines.push(line);
    last = line;
  }
  if (lines.length === 0) {
    throw new StatementError('empty', 'That statement has no transactions in it. Pick a period with some activity.');
  }
  const dates = lines.map((l) => l.date).sort();
  return { institution, kind, last4: last4Of(preamble), lines, from: dates[0], to: dates.at(-1) };
}
