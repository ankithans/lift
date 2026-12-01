# Listing copy (shared by both directories)

Publisher: Ankit Hans (individual). Product name as shipped: **Lift** (a working name; if it changes,
change it here, in `SERVER_INFO` in `convex/http.ts`, and in the consent screen's copy).

## Names and descriptions

| Field | Text | Length |
|---|---|---|
| Name | Lift | 4 |
| Short description (OpenAI, ≤ 30) | Strength log and day planner | 28 |
| One-liner (Claude, ≤ 200) | Your strength-training log and day planner: see today's workout, log sets and sessions, track records and body weight, and bend your day's time blocks when plans change. | 169 |

**Long description** (Claude ≤ 2,000; OpenAI ≤ 4,000):

> Lift is a strength-training log and a time-block day planner. Connect it to see and change your own
> training and your day without leaving the conversation.
>
> Training: see this week's program and today's workout with sets, reps and rest; start a session and log
> sets as you go, or record a finished workout in one message; look up an exercise's history and personal
> records; get weekly summaries and sets per muscle group; log body weight. Change the workout for one date
> ("make Friday a rest day this week") without touching your weekly program.
>
> Planner: read today's or this week's time blocks; add a block, move or change one, push the rest of the
> day back when you're running late, switch to a minimum day when energy is low, and close the day with
> what's first tomorrow. Blocks mirror to Google Calendar if you connected it in Lift.
>
> Health: if you connected WHOOP in Lift, ask about recovery, sleep and strain before planning a session.
>
> You sign in with your Lift account and choose what the app may see and change; you can turn off changes
> for any area, and disconnect at any time in Lift → Settings → AI access. Every change made through the
> connector is listed in Lift's activity log under the app's name. Lift needs a free Lift account
> (lift.ankithans.com); WHOOP and Google Calendar are optional.
>
> Limitations: Lift doesn't give medical advice, connect new services, delete workouts, or control music
> or display screens through this connector. Weights are kilograms.

(≈ 1,480 characters.)

## Category

- Claude (one to five): Health & Fitness, Productivity. If the portal's list differs, closest matches.
- OpenAI: Health & Fitness if offered, else Lifestyle; Productivity as a second choice.
- Data handling (Claude step 7): **own API**; **handles personal health data: yes** (WHOOP recovery,
  sleep, strain, heart rate; body weight); no sponsored content.

## Icon

- `public/icon-512.png`: 512 × 512 PNG, the mint Lift mark on its own square (no transparency
  needed). Also at `https://lift.ankithans.com/icon-512.png` and advertised in the MCP `serverInfo.icons`.
- OpenAI accepts PNG/JPEG/WebP/SVG, square, ≥ 48 px, ≤ 5 MiB: use the same file (and `public/icon.svg`
  where a vector is accepted). Brand colour: `#B8F4D0` (ink `#07110B`); dark variant not needed.

## URLs and contact

| | |
|---|---|
| MCP server URL | `https://lift.ankithans.com/mcp` (Streamable HTTP, JSON responses) |
| Auth | OAuth 2.1 (authorization code + PKCE S256), Client ID Metadata Documents and Dynamic Client Registration; public clients (`token_endpoint_auth_method: none`) |
| Website / documentation | `https://lift.ankithans.com` · setup help: `https://lift.ankithans.com/support` |
| Privacy policy | `https://lift.ankithans.com/privacy` |
| Terms of service | `https://lift.ankithans.com/terms` |
| Support | `https://lift.ankithans.com/support` and the support email the store-readiness chat puts on that page |

The privacy policy must name what the connector returns (see "Data the tools return" below);
coordinate with the store-readiness chat, which owns `/privacy`, `/terms`, `/support`.

## Data the tools return (for the privacy policy and OpenAI's data disclosure)

Name and email (`get_profile`), preferences (unit, week start, rest time, time zone), training program,
workouts with sets/reps/weights/notes, personal records, body measurements (weight, body fat, girths),
day-plan time blocks with titles and notes, titles of other Google Calendar events on a day (busy times,
when calendar is connected), WHOOP recovery, HRV, resting heart rate, SpO2, skin temperature, sleep,
strain and activities (when WHOOP is connected), and the activity log of changes. No passwords, tokens,
payment data or other people's data. Nothing is sold or used for advertising.

## Example prompts

1. What's my workout today, and what did I lift last time on those exercises?
2. Log this morning's session: bench press 3×8 at 80 kg, barbell rows 3×10 at 60 kg, pull-ups 3×12.
3. I'm running 30 minutes late. Push the rest of my day back.
4. How many sets per muscle group did I do this week? Is anything getting neglected?
5. Make this Friday a rest day, just this week.
6. My recovery is low today. Should I train hard, and what's on the plan?

## Demo video shot list (≈ 2 minutes, ChatGPT and Claude each)

1. **Connect** (20 s): in the client, add a custom connector with `https://lift.ankithans.com/mcp`. The
   Lift consent screen opens: app name and "Sends you back to chatgpt.com / claude.ai", the areas, a
   **Make changes** switch turned off and on, **Allow**. Back in the client, connected.
2. **Read** (20 s): "What's my workout today?" → `get_week` / `get_program_day` answer with the session.
3. **History** (15 s): "What are my personal records?" → `list_personal_records`.
4. **Write** (25 s): "Log this morning's session: …" → `search_exercises`, `log_workout`; the client
   shows the tool call; then open Lift on the web to show the workout in History.
5. **Planner** (20 s): "I'm 20 minutes late, push my day back" → `get_day_plan`, `shift_day`; show Today.
6. **One-off change** (15 s): "Make Friday a rest day this week" → `override_day`; Train shows Friday as rest.
7. **Control** (15 s): Lift → Settings → AI access shows the connected app and what it may do; the
   activity log shows the changes under its name; **Disconnect**; the next question in the client asks
   to reconnect.

Record with the reviewer account (`reviewer-account.md`) so the data matches what reviewers see.
