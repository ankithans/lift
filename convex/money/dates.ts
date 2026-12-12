const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const pad = (n: number) => String(n).padStart(2, '0');

function ymd(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > days) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function parseDate(input: string | number | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') {
    if (input < 20000 || input > 80000) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(input) * 86400000);
    return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = input.trim().replace(/\s+/g, ' ');
  if (s === '') return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?=\b|T\d{2}:)/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/.exec(s);
  if (m) return ymd(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[\s/-]?([A-Za-z]{3,9})[\s/,-]+(\d{2}|\d{4})\b/.exec(s);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, 3)];
    return mon ? ymd(+m[3], mon, +m[1]) : null;
  }
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})\b/.exec(s);
  if (m) {
    const mon = MONTHS[m[1].toLowerCase().slice(0, 3)];
    return mon ? ymd(+m[3], mon, +m[2]) : null;
  }
  return null;
}

export const monthOf = (date: string) => date.slice(0, 7);

export function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
}

export function prevMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
}

export const isMonth = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && parseDate(s) === s;
