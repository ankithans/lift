# How Lift's MCP OAuth works

Lift is its own authorization server for its MCP server, following the MCP authorization spec
(2025-11-25): https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization

## URLs (production)

| | URL |
|---|---|
| MCP server (resource) | `https://lift.ankithans.com/mcp` |
| Protected resource metadata (RFC 9728) | `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` |
| Authorization server metadata (RFC 8414) | `/.well-known/oauth-authorization-server` (issuer `https://lift.ankithans.com`) |
| Authorize (consent screen) | `/oauth/authorize` (web app, `src/routes/oauth.authorize.tsx`) |
| Token | `/oauth/token` (form-encoded only; 415 otherwise) |
| Registration (RFC 7591) | `/oauth/register` |
| Revocation (RFC 7009) | `/oauth/revoke` |

The Convex site (`convex/oauthHttp.ts`) serves all of these; the `lift` worker proxies them so they live
on the issuer's origin. The issuer and resource come from `SITE_URL`. `/.well-known/openid-configuration`
is not served: on the Convex site it belongs to Convex Auth's own session tokens, and RFC 8414 is enough
for ChatGPT, Claude and the MCP SDK.

## Flow

1. A client calls `/mcp` without a token and gets `401` with
   `WWW-Authenticate: Bearer realm="lift", scope="…", resource_metadata="…/.well-known/oauth-protected-resource/mcp"`.
2. It reads the two metadata documents and identifies itself:
   - **Client ID Metadata Document** (ChatGPT, Claude): `client_id` is an https URL; Lift fetches it (5 s
     timeout, 16 KB, no redirects, public hosts only), checks that it names itself and lists https or
     loopback redirect URIs, and caches it for a day.
   - **Dynamic registration**: `POST /oauth/register` with redirect URIs (https, or http on
     localhost/127.0.0.1/[::1]). `token_endpoint_auth_method` `none`, `client_secret_post` or
     `client_secret_basic` (the RFC default; Lift then issues a secret, stored hashed).
3. The browser opens `/oauth/authorize`. `convex/oauth.ts:prepare` checks the client and the exact
   redirect URI first. A wrong one is shown on Lift's page and never redirected (no open redirect).
   Then: `response_type=code`, PKCE `S256` (required; `plain` is refused), and `resource` must be Lift's
   MCP server. Those problems go back to the client as OAuth errors with `state` and `iss` (RFC 9207).
   Loopback redirect URIs match on any port (RFC 8252), for Claude Code and MCP Inspector.
4. Signed in (or after signing in or creating an account, which returns to the same request), the person
   sees the app, where it sends them back (verified for `chatgpt.com`, `claude.ai`, `claude.com`; a
   warning for anything else; "an app on this computer" for loopback), and what it may do, one row per
   area with a **Make changes** switch. Allow or Cancel.
5. Allow makes (or updates) one grant per person and app, and a five-minute single-use code bound to
   the client, redirect URI, PKCE challenge, scopes and resource.
6. `POST /oauth/token` with the code and verifier returns a one-hour `lift_at_…` access token and a
   30-day `lift_rt_…` refresh token, `Cache-Control: no-store`.

## Tokens

- Codes, access tokens, refresh tokens and client secrets are random 256-bit values stored only as
  SHA-256 hashes (`oauthTokens`, `oauthClients`). The plaintext exists once, in the response.
- Access tokens are bound to their audience: `/mcp` accepts one only when its `resource` is
  `https://lift.ankithans.com/mcp` (RFC 8707). A `resource` naming anything else is refused at both
  endpoints (`invalid_target`).
- Refresh tokens rotate on every use. Presenting a rotated one again within two minutes (a client's
  retry) is refused; later, it means the token leaked, and the whole grant ends. A code redeemed twice
  also ends its grant. Refresh may keep or narrow the scopes, never widen them.
- Revoking a refresh token ends the grant; revoking an access token ends just it. Disconnecting in
  Settings → AI access ends the grant at once (every token checks its grant).
- Rate limits (`@convex-dev/rate-limiter`): registration 60/min, authorize requests 300/min (global,
  sharded), token endpoint 60/min per client and 1,200/min overall.
- An hourly cron (`oauth.cleanup`) deletes codes and tokens a day after they expire, and unanswered
  requests after ten minutes.

## Scopes

`<module>:read` and `<module>:write` for each module in `convex/lib/access.ts` (`training`, `plan`,
`health`, `calendar`, `music`, `screen`, `account`, and later `money`, `inbox`, `email`, `notes`,
`sources`). A tool needs `<its module>:write` if it writes, else `<its module>:read`; `write` covers
`read`, `<module>:*` covers both, and `all` (every existing personal access token) covers everything.
`scopeAllows` in `convex/lib/scopes.ts` is the one check, for OAuth tokens and personal access tokens
alike.

- Clients that ask for nothing (or only `offline_access`, `openid`…) get the defaults, which are also
  what the 401 and the resource metadata advertise: `training:read training:write plan:read plan:write
  health:read account:read`.
- Writes to sensitive modules (money, inbox, email, notes) are never granted through OAuth.
- A tool the scopes don't cover is hidden from `tools/list`; calling it anyway gets `403` with
  `WWW-Authenticate: Bearer error="insufficient_scope", scope="…"` so the client can ask for more.

## Tool sets

- **Directory set** (34 tools, `DIRECTORY_TOOLS` in `convex/tools/annotations.ts`): what every OAuth
  connection sees. No credentials, disconnects, deletes, display screen or music control.
  `MCP_OAUTH_TOOLS=full` on the deployment gives OAuth connections every tool.
- **Full set**: personal access tokens (Settings → AI access), unchanged: every agent tool, within the
  token's scopes (`all` today).
- Every tool has a hand-set title and `destructiveHint` / `idempotentHint` / `openWorldHint`;
  `readOnlyHint` comes from what the command does. `convex/tools/annotations.test.ts` fails when a new
  tool has no entry, and regenerates [tools.md](tools.md).
- Server instructions describe the tools and units; they don't tell the model what to do.
- Writes by an OAuth app are recorded in the activity log under the app's name ("ChatGPT", "Claude").

## Tests

- `convex/oauth.test.ts` (in the gate): discovery, 401 challenge, DCR (public and confidential),
  CIMD (verified client, `iss` on the redirect, mismatched metadata, IP hosts), unregistered redirect
  URIs, loopback ports, PKCE failures (missing, `plain`, wrong verifier), wrong resource, code replay,
  JSON token bodies (415), wrong audience, expiry after an hour, refresh rotation and replay, narrowing
  and widening, revocation, disconnect, read-only grants, 403 insufficient scope, hidden tools, sensitive
  writes, declining, and personal access tokens unchanged (full list, scoped tokens).
- `convex/tools/annotations.test.ts`: titles, hints, name length, the directory set, and tools.md.
- `tools/mcp-oauth-e2e.mjs`: the whole flow against a running deployment with the official MCP SDK
  client, a headless browser on the real consent page, and the MCP Inspector CLI.

## Not in this change

- Account deletion and export (Lift OS Day 2) must cover `oauthGrants` and `oauthTokens` (owned by
  `userId`); `oauthClients` and `oauthRequests` hold no personal data beyond a pending request's ten
  minutes.
- Scope choice for personal access tokens (Day 2): `apiTokens.scopes` already flows through
  `scopeAllows`, so a token made with `['training:*']` is limited today.
- Connected apps in the native app's settings (`mobile/`): the web lists and disconnects them; the
  native list follows.
