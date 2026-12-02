import { parseAmount } from './amount';
import { parseDate } from './dates';
import type { Channel } from './merchant';

export type Bank = 'hdfc' | 'icici' | 'sbi' | 'axis' | 'kotak' | 'paytm' | 'phonepe' | 'gpay' | 'other';

export type Alert = {
  institution: Bank;
  kind: 'bank' | 'card';
  last4: string;
  direction: 'debit' | 'credit';
  amountPaise: number;
  date: string;
  counterparty: string;
  vpa?: string;
  ref?: string;
  balancePaise?: number;
  channel: Channel;
  parser: string;
  confident: boolean;
};

export type Skip = 'sender' | 'otp' | 'not-money' | 'unreadable';
export type Verdict = { kind: 'alert'; alert: Alert } | { kind: 'skip'; reason: Skip };

export const SENDER_HEADERS: Record<Exclude<Bank, 'other'>, string[]> = {
  hdfc: ['HDFCBK', 'HDFCBN', 'HDFCCC', 'HDFCSL'],
  icici: ['ICICIB', 'ICICIT', 'ICICIO', 'ICICRD'],
  sbi: ['SBIUPI', 'SBIINB', 'ATMSBI', 'SBIPSG', 'CBSSBI', 'SBICRD', 'SBIBNK', 'SBMSMS'],
  axis: ['AXISBK', 'AXISMR', 'AXISBN', 'AXISCC'],
  kotak: ['KOTAKB', 'KOTKBK', 'KOTAK'],
  paytm: ['PAYTMB', 'PYTMBK', 'IPAYTM'],
  phonepe: ['PHONPE', 'PHNEPE'],
  gpay: ['GPAYIN', 'GOOGPY'],
};

export const BODY_BANKS: [Bank, RegExp][] = [
  ['hdfc', /\bhdfc\s*bank\b/i],
  ['icici', /\bicici\s*bank\b/i],
  ['sbi', /\b(sbi|state bank of india)\b/i],
  ['axis', /\baxis\s*bank\b/i],
  ['kotak', /\bkotak\b/i],
  ['paytm', /\bpaytm payments bank\b/i],
];

export function senderHeader(sender: string): string {
  return sender
    .trim()
    .toUpperCase()
    .replace(/^[A-Z]{2}-/, '')
    .replace(/-[A-Z]$/, '')
    .replace(/[^A-Z0-9]/g, '');
}

export function senderBank(sender: string): Bank | null {
  const head = senderHeader(sender);
  if (head.length < 5 || /^\d+$/.test(head)) return null;
  for (const [bank, heads] of Object.entries(SENDER_HEADERS)) {
    if (heads.includes(head)) return bank as Bank;
  }
  return null;
}

export function bankInBody(body: string): Bank | null {
  return BODY_BANKS.find(([, re]) => re.test(body))?.[0] ?? null;
}

const OTP =
  /\b(otp|one[- ]time (pass(word|code)|pin)|verification code|do not share (it|this|the code)|is your (code|pin))\b/i;
const NOT_YET =
  /\b(will be (debited|deducted|charged)|is due|due (on|by|date)|min(imum)? (amt|amount) due|total (amt|amount) due|has requested|requested (money|rs|inr|₹)|collect request|payment request|mandate (has been )?(created|registered|set up)|autopay (has been )?(set up|registered|activated)|is scheduled|declined|has failed|was unsuccessful|could not be processed|not processed)\b/i;
const PROMO =
  /\b(pre-?approved|offer|apply now|click here to apply|get (a )?loan|loan of up to|limit (increase|upgrade)|eligible for|cashback of up to|win |voucher)\b/i;
const MOVED =
  /\b(debited|credited|spent|sent|received|paid|withdrawn|withdrawal|deposited|transferred|purchase|refund(ed)?|reversed|txn of|transaction of)\b/i;
const MONEY = /(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d+)?|\b(?:debited|credited) (?:by|with|for) [\d,]+(?:\.\d+)?/i;

export function screen(body: string): 'otp' | 'not-money' | 'money' {
  const text = collapse(body);
  if (OTP.test(text)) return 'otp';
  if (!MONEY.test(text) || !MOVED.test(text)) return 'not-money';
  if (NOT_YET.test(text)) return 'not-money';
  if (PROMO.test(text) && !/\b(debited|credited|spent)\b/i.test(text)) return 'not-money';
  return 'money';
}

