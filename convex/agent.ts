import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalMutation, internalQuery, type QueryCtx } from './_generated/server';
import { TOOL_BY_NAME, TOOLS } from './tools/registry';
import { SENSITIVE_MODULES, scopeAllows, scopeRefusal, writes } from './lib/access';
import {
  actionIrreversible,
  foreignIdIn,
  objectSchema,
  runLoggedQuery,
  runMutationCommand,
  validateArgs,
  type AnyCommand,
} from './lib/commands';
import { TOOL_HINTS } from './tools/annotations';
import { fail } from './lib/util';
import { NOT_UNDOABLE, tableOf } from './lib/undo';
import { readClause } from './lib/sentence';

export function toolListing(visible: (tool: AnyCommand) => boolean = () => true) {
  return TOOLS.filter(visible).map((t) => {
    const hints = TOOL_HINTS[t.name];
    const readOnly = !writes(t);
    return {
      name: t.name,
      title: hints?.title ?? t.name,
      description: t.description,
      inputSchema: objectSchema(t.args),
      annotations: {
        title: hints?.title ?? t.name,
        readOnlyHint: readOnly,
        destructiveHint: !readOnly && hints?.destructive === true,
        idempotentHint: readOnly || hints?.idempotent === true,
        openWorldHint: hints?.openWorld === true,
      },
    };
  });
}

export const resolveToken = internalQuery({
  args: { tokenHash: v.string() },
  handler: async (ctx, { tokenHash }) => {
    const token = await ctx.db
      .query('apiTokens')
      .withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash))
      .unique();
    if (!token || token.revokedAt) return null;
    return {
      tokenId: token._id,
      userId: token.userId,
      name: token.name,
      scopes: token.scopes,
      lastUsedAt: token.lastUsedAt ?? 0,
    };
  },
});

export const touchToken = internalMutation({
  args: { tokenId: v.id('apiTokens') },
  handler: async (ctx, { tokenId }) => {
    await ctx.db.patch(tokenId, { lastUsedAt: Date.now() });
    return null;
  },
});

export type Credential = { tokenId?: Id<'apiTokens'>; oauthTokenId?: Id<'oauthTokens'> };
const credential = { tokenId: v.optional(v.id('apiTokens')), oauthTokenId: v.optional(v.id('oauthTokens')) };

export async function requireScope(ctx: QueryCtx, cred: Credential, userId: Id<'users'>, cmd: AnyCommand) {
  if (cred.tokenId && !cred.oauthTokenId) {
    const token = await ctx.db.get(cred.tokenId);
    if (!token || token.revokedAt || token.userId !== userId)
      fail('This token was revoked. Create a new one in Lift → Settings → AI access.');
    if (!scopeAllows(token.scopes, cmd)) fail(scopeRefusal(token.scopes, cmd));
    return;
  }
  if (cred.oauthTokenId && !cred.tokenId) {
    const token = await ctx.db.get(cred.oauthTokenId);
    const grant = token && (await ctx.db.get(token.grantId));
    if (!token || token.kind !== 'access' || token.userId !== userId || token.expiresAt <= Date.now())
      fail('This connection has expired. Connect Lift again.');
    if (!grant || grant.revokedAt) fail('This app was disconnected from Lift. Connect Lift again.');
    if (!scopeAllows(token.scopes, cmd)) fail(scopeRefusal(token.scopes, cmd));
    return;
  }
  fail('An MCP call needs exactly one credential.');
}

export const checkScope = internalQuery({
  args: { ...credential, userId: v.id('users'), tool: v.string() },
  returns: v.null(),
  handler: async (ctx, { tokenId, oauthTokenId, userId, tool }) => {
    const cmd = TOOL_BY_NAME.get(tool) ?? fail(`There is no tool named ${tool}.`);
    await requireScope(ctx, { tokenId, oauthTokenId }, userId, cmd);
    return null;
  },
});

export const logsReads = (cmd: AnyCommand) =>
  cmd.kind === 'query' &&
  (SENSITIVE_MODULES.has(cmd.access.module) ||
    cmd.access.module === 'partners' ||
    cmd.name === 'list_progress_photos' ||
    cmd.name === 'get_progress_photo');

export const runQueryTool = internalQuery({
  args: { ...credential, userId: v.id('users'), tool: v.string(), args: v.any() },
  handler: async (ctx, { tokenId, oauthTokenId, userId, tool, args }) => {
    const cmd = TOOL_BY_NAME.get(tool);
    if (!cmd || cmd.kind !== 'query') fail(`There is no query tool named ${tool}.`);
    if (logsReads(cmd)) fail(`${tool} reads sensitive data, so it runs through runLoggedQueryTool.`);
    await requireScope(ctx, { tokenId, oauthTokenId }, userId, cmd);
    const err = validateArgs(cmd.args, args ?? {});
    if (err) fail(err);
    const foreign = foreignIdIn(cmd.args, args ?? {}, 'args', (id) => tableOf(ctx.db, id));
    if (foreign) fail(foreign);
    return await cmd.run(ctx, { userId, actor: 'agent' }, args ?? {});
  },
});

export const runLoggedQueryTool = internalMutation({
  args: { ...credential, userId: v.id('users'), actorName: v.string(), tool: v.string(), args: v.any() },
  handler: async (ctx, { tokenId, oauthTokenId, userId, actorName, tool, args }) => {
    const cmd = TOOL_BY_NAME.get(tool);
    if (!cmd || cmd.kind !== 'query') fail(`There is no query tool named ${tool}.`);
    await requireScope(ctx, { tokenId, oauthTokenId }, userId, cmd);
    const err = validateArgs(cmd.args, args ?? {});
    if (err) fail(err);
    return await runLoggedQuery(ctx, cmd, { userId, actor: 'agent', actorName }, args ?? {});
  },
});

export const runMutationTool = internalMutation({
  args: { ...credential, userId: v.id('users'), actorName: v.string(), tool: v.string(), args: v.any() },
  handler: async (ctx, { tokenId, oauthTokenId, userId, actorName, tool, args }) => {
    const cmd = TOOL_BY_NAME.get(tool);
    if (!cmd || cmd.kind !== 'mutation') fail(`There is no mutation tool named ${tool}.`);
    await requireScope(ctx, { tokenId, oauthTokenId }, userId, cmd);
    const err = validateArgs(cmd.args, args ?? {});
    if (err) fail(err);
    return await runMutationCommand(ctx, cmd, { userId, actor: 'agent', actorName }, args ?? {});
  },
});

export const logAction = internalMutation({
  args: { userId: v.id('users'), actorName: v.string(), command: v.string(), summary: v.string() },
  handler: async (ctx, { userId, actorName, command, summary }) => {
    const cmd = TOOL_BY_NAME.get(command);
    const reads = cmd !== undefined && !writes(cmd);
    const said = summary === command ? (reads ? readClause(command) : `used ${command.replace(/_/g, ' ')}`) : summary;
    await ctx.db.insert('activity', {
      userId,
      actor: 'agent',
      actorName,
      command,
      summary: said.slice(0, 500),
      at: Date.now(),
      kind: reads ? 'read' : 'write',
      ...(cmd ? { module: cmd.access.module } : {}),
      undoable: false,
      irreversible: cmd?.kind === 'action' ? actionIrreversible(cmd) : NOT_UNDOABLE.external,
    });
    return null;
  },
});
