export type Formatted = { text: string; start: number; end: number };

const WRAP: Record<string, string> = { bold: '**', italic: '*', code: '`', strike: '~~' };
const PREFIX = /^(\s*)(#{1,6}\s+|>\s?|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;

function linePrefix(command: string, index: number): string | null {
  if (command === 'text') return '';
  if (command === 'heading1') return '# ';
  if (command === 'heading2') return '## ';
  if (command === 'heading3') return '### ';
  if (command === 'bullet') return '- ';
  if (command === 'ordered') return `${index + 1}. `;
  if (command === 'task') return '- [ ] ';
  if (command === 'quote') return '> ';
  return null;
}

const sameKind = (command: string, had: string) =>
  (command === 'bullet' && /^[-*+]\s+$/.test(had)) ||
  (command === 'ordered' && /^\d+[.)]\s+$/.test(had)) ||
  (command === 'task' && /\[[ xX]\]\s+$/.test(had)) ||
  (command === 'quote' && had.startsWith('>')) ||
  (command.startsWith('heading') && had.trim() === '#'.repeat(Number(command.slice(7))));

export function formatSource(source: string, from: number, to: number, command: string, drop = -1): Formatted {
  let text = source;
  let start = Math.max(0, Math.min(from, to, text.length));
  let end = Math.max(start, Math.min(Math.max(from, to), text.length));
  if (drop >= 0 && drop < text.length) {
    text = text.slice(0, drop) + text.slice(drop + 1);
    if (start > drop) start--;
    if (end > drop) end--;
  }
  const mark = WRAP[command];
  if (mark) {
    const inner = text.slice(start, end);
    const wrapped = text.slice(start - mark.length, start) === mark && text.slice(end, end + mark.length) === mark;
    if (wrapped)
      return {
        text: text.slice(0, start - mark.length) + inner + text.slice(end + mark.length),
        start: start - mark.length,
        end: end - mark.length,
      };
    return {
      text: text.slice(0, start) + mark + inner + mark + text.slice(end),
      start: start + mark.length,
      end: end + mark.length,
    };
  }
  const head = text.lastIndexOf('\n', start - 1) + 1;
  const stop = text.indexOf('\n', end);
  const tail = stop < 0 ? text.length : stop;
  if (command === 'divider' || command === 'codeblock') {
    const block = command === 'divider' ? '---\n' : `\`\`\`\n${text.slice(head, tail)}\n\`\`\`\n`;
    const before = text.slice(0, command === 'divider' ? tail : head);
    const lead = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const out = before + lead + block + text.slice(tail).replace(/^\n/, '');
    const caret = command === 'divider' ? before.length + lead.length + block.length : before.length + lead.length + 4;
    const span = command === 'divider' ? 0 : tail - head;
    return { text: out, start: caret, end: caret + span };
  }
  if (linePrefix(command, 0) === null) return { text, start, end };
  const lines = text.slice(head, tail).split('\n');
  const off = lines.every((l) => sameKind(command, PREFIX.exec(l)?.[2] ?? ''));
  let grew = 0;
  let first = 0;
  const next = lines.map((l, i) => {
    const m = PREFIX.exec(l);
    const indent = m?.[1] ?? '';
    const had = m?.[2] ?? '';
    const want = off ? '' : (linePrefix(command, i) ?? '');
    const delta = want.length - had.length;
    if (i === 0) first = delta;
    grew += delta;
    return indent + want + l.slice(indent.length + had.length);
  });
  return {
    text: text.slice(0, head) + next.join('\n') + text.slice(tail),
    start: Math.max(head, start + first),
    end: Math.max(head, end + grew),
  };
}
