import { v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { ActionCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineAction, defineQuery } from '../lib/commands';
import { MANAGE_AT, revocation, revokeGrant, type Grant, type Revocation } from '../lib/revoke';
import { fail } from '../lib/util';
import { revokeApple } from '../accounts/identity';

export const signInMethods = defineQuery(access('account', 'none'), {
  name: 'get_sign_in_methods',
  description: 'How the person signs in: email and password, Apple, Google, a paired device.',
  args: {},
  returns: v.object({
    email: v.union(v.null(), v.string()),
    emailVerified: v.boolean(),
    password: v.boolean(),
    apple: v.boolean(),
    google: v.boolean(),
  }),
  run: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    const accounts = await ctx.db
      .query('authAccounts')
      .withIndex('userIdAndProvider', (q) => q.eq('userId', userId))
      .take(16);
    const has = (p: string) => accounts.some((a) => a.provider === p);
    return {
      email: user?.email ?? null,
      emailVerified: user?.emailVerificationTime !== undefined,
      password: has('password'),
      apple: has('apple'),
      google: has('google'),
    };
  },
});

export const CONFIRM_DELETE = 'DELETE';
const CAP = 2000;

const count = async (rows: Promise<unknown[]>) => {
  const n = (await rows).length;
  return { n: Math.min(n, CAP), more: n > CAP };
};

export const accountData = defineQuery(access('account', 'none'), {
  name: 'get_account_data',
  description: 'What Lift holds for the person, for the export and delete screens: counts and connected services.',
  args: {},
  returns: v.object({
    email: v.union(v.null(), v.string()),
    workouts: v.object({ n: v.number(), more: v.boolean() }),
    programs: v.object({ n: v.number(), more: v.boolean() }),
    bodyMetrics: v.object({ n: v.number(), more: v.boolean() }),
    planDays: v.object({ n: v.number(), more: v.boolean() }),
    tokens: v.number(),
    connections: v.array(
      v.union(v.literal('whoop'), v.literal('google_calendar'), v.literal('spotify'), v.literal('youtube')),
    ),
  }),
  run: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    const take = <T>(q: { take(n: number): Promise<T[]> }) => q.take(CAP + 1);
    const connections: ('whoop' | 'google_calendar' | 'spotify' | 'youtube')[] = [];
    if (
      await ctx.db
        .query('whoopConnections')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .first()
    )
      connections.push('whoop');
    if (
      await ctx.db
        .query('calendarConnections')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .first()
    )
      connections.push('google_calendar');
    for (const m of await ctx.db
      .query('musicConnections')
      .withIndex('by_userId_and_provider', (q) => q.eq('userId', userId))
      .take(5))
      connections.push(m.provider);
    const tokens = await ctx.db
      .query('apiTokens')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(500);
    return {
      email: user?.email ?? null,
      workouts: await count(
        take(ctx.db.query('workouts').withIndex('by_userId_and_startedAt', (q) => q.eq('userId', userId))),
      ),
      programs: await count(take(ctx.db.query('programs').withIndex('by_userId', (q) => q.eq('userId', userId)))),
      bodyMetrics: await count(
        take(ctx.db.query('bodyMetrics').withIndex('by_userId_and_kind_and_measuredAt', (q) => q.eq('userId', userId))),
      ),
      planDays: await count(
        take(ctx.db.query('planDays').withIndex('by_userId_and_date', (q) => q.eq('userId', userId))),
      ),
      tokens: tokens.filter((t) => !t.revokedAt).length,
      connections,
    };
  },
});

export const exportData = defineAction(access('account', 'none'), {
  name: 'export_my_data',
  description:
    'Everything Lift holds for the person as one JSON document: every table they own, with secrets (OAuth tokens, token hashes, link secrets) withheld.',
  args: {},
  returns: v.object({ fileName: v.string(), json: v.string() }),
  run: async (ctx, { userId }): Promise<{ fileName: string; json: string }> => {
    const tables: string[] = await ctx.runQuery(internal.account.exportTables, {});
    const data: Record<string, unknown[]> = {};
    for (const table of tables) {
      const rows: unknown[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page: { rows: unknown[]; cursor: string; done: boolean } = await ctx.runQuery(
          internal.account.exportPage,
          { userId, table, cursor },
        );
        rows.push(...page.rows);
        if (page.done) break;
        cursor = page.cursor;
      }
      data[table] = rows;
    }
    const exportedAt = new Date().toISOString();
    const user: unknown = await ctx.runQuery(internal.account.exportUser, { userId });
    const json: string = JSON.stringify(
      {
        format: 'lift-export',
        version: 1,
        exportedAt,
        user,
        withheld:
          'OAuth tokens, API token hashes, sign-in secrets and screen-link secrets are never exported; they show as "[withheld]".',
        tables: data,
      },
      null,
      2,
    );
    return { fileName: `lift-export-${exportedAt.slice(0, 10)}.json`, json };
  },
});

export const deleteAccount = defineAction(access('account', 'none'), {
  name: 'delete_account',
  description: `Delete the account and everything in it, after revoking Lift's access at WHOOP, Google, Spotify and Sign in with Apple. \`confirm\` must be "${CONFIRM_DELETE}". Cannot be undone.`,
  args: { confirm: v.string() },
  returns: v.object({ deleted: v.number(), revoked: v.array(revocation) }),
  run: async (ctx, { userId }, { confirm }): Promise<{ deleted: number; revoked: Revocation[] }> => {
    if (confirm.trim() !== CONFIRM_DELETE) fail(`Type ${CONFIRM_DELETE} to delete your account.`);
    return await purgeAccount(ctx, userId);
  },
});

export async function purgeAccount(
  ctx: ActionCtx,
  userId: Id<'users'>,
): Promise<{ deleted: number; revoked: Revocation[] }> {
  const apple: { refreshToken: string; clientId: string }[] = await ctx.runQuery(internal.account.appleGrants, {
    userId,
  });
  const grants: Grant[] = await ctx.runMutation(internal.account.takeGrants, { userId });
  const revoked: Revocation[] = [
    ...(await Promise.all(apple.map(appleRevocation))),
    ...(await Promise.all(grants.map(revokeGrant))),
  ];
  let deleted = 0;
  for (let round = 0; round < 10_000; round++) {
    const step: { done: boolean; deleted: number } = await ctx.runMutation(internal.account.erase, { userId });
    deleted += step.deleted;
    if (step.done) return { deleted, revoked };
  }
  return fail('Deleting your account is taking longer than expected. Try again to finish it.');
}

async function appleRevocation(g: { refreshToken: string; clientId: string }): Promise<Revocation> {
  const ok = await revokeApple(g.refreshToken, g.clientId).catch(() => false);
  return { provider: 'apple', outcome: ok ? 'revoked' : 'failed', manageAt: MANAGE_AT.apple };
}
