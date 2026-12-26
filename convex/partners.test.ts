import type { FunctionReturnType } from 'convex/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import { PARTNER_CATEGORIES } from '../shared/partners';
import { sha256Hex } from './lib/crypto';
import { ALL, cardOf, NAMED, NOON_IST, SECRET, sharedKeys, WED, world } from './partners.fixture';
import { sharedDays } from './partners/gate';
import type { Category } from './partners/model';
import { TOOL_BY_NAME } from './tools/registry';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON_IST);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('who can see anything at all', () => {
  test('someone who is not a partner gets nothing: no card, no name, no data, through any door', async () => {
    const { t, ann, bob, cat, as, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);

    const mine = await board(cat);
    expect(mine.people.map((p) => p.id)).toEqual([cat]);
    expect(JSON.stringify(mine)).not.toMatch(/ann|Ann|bob|Bob/);
    expect((await as(cat).query(api.partners.overview, {})).partners).toEqual([]);

    const window = { at: NOON_IST, weekStart: '2026-12-07' };
    expect(await t.run((ctx) => sharedDays(ctx, { ownerId: ann, viewerId: cat }, window))).toBeNull();
    expect(await t.run((ctx) => sharedDays(ctx, { ownerId: ann, viewerId: ann }, window))).toBeNull();
    await expect(as(cat).mutation(api.partners.share, { partnerId: ann, share: ['habits'] })).rejects.toThrow(
      /not your partner/,
    );
    await expect(as(cat).mutation(api.partners.remove, { partnerId: ann })).rejects.toThrow(/not your partner/);
    await expect(t.query(api.partners.scoreboard, { at: NOON_IST })).rejects.toThrow(/Not signed in/);
    await expect(t.query(api.partners.overview, {})).rejects.toThrow(/Not signed in/);
  });

  test('half a link is no link: a single direction, however it came to exist, shows nothing', async () => {
    const { t, ann, cat, board } = await world();
    await t.run((ctx) => ctx.db.insert('partnerLinks', { userId: ann, partnerId: cat, shares: ALL, since: 1 }));
    expect((await board(cat)).people.map((p) => p.id)).toEqual([cat]);
    expect((await board(ann)).people.map((p) => p.id)).toEqual([ann]);
  });
});

describe('a partner sees exactly the categories switched on for them', () => {
  test('linking shares nothing until a switch is turned on', async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, [], bob, []);
    const b = await board(bob);
    const card = cardOf(b, ann);
    expect(card?.categories).toEqual(PARTNER_CATEGORIES.map((key) => ({ key, shared: false })));
    expect(card).toMatchObject({ ranked: false, rank: null, score: null, streak: null });
    expect(b.hint).toMatch(/Nothing is shared both ways/);
  });

  test('a hidden category is { shared: false }, with no score, value or zero beside it', async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, ['habits', 'sleep'], bob, ALL);
    const card = cardOf(await board(bob), ann);
    expect(sharedKeys(card)).toEqual(['sleep', 'habits']);
    for (const c of card?.categories ?? []) if (!c.shared) expect(Object.keys(c).sort()).toEqual(['key', 'shared']);
    expect(card?.categories.find((c) => c.key === 'sleep')).toMatchObject({
      score: 88,
      value: '88%',
      detail: '7h 12m asleep',
    });
    expect(card?.categories.find((c) => c.key === 'habits')).toMatchObject({ score: 50, value: '1/2' });
    expect(card?.streak).toBe(0);
  });

  test('each direction is its own choice, and each partner has their own switches', async () => {
    const { ann, bob, cat, befriend, board } = await world();
    await befriend(ann, ['plan'], bob, ['workouts', 'tasks']);
    await befriend(ann, ['recovery'], cat, []);
    expect(sharedKeys(cardOf(await board(bob), ann))).toEqual(['plan']);
    expect(sharedKeys(cardOf(await board(ann), bob))).toEqual(['workouts', 'tasks']);
    expect(sharedKeys(cardOf(await board(cat), ann))).toEqual(['recovery']);
    expect(sharedKeys(cardOf(await board(ann), cat))).toEqual([]);
    expect(cardOf(await board(bob), cat)).toBeUndefined();
  });

  test('switching a category off hides it at once, and on shows it again', async () => {
    const { ann, bob, as, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    expect(sharedKeys(cardOf(await board(bob), ann))).toEqual(ALL);
    await as(ann).mutation(api.partners.share, { partnerId: bob, share: ['plan'] });
    expect(sharedKeys(cardOf(await board(bob), ann))).toEqual(['plan']);
    await as(ann).mutation(api.partners.share, { partnerId: bob, share: [] });
    const card = cardOf(await board(bob), ann);
    expect(sharedKeys(card)).toEqual([]);
    expect(card?.score).toBeNull();
  });
});

