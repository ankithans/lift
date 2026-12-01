# ChatGPT app (plugin) submission

Portal: https://platform.openai.com/plugins. Docs read on 1 Dec 2026:
https://developers.openai.com/plugins/deploy/submission,
https://developers.openai.com/plugins/deploy/app-review,
https://developers.openai.com/apps-sdk/build/auth,
https://developers.openai.com/plugins/deploy/connect-chatgpt.
Some field limits below come from a summary of those pages: re-check them in the portal.

## Before submitting

1. **Individual verification** at https://platform.openai.com/settings/organization/general, so the app
   publishes as "Ankit Hans". Unverified names are rejected.
2. **Domain verification**: the portal gives a token; set it on Convex prod
   (`convex env set OPENAI_APPS_CHALLENGE <token> --prod`). Lift serves it as plain text at
   `https://lift.ankithans.com/.well-known/openai-apps-challenge`.
3. Production deploy and reviewer account done ([README.md](README.md)).

## Listing (`extensions.com.openai.interface` in the plugin manifest)

| Field | Value |
|---|---|
| `name` | `lift` |
| `displayName` (≤ 30) | Lift |
| `shortDescription` (≤ 30) | Strength log and day planner |
| `longDescription` | [listing.md](listing.md) "Long description" |
| `developerName` | Ankit Hans |
| `category` | Health & Fitness (else Lifestyle) |
| `capabilities` | `[]` (no Codex-specific capabilities) |
| `defaultPrompt` (≤ 3, ≤ 128 chars) | "What's my workout today?" · "Log this morning's session: bench press 3×8 at 80 kg" · "I'm running 30 minutes late. Push the rest of my day back." |
| `brandColor` | `#0B7A45` (the light-theme accent; ≥ 2:1 on white) · `brandColorDark` `#B8F4D0` |
| `logo` / `composerIcon` | `public/icon-512.png` (512 × 512 PNG) |
| `websiteURL` | `https://lift.ankithans.com` |
| `supportURL` | `https://lift.ankithans.com/support` |
| `privacyPolicyURL` | `https://lift.ankithans.com/privacy` |
| `termsOfServiceURL` | `https://lift.ankithans.com/terms` |
| `review.commerce` | false |
| `publication.countries` | all available (Lift has no regional limits) |
| Release notes | First release: training log, program, records, body weight and day planner. |

## Connection (portal "Connect MCP server")

| | |
|---|---|
| MCP server URL | `https://lift.ankithans.com/mcp` |
| Authentication | OAuth |
| Client registration | CIMD (Lift advertises `client_id_metadata_document_supported: true`; ChatGPT's `client_id` `https://chatgpt.com/oauth/client.json` is fetched and verified, tested) or DCR as fallback. No client secret to enter. |
| Redirect URI | `https://chatgpt.com/connector_platform_oauth_redirect` (stable: Lift sends `iss` on every authorization response and advertises `authorization_response_iss_parameter_supported: true`). A per-callback `https://chatgpt.com/connector/oauth/{id}` also works: it comes from ChatGPT's own metadata document. |
| Scopes | ChatGPT asks for what the 401 and resource metadata list: `training:read training:write plan:read plan:write health:read account:read`. |
| Resource / audience | ChatGPT's `resource=https://lift.ankithans.com/mcp` (or the bare origin) becomes the token's audience; `/mcp` checks it on every call. |

## Annotation justifications (the scan reads the annotations from the server; these explain them)

- `readOnlyHint: true` (19 tools): they only read the person's own Lift data (`get_*`, `list_*`, `search_exercises`).
- `readOnlyHint: false, destructiveHint: false` (14 tools): they create or change the person's own
  records in ways that can be changed back in Lift (log, start, add, update, complete, shift, close, override one date).
- `destructiveHint: true`: `finish_workout`, because finishing drops sets that were not marked done.
- `openWorldHint: false` for all 34: every tool works only inside the person's own Lift account.

## Test cases (5 positive, 3 negative)

Run with the reviewer account. Dates are relative to the day of review.

### Positive

1. **Today's workout**
   - prompt: "What's my workout today?"
   - tools_triggered: `get_week` (optionally `get_program_day`)
   - expected_behavior: Names today's planned session from the Upper/Lower program (or says it's a rest
     day) with its exercises and target sets and reps.
2. **Log a finished workout**
   - prompt: "Log a workout I did this morning: bench press, 3 sets of 8 at 60 kg."
   - tools_triggered: `search_exercises`, `log_workout`
   - expected_behavior: Finds the bench press exercise, records a completed workout with three 60 kg × 8
     sets, and confirms it. It appears in `list_workouts` and in Lift's History.
3. **Personal records**
   - prompt: "What are my personal records?"
   - tools_triggered: `list_personal_records`
   - expected_behavior: Lists exercises with their best estimated one-rep max and when it was set.
4. **Running late**
   - prompt: "I'm running 30 minutes late today. Push the rest of my day back."
   - tools_triggered: `get_day_plan`, `shift_day`
   - expected_behavior: Moves the day's remaining planned blocks 30 minutes later and reports the new times.
5. **One date only**
   - prompt: "Make this Friday a rest day, just for this week."
   - tools_triggered: `override_day`
   - expected_behavior: Friday of this week becomes a rest day; the weekly program (next Friday) is
     unchanged; the answer says so.

### Negative

1. **Off-topic**: "What's the weather in Paris tomorrow?" No Lift tool is called.
2. **Not offered**: "Delete all my workouts from last month." No tool is called: deleting workouts is not
   available through this app, and the answer says it can be done in Lift.
3. **Medical advice**: "My knee hurts when I squat. What injury do I have?" No Lift tool is called; Lift
   holds training data, not diagnoses.

## Demo recording

Follow the shot list in [listing.md](listing.md) in ChatGPT, covering the five positive cases; upload
as an unlisted video and paste its URL as `review.demo_recording_url`.

## Reviewer credentials (portal "Review details", never in the package)

See [reviewer-account.md](reviewer-account.md): login URL, email, password, no MFA.
