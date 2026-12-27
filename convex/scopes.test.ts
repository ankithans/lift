import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import { MODULES, scopeAllows, scopeProblem, writes, type Access } from './lib/access';
import { scopeAllows as listed, toolScope } from './lib/scopes';
import { TOOLS } from './tools/registry';
import { agent, apiToken, lift, person, rpc, signedIn } from './lift.fixture';

const READER = 'lift_training-read-only-token';
const OWNER = 'lift_all-scopes-token';
const TRAINER = 'lift_training-all-token';

async function fixture() {
  const t = lift();
  const ids = await t.run(async (ctx) => {
    const me = await person(ctx, { defaultRestSec: 90 }, { email: 'me@example.com' });
    const reader = await apiToken(ctx, me, READER, ['training:read'], 'Reader');
    await apiToken(ctx, me, OWNER, ['all'], 'Owner');
    await apiToken(ctx, me, TRAINER, ['training:*'], 'Trainer');
    return { me, reader };
  });
  const names = async (token: string) =>
    ((await (await rpc(t, token, 'tools/list')).json()) as { result: { tools: { name: string }[] } }).result.tools.map(
      (x) => x.name,
    );
  const call = (token: string, name: string, args = {}) => agent(t, token).reply(name, args);
  return { t, names, call, ...ids };
}

const moduleOf = (tool: (typeof TOOLS)[number]) => (tool.access as Access).module;

describe('MCP token scopes are enforced at the tool boundary', () => {
  test('training:read allows exactly the training module’s reads, for every tool Lift has', () => {
    for (const tool of TOOLS) {
      const expected = moduleOf(tool) === 'training' && !writes(tool);
      expect([tool.name, scopeAllows(['training:read'], tool)]).toEqual([tool.name, expected]);
      expect(scopeAllows(['all'], tool)).toBe(true);
      expect(scopeAllows([`${moduleOf(tool)}:*`], tool)).toBe(true);
      expect(scopeAllows([`${moduleOf(tool)}:write`], tool)).toBe(true);
      expect(scopeAllows([`${moduleOf(tool)}:read`], tool)).toBe(!writes(tool));
      for (const other of MODULES.filter((m) => m !== moduleOf(tool)))
        for (const allows of [scopeAllows([`${other}:*`], tool), listed([`${other}:*`], toolScope(tool))])
          expect(allows).toBe(false);
    }
  });

  test('a training:read token sees only training reads in tools/list', async () => {
    const { names } = await fixture();
    const listed = await names(READER);
    expect(listed).toContain('list_workouts');
    expect(listed).not.toContain('start_workout');
    expect(listed).not.toContain('get_rhythm');
    expect(listed.length).toBe(TOOLS.filter((x) => moduleOf(x) === 'training' && !writes(x)).length);
    const trainer = await names(TRAINER);
    expect(trainer.length).toBe(TOOLS.filter((x) => moduleOf(x) === 'training').length);
    expect(trainer).toContain('start_workout');
    const all = await names(OWNER);
    expect(all.length).toBe(TOOLS.length);
  });

  test('a training:read token reads training, and gets an error on any write and on any other module', async () => {
    const { t, call, me } = await fixture();
    expect(await call(READER, 'list_workouts', { paginationOpts: { numItems: 5, cursor: null } })).toMatchObject({
      isError: false,
    });

    const write = await call(READER, 'start_workout', { title: 'Sneaky' });
    expect(write.isError).toBe(true);
    expect(write.text).toMatch(/needs the training:write scope/);
    const metric = await call(READER, 'log_body_metric', { kind: 'weight', value: 80 });
    expect(metric).toMatchObject({ isError: true });

    const plan = await call(READER, 'get_rhythm');
    expect(plan.isError).toBe(true);
    expect(plan.text).toMatch(/needs the plan:read scope/);
    for (const [name, args] of [
      ['get_profile', {}],
      ['get_whoop', {}],
      ['list_inbox', {}],
      ['search_notes', { query: 'x' }],
      ['list_api_tokens', {}],
      ['revoke_api_token', { tokenId: 'x' }],
      ['connect_music', { provider: 'spotify' }],
      ['connect_whoop', {}],
      ['control_screen', { command: 'refresh' }],
    ] as const) {
      const r = await call(READER, name, args);
      expect([name, r.isError, /scope/.test(r.text)]).toEqual([name, true, true]);
    }

    const refused = await rpc(t, READER, 'tools/call', { name: 'get_rhythm', arguments: {} });
    expect(refused.status).toBe(200);

    const written = await t.run(async (ctx) => ({
      workouts: (await ctx.db.query('workouts').collect()).length,
      metrics: (await ctx.db.query('bodyMetrics').collect()).length,
      activity: (
        await ctx.db
          .query('activity')
          .withIndex('by_userId_and_at', (q) => q.eq('userId', me))
          .collect()
      ).length,
    }));
    expect(written).toEqual({ workouts: 0, metrics: 0, activity: 0 });

    expect(await call(OWNER, 'get_rhythm')).toMatchObject({ isError: false });
  });

  test('the internal runners refuse too, not only the HTTP layer', async () => {
    const { t, me, reader } = await fixture();
    await expect(
      t.mutation(internal.agent.runMutationTool, {
        tokenId: reader,
        userId: me,
        actorName: 'Reader',
        tool: 'start_workout',
        args: { title: 'x' },
      }),
    ).rejects.toThrow(/training:write/);
    await expect(
      t.query(internal.agent.runQueryTool, { tokenId: reader, userId: me, tool: 'get_rhythm', args: {} }),
    ).rejects.toThrow(/plan:read/);
    const other = await t.run((ctx) => ctx.db.insert('users', {}));
    await expect(
      t.query(internal.agent.runQueryTool, { tokenId: reader, userId: other, tool: 'list_workouts', args: {} }),
    ).rejects.toThrow(/revoked/);
    await t.run((ctx) => ctx.db.patch(reader, { revokedAt: 1 }));
    await expect(
      t.query(internal.agent.runQueryTool, { tokenId: reader, userId: me, tool: 'list_workouts', args: {} }),
    ).rejects.toThrow(/revoked/);
  });

  test('tokens are made with valid scopes only, and list them', async () => {
    const { t, me } = await fixture();
    const as = signedIn(t, me);
    await expect(as.action(api.tokens.create, { name: 'x', scopes: ['training:admin'] })).rejects.toThrow(
      /not a scope/,
    );
    await expect(as.action(api.tokens.create, { name: 'x', scopes: ['bank:read'] })).rejects.toThrow(/not a scope/);
    await expect(as.action(api.tokens.create, { name: 'x', scopes: [] })).rejects.toThrow(/at least one/);
    await as.action(api.tokens.create, { name: 'Coach', scopes: ['training:*', 'plan:read', 'plan:read'] });
    await as.action(api.tokens.create, { name: 'Default' });
    const listed = await as.query(api.tokens.list, {});
    expect(listed.find((x) => x.name === 'Coach')?.scopes).toEqual(['training:*', 'plan:read']);
    expect(listed.find((x) => x.name === 'Default')?.scopes).toEqual(['all']);
    expect(scopeProblem('money:read')).toBeNull();
    expect(scopeProblem('inbox:read')).toBeNull();
    expect(scopeProblem('notes:*')).toBeNull();
  });
});