describe('what can never be shared', () => {
  test('the categories are a closed set of eight: money, notes, journal, health records and photos are not among them', async () => {
    const { ann, bob, as, befriend } = await world();
    await befriend(ann, [], bob, []);
    expect([...PARTNER_CATEGORIES].sort()).toEqual([
      'habits',
      'nutrition',
      'plan',
      'recovery',
      'sleep',
      'strain',
      'tasks',
      'workouts',
    ]);
    for (const banned of ['money', 'notes', 'journal', 'medical', 'healthRecords', 'photos', 'meals', 'all', '*']) {
      const share = [banned] as unknown[] as Category[];
      await expect(as(ann).mutation(api.partners.share, { partnerId: bob, share })).rejects.toThrow();
      await expect(as(ann).mutation(api.partners.invite, { email: 'new@example.com', share })).rejects.toThrow();
    }
    expect((await as(ann).query(api.partners.overview, {})).partners[0].youShare).toEqual([]);
  });

  test('with every switch on, no payload holds money, notes, journal, health records, photos, a meal, or a note of any kind', async () => {
    const { t, ann, bob, as, befriend, board, privateIds } = await world();
    await befriend(ann, ALL, bob, ALL);
    const { url } = await as(bob).action(api.partners.createDisplay, { name: 'TV' });
    const token = url.split('/display/')[1];
    const payloads = {
      scoreboard: await board(bob),
      overview: await as(bob).query(api.partners.overview, {}),
      display: await t.query(api.partnersDisplay.view, { token, at: NOON_IST }),
      gate: await t.run((ctx) =>
        sharedDays(ctx, { ownerId: ann, viewerId: bob }, { at: NOON_IST, weekStart: '2026-12-07' }),
      ),
    };
    for (const [name, payload] of Object.entries(payloads)) {
      const json = JSON.stringify(payload);
      expect([name, json.includes(`ann-${SECRET}`)]).toEqual([name, false]);
      expect([name, json.includes('enc1:')]).toEqual([name, false]);
      expect([name, json.includes(privateIds.accountId), json.includes(privateIds.storageId)]).toEqual([
        name,
        false,
        false,
      ]);
      for (const biometric of ['55.55', '48.25', '97.75', '61.25', '5400000', '9000'])
        expect([name, biometric, json.includes(biometric)]).toEqual([name, biometric, false]);
      expect(json).not.toMatch(/ann@example\.com/);
    }
    const card = cardOf(payloads.scoreboard, ann);
    expect(card?.categories.find((c) => c.key === 'workouts')).toMatchObject({
      value: 'Done',
      detail: 'ann push day · 60 min · 14 sets · 1 PR',
    });
  });

  test('a shared category carries the real values of today, and exactly those', async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    const card = cardOf(await board(bob), ann);
    const of = (key: Category) => {
      const c = card?.categories.find((x) => x.key === key);
      return c?.shared ? c : undefined;
    };
    const texts = (key: Category) => Object.fromEntries((of(key)?.lines ?? []).map((l) => [l.id, l.text]));
    expect(texts('recovery')).toEqual({
      'recovery.percent': '71%',
      'recovery.hrv': '56 ms',
      'recovery.rhr': '48 bpm',
    });
    expect(texts('sleep')).toEqual({ 'sleep.hours': '7h 12m', 'sleep.performance': '88%' });
    expect(texts('strain')).toEqual({ 'strain.day': '12.3' });
    expect(texts('plan')).toEqual({ 'plan.blocks': '2/4', 'plan.focus': '2h' });
    expect(of('plan')?.items).toEqual([
      { text: `ann-${NAMED}-block-a`, at: '06:00–07:00', state: 'done' },
      { text: `ann-${NAMED}-block-b`, at: '09:00–10:00', state: 'done' },
      { text: `ann-${NAMED}-block-c`, at: '11:00–12:00', state: 'missed' },
      { text: `ann-${NAMED}-block-d`, at: '20:00–21:00', state: 'next' },
    ]);
    expect(of('plan')?.now).toBe(`Next: ann-${NAMED}-block-d at 20:00`);
    expect(texts('tasks')).toEqual({ 'tasks.done': '2', 'tasks.open': '2' });
    expect(of('tasks')?.items).toEqual([
      { text: `ann-${NAMED}-task`, at: '', state: 'done' },
      { text: `ann-${NAMED}-todo`, at: '', state: 'done' },
      { text: `ann-${NAMED}-todo-2`, at: '', state: 'open' },
    ]);
    expect(texts('workouts')).toEqual({
      'workouts.session': 'ann push day',
      'workouts.time': '60 min',
      'workouts.volume': '14 · 5,000 kg',
      'workouts.prs': '1',
    });
    expect(texts('habits')).toEqual({ 'habits.done': '1/2', 'habits.streak': '0 days' });
    expect(of('habits')?.items).toEqual([
      { text: `ann-${NAMED}-habit-read`, at: '', state: 'done' },
      { text: `ann-${NAMED}-habit-walk`, at: '', state: 'open' },
    ]);
    expect(texts('nutrition')).toEqual({ 'nutrition.protein': '45 g', 'nutrition.calories': '600 kcal' });
    expect(cardOf(await board(bob), bob)?.categories.find((c) => c.key === 'recovery')).toMatchObject({
      lines: [
        { id: 'recovery.percent', text: '–', rank: null },
        { id: 'recovery.hrv', text: '–', rank: null },
        { id: 'recovery.rhr', text: '–', rank: null },
      ],
    });
  });

  test('a name, a time or a reading travels only inside its own category, through every door', async () => {
    const { t, ann, bob, as, befriend, board } = await world();
    await befriend(ann, [], bob, ALL);
    const { url } = await as(bob).action(api.partners.createDisplay, { name: 'TV' });
    const token = url.split('/display/')[1];
    const doors = async () => ({
      scoreboard: JSON.stringify(cardOf(await board(bob), ann)),
      display: JSON.stringify(
        cardOf((await t.query(api.partnersDisplay.view, { token, at: NOON_IST }))?.board ?? { people: [] }, ann) ??
          null,
      ),
      gate: JSON.stringify(
        await t.run((ctx) =>
          sharedDays(ctx, { ownerId: ann, viewerId: bob }, { at: NOON_IST, weekStart: '2026-12-07' }),
        ),
      ),
    });
    const marks: Record<Category, string[]> = {
      plan: [`ann-${NAMED}-block-a`, '06:00–07:00', 'plan.focus'],
      tasks: [`ann-${NAMED}-task`, `ann-${NAMED}-todo`],
      habits: [`ann-${NAMED}-habit-read`, 'habits.streak'],
      workouts: ['ann push day', '5,000 kg'],
      recovery: ['56 ms', '48 bpm', '71%'],
      sleep: ['7h 12m', '88%'],
      strain: ['12.3'],
      nutrition: ['45 g', '600 kcal'],
    };
    for (const [name, json] of Object.entries(await doors()))
      for (const mark of Object.values(marks).flat())
        expect([name, mark, json.includes(mark)]).toEqual([name, mark, false]);
    for (const only of ALL) {
      await as(ann).mutation(api.partners.share, { partnerId: bob, share: [only] });
      for (const [name, json] of Object.entries(await doors()))
        for (const [key, list] of Object.entries(marks))
          for (const mark of list)
            expect([only, name, mark, json.includes(mark)]).toEqual([only, name, mark, key === only]);
    }
  });

  test("a big screen shows the owner's own names and readings only where shared with everyone on it", async () => {
    const { t, ann, bob, cat, as, befriend } = await world();
    await befriend(ann, ALL, bob, ALL);
    await befriend(ann, ['habits'], cat, ALL);
    const { url } = await as(ann).action(api.partners.createDisplay, { name: 'TV' });
    const view = await t.query(api.partnersDisplay.view, { token: url.split('/display/')[1], at: NOON_IST });
    const own = JSON.stringify(cardOf(view?.board ?? { people: [] }, ann));
    expect(own).toContain(`ann-${NAMED}-habit-read`);
    for (const hidden of [`ann-${NAMED}-block-a`, `ann-${NAMED}-task`, '56 ms', '45 g', 'ann push day'])
      expect([hidden, own.includes(hidden)]).toEqual([hidden, false]);
    expect(JSON.stringify(view)).not.toContain(`-${SECRET}-`);
  });
});

