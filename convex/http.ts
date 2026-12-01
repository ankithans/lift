import { httpRouter } from 'convex/server';
import { ConvexError } from 'convex/values';
import { internal } from './_generated/api';
import { httpAction, type ActionCtx } from './_generated/server';
import { logsReads, toolListing } from './agent';
import { auth } from './auth';
import { validateArgs } from './lib/commands';
import { TOOL_BY_NAME } from './tools/registry';
import { sha256Hex } from './lib/crypto';
import type { Id } from './_generated/dataModel';

import { callback as whoopCallback, webhook as whoopWebhook } from './whoopHttp';
import { gcalCallback, spotifyCallback, youtubeCallback } from './musicHttp';
import { fail } from './lib/util';

const http = httpRouter();
http.route({ path: '/spotify/callback', method: 'GET', handler: spotifyCallback });
http.route({ path: '/youtube/callback', method: 'GET', handler: youtubeCallback });
http.route({ path: '/gcal/callback', method: 'GET', handler: gcalCallback });
http.route({ path: '/whoop/callback', method: 'GET', handler: whoopCallback });
http.route({ path: '/whoop/webhook', method: 'POST', handler: whoopWebhook });
auth.addHttpRoutes(http);

// ---------------------------------------------------------------------------
// MCP (Model Context Protocol) over Streamable HTTP, JSON responses.
// Auth: `Authorization: Bearer lift_…` personal access token (Settings → AI access).

const SERVER_INFO = { name: 'lift', title: 'Lift — workout tracker', version: '1.0.0' };
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCTIONS = `Lift is the user's strength-training log and program, and their day planner (time blocks mirrored to Google Calendar).
- Planner: the Rhythm is the usual week (get_rhythm; set_rhythm_block, variant 'standard' or the 'minimum' bad-day version); each date starts from it and is bent per date without touching the Rhythm. get_day_plan / get_week_plan read a date (times are minutes from local midnight). Bend a day with shift_day (running late), extend_block (overran), set_day_mode (minimum | off | normal), update_block (move, intent = what exactly, status done/skipped), add_block, swap_blocks, close_day (nightly shutdown + tomorrow's first move). Only change the Rhythm when the user wants every week to change. A kind 'workout' block is the gym slot: its title and exercises come from the training program.
- Weights are always kilograms; RIR = reps in reserve (0 = failure).
- Find exercise ids with search_exercises before adding/swapping exercises.
- get_week / get_program show the plan; list_workouts + get_workout show history; get_exercise shows per-exercise history and PRs.
- get_whoop shows recovery, sleep, strain and activities (check it before planning a hard session). Music: get_music_connections, browse_music, get_spotify_playback, control_spotify. connect_whoop / connect_music return a link the user must open.
- To change the workout for one date only ("just this week"), use override_day, then edit the returned day; never edit the weekly program for a one-off change. clear_day_override goes back to the usual plan.
- Changes you make are recorded in the activity log (list_activity) and attributed to this token; the person sees each as a sentence in Lift → Activity and can undo it for 24 hours. The token may be limited to some areas (scopes); tools/list shows only the tools it may call.
- Be conservative with destructive tools (delete_workout, remove_*, disconnect_*, revoke_api_token). Confirm with the user first.`;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};

type RpcRequest = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> };

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS, ...extra } });

const rpcError = (id: RpcRequest['id'], code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});

async function authenticate(ctx: ActionCtx, req: Request) {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token.startsWith('lift_')) return null;
  const found = await ctx.runQuery(internal.agent.resolveToken, { tokenHash: await sha256Hex(token) });
  if (found && Date.now() - found.lastUsedAt > 10 * 60 * 1000) {
    await ctx.runMutation(internal.agent.touchToken, { tokenId: found.tokenId });
  }
  return found;
}

