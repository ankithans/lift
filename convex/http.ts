import { httpRouter } from 'convex/server';
import { ConvexError } from 'convex/values';
import { internal } from './_generated/api';
import { httpAction, type ActionCtx } from './_generated/server';
import { logsReads, toolListing } from './agent';
import { auth } from './auth';
import { validateArgs, type AnyCommand } from './lib/commands';
import { TOOL_BY_NAME } from './tools/registry';
import { DIRECTORY_TOOLS } from './tools/annotations';
import { sha256Hex } from './lib/crypto';
import type { Id } from './_generated/dataModel';
import { mcpResource, resourceMetadataUrl } from './lib/oauth';
import { DEFAULT_SCOPES, scopeAllows, toolScope, type Scope } from './lib/scopes';
import * as oauthHttp from './oauthHttp';

import { callback as whoopCallback, webhook as whoopWebhook } from './whoopHttp';
import { gcalCallback, spotifyCallback, youtubeCallback } from './musicHttp';
import { fail } from './lib/util';
import { alerts as moneyAlerts } from './moneyHttp';

import { callback as moneyCallback } from './moneyLinks';

const http = httpRouter();
for (const name of ['fold', 'groww', 'kite']) {
  http.route({ path: `/money/connect/${name}`, method: 'GET', handler: moneyCallback });
}
http.route({ path: '/spotify/callback', method: 'GET', handler: spotifyCallback });
http.route({ path: '/youtube/callback', method: 'GET', handler: youtubeCallback });
http.route({ path: '/gcal/callback', method: 'GET', handler: gcalCallback });
http.route({ path: '/whoop/callback', method: 'GET', handler: whoopCallback });
http.route({ path: '/whoop/webhook', method: 'POST', handler: whoopWebhook });
http.route({ path: '/money/alerts', method: 'POST', handler: moneyAlerts });
auth.addHttpRoutes(http);

// ---------------------------------------------------------------------------
// MCP (Model Context Protocol) over Streamable HTTP, JSON responses.

const SERVER_INFO = {
  name: 'lift',
  title: 'Lift',
  version: '1.1.0',
  websiteUrl: 'https://lift.ankithans.com',
  icons: [{ src: 'https://lift.ankithans.com/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] }],
};
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

type Profile = 'full' | 'directory';

function instructions(profile: Profile) {
  const lines = [
    "Lift holds one person's strength training (program, workouts, sets, personal records, body measurements) and their day planner (time blocks, mirrored to Google Calendar when connected).",
    'Units: weights are kilograms; RIR is reps in reserve (0 = failure); planner times are minutes from local midnight; dates are YYYY-MM-DD in the person’s time zone.',
    'Training: get_program and get_week show the weekly program; list_workouts and get_workout show past sessions; get_exercise shows one exercise’s history and records. Exercise ids come from search_exercises.',
    'One date or every week: override_day changes the workout on one date only and leaves the weekly program as it is; the program tools change every week.',
    'Planner: get_rhythm is the usual week; get_day_plan and get_week_plan show dates. add_block, update_block, shift_day, set_day_mode and close_day change one date and leave the usual week as it is.',
    'Health: get_whoop shows WHOOP recovery, sleep, strain and activities attributed to the wake-up date in the person’s time zone.',
    'Coaching data: get_profile includes birthDate/age, heightCm, sex, training goal and goalDescription; list_body_metric_targets / set_body_metric_target track weight, waist and body-fat targets; list_progress_photos / add_progress_photo manage dated front/side/back photos with signed image URLs; get_nutrition_day / list_nutrition_days / log_nutrition_entry / set_nutrition_targets track meals, macros, supplements, caffeine and alcohol; list_health_records / add_health_record store sensitive bloodwork, injuries and medical notes (sealed at rest, read-logged).',
    'Notes: search_notes finds notes and journal entries by any word; get_note reads one, list_notes and get_notes_for_day list them; create_note, append_to_note and append_to_journal only add (sealed at rest, every read logged).',
    'Every change is recorded in the activity log (list_activity) under this connection’s name; the person sees each as a sentence in Lift → Activity and can undo it for 24 hours.',
  ];
  if (profile === 'full') {
    lines.push(
      'More tools for this token: extend_block, swap_blocks and set_rhythm_block (set_rhythm_block changes every week); music (get_music_connections, browse_music, get_spotify_playback, control_spotify); connect_whoop and connect_music return a link the person opens to approve.',
      'Habits (daily non-negotiables): get_habit_week shows the day’s habits, the Monday-to-Sunday week and the streak; check_habit and uncheck_habit tick one off for a date; list_habits, create_habit, update_habit, delete_habit and reorder_habits manage them. A habit linked to workouts is done on any day a workout is logged.',
    );
  }
  return lines.join('\n');
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate',
};

type RpcRequest = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> };

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS, ...extra } });