describe('ending it', () => {
  test('a removed partner loses access at once, in both directions, whoever removed whom', async () => {
    const { t, ann, bob, as, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    expect(cardOf(await board(bob), ann)).toBeDefined();
    await as(ann).mutation(api.partners.remove, { partnerId: bob });
    expect(cardOf(await board(bob), ann)).toBeUndefined();
    expect(cardOf(await board(ann), bob)).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.query('partnerLinks').collect())).toEqual([]);
    await expect(as(bob).mutation(api.partners.share, { partnerId: ann, share: ALL })).rejects.toThrow(
      /not your partner/,
    );

    await befriend(ann, ALL, bob, ALL);
    await as(bob).mutation(api.partners.remove, { partnerId: ann });
    expect(cardOf(await board(ann), bob)).toBeUndefined();
    expect(cardOf(await board(bob), ann)).toBeUndefined();
  });

  test('deleting an account removes the partnership from the other side too, and invites addressed to it', async () => {
    const { t, ann, bob, cat, as, befriend, board } = await world();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    await befriend(ann, ALL, bob, ALL);
    await as(bob).action(api.partners.createDisplay, { name: 'TV', partnerIds: [ann] });
    await as(cat).mutation(api.partners.invite, { email: 'ann@example.com' });
    await as(ann).action(api.account.deleteAccount, { confirm: 'DELETE' });
    vi.unstubAllGlobals();
    const left = await t.run(async (ctx) => ({
      links: await ctx.db.query('partnerLinks').collect(),
      invites: await ctx.db.query('partnerInvites').collect(),
      displays: await ctx.db.query('partnerDisplays').collect(),
    }));
    expect(left.links).toEqual([]);
    expect(left.invites).toEqual([]);
    expect(left.displays.map((d) => d.partnerIds)).toEqual([[]]);
    expect((await board(bob)).people.map((p) => p.id)).toEqual([bob]);
  });
});

