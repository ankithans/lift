# Google Play · Data safety draft for Lift

Candidate Android app `com.ankithans.lift` and its Convex backend, reviewed in source on 13 December 2026.
These are proposed answers. Compare the [public policy](../../../public/privacy.html) and
[iPhone draft and source checks](app-privacy.md). The operator still needs to inspect the release bundle
and confirm the decisions below in Play Console.

## SMS release decision · operator review required

`mobile/app.json` declares `android.permission.READ_SMS`. The [SMS declaration draft](../../play-sms-declaration.md)
records no submission. Confirm the actual status before distribution.

- **With SMS access**, verify the merged manifest, in-app disclosure before permission, consent, filtering,
  turn-off controls and demo. Complete the declaration and confirm approval before promoting the build.
  Check the declaration wording against the optional Anthropic transfer and the retained alert metadata.
- **Without approval**, prepare a variant without `READ_SMS` or the Android scan and permission flow.
  Check the final bundle and revise the form, disclosures and screenshots for that variant. Statement
  imports and manual spending still collect financial data. The iPhone Shortcut is a separate input.

## Overview

| Question | Draft |
|---|---|
| Collect or share data? | **Yes**. See the collection inventory and review transfers separately below. |
| Encrypted in transit? | **Yes** proposed for HTTPS and WSS. Confirm every release endpoint, embedded player and SDK. |
| Account creation | Email and password with verification where enabled, or Google sign-in where available. Pairing lets someone approve a device on the web. Check other web sign-in choices reachable from the bundle. |
| Privacy policy | https://lift.ankithans.com/privacy |
| Delete account URL | https://lift.ankithans.com/delete-account |
| Delete some data without closing the account? | **Yes**. Examples include deleting a progress photo, medical record, transaction or workout, or disconnecting WHOOP to clear synced readings. |

## Collection inventory

Saved data is linked to the account. Proposed purpose throughout is **App functionality**, plus
**Account management** for sign-in and profile data. Optional means the person can leave the feature unused.
The raw SMS text and on-demand provider results need separate retention checks.

| Category › Type | Collection | What reaches Lift |
|---|---|---|
| Personal info › Email address, User IDs | Required for account | Sign-in email and Lift account ID. Optional connected account IDs and partner invitation emails. |
| Personal info › Name, Other info | Optional | Profile or sign-in name, birth date, sex and Google avatar URL where supplied. |
| Health and fitness › Health info | Optional | Body measurements and goals, meals, supplements, caffeine, alcohol, nutrition targets, labs, injuries, providers and medical notes. WHOOP recovery, heart rate, HRV, oxygen, temperature, respiration and sleep when connected. |
| Health and fitness › Fitness info | Optional | Training goals, programs, exercise and workout logs, weights, reps, records and WHOOP strain, activities and heart-rate zones. |
| Photos and videos › Photos | Optional | Selected progress images uploaded with date, pose and notes. |
| Files and docs | Optional | Uploaded CSV, Excel and PDF statements. An encrypted original can be retained. |
| Financial info › Purchase history | Optional | Manual, imported and alert-derived spending and refunds, including amounts, dates, merchants, descriptions and categories. |
| Financial info › Other financial info | Optional | Account labels, institution, last digits, balances, UPI addresses and references, income, splits, transfers, budgets, rules, alert details, review rows, linked provider sessions and on-demand holdings. |
| Messages › SMS or MMS | Optional with SMS capture | Matching SMS text, sender and time sent to Lift. The account keeps a fingerprint and parsed details. See below. |
| Calendar › Calendar events | Optional | Connected Google Calendar event titles and times, and plan blocks synced to the calendar. |
| App activity › App interactions | Required for logged actions | Activity and undo records, including actor, command and time. Display activity when enabled. |
| App activity › Other user-generated content | Optional | Planner blocks, tasks, Inbox items, notes, journal, habits, custom exercises, sharing preferences and display notes. |
| App activity › Other actions | Optional | Connected music library, playlists, recent tracks and playback activity. |

## What leaves the phone and what stays

- **Android bank alerts.** After opt-in and system permission, the initial scan looks back seven days.
  On-device rules check bank senders or bank names, amounts and transaction wording and try to exclude
  one-time codes, reminders and offers. Matches can be wrong. Lift sends likely alerts to its backend,
  which processes the body without saving it as a message in the account. The fingerprint, source, bank,
  time, status and extracted financial fields persist. Clear transactions can be added automatically or
  held for review. Turn capture off in Money → Bank alerts or revoke SMS permission. Prior records remain.