const rpcError = (id: RpcRequest['id'], code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});

type Caller = {
  userId: Id<'users'>;
  name: string;
  scopes: readonly string[];
  profile: Profile;
  tokenId?: Id<'apiTokens'>;
  oauthTokenId?: Id<'oauthTokens'>;
};

const directoryOnly = () => process.env.MCP_OAUTH_TOOLS !== 'full';

async function authenticate(ctx: ActionCtx, req: Request): Promise<Caller | null | 'invalid'> {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;
  if (!token.startsWith('lift_')) return 'invalid';
  const tokenHash = await sha256Hex(token);
  if (token.startsWith('lift_at_')) {
    const now = Date.now();
    const found = await ctx.runQuery(internal.oauth.resolveAccess, { tokenHash, now });
    // Protocol: RFC 8707 audience binding, a token issued for another resource is refused.
    if (found && found.resource === mcpResource()) {
      if (now - found.lastUsedAt > 10 * 60 * 1000)
        await ctx.runMutation(internal.oauth.touchGrant, { grantId: found.grantId });
      return {
        userId: found.userId,
        name: found.name,
        scopes: found.scopes,
        profile: directoryOnly() ? 'directory' : 'full',
        oauthTokenId: found.tokenId,
      };
    }
  }
  const found = await ctx.runQuery(internal.agent.resolveToken, { tokenHash });
  if (!found) return 'invalid';
  if (Date.now() - found.lastUsedAt > 10 * 60 * 1000) {
    await ctx.runMutation(internal.agent.touchToken, { tokenId: found.tokenId });
  }
  return { userId: found.userId, name: found.name, scopes: found.scopes, profile: 'full', tokenId: found.tokenId };
}

const visibleTo = (caller: Caller) => (tool: AnyCommand) =>
  (caller.profile === 'full' || DIRECTORY_TOOLS.has(tool.name)) && scopeAllows(caller.scopes, toolScope(tool));

// Protocol: MCP step-up is for connected apps; a personal access token can't ask for more, so agent.requireScope refuses it.
function missingScope(caller: Caller, msg: RpcRequest): Scope | null {
  if (msg.method !== 'tools/call' || !caller.oauthTokenId) return null;
  const tool = TOOL_BY_NAME.get(String(msg.params?.name ?? ''));
  if (!tool || (caller.profile === 'directory' && !DIRECTORY_TOOLS.has(tool.name))) return null;
  const needed = toolScope(tool);
  return scopeAllows(caller.scopes, needed) ? null : needed;
}

const challenge = (params: Record<string, string>) =>
  'Bearer ' +
  Object.entries({ realm: 'lift', ...params, resource_metadata: resourceMetadataUrl() })
    .map(([k, v]) => `${k}="${v.replace(/"/g, "'")}"`)
    .join(', ');