describe('the big screen', () => {
  test('only a hash of the token is stored, and the link is the only way in', async () => {
    const { t, ann, bob, as, befriend } = await world();
    await befriend(ann, ALL, bob, ALL);
    const { url, displayId } = await as(ann).action(api.partners.createDisplay, { name: '  Living room TV ' });
    const token = url.split('/display/')[1];
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const row = await t.run((ctx) => ctx.db.get(displayId));
    expect(row).toMatchObject({ name: 'Living room TV', tokenHash: await sha256Hex(token) });
    expect(JSON.stringify(row)).not.toContain(token);
    expect(JSON.stringify(await as(ann).query(api.partners.overview, {}))).not.toContain(token);
    const wrong = `${token.slice(0, -1)}${token.endsWith('x') ? 'y' : 'x'}`;
    expect(await t.query(api.partnersDisplay.view, { token: wrong, at: NOON_IST })).toBeNull();
    expect(await t.query(api.partnersDisplay.view, { token: 'short', at: NOON_IST })).toBeNull();
    expect((await t.query(api.partnersDisplay.view, { token, at: NOON_IST }))?.name).toBe('Living room TV');
  });

  test("it shows each partner's column as they share it, and the owner's only where shared with everyone on it", async () => {
    const { t, ann, bob, cat, as, befriend } = await world();
    await befriend(ann, ['plan', 'habits', 'workouts'], bob, ['habits', 'tasks']);
    await befriend(ann, ['habits', 'sleep'], cat, ['habits', 'recovery']);
    const { url } = await as(ann).action(api.partners.createDisplay, {});
    const token = url.split('/display/')[1];
    const view = await t.query(api.partnersDisplay.view, { token, at: NOON_IST });
    expect(view?.owner).toBe('Ann');
    expect(sharedKeys(cardOf(view!.board, ann))).toEqual(['habits']);
    expect(sharedKeys(cardOf(view!.board, bob))).toEqual(['habits', 'tasks']);
    expect(sharedKeys(cardOf(view!.board, cat))).toEqual(['recovery', 'habits']);
    expect(view!.board.counted).toEqual(['habits']);
    expect(JSON.stringify(view)).not.toContain(SECRET);

    const solo = await as(ann).action(api.partners.createDisplay, { name: 'Desk', partnerIds: [bob] });
    const desk = await t.query(api.partnersDisplay.view, { token: solo.url.split('/display/')[1], at: NOON_IST });
    expect(desk!.board.people.map((p) => p.id).sort()).toEqual([ann, bob].sort());
    expect(sharedKeys(cardOf(desk!.board, ann))).toEqual(['plan', 'workouts', 'habits']);
  });

  test('a partner who shares nothing both ways is not put on a big screen at all', async () => {
    const { t, ann, bob, cat, as, befriend } = await world();
    await befriend(ann, ALL, bob, ALL);
    await befriend(ann, [], cat, ALL);
    const { url } = await as(ann).action(api.partners.createDisplay, {});
    const view = await t.query(api.partnersDisplay.view, { token: url.split('/display/')[1], at: NOON_IST });
    expect(view!.board.people.map((p) => p.id).sort()).toEqual([ann, bob].sort());
  });

  test('it follows sharing live and dies when turned off or when the partner is removed', async () => {
    const { t, ann, bob, as, befriend } = await world();
    await befriend(ann, ALL, bob, ALL);
    const { url, displayId } = await as(ann).action(api.partners.createDisplay, {});
    const token = url.split('/display/')[1];
    const see = () => t.query(api.partnersDisplay.view, { token, at: NOON_IST });
    expect(sharedKeys(cardOf((await see())!.board, bob))).toEqual(ALL);
    await as(bob).mutation(api.partners.share, { partnerId: ann, share: ['habits'] });
    expect(sharedKeys(cardOf((await see())!.board, bob))).toEqual(['habits']);
    await as(bob).mutation(api.partners.remove, { partnerId: ann });
    expect((await see())!.board.people.map((p) => p.id)).toEqual([ann]);
    expect(sharedKeys(cardOf((await see())!.board, ann))).toEqual([]);

    await expect(as(bob).mutation(api.partners.revokeDisplay, { displayId })).rejects.toThrow(/not found/);
    await as(ann).mutation(api.partners.revokeDisplay, { displayId });
    expect(await see()).toBeNull();
    await t.mutation(api.partnersDisplay.seen, { token });
  });

  test('a big screen can only be made for your own partners, five at most, and it checks in', async () => {
    const { t, ann, bob, cat, as, befriend } = await world();
    await befriend(ann, ALL, bob, ALL);
    await expect(as(ann).action(api.partners.createDisplay, { partnerIds: [cat] })).rejects.toThrow(
      /only show your partners/,
    );
    const first = await as(ann).action(api.partners.createDisplay, {});
    await t.mutation(api.partnersDisplay.seen, { token: first.url.split('/display/')[1] });
    const { seenAt } = (await as(ann).query(api.partners.overview, {})).displays[0];
    expect(Math.abs((seenAt ?? 0) - NOON_IST)).toBeLessThan(1000);
    for (let i = 0; i < 4; i++) await as(ann).action(api.partners.createDisplay, {});
    await expect(as(ann).action(api.partners.createDisplay, {})).rejects.toThrow(/5 big screens/);
  });
});

