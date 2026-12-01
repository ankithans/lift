import * as XLSX from 'xlsx';
import { StatementError } from './errors';

export { StatementError };

export type Cell = { t: string; x?: number; x2?: number };
export type Row = Cell[];
export type Format = 'csv' | 'xls' | 'xlsx' | 'pdf';

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((n, i) => b[i] === n);

export function sniffFormat(bytes: Uint8Array, fileName: string): Format {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return 'pdf';
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'xlsx';
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) return 'xls';
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (ext === 'xls' || ext === 'xlsx') return 'xls';
  if (ext === 'pdf')
    throw new StatementError('unreadable', 'That PDF looks damaged. Download it again from your bank.');
  return 'csv';
}

function decodeText(bytes: Uint8Array): string {
  if (startsWith(bytes, [0xff, 0xfe])) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (startsWith(bytes, [0xfe, 0xff])) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return new TextDecoder('utf-8').decode(bytes).replace(/^\ufeff/, '');
}

export function parseCsv(text: string): Row[] {
  const lines = text.split(/\r\n|\n|\r/).slice(0, 50);
  const counts = [',', '\t', ';', '|'].map((d) => [d, lines.reduce((n, l) => n + l.split(d).length - 1, 0)] as const);
  const delim = counts.sort((a, b) => b[1] - a[1])[0][0];
  const rows: Row[] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
      continue;
    }
    if (c === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row.map((t) => ({ t: t.trim() })));
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row.map((t) => ({ t: t.trim() })));
  }
  return rows;
}

function sheetRows(bytes: Uint8Array, password?: string): Row[] {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, { type: 'array', cellDates: false, dense: true, password });
  } catch (e) {
    const msg = e instanceof Error ? e.message.toLowerCase() : '';
    if (msg.includes('password') || msg.includes('encrypt')) {
      throw new StatementError(
        password ? 'wrong-password' : 'password',
        password ? 'That password didn’t open the file.' : 'This file has a password.',
      );
    }
    throw new StatementError('unreadable', 'Lift couldn’t read that spreadsheet. Try the CSV or PDF download.');
  }
  let best: Row[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '', dateNF: 'yyyy-mm-dd' });
    const rows = grid.map((r) => r.map((v) => ({ t: String(v ?? '').trim() })));
    if (rows.length > best.length) best = rows;
  }
  return best;
}

type PdfItem = { str: string; transform: number[]; width: number };

async function pdfRows(bytes: Uint8Array, password?: string): Promise<Row[]> {
  const { getDocumentProxy } = await import('unpdf');
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(bytes), {
      password,
      useSystemFonts: false,
      verbosity: 0,
    });
  } catch (e) {
    const name = (e as { name?: string } | null)?.name ?? '';
    const code = (e as { code?: number } | null)?.code;
    if (name === 'PasswordException') {
      throw code === 2
        ? new StatementError('wrong-password', 'That password didn’t open the PDF.')
        : new StatementError('password', 'This PDF has a password.');
    }
    throw new StatementError('unreadable', 'Lift couldn’t read that PDF. Download it again from your bank.');
  }
  const rows: Row[] = [];
  try {
    const pages = Math.min(doc.numPages, 200);
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items = (content.items as PdfItem[])
        .filter((i) => typeof i.str === 'string' && i.str.trim() !== '')
        .map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width }));
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines: (typeof items)[] = [];
      for (const it of items) {
        const line = lines.at(-1);
        if (line && Math.abs(line[0].y - it.y) <= 2.5) line.push(it);
        else lines.push([it]);
      }
      for (const line of lines) {
        line.sort((a, b) => a.x - b.x);
        const cells: Cell[] = [];
        for (const it of line) {
          const last = cells.at(-1);
          if (last && last.x2 !== undefined && it.x - last.x2 < 4) {
            last.t = `${last.t}${it.x - last.x2 > 0.8 ? ' ' : ''}${it.s}`.trim();
            last.x2 = it.x + it.w;
          } else cells.push({ t: it.s.trim(), x: it.x, x2: it.x + it.w });
        }
        rows.push(cells);
      }
    }
  } finally {
    await doc.loadingTask.destroy();
  }
  return rows;
}

export const MAX_BYTES = 8 * 1024 * 1024;

export async function readTable(bytes: Uint8Array, fileName: string, password?: string) {
  if (bytes.byteLength > MAX_BYTES)
    throw new StatementError('too-large', 'That file is over 8 MB. Download a shorter period.');
  if (bytes.byteLength === 0) throw new StatementError('empty', 'That file is empty.');
  const format = sniffFormat(bytes, fileName);
  const rows =
    format === 'pdf'
      ? await pdfRows(bytes, password)
      : format === 'csv'
        ? parseCsv(decodeText(bytes))
        : sheetRows(bytes, password);
  return { format, rows };
}
