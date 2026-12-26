/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { sha256Hex } from './lib/crypto';
import { firstImage, parseQuery, plain, snippet, tasksOf, termsOf, wordsOf } from './notes/text';
import { TOOL_BY_NAME } from './tools/registry';

const modules = import.meta.glob('./**/*.ts');
const TUE = '2026-12-01';
const TOKENS = { all: 'lift_notes-all-token', read: 'lift_notes-read-token', plan: 'lift_notes-plan-token' };

afterEach(() => {
  vi.useRealTimers();
});

async function fixture() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TUE}T15:00:00Z`));
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    const other = await ctx.db.insert('users', {});
    await ctx.db.insert('profiles', { userId, unit: 'kg', weekStartsOn: 1, defaultRestSec: 120, onboardedAt: 1 });
    const areaId = await ctx.db.insert('areas', { userId, name: 'Health', colorId: '2', order: 0 });
    const token = async (name: string, secret: string, scopes: string[]) =>
      ctx.db.insert('apiTokens', {
        userId,
        name,
        tokenHash: await sha256Hex(secret),
        prefix: secret.slice(0, 10),
        scopes,
      });
    await token('Claude Desktop', TOKENS.all, ['all']);
    await token('Reader', TOKENS.read, ['notes:read']);
    await token('Planner bot', TOKENS.plan, ['plan:*']);
    return { userId, other, areaId };
  });
  const user = t.withIdentity({ subject: `${ids.userId}|session` });
  const stranger = t.withIdentity({ subject: `${ids.other}|session` });
  const mcp = async (name: string, args: Record<string, unknown> = {}, token = TOKENS.all) => {
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const body: { result?: { isError: boolean; content: { text: string }[] }; error?: { message: string } } =
      await res.json();
    if (body.error) throw new Error(`${name}: ${body.error.message}`);
    const text = body.result!.content[0].text;
    if (body.result!.isError) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
  };
  const raw = (id: Id<'notes'>) => t.run((ctx) => ctx.db.get(id));
  const terms = (id: Id<'notes'>) =>
    t.run((ctx) =>
      ctx.db
        .query('noteTerms')
        .withIndex('by_noteId', (q) => q.eq('noteId', id))
        .collect(),
    );
  const search = (query: string) => user.query(api.notes.search, { query });
  return { t, user, stranger, mcp, raw, terms, search, ...ids };
}

describe('words', () => {
  test('a word is letters or digits, folded to lower case without accents, and a prefix of three letters', () => {
    expect(wordsOf('Café **deadlift** PR: 180kg, x5 — a')).toEqual(['cafe', 'deadlift', 'pr', '180kg', 'x5']);
    expect(termsOf('Deadlift day')).toEqual(['w:deadlift', 'p:dea', 'w:day']);
    expect(parseQuery('squat dep')).toEqual([
      { word: 'squat', prefix: false },
      { word: 'dep', prefix: true },
    ]);
    expect(parseQuery('squat ')).toEqual([{ word: 'squat', prefix: false }]);
    expect(plain('# Title\n- [ ] one **two** [link](https://x.y)')).toBe('Title one two link');
    expect(snippet('a '.repeat(100) + 'the needle here', parseQuery('needle '))).toMatch(/needle here$/);
  });
});

describe('notes', () => {
  test('a note is sealed at rest, and search finds it by any word in it', async () => {
    const { user, raw, search, areaId } = await fixture();
    const { id } = await user.mutation(api.notes.create, {
      title: 'Shoulder rehab',
      body: '# Plan\nBand **pull-aparts** before every push day. Ask the physio about the clicking.',
      areaId,
      date: TUE,
    });
    const stored = await raw(id);
    expect(stored?.title.startsWith('enc1:')).toBe(true);
    expect(stored?.body.startsWith('enc1:')).toBe(true);
    expect(JSON.stringify(stored)).not.toMatch(/physio|rehab|Shoulder/);
    for (const word of ['shoulder', 'Physio', 'PULL', 'aparts', 'clicking', 'band'])
      expect(
        (await search(word)).map((n) => n._id),
        word,
      ).toEqual([id]);
    expect((await search('physio clicking ')).map((n) => n._id)).toEqual([id]);
    expect(await search('physio dentist ')).toEqual([]);
    expect((await search('phys')).map((n) => n._id)).toEqual([id]);
    expect(await search('phys ')).toEqual([]);
    const [hit] = await search('physio');
    expect(hit).toMatchObject({ heading: 'Shoulder rehab', area: { name: 'Health' }, date: TUE, source: 'user' });
    expect(hit.snippet).toMatch(/physio/);
    const note = await user.query(api.notes.get, { id });
    expect(note.body).toContain('**pull-aparts**');
    expect(note.words).toBe(13);
  });

  test("a person never finds or reads someone else's notes", async () => {
    const { user, stranger } = await fixture();
    const { id } = await user.mutation(api.notes.create, { body: 'Private thoughts about salary' });
    expect(await stranger.query(api.notes.search, { query: 'salary' })).toEqual([]);
    expect(await stranger.query(api.notes.list, {})).toEqual([]);
    await expect(stranger.query(api.notes.get, { id })).rejects.toThrow(/not found/);
    await expect(stranger.mutation(api.notes.append, { id, text: 'x' })).rejects.toThrow(/not found/);
  });

  test('editing a note moves it in search; deleting it takes it out with every word it had', async () => {
    const { user, search, terms } = await fixture();
    const { id } = await user.mutation(api.notes.create, { title: 'Groceries', body: 'oats, eggs' });
    expect(await user.mutation(api.notes.update, { id, body: 'oats, rice' })).toMatchObject({ changed: true });
    expect(await user.mutation(api.notes.update, { id, body: 'oats, rice' })).toMatchObject({ changed: false });
    expect(await search('eggs ')).toEqual([]);
    expect((await search('rice ')).map((n) => n._id)).toEqual([id]);
    expect((await terms(id)).length).toBeGreaterThan(0);
    await user.mutation(api.notes.remove, { id });
    expect(await search('rice ')).toEqual([]);
    expect(await terms(id)).toEqual([]);
  });

  test('an edited note is indexed by exactly the words it has now, as a new note with that text would be', async () => {
    const { user, terms } = await fixture();
    const words = async (id: Id<'notes'>) => (await terms(id)).map((r) => r.term).sort();
    const { id } = await user.mutation(api.notes.create, { title: 'Plan', body: 'oats and eggs, oats again' });
    const { id: twin } = await user.mutation(api.notes.create, { title: 'Plan', body: 'oats and eggs' });
    const long = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ');
    const texts = ['oats and rice', long, '', 'Élan rice RICE 42', 'oats and eggs, oats again'];
    for (const body of texts) {
      await user.mutation(api.notes.update, { id, body });
      const fresh = await user.mutation(api.notes.create, { title: 'Plan', body });
      expect(await words(id)).toEqual(await words(fresh.id));
    }
    expect((await words(twin)).length).toBeGreaterThan(0);
    expect(new Set(await words(id)).size).toBe((await words(id)).length);
  });

  test('a note links to a day, an area and inbox items, and lists by each', async () => {
    const { user, areaId } = await fixture();
    const item = await user.mutation(api.inbox.capture, { text: 'Book physio' });
    const { id } = await user.mutation(api.notes.create, { body: 'Notes for the call', itemIds: [item.id], areaId });
    expect((await user.query(api.notes.get, { id })).items).toEqual([
      { _id: item.id, title: 'Book physio', status: 'inbox' },
    ]);
    expect((await user.query(api.notes.list, { areaId })).map((n) => n._id)).toEqual([id]);
    expect(await user.query(api.notes.list, { date: TUE })).toEqual([]);
    await user.mutation(api.notes.update, { id, date: TUE });
    expect((await user.query(api.notes.list, { date: TUE })).map((n) => n._id)).toEqual([id]);
    expect((await user.query(api.notes.forDay, { date: TUE })).notes.map((n) => n._id)).toEqual([id]);
  });
});

describe('the 60-second journal', () => {
  test('legacy closeout replaces answers and removes cleared text from search', async () => {
    const { user, raw, search } = await fixture();
    expect(await user.query(api.notes.forDay, {})).toEqual({ date: TUE, journal: null, notes: [], lastNight: null });
    expect(await user.mutation(api.notes.writeJournal, { date: TUE })).toEqual({ id: null });
    const { id } = await user.mutation(api.notes.writeJournal, { date: TUE, energy: 4, win: 'Hit a squat PR' });
    const day = await user.query(api.notes.forDay, { date: TUE });
    expect(day.journal).toMatchObject({
      _id: id,
      kind: 'journal',
      heading: 'Journal · Tue 1 Dec',
      energy: 4,
      win: 'Hit a squat PR',
      change: null,
      body: '',
    });
    expect((await raw(id!))?.win?.startsWith('enc1:')).toBe(true);
    expect((await search('squat')).map((n) => n._id)).toEqual([id]);
    await user.mutation(api.notes.writeJournal, {
      date: TUE,
      energy: 2,
      change: 'Phone out of the bedroom',
      note: 'Slept badly.',
    });
    expect((await user.query(api.notes.forDay, { date: TUE })).journal).toMatchObject({
      _id: id,
      energy: 2,
      win: null,
      change: 'Phone out of the bedroom',
      body: 'Slept badly.',
    });
    expect(await search('squat ')).toEqual([]);
    expect((await search('bedroom')).map((n) => n._id)).toEqual([id]);
    expect((await user.query(api.notes.list, { kind: 'journal' })).map((n) => n._id)).toEqual([id]);
    expect((await user.query(api.notes.forDay, { date: '2026-12-02' })).lastNight).toEqual({
      date: TUE,
      change: 'Phone out of the bedroom',
      energy: 2,
    });
    await user.mutation(api.notes.writeJournal, { date: TUE, win: 'Walk' });
    expect((await user.query(api.notes.forDay, { date: TUE })).journal).toMatchObject({
      energy: null,
      win: 'Walk',
      change: null,
      body: 'Slept badly.',
    });
    expect(await search('bedroom')).toEqual([]);
    await user.mutation(api.notes.writeJournal, { date: TUE });
    expect((await user.query(api.notes.forDay, { date: TUE })).journal).toMatchObject({
      _id: id,
      win: null,
      body: 'Slept badly.',
    });
  });

  test('a note alone or an explicit clear preserves omitted journal answers', async () => {
    const { user, search } = await fixture();
    const answers = { energy: 4, win: 'Squat', change: 'Rest' };
    await user.mutation(api.notes.writeJournal, { date: TUE, ...answers, note: 'Morning.' });
    const journal = async () => (await user.query(api.notes.forDay, { date: TUE })).journal;
    await user.mutation(api.notes.writeJournal, { date: TUE, note: 'Evening.' });
    expect(await journal()).toMatchObject({ ...answers, body: 'Morning.\n\nEvening.' });
    await user.mutation(api.notes.writeJournal, { date: TUE, win: '' });
    expect(await journal()).toMatchObject({ ...answers, win: null });
    expect(await search('squat ')).toEqual([]);
    await user.mutation(api.notes.writeJournal, { date: TUE, energy: null });
    expect(await journal()).toMatchObject({ energy: null, win: null, change: 'Rest' });
  });

  test('a planner token cannot use close_day to rewrite personal journal answers', async () => {
    const { user, mcp } = await fixture();
    await user.mutation(api.notes.writeJournal, { date: TUE, win: 'Walk' });
    await expect(
      mcp('close_day', { date: TUE, skipped: [], journal: { win: 'Overwrite' } }, TOKENS.plan),
    ).rejects.toThrow(/journal/);
    expect((await user.query(api.notes.forDay, { date: TUE })).journal?.win).toBe('Walk');
  });

  test('an inbox item becomes a note linked to it, and the item is done', async () => {
    const { user } = await fixture();
    const item = await user.mutation(api.inbox.capture, { text: 'Gift ideas for Mum\nScarf, a book' });
    const { id } = await user.mutation(api.notes.fromInboxItem, { itemId: item.id });
    expect(await user.query(api.notes.get, { id })).toMatchObject({
      title: 'Gift ideas for Mum',
      body: 'Scarf, a book',
      items: [{ _id: item.id, status: 'done' }],
    });
    expect(await user.query(api.inbox.list, {})).toEqual([]);
  });
});

describe('agents', () => {
  test("an agent appends to today's journal; it is a sentence in What your AI did, and Undo takes it out", async () => {
    const { user, mcp, search } = await fixture();
    const { id } = await user.mutation(api.notes.writeJournal, { date: TUE, energy: 3, note: 'Long day.' });
    const r = await mcp('append_to_journal', { text: 'Recovery was 34% — an easy evening helps.' });
    expect(r).toEqual({ id, date: TUE, started: false });
    expect((await user.query(api.notes.forDay, {})).journal?.body).toBe(
      'Long day.\n\nRecovery was 34% — an easy evening helps.',
    );
    expect((await search('recovery')).map((n) => n._id)).toEqual([id]);
    const [row] = (await user.query(api.activity.feed, {})).items;
    expect(row).toMatchObject({
      sentence: 'Claude added to your journal for Tue 1 Dec',
      undo: 'ready',
      module: 'notes',
    });
    expect(row.sentence).not.toMatch(/Recovery/);
    expect((await user.query(api.activity.marks, {})).map((m) => m.id)).toContain(id);
    await user.mutation(api.activity.undo, { id: row._id });
    expect((await user.query(api.notes.forDay, {})).journal).toMatchObject({ body: 'Long day.', energy: 3 });
    expect(await search('recovery')).toEqual([]);
  });

  test("an agent's journal for a day with none yet is started, and Undo removes it whole", async () => {
    const { user, mcp, search, terms } = await fixture();
    const r = await mcp('append_to_journal', { text: 'Note to self: stretch.' });
    expect(r).toMatchObject({ date: TUE, started: true });
    expect((await user.query(api.notes.forDay, {})).journal).toMatchObject({ source: 'agent', energy: null });
    const [row] = (await user.query(api.activity.feed, {})).items;
    expect(row.sentence).toBe('Claude started your journal for Tue 1 Dec');
    await user.mutation(api.activity.undo, { id: row._id });
    expect((await user.query(api.notes.forDay, {})).journal).toBeNull();
    expect(await search('stretch')).toEqual([]);
    expect(await terms(r.id)).toEqual([]);
  });

  test('agents create notes and add to them, can never rewrite or delete, and every read is logged', async () => {
    const { user, mcp } = await fixture();
    const { id } = await mcp('create_note', { title: 'Meal ideas', body: 'Overnight oats' });
    await mcp('append_to_note', { id, text: '- Chicken rice bowl' });
    expect((await user.query(api.notes.get, { id })).body).toBe('Overnight oats\n\n- Chicken rice bowl');
    const sentences = (await user.query(api.activity.feed, {})).items.map((i) => i.sentence);
    expect(sentences).toEqual(['Claude added to one of your notes', 'Claude started a new note']);
    const found = await mcp('search_notes', { query: 'chicken' });
    expect(found.map((n: { _id: string }) => n._id)).toEqual([id]);
    expect((await mcp('get_note', { id })).title).toBe('Meal ideas');
    const reads = (await user.query(api.activity.feed, {})).items.slice(0, 2);
    expect(reads.map((i) => [i.kind, i.sentence])).toEqual([
      ['read', 'Claude read a note'],
      ['read', 'Claude searched your notes (1 found)'],
    ]);
    for (const name of ['update_note', 'delete_note', 'write_journal']) expect(TOOL_BY_NAME.has(name)).toBe(false);
    await expect(mcp('delete_note', { id })).rejects.toThrow();
  });

  test('scopes: notes:read searches but cannot write; a plan token sees no notes', async () => {
    const { user, mcp } = await fixture();
    await user.mutation(api.notes.create, { body: 'Budget for the trip' });
    expect(await mcp('search_notes', { query: 'trip' }, TOKENS.read)).toHaveLength(1);
    await expect(mcp('append_to_journal', { text: 'x' }, TOKENS.read)).rejects.toThrow(/notes:write/);
    await expect(mcp('search_notes', { query: 'trip' }, TOKENS.plan)).rejects.toThrow(/notes:read/);
  });
});

test('a snippet starts at a whole word', () => {
  const text = `${'alpha beta gamma delta '.repeat(5)}Band pull-aparts before every push day, ask the physio`;
  const s = snippet(text, parseQuery('physio '));
  expect(s.startsWith('…')).toBe(true);
  expect(text).toContain(` ${s.slice(1, 15)}`);
  expect(s).toContain('physio');
});

describe('the notes space', () => {
  const DOC = [
    '# Trip plan',
    '',
    'Pack **light** and *early*.',
    '',
    '- [x] Passport',
    '- [ ] Charger',
    '- [ ] Shoes',
    '',
    '![map](https://example.com/map.png)',
    '',
    '```',
    '- [ ] not a task',
    '```',
    '',
    '> Leave by 6',
  ].join('\n');

  test('checklist progress and the first image are read from the markdown, outside code', () => {
    expect(tasksOf(DOC)).toEqual({ done: 1, total: 3 });
    expect(firstImage(DOC)).toBe('https://example.com/map.png');
    expect(firstImage('![x](javascript:alert(1)) ![y](http://plain.example/a.png)')).toBe('');
    expect(tasksOf('1. [X] one\n2. [ ] two\n- [link](x)')).toEqual({ done: 1, total: 2 });
  });

  test('the list reads a sealed preview kept at save time: snippet, checklist progress, first image', async () => {
    const { user, raw } = await fixture();
    const { id } = await user.mutation(api.notes.create, { title: 'Trip', body: DOC });
    const stored = await raw(id);
    expect(stored?.snippet?.startsWith('enc1:')).toBe(true);
    expect(stored?.image?.startsWith('enc1:')).toBe(true);
    expect(JSON.stringify(stored)).not.toMatch(/Passport|example\.com|Trip/);
    expect(stored).toMatchObject({ tasksDone: 1, tasksTotal: 3 });
    const [row] = await user.query(api.notes.list, {});
    expect(row).toMatchObject({
      _id: id,
      heading: 'Trip',
      tasksDone: 1,
      tasksTotal: 3,
      image: 'https://example.com/map.png',
      pinned: false,
      deletedAt: null,
    });
    expect(row.preview).toMatch(/^Trip plan Pack light and early\. Passport Charger/);
    const after = await user.mutation(api.notes.update, { id, body: DOC.replace('[ ] Charger', '[x] Charger') });
    expect(after.changed).toBe(true);
    expect(after.updatedAt).toBe((await raw(id))?.updatedAt);
    expect((await user.query(api.notes.list, {}))[0]).toMatchObject({ tasksDone: 2, tasksTotal: 3 });
    await user.mutation(api.notes.update, { id, body: 'No picture now' });
    expect((await raw(id))?.image).toBeUndefined();
    expect((await user.query(api.notes.get, { id })).image).toBeNull();
  });

  test('markdown goes in and comes out unchanged, through the app and through an agent', async () => {
    const { user, mcp } = await fixture();
    const { id } = await mcp('create_note', { title: 'Trip', body: DOC });
    expect((await user.query(api.notes.get, { id })).body).toBe(DOC);
    expect((await mcp('get_note', { id })).body).toBe(DOC);
    await mcp('append_to_note', { id, text: '## Later\n\n1. Book the cab' });
    const read = await mcp('get_note', { id });
    expect(read.body).toBe(`${DOC}\n\n## Later\n\n1. Book the cab`);
    expect(read).toMatchObject({ tasksDone: 1, tasksTotal: 3, kind: 'note', title: 'Trip' });
    const listed = await mcp('list_notes', {});
    expect(listed[0]).toMatchObject({ _id: id, heading: 'Trip', tasksTotal: 3 });
    expect(Object.keys(listed[0])).toEqual(
      expect.arrayContaining([
        '_id',
        'kind',
        'heading',
        'title',
        'preview',
        'date',
        'area',
        'energy',
        'words',
        'source',
      ]),
    );
    expect((await mcp('get_notes_for_day', { date: TUE })).notes).toEqual([]);
    const hit = (await mcp('search_notes', { query: 'passport' }))[0];
    expect(hit).toMatchObject({ _id: id });
    expect(hit.snippet).toMatch(/Passport/);
  });

  test('pinned notes lead the list, whatever was edited last', async () => {
    const { user } = await fixture();
    const a = await user.mutation(api.notes.create, { title: 'Old but pinned' });
    vi.setSystemTime(new Date(`${TUE}T16:00:00Z`));
    const b = await user.mutation(api.notes.create, { title: 'Newer' });
    await user.mutation(api.notes.pin, { id: a.id, pinned: true });
    const rows = await user.query(api.notes.list, {});
    expect(rows.map((n) => [n._id, n.pinned])).toEqual([
      [a.id, true],
      [b.id, false],
    ]);
    await user.mutation(api.notes.pin, { id: a.id, pinned: false });
    expect((await user.query(api.notes.list, {})).map((n) => n._id)).toEqual([b.id, a.id]);
  });

  test('deleting moves a note to Recently deleted: out of lists, search and agents, and back whole on restore', async () => {
    const { user, mcp, search, terms, raw } = await fixture();
    const { id } = await user.mutation(api.notes.create, { title: 'Lease', body: 'Renewal is in March', date: TUE });
    await user.mutation(api.notes.pin, { id, pinned: true });
    await user.mutation(api.notes.remove, { id });
    expect(await user.query(api.notes.list, {})).toEqual([]);
    expect(await user.query(api.notes.list, { date: TUE })).toEqual([]);
    expect((await user.query(api.notes.forDay, { date: TUE })).notes).toEqual([]);
    expect(await search('renewal')).toEqual([]);
    expect(await terms(id)).toEqual([]);
    expect(await mcp('list_notes', { deleted: true })).toEqual([]);
    await expect(mcp('get_note', { id })).rejects.toThrow(/not found/);
    await expect(mcp('append_to_note', { id, text: 'x' })).rejects.toThrow(/not found/);
    await expect(user.mutation(api.notes.update, { id, body: 'x' })).rejects.toThrow(/Recently deleted/);
    const [gone] = await user.query(api.notes.list, { deleted: true });
    expect(gone).toMatchObject({ _id: id, heading: 'Lease', pinned: false });
    expect(gone.deletedAt).toBeGreaterThan(0);
    expect((await user.query(api.notes.get, { id })).body).toBe('Renewal is in March');
    await user.mutation(api.notes.restore, { id });
    expect((await user.query(api.notes.list, {})).map((n) => n._id)).toEqual([id]);
    expect((await search('renewal')).map((n) => n._id)).toEqual([id]);
    await user.mutation(api.notes.remove, { id });
    await user.mutation(api.notes.remove, { id, forever: true });
    expect(await raw(id)).toBeNull();
    expect(await user.query(api.notes.list, { deleted: true })).toEqual([]);
  });

  test('Recently deleted empties itself after 30 days, and a deleted journal leaves its day free', async () => {
    const { t, user, raw } = await fixture();
    const kept = await user.mutation(api.notes.create, { title: 'Keep' });
    const gone = await user.mutation(api.notes.create, { title: 'Gone' });
    const j = await user.mutation(api.notes.writeJournal, { date: TUE, energy: 2, win: 'Old' });
    await user.mutation(api.notes.remove, { id: gone.id });
    await user.mutation(api.notes.remove, { id: j.id! });
    expect((await user.query(api.notes.forDay, { date: TUE })).journal).toBeNull();
    const again = await user.mutation(api.notes.writeJournal, { date: TUE, energy: 5 });
    expect(again.id).not.toBe(j.id);
    await expect(user.mutation(api.notes.restore, { id: j.id! })).rejects.toThrow(/newer journal/);
    vi.setSystemTime(new Date('2026-12-30T15:00:00Z'));
    expect(await t.mutation(internal.notesStore.purgeDeleted, {})).toBe(0);
    vi.setSystemTime(new Date('2027-01-02T15:00:00Z'));
    expect(await t.mutation(internal.notesStore.purgeDeleted, {})).toBe(2);
    expect(await raw(gone.id)).toBeNull();
    expect(await raw(kept.id)).not.toBeNull();
  });

  test('migration: a note saved before previews renders as it was, and the backfill is idempotent', async () => {
    const { t, user, raw } = await fixture();
    const { id } = await user.mutation(api.notes.create, {
      title: 'Before',
      body: 'plain old text\n- [x] done\n- [ ] todo',
    });
    const before = await raw(id);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { snippet: undefined, image: undefined, tasksDone: undefined, tasksTotal: undefined });
    });
    const [old] = await user.query(api.notes.list, {});
    expect(old).toMatchObject({ heading: 'Before', preview: 'plain old text done todo', tasksDone: 0, tasksTotal: 0 });
    expect((await user.query(api.notes.get, { id })).body).toBe('plain old text\n- [x] done\n- [ ] todo');
    expect(await t.mutation(internal.notesStore.backfillPreviews, {})).toEqual({ filled: 1, done: true });
    const after = await raw(id);
    expect(after?.snippet?.startsWith('enc1:')).toBe(true);
    expect(after).toMatchObject({ tasksDone: 1, tasksTotal: 2, updatedAt: before?.updatedAt, body: before?.body });
    expect(await t.mutation(internal.notesStore.backfillPreviews, {})).toEqual({ filled: 0, done: true });
    expect((await user.query(api.notes.list, {}))[0]).toMatchObject({
      preview: 'plain old text done todo',
      tasksDone: 1,
    });
  });
  test('Delete forever from a stale Recently deleted list leaves a note that was restored elsewhere; an empty note still goes', async () => {
    const { user } = await fixture();
    const { id } = await user.mutation(api.notes.create, { title: 'Keep me', body: 'Restored on the laptop.' });
    await user.mutation(api.notes.remove, { id });
    await user.mutation(api.notes.restore, { id });
    await expect(user.mutation(api.notes.remove, { id, forever: true })).rejects.toThrow(/was restored/);
    expect((await user.query(api.notes.get, { id }))?.body).toBe('Restored on the laptop.');
    expect((await user.query(api.notes.search, { query: 'laptop' })).map((n) => n._id)).toEqual([id]);
    await user.mutation(api.notes.update, { id, title: '', body: '' });
    await user.mutation(api.notes.remove, { id, forever: true });
    expect(await user.query(api.notes.list, {})).toEqual([]);
  });

  test('after 25 journals written and deleted on one date, the next write and the day both find the live one', async () => {
    const { user } = await fixture();
    for (let i = 0; i < 25; i++) {
      const made = await user.mutation(api.notes.writeJournal, { date: TUE, energy: 3, win: `Round ${i}` });
      await user.mutation(api.notes.remove, { id: made.id! });
    }
    const kept = await user.mutation(api.notes.writeJournal, { date: TUE, energy: 4, win: 'The one' });
    const again = await user.mutation(api.notes.writeJournal, { date: TUE, energy: 5, win: 'The one' });
    expect(again.id).toBe(kept.id);
    const day = await user.query(api.notes.forDay, { date: TUE });
    expect(day.journal).toMatchObject({ _id: kept.id, energy: 5, win: 'The one' });
    expect((await user.query(api.notes.list, { kind: 'journal' })).length).toBe(1);
  });
});