describe('inviting', () => {
  test('an address with no account answers exactly as one with an account, and yourself is refused', async () => {
    const { t, ann, bob, as } = await world();
    const known = await as(ann).mutation(api.partners.invite, { email: ' Bob@Example.com ' });
    const unknown = await as(ann).mutation(api.partners.invite, { email: 'nobody@example.com' });
    expect(known).toEqual(unknown);
    expect(known.message).toBe("If they have a Lift account, they'll see your invite.");
    expect((await as(bob).query(api.partners.overview, {})).incoming).toMatchObject([
      { fromName: 'Ann', fromEmail: 'ann@example.com' },
    ]);
    await expect(as(ann).mutation(api.partners.invite, { email: 'ANN@example.com' })).rejects.toThrow(/your own/);
    await expect(as(ann).mutation(api.partners.invite, { email: 'not-an-email' })).rejects.toThrow(/email address/);
    expect(await t.run((ctx) => ctx.db.query('partnerLinks').collect())).toEqual([]);
  });

  test('an address nobody has proved does not receive invites meant for it', async () => {
    const { t, ann, as } = await world();
    const squatter = await t.run((ctx) => ctx.db.insert('users', { email: 'dee@example.com' }));
    await as(ann).mutation(api.partners.invite, { email: 'dee@example.com' });
    expect((await as(squatter).query(api.partners.overview, {})).incoming).toEqual([]);
    await t.run((ctx) => ctx.db.patch(squatter, { emailVerificationTime: 5 }));
    expect((await as(squatter).query(api.partners.overview, {})).incoming).toHaveLength(1);
  });

  test('the same person is asked once: repeats, and a decline, look the same to the sender', async () => {
    const { t, ann, bob, as } = await world();
    await as(ann).mutation(api.partners.invite, { email: 'bob@example.com' });
    await as(ann).mutation(api.partners.invite, { email: 'bob@example.com' });
    expect(await t.run((ctx) => ctx.db.query('partnerInvites').collect())).toHaveLength(1);
    const [invite] = (await as(bob).query(api.partners.overview, {})).incoming;
    const before = (await as(ann).query(api.partners.overview, {})).outgoing;
    await as(bob).mutation(api.partners.answer, { inviteId: invite.inviteId, accept: false });
    expect((await as(bob).query(api.partners.overview, {})).incoming).toEqual([]);
    expect((await as(ann).query(api.partners.overview, {})).outgoing).toEqual(before);
    expect(await as(ann).mutation(api.partners.invite, { email: 'bob@example.com' })).toEqual({
      message: "If they have a Lift account, they'll see your invite.",
    });
    expect((await as(bob).query(api.partners.overview, {})).incoming).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('partnerLinks').collect())).toEqual([]);
  });

  test('only the person invited can answer; the sender can cancel; an invite ends after 14 days', async () => {
    const { ann, bob, cat, as } = await world();
    await as(ann).mutation(api.partners.invite, { email: 'bob@example.com' });
    const [invite] = (await as(bob).query(api.partners.overview, {})).incoming;
    await expect(as(cat).mutation(api.partners.answer, { inviteId: invite.inviteId, accept: true })).rejects.toThrow(
      /no longer open/,
    );
    await expect(as(bob).mutation(api.partners.cancelInvite, { inviteId: invite.inviteId })).rejects.toThrow(
      /not found/,
    );
    vi.setSystemTime(NOON_IST + 15 * 24 * 3600_000);
    expect((await as(bob).query(api.partners.overview, {})).incoming).toEqual([]);
    await expect(as(bob).mutation(api.partners.answer, { inviteId: invite.inviteId, accept: true })).rejects.toThrow(
      /no longer open/,
    );
    vi.setSystemTime(NOON_IST);
    await as(ann).mutation(api.partners.cancelInvite, { inviteId: invite.inviteId });
    expect((await as(bob).query(api.partners.overview, {})).incoming).toEqual([]);
  });

  test('invites are rate-limited and capped', async () => {
    const { ann, as } = await world();
    for (let i = 0; i < 10; i++) await as(ann).mutation(api.partners.invite, { email: `p${i}@example.com` });
    await expect(as(ann).mutation(api.partners.invite, { email: 'p10@example.com' })).rejects.toThrow(/lot of invites/);
    vi.setSystemTime(NOON_IST + 2 * 3600_000);
    await expect(as(ann).mutation(api.partners.invite, { email: 'p11@example.com' })).rejects.toThrow(
      /10 invites waiting/,
    );
  });

  test('a link works once, for someone else, shares nothing by itself, and a new link replaces the old', async () => {
    const { t, ann, bob, cat, as, board } = await world();
    const old = await as(ann).action(api.partners.createLink, {});
    const made = await as(ann).action(api.partners.createLink, {});
    expect(made.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(made.url).toBe(`https://lift.ankithans.com/partners/join/${made.code}`);
    const rows = await t.run((ctx) => ctx.db.query('partnerInvites').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].codeHash).toBe(await sha256Hex(made.code));
    expect(JSON.stringify(rows)).not.toContain(made.code);

    expect(await as(bob).query(api.partners.preview, { code: old.code })).toBeNull();
    expect(await as(bob).query(api.partners.preview, { code: 'AAAA-BBBB-CCCC' })).toBeNull();
    expect(await as(ann).query(api.partners.preview, { code: made.code })).toMatchObject({ own: true });
    await expect(as(ann).mutation(api.partners.acceptCode, { code: made.code })).rejects.toThrow(/your own invite/);
    expect(await as(bob).query(api.partners.preview, { code: made.code.toLowerCase().replace(/-/g, ' ') })).toEqual({
      fromName: 'Ann',
      initial: 'A',
      own: false,
      already: false,
    });
    await as(bob).mutation(api.partners.acceptCode, { code: made.code, share: ['habits'] });
    expect(sharedKeys(cardOf(await board(ann), bob))).toEqual(['habits']);
    expect(sharedKeys(cardOf(await board(bob), ann))).toEqual([]);
    await expect(as(cat).mutation(api.partners.acceptCode, { code: made.code })).rejects.toThrow(/not open/);
  });
});