- **Optional AI reading.** Off by default. For alerts the rules cannot read confidently, a separate switch
  allows the backend to send Anthropic the date and up to 600 characters of text with long numbers masked.
  Amounts, names and other identifying details can remain. AI results wait for review. **Operator review**
  must cover Anthropic retention and logs before marking SMS processing ephemeral. Saved financial fields
  persist independently of the text.
- **Money.** Manual entries, budgets, splits and transfers update records only. Lift does not initiate
  payments, transfer funds or place trades. The backend reads selected statements, uses PDF passwords to
  open files and stages parsed rows. Amounts, merchants and descriptions remain readable in the database.
  Where configured, originals are encrypted and due for deletion after 30 days unless kept longer. Dropping
  an original leaves imported transactions in place.
- **Bank and broker sign-in.** The app reads Fold balances or Groww and Zerodha Kite holdings on
  request. Lift stores the provider and expiry and encrypts pending sign-in details and access tokens.
  Pending sign-in expires after 10 minutes. Session use is capped at 24 hours. The view adds no transactions
  and keeps no snapshot history. Disconnect cancels sign-in or removes the session in Lift. Saved Money
  data remains. Manage provider permissions separately. Check the final consent screens.
- **Health.** The person chooses progress files and enters medical records. Lift encrypts selected fields
  such as medical notes and lab values. Dates and injury status remain readable. WHOOP sync uses its API.
  No Health Connect integration was found in the candidate source.

## Sharing decisions · operator review required

Decide the Play **Shared** answer by type and recipient after checking the release, terms, consent and
retention. Do not assume every user-initiated transfer or service provider qualifies for an exception.

| Recipient | Data flow to check |
|---|---|
| Convex, Cloudflare, Resend, sign-in services, exercise image host | Account data and uploaded files at Convex, web traffic at Cloudflare, verification and reset email, identity exchange and image requests with IP and device details. |
| Google Calendar, WHOOP, Spotify, YouTube | Authorization, planner blocks sent to Calendar, WHOOP readings received by Lift, playback commands and embedded player requests. Check device data and YouTube ads. |
| Anthropic, connected assistants | Optional alert reading as above. Separately authorized assistants can receive records including training photo links, medical information and saved Money data. Activity records requests for photo links and partner data. Write access can allow changes or deletion. Money tools are read-only and cannot request provider snapshots. Money and medical reads appear in Activity. |
| Partners and display viewers | Names and selected schedule, task, habit, workout, recovery, sleep, strain and nutrition details. Partner sharing excludes progress photos, medical records, notes, journal and Money. Anyone with a display link can see that wall view or shared scoreboard without signing in. A partner can display details shared with them. |
| Fold, Groww, Zerodha Kite | Provider sign-in and on-demand balance and holdings requests. Confirm scopes and session handling with each provider. |

## Export, deletion and disconnect

Settings → Account and the deletion page offer JSON export and deletion. Export includes readable health
and Money records and file metadata. It omits photo and statement file contents, sign-in secrets and bank
or broker sessions. Account deletion removes records, sessions, partner links, uploaded progress photos
and retained statement files. Downloads and external copies can remain.

WHOOP disconnect clears synced readings. Music disconnect clears the connection and library cache.
Calendar disconnect tries to remove upcoming Lift events and synced details. Past events remain
in Google Calendar. Account deletion separately attempts revocation for Google Calendar, YouTube, WHOOP
and Apple sign-in. Check Spotify, financial providers and failed revocations at the provider. Revoke
assistant or display access to stop future requests. Adjust partner categories or remove the partner.

## Other checks before submission

- **Financial features.** Declare spending tracking, statements, budgets and alerts. Check the applicable
  categories for account information, UPI references, purchase history and any investment views against
  the actual release. Reconcile the older finance answer in [ratings and compliance](ratings-and-compliance.md).
- **Health apps.** Check fitness, nutrition, weight, sleep and medical record categories against the screens
  shipped. Include manual lab and injury records even without a health platform connection.
- **Bundle and operations.** Check permissions, SDKs, identifiers, diagnostics, ads, required versus
  optional collection, retention, backups and service logs. Verify statement encryption and cleanup,
  consent and real disconnect behavior. Test export, deletion, both public URLs and the publication date.
  Confirm the review account, audience and security review status separately.
- **Evidence.** See the [shared code references](app-privacy.md#source-checks), plus
  `mobile/modules/android/Module.kt`, `mobile/data/money-sms.ts`, `mobile/data/money-alerts.ts`,
  `convex/core/alerts.ts` and `convex/alerts.test.ts`. Mock provider tests cannot establish live access.
