export function isPaise(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

export type Signed = { paise: number; sign: 1 | -1 | 0 };

export function parseAmount(input: string | number | null | undefined): Signed | null {
  if (input === null || input === undefined) return null;
  let s = typeof input === 'number' ? (Number.isFinite(input) ? input.toFixed(2) : '') : String(input);
  s = s.replace(/\u00a0/g, ' ').trim();
  if (s === '' || s === '-' || s === '--') return null;
  let sign: 1 | -1 | 0 = 0;
  const lower = s.toLowerCase();
  if (/\b(dr|debit)\.?$/.test(lower)) sign = -1;
  else if (/\b(cr|credit)\.?$/.test(lower)) sign = 1;
  s = s.replace(/\s*(dr|cr|debit|credit)\.?\s*$/i, '');
  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  }
  s = s.replace(/₹|inr|rs\.?/gi, '').replace(/[,\s]/g, '');
  if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    sign = 1;
    s = s.slice(1);
  }
  if (s.endsWith('-')) {
    sign = -1;
    s = s.slice(0, -1);
  }
  const m = /^(\d+)(?:\.(\d*))?$/.exec(s);
  if (!m) return null;
  const rupees = m[1];
  const frac = m[2] ?? '';
  const two = (frac + '00').slice(0, 2);
  let paise = Number(rupees) * 100 + Number(two);
  if (frac.length > 2 && Number(frac[2]) >= 5) paise += 1;
  if (!isPaise(paise)) return null;
  return { paise, sign };
}

export function paiseFromInput(text: string): number | null {
  const a = parseAmount(text);
  return a && a.paise > 0 ? a.paise : null;
}

export function groupIndian(whole: number): string {
  const digits = String(Math.trunc(Math.abs(whole)));
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  return `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}`;
}

export function formatInr(paise: number, opts: { short?: boolean; sign?: boolean } = {}): string {
  const neg = paise < 0;
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  const tail = opts.short && p === 0 ? '' : `.${String(p).padStart(2, '0')}`;
  const sign = neg ? '−' : opts.sign ? '+' : '';
  return `${sign}₹${groupIndian(rupees)}${tail}`;
}
