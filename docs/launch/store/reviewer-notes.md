# App Review notes and Play "App access" instructions (Lift 1.0.0)

The text in the code blocks is meant to be pasted: App Store Connect → App Review Information → Notes, and Play
Console → App content → App access. The notes field takes 4000 characters; the block below is about 3,100.

## Needs Ankit / legal skim

1. **BLOCKER: Sign in with Apple (guideline 4.8).** The pairing page lets people sign in with Google.
   Under 4.8, an app that offers a third-party login for the primary account must also offer a login that
   limits data to name and email, lets people hide their email, and doesn't track. Lift's own email+password
   doesn't let people hide their email, so it doesn't count. A sibling chat is adding Sign in with Apple. **Don't
   submit until it's deployed to production** and appears on `/signin` inside the in-app browser. The native
   sign-in screen also says "You approve this phone on the web, signed in with Google" (`mobile/app.contract`,
   `SignIn`). Change that to mention Apple and email too, or a reviewer may read it as Google-only.
2. **BLOCKER: Account deletion (5.1.1(v)) and the Play delete-account URL.** Settings → Account → Delete account
   (web and app) and `https://lift.ankithans.com/delete-account` are on `launch/accounts`, not in this branch.
   Accounts can be created during pairing (email sign-up on `/signin`), so in-app deletion is mandatory.
   Check the menu path below against the shipped build.
3. **The demo account must be prepared before submitting** (steps below). Without a program, the web app
   sends a fresh account to `/welcome` before returning to `/pair/<code>` (`src/routes/_app.tsx`), which adds
   steps and can confuse a reviewer. Set the password in App Store Connect and Play Console only, never in
   this repo.
4. **Is the email-only path enough?** Reviewers often try "Sign in with Google" in the in-app browser. Google
   blocks embedded WebViews but allows SFSafariViewController / ASWebAuthenticationSession and Custom Tabs.
   Confirm `@exact/in-app-browser` uses those, and test Google sign-in on a real device before submitting.
5. **AI connector wording.** The notes describe bearer-token access, which is what this branch has. If the
   OAuth connector branch (`launch/mcp-oauth`) ships first, update that paragraph.

## Prepare the demo account (before submission)

1. On production, create `review@lift.ankithans.com` with email + password at https://lift.ankithans.com/signin
   → "Create an account". Use a strong password, stored only in the store consoles.
2. Finish onboarding: choose a program template (e.g. 4-Day Upper / Lower) and the unit.
3. Add some history: 3 or 4 finished workouts over the past two weeks, a few body-weight entries, and a usual
   week (Rhythm) with blocks, so Today, Plan, Progress and History aren't empty.
4. Leave WHOOP, Google Calendar, Spotify and YouTube **disconnected**. Reviewers shouldn't need third-party
   accounts, and a connected account would expose someone's real data.
5. Optionally create one API token named "App Review" so the AI access screen shows a row. It can be revoked
   after review.
6. Make sure the account has no 2FA or email verification step that would block a reviewer.
7. Don't delete this account after review: Apple re-uses it for every update.

## App Store: App Review Information

- Sign-in required: **Yes**
- User name: `review@lift.ankithans.com`
- Password: `<set before submission>`
- Contact: Ankit Hans, with phone and email in the App Store Connect fields (not stored here)

### Notes (paste)