export function isBankMessage(sender: string, body: string): boolean {
  return (senderBank(sender) !== null || bankInBody(body) !== null) && screen(body) === 'money';
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

const AMT = String.raw`(?:rs\.?|inr|₹)?\s?([\d,]+(?:\.\d{1,2})?)`;
const ACCT = String.raw`(?:no\.?\s?)?[x*•.]*\s?(\d{3,6})`;
const DATE = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]?(?:[a-z]{3}|\d{1,2})[-/.]?\d{2,4})`;
const REF = String.raw`(\d{9,16})`;

type Field = 'amt' | 'acct' | 'date' | 'ref' | 'bal' | 'who';
type Template = {
  re: RegExp;
  fields: Field[];
  direction: 'debit' | 'credit';
  kind: 'bank' | 'card';
  channel?: Channel;
};

const SLOT: Record<Field, string> = { amt: AMT, acct: ACCT, date: DATE, ref: REF, bal: AMT, who: '(.+?)' };

function t(
  pattern: string,
  direction: 'debit' | 'credit',
  kind: 'bank' | 'card' = 'bank',
  channel?: Channel,
): Template {
  const fields: Field[] = [];
  const source = pattern
    .replace(/[.*+?^$()|[\]\\]/g, (c) => (c === '.' ? '\\.?' : `\\${c}`))
    .replace(/\{(amt|acct|date|ref|bal|who)\}/g, (_m, f: Field) => {
      fields.push(f);
      return SLOT[f];
    })
    .replace(/\{time\}/g, String.raw`(?:\d{1,2}:\d{2}(?::\d{2})?(?: ?ist)?)?`)
    .replace(/ /g, String.raw`\s*`);
  return { re: new RegExp(source, 'i'), fields, direction, kind, ...(channel ? { channel } : {}) };
}

const TEMPLATES: Record<Exclude<Bank, 'other' | 'phonepe' | 'gpay'>, Template[]> = {
  hdfc: [
    t('sent {amt} from hdfc bank a/c {acct} to {who} on {date} ref {ref}', 'debit', 'bank', 'upi'),
    t('money sent! {amt} from hdfc bank a/c {acct} to {who} on {date}. upi ref {ref}', 'debit', 'bank', 'upi'),
    t('{amt} debited from a/c {acct} on {date} to {who} (upi ref no {ref})', 'debit', 'bank', 'upi'),
    t('spent {amt} on hdfc bank card {acct} at {who} on {date}', 'debit', 'card', 'card'),
    t('{amt} credited to hdfc bank a/c {acct} on {date} from {who} (upi {ref})', 'credit', 'bank', 'upi'),
    t('{amt} deposited in hdfc bank a/c {acct} on {date} for {who}. avl bal {bal}', 'credit'),
    t('{amt} debited from hdfc bank a/c {acct} on {date} for {who}. avl bal {bal}', 'debit'),
  ],
  icici: [
    t('icici bank acct {acct} debited for {amt} on {date}; {who} credited. upi: {ref}', 'debit', 'bank', 'upi'),
    t('icici bank acct {acct} debited with {amt} on {date}; {who} credited. upi: {ref}', 'debit', 'bank', 'upi'),
    t('{amt} spent using icici bank card {acct} on {date} on {who}. avl limit', 'debit', 'card', 'card'),
    t('{amt} spent on icici bank card {acct} on {date} at {who}. avl limit', 'debit', 'card', 'card'),
    t('acct {acct} is credited with {amt} on {date} from {who}. upi: {ref}', 'credit', 'bank', 'upi'),
    t('icici bank account {acct} credited: {amt} on {date}. info {who}. available balance is {bal}', 'credit'),
    t('icici bank account {acct} debited with {amt} on {date}. info {who}. available balance is {bal}', 'debit'),
  ],
  sbi: [
    t('a/c {acct} debited by {amt} on date {date} trf to {who} refno {ref}', 'debit', 'bank', 'upi'),
    t('a/c {acct} credited by {amt} on {date} by {who}(ref no {ref})', 'credit', 'bank', 'upi'),
    t('a/c {acct} credited by {amt} on {date} by (ref no {ref})', 'credit', 'bank', 'upi'),
    t('{amt} spent on your sbi credit card ending {acct} at {who} on {date}.', 'debit', 'card', 'card'),
    t('{amt} spent on your sbi credit card ending with {acct} at {who} on {date}.', 'debit', 'card', 'card'),
    t('your a/c {acct} has been debited by {amt} on {date} for {who}.', 'debit'),
  ],
  axis: [
    t('{amt} debited a/c {acct} {date}, {time} upi/p2m/{ref}/{who} not you', 'debit', 'bank', 'upi'),
    t('{amt} debited a/c {acct} {date}, {time} upi/p2a/{ref}/{who} not you', 'debit', 'bank', 'upi'),
    t('{amt} credited a/c {acct} {date}, {time} upi/p2a/{ref}/{who} - axis bank', 'credit', 'bank', 'upi'),
    t('{amt} credited a/c {acct} {date}, {time} upi/p2m/{ref}/{who} - axis bank', 'credit', 'bank', 'upi'),
    t('spent card {acct} {amt} {date} {time} {who} avl lmt', 'debit', 'card', 'card'),
  ],
  kotak: [
    t('sent {amt} from kotak bank ac {acct} to {who} on {date}. upi ref {ref}', 'debit', 'bank', 'upi'),
    t('received {amt} in your kotak bank ac {acct} from {who} on {date}. upi ref: {ref}', 'credit', 'bank', 'upi'),
  ],
  paytm: [
    t('paid {amt} to {who} from paytm payments bank a/c {acct}. upi ref: {ref}', 'debit', 'bank', 'upi'),
    t('received {amt} in your paytm payments bank a/c {acct} from {who}. upi ref: {ref}', 'credit', 'bank', 'upi'),
  ],
};

const IST_OFFSET_MS = 330 * 60000;

export function dateNear(raw: string | undefined, received: string): string {
  if (!raw) return received;
  const cleaned = raw.replace(/^(\d{1,2})([a-z]{3})(\d{2,4})$/i, '$1-$2-$3');
  const parsed = parseDate(cleaned);
  if (!parsed) return received;
  const gap = (Date.parse(`${parsed}T00:00:00Z`) - Date.parse(`${received}T00:00:00Z`)) / 86400000;
  return gap > 1 || gap < -10 ? received : parsed;
}

const paise = (s: string | undefined) => {
  const a = s ? parseAmount(s.replace(/\.$/, '')) : null;
  return a && a.paise > 0 ? a.paise : null;
};

const VPA = /[a-z0-9._-]{2,}@[a-z][a-z0-9.]{1,}/i;

function cleanWho(who: string): string {
  return collapse(who.replace(/^(vpa|to|from|at|info:?)\s+/i, '').replace(/[.;,:-]+$/, '')).slice(0, 80);
}

function channelOf(text: string, fallback: Channel): Channel {
  const lower = text.toLowerCase();
  if (/\bupi\b/.test(lower)) return 'upi';
  if (/\bneft\b/.test(lower)) return 'neft';
  if (/\bimps\b/.test(lower)) return 'imps';
  if (/\brtgs\b/.test(lower)) return 'rtgs';
  if (/\batm\b|cash withdrawal/.test(lower)) return 'atm';
  if (/\b(nach|ach|ecs|auto-?debit|si)\b/.test(lower)) return 'nach';
  if (/\bcard\b/.test(lower)) return 'card';
  return fallback;
}

function fromTemplate(bank: Bank, text: string, received: string): Alert | null {
  const list = bank in TEMPLATES ? TEMPLATES[bank as keyof typeof TEMPLATES] : [];
  for (const tpl of list) {
    const m = tpl.re.exec(text);
    if (!m) continue;
    const got: Partial<Record<Field, string>> = {};
    tpl.fields.forEach((f, i) => (got[f] = m[i + 1]));
    const amountPaise = paise(got.amt);
    if (amountPaise === null) continue;
    const who = cleanWho(got.who ?? '');
    const vpa = VPA.exec(who)?.[0]?.toLowerCase();
    const balance = paise(got.bal);
    return {
      institution: bank,
      kind: tpl.kind,
      last4: (got.acct ?? '').slice(-4),
      direction: tpl.direction,
      amountPaise,
      date: dateNear(got.date, received),
      counterparty: who,
      ...(vpa ? { vpa } : {}),
      ...(got.ref ? { ref: got.ref } : {}),
      ...(balance !== null ? { balancePaise: balance } : {}),
      channel: tpl.channel ?? channelOf(`${who} ${text}`, 'other'),
      parser: bank,
      confident: true,
    };
  }
  return null;
}

const DEBIT_WORD = /\b(debited|spent|sent|paid|withdrawn|withdrawal|purchase|txn of|transaction of|transferred to)\b/i;
const CREDIT_WORD = /\b(credited|received|deposited|refund(ed)?|reversed|transferred from)\b/i;

function generic(bank: Bank, text: string, received: string): Alert | null {
  const debitAt = DEBIT_WORD.exec(text)?.index ?? -1;
  const creditAt = CREDIT_WORD.exec(text)?.index ?? -1;
  if (debitAt < 0 && creditAt < 0) return null;
  const direction = creditAt >= 0 && (debitAt < 0 || creditAt < debitAt) ? 'credit' : 'debit';
  const amounts = [...text.matchAll(/(?:rs\.?|inr|₹)\s?([\d,]+(?:\.\d{1,2})?)/gi)].filter(
    (m) => !/(bal(ance)?|lmt|limit)[\s:.]*(is)?[\s:.]*$/i.test(text.slice(Math.max(0, m.index - 22), m.index)),
  );
  const bare = /\b(?:debited|credited) (?:by|with|for) ([\d,]+(?:\.\d{1,2})?)/i.exec(text);
  const amountPaise = paise(amounts[0]?.[1] ?? bare?.[1]);
  if (amountPaise === null) return null;
  const card = /\b(credit|debit)? ?card\b/i.test(text) && !/\ba\/?c\b|\bacct\b|\baccount\b/i.test(text);
  const acct =
    /(?:a\/?c|acct|account|card)\s*(?:no\.?)?\s*(?:ending(?: with)?)?\s*[x*•.]*\s?(\d{3,6})\b/i.exec(text)?.[1] ?? '';
  const ref =
    /(?:ref(?:erence)?\.?\s*(?:no\.?|number)?|refno|rrn|utr|upi)\s*[:.-]?\s*(\d{9,16})/i.exec(text)?.[1] ??
    /upi\/p2[am]\/(\d{9,16})/i.exec(text)?.[1];
  const date = /\bon\s*(?:date\s*)?(\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]?(?:[a-z]{3}|\d{1,2})[-/.]?\d{2,4})/i.exec(text)?.[1];
  const whoRe =
    direction === 'debit'
      ? /\b(?:to|at|towards|trf to|for)\s+(?:vpa\s+)?(.+?)(?=\s+(?:on|ref|upi|via|avl|not you|from)\b|[.(]|$)/i
      : /\b(?:from|by)\s+(?:vpa\s+)?(.+?)(?=\s+(?:on|ref|upi|via|avl)\b|[.(]|$)/i;
  const who = cleanWho(whoRe.exec(text)?.[1] ?? '');
  const vpa = VPA.exec(text)?.[0]?.toLowerCase();
  const bal = /(?:avl\.?|available)\s*bal(?:ance)?\s*(?:is)?\s*[:.]?\s*(?:rs\.?|inr|₹)?\s?([\d,]+(?:\.\d{1,2})?)/i.exec(
    text,
  )?.[1];
  const balance = paise(bal);
  return {
    institution: bank,
    kind: card ? 'card' : 'bank',
    last4: acct.slice(-4),
    direction,
    amountPaise,
    date: dateNear(date, received),
    counterparty: /^\d+$/.test(who) ? '' : who,
    ...(vpa ? { vpa } : {}),
    ...(ref ? { ref } : {}),
    ...(balance !== null ? { balancePaise: balance } : {}),
    channel: channelOf(text, card ? 'card' : 'other'),
    parser: 'generic',
    confident: false,
  };
}

export function receivedDate(receivedAt: number, timeZone: string | undefined): string {
  if (!timeZone) return new Date(receivedAt + IST_OFFSET_MS).toISOString().slice(0, 10);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
      new Date(receivedAt),
    );
  } catch {
    return new Date(receivedAt + IST_OFFSET_MS).toISOString().slice(0, 10);
  }
}

export function parseSms(sender: string, body: string, received: string): Verdict {
  const text = collapse(body);
  const fromSender = senderBank(sender);
  const bank = fromSender ?? bankInBody(text);
  if (!bank) return { kind: 'skip', reason: 'sender' };
  const screened = screen(text);
  if (screened !== 'money') return { kind: 'skip', reason: screened };
  const known = fromTemplate(bank, text, received);
  if (known) return { kind: 'alert', alert: fromSender ? known : { ...known, confident: false } };
  const loose = generic(bank, text, received);
  if (loose) return { kind: 'alert', alert: loose };
  return { kind: 'skip', reason: 'unreadable' };
}
