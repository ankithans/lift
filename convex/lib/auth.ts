import { getAuthUserId } from '@convex-dev/auth/server';
import type { Id } from '../_generated/dataModel';
import type { ActionCtx, MutationCtx, QueryCtx } from '../_generated/server';
import { fail } from './util';

export async function requireUser(ctx: QueryCtx | MutationCtx | ActionCtx): Promise<Id<'users'>> {
  return (await getAuthUserId(ctx)) ?? fail('Not signed in');
}
