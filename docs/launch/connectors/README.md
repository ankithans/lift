# Lift in the ChatGPT and Claude connector directories

Everything needed to list Lift's MCP server (`https://lift.ankithans.com/mcp`) in Anthropic's Claude
connector directory and OpenAI's ChatGPT app directory. Nothing here has been submitted: Ankit
submits, after the production deploy below.

| File | What it is |
|---|---|
| [listing.md](listing.md) | Name, descriptions, categories, icon, URLs, auth type, example prompts, demo-video shot list |
| [claude.md](claude.md) | Claude directory form, field by field |
| [openai.md](openai.md) | ChatGPT app submission: listing fields, 5 positive and 3 negative test cases |
| [checklist.md](checklist.md) | Each directory's requirements against Lift's status |
| [reviewer-account.md](reviewer-account.md) | The reviewers' demo account and the one command that seeds it |
| [oauth.md](oauth.md) | How Lift's OAuth works (endpoints, tokens, scopes, tool sets, security) |
| [tools.md](tools.md) | Every tool with title, scope and annotations, generated from the code |
| [screens/](screens/) | Consent screen (light/dark, ChatGPT and a local app, signed out, error) and Settings → AI access before/after |

## Go-live steps (Ankit only)

The OAuth endpoints exist only after a production deploy. In order:

1. **Merge** the PR into `exact-app`.
2. **Convex prod** (`ardent-butterfly-982`): `./node_modules/.bin/convex deploy -y`. This adds four tables
   (`oauthClients`, `oauthRequests`, `oauthGrants`, `oauthTokens`), the hourly cleanup cron and the new
   functions. No data migration.
3. **Convex prod env**:
   - `SITE_URL` must be `https://lift.ankithans.com` (it is the OAuth issuer, and already used for pairing
     links). Check: `./node_modules/.bin/convex env get SITE_URL --prod`.
   - Later, for OpenAI's domain check: `convex env set OPENAI_APPS_CHALLENGE <token from the portal> --prod`
     (served at `https://lift.ankithans.com/.well-known/openai-apps-challenge`).
   - Leave `MCP_OAUTH_TOOLS` unset (OAuth connections get the 34-tool directory set). `full` gives them every tool.
4. **Web** (`lift` worker): build with the prod URLs and deploy, as in the deploy memory:
   `VITE_CONVEX_URL=https://ardent-butterfly-982.convex.cloud VITE_CONVEX_SITE_URL=https://ardent-butterfly-982.convex.site VITE_MCP_URL=https://lift.ankithans.com/mcp npx vite build && ./node_modules/.bin/wrangler deploy --profile personal`.
   The worker now also serves `/oauth/authorize` (consent), `/oauth/token|register|revoke` and
   `/.well-known/oauth-*`.
5. **Smoke**:
   ```sh
   curl -s https://lift.ankithans.com/.well-known/oauth-protected-resource/mcp
   curl -s https://lift.ankithans.com/.well-known/oauth-authorization-server
   curl -si -X POST https://lift.ankithans.com/mcp | grep -i www-authenticate   # resource_metadata=…
   ```
6. **Reviewer account on prod**: `REVIEWER_PASSWORD='…' node scripts/seed-reviewer.mjs --prod`
   ([reviewer-account.md](reviewer-account.md)).
7. **Try it as a user**: Claude → Settings → Connectors → Add custom connector → `https://lift.ankithans.com/mcp`;
   ChatGPT → https://chatgpt.com/plugins → **+** → **Add custom MCP server** with the same URL (including `/mcp`),
   authentication OAuth, then **Create as a plugin**.
   Sign in, allow, ask "what's my workout today?".
   Optional full check against prod (writes one body-weight entry to the reviewer account):
   `npm i --no-save @modelcontextprotocol/sdk && E2E_PASSWORD='…' node tools/mcp-oauth-e2e.mjs https://lift.ankithans.com`.
8. **Submit** with [claude.md](claude.md) and [openai.md](openai.md) once the store-readiness pages
   (`/privacy`, `/terms`, `/support`) are live and OpenAI individual verification is done.

Personal access tokens from Settings → AI access keep working exactly as before through all of this.
