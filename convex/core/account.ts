import { v } from 'convex/values';
import { internal } from '../_generated/api';
import { access } from '../lib/access';
import { defineAction, defineQuery } from '../lib/commands';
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

export const DELETE_WORD = 'DELETE';

export const deleteAccount = defineAction(access('account', 'none'), {
  name: 'delete_account',
  description:
    'Delete the account and everything in it: training, plans, body metrics, connections, tokens, sign-ins. It cannot be undone. Revokes Sign in with Apple.',
  args: { confirm: v.string() },
  returns: v.object({ deleted: v.boolean(), appleRevoked: v.number(), appleNotRevoked: v.number() }),
  run: async (ctx, { userId }, { confirm }) => {
    if (confirm.trim().toUpperCase() !== DELETE_WORD) fail(`Type ${DELETE_WORD} to confirm.`);
    const grants: { refreshToken: string; clientId: string }[] = await ctx.runQuery(
      internal.accounts.erase.appleGrants,
      { userId },
    );
    let appleRevoked = 0;
    for (const g of grants) if (await revokeApple(g.refreshToken, g.clientId).catch(() => false)) appleRevoked++;
    await ctx.runMutation(internal.accounts.erase.begin, { userId });
    return { deleted: true, appleRevoked, appleNotRevoked: grants.length - appleRevoked };
  },
});

export const exportAccount = defineAction(access('account', 'none'), {
  name: 'export_account',
  description:
    'A copy of everything Lift keeps for the person, as JSON: profile, programs, workouts and sets, body metrics, plan, connections (without their tokens) and activity.',
  args: {},
  returns: v.string(),
  readOnly: true,
  run: async (ctx, { userId }) => {
    const tables: Record<string, unknown[]> = {};
    const names: string[] = await ctx.runQuery(internal.accounts.export.tables, {});
    for (const table of names) {
      const rows: unknown[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page: { rows: unknown[]; cursor: string | null } = await ctx.runQuery(internal.accounts.export.page, {
          userId,
          table,
          cursor,
        });
        rows.push(...page.rows);
        if (page.cursor === null) break;
        cursor = page.cursor;
      }
      if (rows.length) tables[table] = rows;
    }
    return JSON.stringify({ exportedAt: new Date().toISOString(), userId, tables }, null, 2);
  },
});
