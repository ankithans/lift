/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import rateLimiter from '@convex-dev/rate-limiter/test';
import type { WithoutSystemFields } from 'convex/server';
import schema from './schema';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { sha256Hex } from './lib/crypto';
import { fail } from './lib/util';

const modules = import.meta.glob('./**/*.ts');
export type Glob = typeof modules;

export type Lift = ReturnType<typeof lift>;

export function lift(wrap = (glob: Glob) => glob) {
  const t = convexTest(schema, wrap(modules));
  rateLimiter.register(t);
  return t;
}

export const signedIn = (t: Lift, userId: Id<'users'>) => t.withIdentity({ subject: `${userId}|session` });

export async function person(
  ctx: MutationCtx,
  profile: Partial<Doc<'profiles'>> = {},
  user: WithoutSystemFields<Doc<'users'>> = {},
) {
  const userId = await ctx.db.insert('users', user);
  await ctx.db.insert('profiles', {
    userId,
    unit: 'kg',
    weekStartsOn: 1,
    defaultRestSec: 120,
    onboardedAt: 1,
    ...profile,
  });
  return userId;
}

export async function apiToken(
  ctx: MutationCtx,
  userId: Id<'users'>,
  secret: string,
  scopes = ['all'],
  name = 'Claude Desktop',
) {
  return await ctx.db.insert('apiTokens', {
    userId,
    name,
    tokenHash: await sha256Hex(secret),
    prefix: secret.slice(0, 10),
    scopes,
  });
}

export const exercise = (ctx: MutationCtx, slug: string, over: Partial<Doc<'exercises'>> = {}) =>
  ctx.db.insert('exercises', {
    slug,
    name: slug,
    aliases: [],
    muscles: [],
    primaryGroups: ['Chest'],
    secondaryGroups: [],
    categories: [],
    equipment: [],
    kind: 'compound',
    tracking: 'weight_reps',
    unilateral: false,
    steps: [],
    cues: [],
    defaults: { sets: 3, repLow: 8, repHigh: 12, restSec: 90 },
    listed: true,
    searchText: slug,
    source: 'test',
    ...over,
  });

export const rpc = (t: Lift, secret: string | null, method: string, params?: object) =>
  t.fetch('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { Authorization: `Bearer ${secret}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });

export function agent(t: Lift, secret: string) {
  const reply = async (name: string, args: Record<string, unknown> = {}, as = secret) => {
    const res = await rpc(t, as, 'tools/call', { name, arguments: args });
    const body: { result?: { isError: boolean; content: { text: string }[] }; error?: { message: string } } =
      await res.json();
    if (!body.result) throw fail(`${name} never ran (${res.status}): ${body.error?.message ?? ''}`);
    const { isError, content } = body.result;
    return { isError, text: content[0].text, data: isError ? null : JSON.parse(content[0].text) };
  };
  const mcp = async (name: string, args?: Record<string, unknown>, as?: string) => {
    const { isError, text, data } = await reply(name, args, as);
    if (isError) throw fail(`${name}: ${text}`);
    return data;
  };
  return { reply, mcp };
}
