const WORD = /[\p{L}\p{N}]+/gu;
const MAX_WORD = 40;
export const MAX_TERMS = 3000;
export const PREFIX = 3;

export function wordsOf(text: string): string[] {
  const found = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(WORD) ?? [];
  return found.filter((w) => w.length >= 2 || /\d/.test(w)).map((w) => w.slice(0, MAX_WORD));
}

export function termsOf(text: string): string[] {
  const terms = new Set<string>();
  for (const w of wordsOf(text)) {
    terms.add(`w:${w}`);
    if (w.length > PREFIX) terms.add(`p:${w.slice(0, PREFIX)}`);
    if (terms.size >= MAX_TERMS) break;
  }
  return [...terms];
}

export type QueryWord = { word: string; prefix: boolean };

export function parseQuery(query: string): QueryWord[] {
  const words = [...new Set(wordsOf(query))].slice(0, 8);
  const typing = !/[\s.,!?;:"')\]]$/.test(query);
  return words.map((word, i) => ({ word, prefix: typing && i === words.length - 1 }));
}

export function matchesAll(text: string, query: QueryWord[]) {
  const words = new Set(wordsOf(text));
  return query.every((q) => words.has(q.word) || (q.prefix && [...words].some((w) => w.startsWith(q.word))));
}

export function plain(markdown: string) {
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function preview(markdown: string, length = 160) {
  const text = plain(markdown);
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
}

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

export function snippet(text: string, query: QueryWord[], length = 140) {
  const flat = plain(text);
  const folded = fold(flat);
  if (folded.length !== flat.length) return preview(flat, length);
  let at = -1;
  for (const q of query) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${q.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u');
    const m = re.exec(folded);
    if (m && (at < 0 || m.index < at)) at = m.index + m[1].length;
  }
  if (at < 0) return preview(flat, length);
  const rough = Math.max(0, at - Math.floor(length / 3));
  const space = rough > 0 ? flat.indexOf(' ', rough) : -1;
  const start = space >= 0 && space < at ? space + 1 : rough;
  const end = Math.min(flat.length, start + length);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`;
}

export const countWords = (text: string) => plain(text).split(' ').filter(Boolean).length;

const unfenced = (markdown: string) => markdown.replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '');

export function tasksOf(markdown: string) {
  const boxes = unfenced(markdown).match(/^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\](?=\s|$)/gm) ?? [];
  return { done: boxes.filter((b) => /\[[xX]\]$/.test(b)).length, total: boxes.length };
}

export function firstImage(markdown: string) {
  const m = /!\[[^\]]*\]\(\s*<?(https:\/\/[^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/.exec(unfenced(markdown));
  return m ? m[1].slice(0, 2000) : '';
}
