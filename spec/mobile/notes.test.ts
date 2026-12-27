import { describe, expect, test } from 'vitest';
import { formatSource } from '../../mobile/data/notes-format';

const at = (text: string) => {
  const start = text.indexOf('|');
  const rest = text.replace('|', '');
  const end = rest.indexOf('|');
  return end < 0 ? { text: rest, start, end: start } : { text: rest.replace('|', ''), start, end };
};
const show = (r: { text: string; start: number; end: number }) =>
  r.start === r.end
    ? `${r.text.slice(0, r.start)}|${r.text.slice(r.start)}`
    : `${r.text.slice(0, r.start)}|${r.text.slice(r.start, r.end)}|${r.text.slice(r.end)}`;
const run = (marked: string, command: string, drop = -1) => {
  const s = at(marked);
  return show(formatSource(s.text, s.start, s.end, command, drop));
};

describe('the note toolbar on a phone that edits the markdown source', () => {
  test('bold, italic, code and strike wrap the selection, and unwrap it again', () => {
    expect(run('lift |heavy| today', 'bold')).toBe('lift **|heavy|** today');
    expect(run('lift **|heavy|** today', 'bold')).toBe('lift |heavy| today');
    expect(run('a |b| c', 'italic')).toBe('a *|b|* c');
    expect(run('a |b| c', 'code')).toBe('a `|b|` c');
    expect(run('a |b| c', 'strike')).toBe('a ~~|b|~~ c');
    expect(run('word |', 'bold')).toBe('word **|**');
  });

  test('a block type is set on every line the selection touches, and the same tap takes it off', () => {
    expect(run('one\ntw|o\nthree', 'heading2')).toBe('one\n## tw|o\nthree');
    expect(run('one\n## tw|o', 'heading2')).toBe('one\ntw|o');
    expect(run('one\n## tw|o', 'heading1')).toBe('one\n# tw|o');
    expect(run('|milk\neggs|', 'task')).toBe('- [ ] |milk\n- [ ] eggs|');
    expect(run('- [ ] |milk\n- [x] eggs|', 'task')).toBe('|milk\neggs|');
    expect(run('|milk\neggs|', 'ordered')).toBe('1. |milk\n2. eggs|');
    expect(run('- mi|lk', 'quote')).toBe('> mi|lk');
    expect(run('  - nested|', 'text')).toBe('  nested|');
    expect(run('# Title|', 'bullet')).toBe('- Title|');
  });

  test('a divider goes under the line, and a code block fences it', () => {
    expect(run('above|\nbelow', 'divider')).toBe('above\n\n---\n|below');
    expect(run('let a = 1|', 'codeblock')).toBe('```\n|let a = 1|\n```\n');
  });

  test('the slash that opened the block menu is removed before the block is applied', () => {
    expect(run('notes\n/|', 'task', 6)).toBe('notes\n- [ ] |');
    expect(run('/|', 'heading1', 0)).toBe('# |');
  });

  test('an unknown command, or a selection past the end, changes nothing', () => {
    expect(formatSource('abc', 1, 2, 'sparkle')).toEqual({ text: 'abc', start: 1, end: 2 });
    expect(formatSource('abc', 9, 12, 'bold')).toEqual({ text: 'abc****', start: 5, end: 5 });
  });
});

test.each([
  [
    'a title is taken off',
    'Training ideas',
    'Training ideas Add paused squats Try a deload',
    'Add paused squats Try a deload',
  ],
  ['a heading that is the whole note leaves nothing', 'Groceries: eggs, oats', 'Groceries: eggs, oats', ''],
  [
    'a heading cut short continues where it stopped',
    'Groceries: eggs, spin…',
    'Groceries: eggs, spinach, milk',
    '…ach, milk',
  ],
  [
    'a preview that starts elsewhere is kept whole',
    'Journal · Sun 13 Dec',
    'Felt strong on squats.',
    'Felt strong on squats.',
  ],
  ['a title that only starts a longer word stays', 'Run', 'Running plans', 'Running plans'],
  ['words that end in an ellipsis are not read as cut short', 'Wait…', 'Wait…', ''],
  ['a cut just before a minus sign keeps it', 'Deficit…', 'Deficit -5 kg by March', '…-5 kg by March'],
])("a note's row does not repeat its heading: %s", async (_, heading, preview, shown) => {
  const { previewAfterHeading } = await import('../../mobile/data/notes');
  expect(previewAfterHeading(heading, preview)).toBe(shown);
});