describe('the score', () => {
  test('only categories both share and both have data for count, so no WHOOP is no penalty, and both see the same scores', async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    const mine = await board(ann);
    const theirs = await board(bob);
    expect(mine.counted).toEqual(['plan', 'workouts', 'habits', 'tasks']);
    expect(theirs.counted).toEqual(mine.counted);
    const scores = (b: typeof mine) => Object.fromEntries(b.people.map((p) => [p.name, p.score]));
    expect(scores(mine)).toEqual(scores(theirs));
    expect(scores(mine)).toEqual({ Ann: 65, Bob: 70 });
    expect(mine.people.map((p) => [p.name, p.rank])).toEqual([
      ['Bob', 1],
      ['Ann', 2],
    ]);
    const annCard = cardOf(mine, ann);
    expect(annCard?.categories.find((c) => c.key === 'recovery')).toMatchObject({ score: 71, counted: false });
    expect(annCard?.categories.find((c) => c.key === 'plan')).toMatchObject({ score: 50, value: '2/4', counted: true });
    expect(cardOf(mine, bob)?.categories.find((c) => c.key === 'recovery')).toMatchObject({
      shared: true,
      score: null,
      detail: 'No WHOOP connected',
    });
  });

  test('hiding a category takes it out of the score for both, not down to zero for one', async () => {
    const { ann, bob, as, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    await as(bob).mutation(api.partners.share, { partnerId: ann, share: ['habits', 'tasks'] });
    const b = await board(ann);
    expect(b.counted).toEqual(['habits', 'tasks']);
    expect(Object.fromEntries(b.people.map((p) => [p.name, p.score]))).toEqual({ Ann: 57, Bob: 87 });
  });

  test("each person's day is their own local date", async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    const lateIst = Date.parse('2026-12-09T20:00:00Z');
    vi.setSystemTime(lateIst);
    const b = await board(ann, lateIst);
    expect(b.today).toBe('2026-12-10');
    expect(cardOf(b, ann)).toMatchObject({ date: '2026-12-10' });
    expect(cardOf(b, bob)).toMatchObject({ date: '2026-12-09' });
    expect(b.days.find((d) => d.date === WED)).toMatchObject({ state: 'done', winners: [bob] });
    expect(cardOf(b, bob)?.week).toMatchObject({ wins: 1 });
    expect(b.days.find((d) => d.date === '2026-12-07')).toMatchObject({ state: 'done', winners: [] });
  });

  test('a clock far from now is refused, so the board cannot be walked back through history', async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    await expect(board(bob, NOON_IST - 30 * 24 * 3600_000)).rejects.toThrow(/too far from now/);
    await expect(board(bob, NOON_IST + 3 * 24 * 3600_000)).rejects.toThrow(/too far from now/);
  });
});

