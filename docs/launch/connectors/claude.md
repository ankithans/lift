# Claude connector directory submission

Portal: https://claude.ai/directory/manage → Submit new → MCP connector. Docs read on 1 Dec 2026:
https://claude.com/docs/connectors/building/submission,
https://claude.com/docs/connectors/building/review-criteria,
https://claude.com/docs/connectors/building/authentication,
https://claude.com/docs/connectors/building/testing.

Copy for every text field is in [listing.md](listing.md).

| Step | Field | Lift's answer |
|---|---|---|
| 1 Connection | Server URL | `https://lift.ankithans.com/mcp` (one URL for everyone) |
| 2 Tools | Synced from the server | 34 tools for OAuth connections, each with a title and `readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint` ([tools.md](tools.md), "Directory set"). 19 read, 15 write; `finish_workout` is the one destructive tool (it drops sets not marked done). |
| 3 Listing | Name / one-liner / description | [listing.md](listing.md) |
| | Categories | Health & Fitness; Productivity |
| | Documentation URL | `https://lift.ankithans.com/support` (must explain: add the connector, sign in, choose access, disconnect) |
| | Privacy policy URL | `https://lift.ankithans.com/privacy` |
| | Support contact | from `/support` (store-readiness chat) |
| | Icon | `public/icon-512.png` |
| | URL slug | `lift` (permanent once published) |
| 4 Use cases | Primary | Logging workouts and sets by message; checking today's program and past performance; planning and bending the day's time blocks; checking recovery before training |
| | Prerequisites | A free Lift account (sign up on the consent screen). WHOOP and Google Calendar optional, connected inside Lift. |
| | Reads or writes | Both |
| 5 Company | Name / website / contact | Ankit Hans (individual) · `https://lift.ankithans.com` · Ankit's email |
| 6 Authentication | Requirement | Always required |
| | Method | OAuth (`oauth_cimd` and `oauth_dcr` both work; Claude uses CIMD because Lift advertises `client_id_metadata_document_supported: true` and `none`). No Anthropic-held credentials needed. |
| 7 Data handling | API | Own first-party API |
| | Personal health data | Yes (WHOOP recovery, sleep, strain, heart rate; body measurements) |
| | Sponsored content | No |
| 8 Test & launch | Every tool run | Yes: `tools/mcp-oauth-e2e.mjs` (MCP SDK + Inspector CLI) and a custom connector in Claude. Reviewer access by email on request ([reviewer-account.md](reviewer-account.md)); never put credentials in the portal. |
| 9 Compliance | Seven acknowledgments | All true for Lift: no money movement, no AI media generation, descriptions don't steer the model, no conversation data collected beyond tool arguments, public docs exist |

## Review criteria, checked

- **Titles and hints on every tool**: yes, enforced by `convex/tools/annotations.test.ts` in the gate.
- **Tool names ≤ 64 characters**: longest is `start_program_from_template` (27).
- **Read/write separation**: each tool does one thing; no generic request tool.
- **Descriptions say what the tool does, not how Claude should behave**: server instructions were
  rewritten as facts about the tools; the phrases "Only when the user asks", "Confirm with the user
  first" and a nudge to suggest another tool were removed from descriptions.
- **Actionable errors**: tool errors return the sentence Lift shows people (e.g. "args.date is
  required", "This connection needs the training:write permission…"), never a bare 500.
- **Responses sized to the request**: lists are paginated or capped (`list_workouts` pages, `get_whoop`
  ranges).
- **No conversation data beyond the tool's need**; no access to Claude's memory or files.
- **Callback**: `https://claude.ai/api/mcp/auth_callback` (and `claude.com`) is accepted from Claude's
  metadata document; Claude Code's loopback callback works on any port.
- **401 with `resource_metadata`**, PRM `resource` exactly `https://lift.ankithans.com/mcp`, issuer first
  in `authorization_servers`, `code_challenge_methods_supported: ["S256"]`, token endpoint form-encoded
  with 415 otherwise, `invalid_grant` for dead refresh tokens, rotation for public clients.
- **Latency**: discovery and token endpoints answer from Convex in well under a second (limit 10 s).
- **Egress**: nothing in front of lift.ankithans.com blocks Anthropic's `160.79.104.0/21`.