```
WHAT LIFT IS
Lift is a strength-training log and a day planner. You follow a program, log sets (weight, reps, reps in reserve) with a keypad and rest timer, and plan your day as time blocks. The same account works on the web at lift.ankithans.com.

HOW TO SIGN IN (demo account, about 30 seconds)
The app signs in by pairing with the web account instead of a password form inside the app:
1. Open Lift and tap "Sign in". The app shows an 8-character code and opens lift.ankithans.com/pair/<code> in an in-app browser.
2. On the sign-in page, use the email form (not Google or Apple): enter review@lift.ankithans.com and the password above, then tap Sign in.
3. You land on "Connect a device" showing the same code. Tap "Connect".
4. Close the browser. The app finishes signing in by itself within a few seconds.
If the code expires (10 minutes), tap "Sign in" again for a new one. Sign in with Apple and Google are also offered on the same page.

WHERE TO LOOK
- Train: today's session; tap Start to log sets. Finishing a set starts the rest timer, which also shows as a Live Activity (Lock Screen / Dynamic Island).
- Today and Plan: the day's time blocks, clock faces, "Adjust the day".
- Progress and History: past sessions, records, body weight.
- Settings: profile, connections, AI access, display screen, Sign out.

ACCOUNT DELETION
Settings → Account → Delete account. It asks for confirmation, then erases the account and all its data and revokes connected services. The same is available at lift.ankithans.com/delete-account.

OPTIONAL CONNECTIONS (you can skip them)
Google Calendar, WHOOP, Spotify and YouTube are optional and need the reviewer's own account with those services, so the demo account leaves them disconnected. The app works fully without them. Each opens the provider's own consent page in the in-app browser. Spotify playback control needs Spotify Premium and the Spotify app on the device (it uses Spotify Connect). WHOOP needs a WHOOP membership. Lift only reads WHOOP data.

WIDGETS, LIVE ACTIVITIES, CONTROLS
- Home and Lock Screen widgets: Now & Next, Today's plan, Next Session, Workout plan, Training Week, Body Weight, Clock, and Readiness and Sleep (these two show WHOOP data, so they have nothing to show on the demo account).
- Live Activity: the current set or rest countdown during a workout.
- Control Center controls (iOS 18+): Start workout, Block done, Rest +30 s, Log weight.

AI ASSISTANTS (MCP)
Lift has a Model Context Protocol endpoint at https://lift.ankithans.com/mcp, so a person's own AI assistant (for example Claude Code or Codex) can read and update their training and plan. Access needs a token the person creates on the web. In the app, Settings → AI access lists tokens and can revoke them. Every change an assistant makes is recorded in the person's activity log. No AI model runs inside the app, and the app sends no data to AI providers unless the person connects an assistant.

PRIVACY
No ads, no analytics or tracking SDKs, no IDFA. Notifications are local only (rest timer, live workout, plan reminders). Lift does not use HealthKit.
```

## Google Play: App access (paste)

Play Console → App content → App access → "All or some functionality in my app is restricted" → Add
instructions:

- Name: `Demo account (email sign-in)`
- Username: `review@lift.ankithans.com`
- Password: `<set before submission>`
- "Any other information required to access your app":

```
Lift signs in by pairing with its web account:
1. Open Lift and tap "Sign in". The app shows a code and opens lift.ankithans.com/pair/<code> in a browser tab.
2. On the sign-in page, use the email form with the username and password above (not Google), and tap Sign in.
3. On "Connect a device", tap "Connect", then return to the app. It signs in within a few seconds.
The code lasts 10 minutes; tap "Sign in" again for a new one.
No other accounts are needed. Google Calendar, WHOOP, Spotify and YouTube are optional connections that need the reviewer's own accounts and can be skipped. Account deletion: Settings → Account → Delete account, or https://lift.ankithans.com/delete-account.
```

Play: tick "No other information is required" for location, subscription and 2FA. The account must stay valid
for every later review.

## Guidelines a reviewer may raise, and the answers

| Guideline | Risk | Status / answer |
|---|---|---|
| **4.8 Login Services** | Google sign-in is offered without an equivalent privacy-preserving option | **Blocker until Sign in with Apple ships** (Needs Ankit #1) |
| **5.1.1(v) Account deletion** | The app allows account creation (email sign-up in the pairing flow) | **Blocker until in-app deletion ships** (Needs Ankit #2). It must be in the app, not only on the web, and must delete the account, not just deactivate it. |
| 2.1 App completeness | The reviewer can't sign in, or sees empty screens | Demo account prepared with data; pairing steps spelled out above |
| 4.0 Design (sign-in in a browser) | Apple rejects apps that send people to **Safari** to sign in | Pairing opens an **in-app** browser sheet, never Safari. Confirm `@exact/in-app-browser` doesn't hand off to Safari. |
| 2.3.7 / 5.2.1 | Third-party names (WHOOP, Spotify, YouTube, Google) | Used descriptively only, with a non-affiliation line; not in keywords |
| 5.2.2 / 5.2.1 Third-party content | Built With Science exercise text and images | **Needs Ankit's licence confirmation** (`ratings-and-compliance.md`) |
| 5.1.3 Health data | Body measurements and WHOOP data | Not used for ads or sold, not stored in iCloud; disclosed in the privacy policy and on the label; no HealthKit |
| 2.5.4 / background | Live Activities and local notifications | Local scheduling only, no background audio or location modes. Check the built Info.plist has no unused `UIBackgroundModes`. |
| 4.2 Minimum functionality | n/a | Native UI throughout, not a wrapped website |
| 2.4.1 iPad | `deviceFamily` includes iPad but the layout is phone-only | Decide before submitting (`ratings-and-compliance.md` #6) |
