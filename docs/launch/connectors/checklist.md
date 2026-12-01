# Requirements against Lift's status

✅ done in this PR · ⏳ needs the production deploy or another chat · 👤 only Ankit

## Both directories (MCP authorization spec 2025-11-25)

| Requirement | Status |
|---|---|
| 401 with `WWW-Authenticate: Bearer resource_metadata=…, scope=…` | ✅ |
| Protected resource metadata at the path-suffixed and root well-known URLs; `resource` = exact MCP URL | ✅ |
| Authorization server metadata (RFC 8414), `code_challenge_methods_supported: ["S256"]` | ✅ (OIDC discovery not served: Convex Auth owns that path; not required) |
| Client ID Metadata Documents (`client_id_metadata_document_supported`, `none` auth) | ✅ tested against ChatGPT's real document |
| Dynamic Client Registration (RFC 7591) | ✅ |
| PKCE S256 only, exact redirect URI match, loopback any port | ✅ |
| `resource` (RFC 8707), audience-bound tokens checked on every call | ✅ |
| Short-lived access tokens (1 h), refresh rotation, reuse detection | ✅ |
| Token revocation (RFC 7009), disconnect in Settings | ✅ |
| Tokens and secrets hashed at rest; rate limits on token and registration | ✅ |
| Consent screen: client name, redirect host, scopes in plain words, allow/deny, light/dark, phone width | ✅ (screens/) |
| Insufficient scope → 403 `insufficient_scope` (step-up) | ✅ |
| Existing personal access tokens unchanged | ✅ (tested) |
| Endpoints live on `lift.ankithans.com` | ⏳ production deploy (README step 2–5) |

## Claude

| Requirement | Status |
|---|---|
| Every tool has a `title` and the right hints | ✅ enforced by a test |
| Tool names ≤ 64 characters | ✅ (max 27) |
| Descriptions describe, don't instruct; no steering in server instructions | ✅ |
| One tool per action, no generic request tool | ✅ |
| Callback `https://claude.ai/api/mcp/auth_callback`; Claude Code loopback | ✅ |
| Token endpoint form-encoded, 415 otherwise; `invalid_grant` for dead refresh tokens | ✅ |
| Privacy policy (collection, use, storage, sharing, retention, contact) | ⏳ store-readiness chat (`/privacy`) |
| Public documentation of setup | ⏳ `/support` should include "Use Lift in ChatGPT or Claude" (copy in listing.md) |
| Tested in MCP Inspector and as a custom connector in Claude | ✅ MCP SDK + Inspector CLI on a local backend · 👤 custom connector in Claude after deploy |
| Test account with sample data | ✅ script · 👤 run it on prod |
| Submit in the portal | 👤 |

## OpenAI (ChatGPT)

| Requirement | Status |
|---|---|
| `readOnlyHint` / `destructiveHint` / `openWorldHint` correct and explained | ✅ (openai.md) |
| `authorization_response_iss_parameter_supported` and `iss` on every response (stable redirect URI) | ✅ |
| CIMD client `https://chatgpt.com/oauth/client.json` | ✅ |
| Public domain, no test endpoint | ⏳ production deploy |
| Domain verification `/.well-known/openai-apps-challenge` | ✅ route · 👤 set `OPENAI_APPS_CHALLENGE` |
| Five positive and three negative test cases | ✅ (openai.md) |
| Demo video | 👤 record (shot list in listing.md) |
| Reviewer account, no MFA, outside any VPN | ✅ script · 👤 run on prod, enter in "Review details" |
| Privacy policy lists every data type returned | ⏳ store-readiness chat (list in listing.md) |
| Website, support, privacy, terms URLs (HTTPS) | ⏳ `/support`, `/terms` from store-readiness |
| Individual verification (publish as Ankit Hans) | 👤 |
| Submit in the portal | 👤 |