describe('agents', () => {
  const TOKEN = 'lift_partners-read-token';
  const WRITER = 'lift_partners-write-token';

  async function agents() {
    const w = await world();
    await w.befriend(w.ann, ['habits'], w.bob, ALL);
    await w.t.run(async (ctx) => {
      for (const [token, scopes] of [
        [TOKEN, ['partners:read']],
        [WRITER, ['all']],
      ] as const)
        await ctx.db.insert('apiTokens', {
          userId: w.bob,
          name: 'Claude',
          tokenHash: await sha256Hex(token),
          prefix: token.slice(0, 10),
          scopes: [...scopes],
        });
    });
    const call = async (token: string, name: string, args: object = {}) => {
      const res = await w.t.fetch('/mcp', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
      return { isError: Boolean(result.isError), text: result.content[0].text };
    };
    return { ...w, call };
  }

  test('the MCP tools read through the same gate: shared categories only, nothing private', async () => {
    const { call, ann } = await agents();
    const listed = await call(TOKEN, 'list_partners');
    expect(listed.isError).toBe(false);
    expect(JSON.parse(listed.text).partners).toMatchObject([{ name: 'Ann', theyShare: ['habits'], youShare: ALL }]);
    const board = await call(TOKEN, 'get_partner_scoreboard');
    expect(board.isError).toBe(false);
    const answer: FunctionReturnType<typeof api.partners.scoreboard> = JSON.parse(board.text);
    expect(sharedKeys(cardOf(answer, ann))).toEqual(['habits']);
    expect(listed.text + board.text).not.toContain(SECRET);
  });

  test('an agent can invite, but can never accept, share, remove or make a big screen', async () => {
    const { call, t } = await agents();
    for (const name of [
      'set_partner_sharing',
      'remove_partner',
      'answer_partner_invite',
      'accept_partner_code',
      'create_partner_link',
      'create_partner_display',
      'revoke_partner_display',
      'cancel_partner_invite',
      'get_partner_invite',
    ])
      expect([name, TOOL_BY_NAME.has(name)]).toEqual([name, false]);
    expect((await call(TOKEN, 'invite_partner', { email: 'cat@example.com' })).isError).toBe(true);
    const shared = await call(WRITER, 'invite_partner', { email: 'cat@example.com', share: ['habits'] });
    expect(shared).toMatchObject({ isError: true });
    expect(shared.text).toMatch(/Only the person can choose what to share/);
    const sent = await call(WRITER, 'invite_partner', { email: 'cat@example.com' });
    expect(sent.isError).toBe(false);
    expect(await t.run((ctx) => ctx.db.query('partnerInvites').collect())).toMatchObject([
      { toEmail: 'cat@example.com', shares: [] },
    ]);
  });
});
