/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import { sha256Hex } from './lib/crypto';
import { MODULES, scopeAllows, scopeProblem, writes, type Access } from './lib/access';
import { TOOLS } from './tools/registry';

const modules = import.meta.glob('./**/*.ts');
const READER = 'lift_training-read-only-token';
const OWNER = 'lift_all-scopes-token';

type Reply = { isError: boolean; text: string };

async function fixture() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const me = await ctx.db.insert('users', { email: 'me@example.com' });
    await ctx.db.insert('profiles', { userId: me, unit: 'kg', weekStartsOn: 1, defaultRestSec: 90, onboardedAt: 1 });
    const reader = await ctx.db.insert('apiTokens', {
      userId: me,
      name: 'Reader',
      tokenHash: await sha256Hex(READER),
      prefix: READER.slice(0, 10),
      scopes: ['training:read'],
    });
    await ctx.db.insert('apiTokens', {
      userId: me,
      name: 'Owner',
      tokenHash: await sha256Hex(OWNER),
      prefix: OWNER.slice(0, 10),
      scopes: ['all'],
    });
    return { me, reader };
  });
  const rpc = async (token: string, method: string, params?: object) => {
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    return (await res.json()) as {
      result: { tools?: { name: string }[]; isError?: boolean; content?: { text: string }[] };
    };
  };
  const call = async (token: string, name: string, args: object = {}): Promise<Reply> => {
    const { result } = await rpc(token, 'tools/call', { name, arguments: args });
    return { isError: result.isError!, text: result.content![0].text };
  };
  return { t, rpc, call, ...ids };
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
        expect(scopeAllows([`${other}:*`], tool)).toBe(false);
    }
  });

  test('a training:read token sees only training reads in tools/list', async () => {
    const { rpc } = await fixture();
    const listed = (await rpc(READER, 'tools/list')).result.tools!.map((x) => x.name);
    expect(listed).toContain('list_workouts');
    expect(listed).not.toContain('start_workout');
    expect(listed).not.toContain('get_rhythm');
    expect(listed.length).toBe(TOOLS.filter((x) => moduleOf(x) === 'training' && !writes(x)).length);
    const all = (await rpc(OWNER, 'tools/list')).result.tools!.map((x) => x.name);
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
      ['list_api_tokens', {}],
      ['revoke_api_token', { tokenId: 'x' }],
      ['connect_music', { provider: 'spotify' }],
      ['connect_whoop', {}],
      ['control_screen', { command: 'refresh' }],
    ] as const) {
      const r = await call(READER, name, args);
      expect([name, r.isError, /scope/.test(r.text)]).toEqual([name, true, true]);
    }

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
    const as = t.withIdentity({ subject: `${me}|session` });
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