async function handle(
  ctx: ActionCtx,
  caller: { tokenId: Id<'apiTokens'>; userId: Id<'users'>; name: string; scopes: string[] },
  msg: RpcRequest,
): Promise<object | null> {
  const { id, method, params } = msg;
  const isNotification = id === undefined;
  switch (method) {
    case 'initialize': {
      const requested = String(params?.protocolVersion ?? '');
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: toolListing(caller.scopes) } };
    case 'tools/call': {
      const name = String(params?.name ?? '');
      const args = (params?.arguments ?? {}) as Record<string, unknown>;
      const tool = TOOL_BY_NAME.get(name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
      try {
        let result: unknown;
        if (logsReads(tool)) {
          result = await ctx.runMutation(internal.agent.runLoggedQueryTool, {
            tokenId: caller.tokenId,
            userId: caller.userId,
            actorName: caller.name,
            tool: name,
            args,
          });
        } else if (tool.kind === 'query') {
          result = await ctx.runQuery(internal.agent.runQueryTool, {
            tokenId: caller.tokenId,
            userId: caller.userId,
            tool: name,
            args,
          });
        } else if (tool.kind === 'mutation') {
          result = await ctx.runMutation(internal.agent.runMutationTool, {
            tokenId: caller.tokenId,
            userId: caller.userId,
            actorName: caller.name,
            tool: name,
            args,
          });
        } else {
          // Actions call external services, so they run here (in this action) rather than in a transaction.
          await ctx.runQuery(internal.agent.checkScope, { tokenId: caller.tokenId, userId: caller.userId, tool: name });
          const err = validateArgs(tool.args, args);
          if (err) fail(err);
          result = await tool.run(ctx, { userId: caller.userId, actor: 'agent', actorName: caller.name }, args);
          await ctx.runMutation(internal.agent.logAction, {
            userId: caller.userId,
            actorName: caller.name,
            command: tool.name,
            summary: tool.summarize?.(args, result) ?? tool.name,
          });
        }
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(result ?? null) }], isError: false },
        };
      } catch (e) {
        const data = e instanceof ConvexError ? e.data : null;
        const text =
          typeof data === 'string'
            ? data
            : typeof data?.message === 'string'
              ? (data.message as string)
              : e instanceof Error
                ? e.message
                : String(e);
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } };
      }
    }
    default:
      if (isNotification) return null;
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

const mcp = httpAction(async (ctx, req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method === 'GET')
    return json({ error: 'SSE stream not supported; POST JSON-RPC messages.' }, 405, { Allow: 'POST' });
  const caller = await authenticate(ctx, req);
  if (!caller) {
    return json(rpcError(null, -32001, 'Missing or invalid token. Create one in Lift → Settings → AI access.'), 401, {
      'WWW-Authenticate': 'Bearer realm="lift"',
    });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(rpcError(null, -32700, 'Parse error'), 400);
  }
  const messages = Array.isArray(body) ? body : [body];
  const responses: object[] = [];
  for (const m of messages) {
    if (typeof m !== 'object' || m === null || typeof (m as RpcRequest).method !== 'string') {
      responses.push(rpcError(null, -32600, 'Invalid request'));
      continue;
    }
    const out = await handle(ctx, caller, m as RpcRequest);
    if (out) responses.push(out);
  }
  if (responses.length === 0) return new Response(null, { status: 202, headers: CORS });
  return json(Array.isArray(body) ? responses : responses[0]);
});

for (const method of ['POST', 'GET', 'OPTIONS'] as const) {
  http.route({ path: '/mcp', method, handler: mcp });
}

// ---------------------------------------------------------------------------
// Admin operations (seeding, imports). Requires the ADMIN_SECRET env var.

const ADMIN_OPS = {
  whoopStatus: internal.whoopStore.diagnostics,
  syncLibrary: internal.seed.syncLibrary,
  importHistory: internal.importer.importHistory,
  rebuildStats: internal.importer.rebuildStats,
  deleteUserData: internal.importer.deleteUserData,
} as const;

http.route({
  path: '/admin',
  method: 'POST',
  handler: httpAction(async (ctx, req) => {
    const secret = process.env.ADMIN_SECRET;
    const given = req.headers.get('x-admin-secret') ?? '';
    if (
      !secret ||
      secret.length < 24 ||
      given.length !== secret.length ||
      (await sha256Hex(given)) !== (await sha256Hex(secret))
    ) {
      return new Response('Forbidden', { status: 403 });
    }
    const body = (await req.json()) as { op?: unknown; args?: unknown };
    const op = typeof body.op === 'string' ? body.op : '';
    if (op === 'whoopRefresh') {
      const result = await ctx.runAction(internal.whoopSync.forceRefresh, (body.args ?? {}) as never);
      return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
    }
    if (!(op in ADMIN_OPS)) return new Response('Unknown op', { status: 400 });
    const result = await ctx.runMutation(ADMIN_OPS[op as keyof typeof ADMIN_OPS] as never, (body.args ?? {}) as never);
    return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
  }),
});

export default http;
