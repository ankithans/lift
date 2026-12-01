# Reviewer demo account

Both directories test with a real account full of sample data, signed in without 2FA. Lift's is an
email-and-password account that needs no WHOOP, Google or phone.

| | |
|---|---|
| Login URL | `https://lift.ankithans.com/signin` → Continue with email (or the connector's sign-in, which opens the same page) |
| Email | `review@lift.ankithans.com` (no mailbox needed: Lift never emails it) |
| Password | chosen by Ankit, 12+ characters, given to reviewers in the portal's credentials form or by email; never committed |
| MFA | none |
| Data | Upper/Lower program (4 days a week), the last three weeks of workouts on those days (about 12, with sets and weights), 8 body-weight entries, starter planner areas with a gym slot, and two blocks on the seed day |
| Time zone | America/Los_Angeles |

## Seed it

From the repo root, with the deployment's functions deployed (they ship in this PR):

```sh
# dev (the deployment in .env.local)
REVIEWER_PASSWORD='…' node scripts/seed-reviewer.mjs

# production: the one command, after the production deploy, with Ankit's go-ahead
REVIEWER_PASSWORD='…' node scripts/seed-reviewer.mjs --prod
```

It signs the account up (or checks the password if it exists), then runs `reviewer:seed`
(`convex/reviewer.ts`) through `npx convex run`. Running it again adds nothing twice (workouts are keyed
by date), and refreshes nothing it already made; run it again a few days before review to add the
latest days' workouts. `REVIEWER_EMAIL` overrides the address. The script refuses the production URL
without `--prod`.

Tested on a local Convex backend running this branch: first run created the account and 12 workouts,
the second added 0.

## What reviewers can try

Everything in the directory tool set: today's workout, history and records, logging sets or a whole
workout, body weight, day plan changes. Writes go into this account only.
