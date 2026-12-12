# App Store Connect · App Privacy draft for Lift

Candidate iPhone app `com.ankithans.lift` and its Convex backend, reviewed in source on 13 December 2026.
These are proposed answers. The operator still needs to check the signed app, extensions, services and
submission settings. Compare the [public policy](../../../public/privacy.html) and [Play draft](data-safety.md).

## Proposed answers

| Question | Draft |
|---|---|
| Collect data? | **Yes**, including optional features below |
| Linked to the user? | **Yes** for records saved against the Lift account |
| Purpose | **App Functionality**, including sign-in, sync, logging, review and sharing the person enables |
| Tracking | **No** proposed for Lift. Check third-party players and SDKs before deciding on tracking and the ATT prompt. |
| Privacy policy | https://lift.ankithans.com/privacy |
| Privacy choices | https://lift.ankithans.com/delete-account |

## Data to declare

| Type | What reaches Lift |
|---|---|
| Contact Info › Name, Email Address | Sign-in details from email, Apple or Google, display name, connected account email and email addresses entered for partner invitations. Google can supply an avatar URL. |
| Identifiers › User ID | Lift account and linked service IDs, including sign-in and WHOOP IDs. |
| Health & Fitness › Health | Birth date, sex, height, body measurements and targets. Meals, supplements, caffeine, alcohol and nutrition goals. Lab values, ranges, injuries, severity, status, provider and medical notes. Optional WHOOP recovery, HRV, heart rate, blood oxygen, temperature, respiration and sleep. |
| Health & Fitness › Fitness | Training goals, programs, exercises, sets, weights, reps, duration and records. WHOOP strain, activities and heart-rate zones if connected. |
| User Content › Photos or Videos | Progress images the person selects and uploads, with date, pose and notes. Lift stores the image files. |
| Financial Info › Other Financial Info | Optional Money accounts, institution, last digits, balances, income, transactions, UPI addresses and references, budgets, categories, splits, rules, statement imports, linked provider sessions and on-demand holdings. |
| Purchases › Purchase History | Spending and refunds, including merchants, dates, amounts and descriptions from manual entries, statements and bank alerts. |
| User Content › Emails or Text Messages | A personal iPhone Shortcut can send selected SMS alerts to Lift. See below for what persists and what needs a classification decision. |
| User Content › Other User Content | Selected statement files, planner blocks, calendar titles and times, tasks, Inbox items, habits, notes, journal, token names, partner and display settings. |
| Usage Data › Product Interaction | Activity and undo history, display activity, music library and playback details such as recent tracks when connected. |

## What the person controls

- **Photos and health.** The person picks an image or enters records. WHOOP sync is optional. Lift encrypts
  selected medical fields such as notes and lab results. Dates, record type and injury status remain readable.
  The candidate uses WHOOP's API for sync. No HealthKit integration was found.
- **Money.** Lift stages CSV, Excel and PDF rows on the server for review. PDF passwords are used to open
  the file. If original storage is enabled, the encrypted file is due for deletion after 30 days unless
  the person keeps it. The file and parsed records have separate lifetimes. Amounts, merchants and
  descriptions remain readable in the database. This is spending and budget tracking. Lift cannot initiate
  payments, move funds or place trades.
- **Bank alerts.** The iPhone app has no inbox access. The person sets up an automation with a revocable
  Shortcut key. The backend processes the forwarded text, sender and time when supplied. It saves a
  fingerprint, source, bank, time, status and parsed fields for review or transactions, without storing the
  full body in account records. Stopping the Shortcut leaves those records in place.
- **AI reading.** Off by default. For uncertain alerts the separate switch allows Lift to send Anthropic
  the date and up to 600 characters of text after masking long numbers. Names and amounts may remain.
  AI results require review. This does not require connecting an assistant.
- **Connected assistants.** With permission, assistant providers can receive records through Lift's tools.
  Training includes photo links. Activity records requests for photo links and partner data. Medical access can include labs and injuries. Write permissions can
  allow changes and deletion. Money tools only read saved data, including statement rows and alert summaries.
  Activity logs Money and medical reads. Revoking access stops future calls and leaves earlier copies with recipients.
- **Partners and screens.** Partners see names and categories enabled for them, including block, task and
  habit names, training, recovery, sleep, strain and calorie and protein totals. Photos, medical records,
  journal, notes and Money are outside those categories. Anyone with a wall or partner display link can
  see its contents without signing in. A partner can display information shared with them. Change sharing,
  remove a partner or revoke a link.
- **Banks and investments.** The app uses provider sign-in for on-demand Fold balances and Groww or
  Zerodha Kite holdings. Lift saves the provider, expiry and encrypted sign-in details or token. Pending
  sign-in expires after 10 minutes and session use is capped at 24 hours. The snapshot is displayed without
  adding transactions or keeping a snapshot history. Assistant tools cannot request it. Disconnect cancels
  pending sign-in or removes the Lift session. Saved transactions and provider-side permissions are separate.

## Export, deletion and disconnect

Settings → Account and [the deletion page](https://lift.ankithans.com/delete-account) offer export and
deletion. JSON includes readable health and Money records and file metadata. It omits photo and statement
file contents, sign-in secrets and bank or broker sessions. Deletion removes account records, sessions,
partner links, stored progress images and retained statements. Downloads and copies at other services can remain.

WHOOP disconnect clears synced readings. Music disconnect clears the connection and library cache. Calendar
disconnect tries to remove upcoming Lift events and synced details. Past events stay in Google Calendar.
Account deletion separately attempts revocation for Google Calendar, YouTube, WHOOP and Apple sign-in.
Check permissions at Spotify, financial providers and any provider reporting a failure.

## Operator review before submission

1. Compare the archive, app extensions and generated `PrivacyInfo.xcprivacy` files with this inventory.
   Check collected types, purposes, linkage, tracking domains, required-reason APIs, file picker access,
   diagnostics and device identifiers. Include any data the runtime or third parties collect.
2. Confirm the final categories for birth date and sex, invitation emails, financial identifiers, purchase
   history and uploaded documents. Check how to declare Shortcut messages, which a personal automation
   forwards, and on-demand bank or broker results. Verify actual consent screens and scopes.
3. Check Convex, Cloudflare, Resend, sign-in, exercise image requests, WHOOP, music and YouTube playback
   (including ads), Anthropic and authorized assistants. Confirm transfers, retention, backups, logs, AI terms
   and tracking decisions with the operators. Verify statement encryption configuration and cleanup.
4. Test export, file deletion, disconnect and revocation on the release candidate. Check the public URLs,
   publication date and review notes against the release. Provider mocks do not establish live access.

## Source checks

- Health and photos in `convex/core/{medical,nutrition,photos}.ts`, `convex/lib/vault.ts` and `convex/coaching.test.ts`.
- Money and alerts in `convex/money/{model,ingest,ai}.ts`, `convex/core/statements.ts`, `convex/moneyStore.ts`
  and `convex/moneyHttp.ts`. Provider sessions in `convex/moneyLinks.ts`, `convex/core/moneyLinks.ts`
  and `convex/money/{linkAuth,mcpRead}.ts`. See also `mobile/screens/money-links.contract`
  and `convex/moneyLinks.test.ts`.
- Sharing in `convex/partners/gate.ts`, `convex/partnersDisplay.ts`, `convex/screenView.ts` and `convex/lib/access.ts`.
- Export and erasure in `convex/lib/owned.ts`, `convex/account.ts`, `convex/core/account.ts` and `convex/account.test.ts`.