async function handle(ctx: ActionCtx, caller: Caller, msg: RpcRequest): Promise<object | null> {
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
          instructions: instructions(caller.profile),
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: toolListing(visibleTo(caller)) } };
    case 'tools/call': {
      const name = String(params?.name ?? '');
      const args = (params?.arguments ?? {}) as Record<string, unknown>;
      const tool = TOOL_BY_NAME.get(name);
      if (!tool || (caller.profile === 'directory' && !DIRECTORY_TOOLS.has(name))) {
        return rpcError(id, -32602, `Unknown tool: ${name}`);
      }
      const needed = missingScope(caller, msg);
      if (needed) {
        return rpcError(
          id,
          -32003,
          `This connection may not use ${name}: it needs the ${needed} permission. Reconnect Lift and allow it.`,
        );
      }
      try {
        let result: unknown;
        if (logsReads(tool)) {
          result = await ctx.runMutation(internal.agent.runLoggedQueryTool, {
            tokenId: caller.tokenId,
            oauthTokenId: caller.oauthTokenId,
            userId: caller.userId,
            actorName: caller.name,
            tool: name,
            args,
          });
        } else if (tool.kind === 'query') {
          result = await ctx.runQuery(internal.agent.runQueryTool, {
            tokenId: caller.tokenId,
            oauthTokenId: caller.oauthTokenId,
            userId: caller.userId,
            tool: name,
            args,
          });
        } else if (tool.kind === 'mutation') {
          result = await ctx.runMutation(internal.agent.runMutationTool, {
            tokenId: caller.tokenId,
            oauthTokenId: caller.oauthTokenId,
            userId: caller.userId,
            actorName: caller.name,
            tool: name,
            args,
          });
        } else {
          // Actions call external services, so they run here (in this action) rather than in a transaction.
          await ctx.runQuery(internal.agent.checkScope, {
            tokenId: caller.tokenId,
            oauthTokenId: caller.oauthTokenId,
            userId: caller.userId,
            tool: name,
          });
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
  const caller = await authenticate(ctx, req);
  if (caller === null || caller === 'invalid') {
    // Protocol: RFC 9728 §5.1, the 401 names the resource metadata and the scopes to ask for.
    const params: Record<string, string> = { scope: DEFAULT_SCOPES.join(' ') };
    if (caller === 'invalid') {
      params.error = 'invalid_token';
      params.error_description = 'The access token is invalid, expired or revoked';
    }
    return json(
      rpcError(
        null,
        -32001,
        'Missing or invalid token. Connect Lift again, or create a token in Lift → Settings → AI access.',
      ),
      401,
      { 'WWW-Authenticate': challenge(params) },
    );
  }
  if (req.method === 'GET')
    return json({ error: 'SSE stream not supported; POST JSON-RPC messages.' }, 405, { Allow: 'POST' });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(rpcError(null, -32700, 'Parse error'), 400);
  }
  if (!Array.isArray(body) && typeof body === 'object' && body !== null) {
    const needed = missingScope(caller, body as RpcRequest);
    if (needed) {
      // Protocol: MCP 2025-11-25 step-up, 403 insufficient_scope lets the client ask for more.
      return json(
        rpcError(
          (body as RpcRequest).id,
          -32003,
          `This connection needs the ${needed} permission. Reconnect Lift and allow it.`,
        ),
        403,
        {
          'WWW-Authenticate': challenge({
            error: 'insufficient_scope',
            scope: [...new Set([...caller.scopes, needed])].join(' '),
            error_description: `Needs ${needed}`,
          }),
        },
      );
    }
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

for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
  http.route({ path, method: 'GET', handler: oauthHttp.protectedResource });
  http.route({ path, method: 'OPTIONS', handler: oauthHttp.preflight });
}
// Vendor: Convex Auth already serves /.well-known/openid-configuration for its sessions, so RFC 8414 only.
http.route({ path: '/.well-known/oauth-authorization-server', method: 'GET', handler: oauthHttp.authorizationServer });
http.route({ path: '/.well-known/oauth-authorization-server', method: 'OPTIONS', handler: oauthHttp.preflight });
http.route({ path: '/.well-known/openai-apps-challenge', method: 'GET', handler: oauthHttp.openaiChallenge });
for (const [path, handler] of [
  ['/oauth/register', oauthHttp.register],
  ['/oauth/token', oauthHttp.token],
  ['/oauth/revoke', oauthHttp.revoke],
] as const) {
  http.route({ path, method: 'POST', handler });
  http.route({ path, method: 'OPTIONS', handler: oauthHttp.preflight });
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
