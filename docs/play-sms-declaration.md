# Google Play: the SMS permission declaration for bank alerts

Lift's Android app asks for `READ_SMS` (finance track F3, `docs/finance-track.md`) so it can add transactions from
the alerts a person's bank sends by SMS. Google Play restricts SMS permissions: an app may hold one only for a
permitted use, declared in Play Console's **Permissions Declaration Form** and approved before release. This page is
the text to submit. **Nothing here has been submitted.** Ankit submits it from Play Console.

## Before uploading a build with `READ_SMS`

1. Play Console → Lift → **App content** → **Sensitive app permissions** → **SMS and Call Log permissions** →
   start the declaration (it opens when an uploaded bundle declares an SMS permission; upload to an internal track
   first, which Play holds until the declaration is reviewed).
2. Fill it in with the answers below. Attach the demo video (below).
3. Keep the privacy policy's bank-alert section live (`public/privacy.html#sms`, lift.ankithans.com/privacy).
4. Update **Data safety**: Financial info → "Purchase history / Other financial info": collected, not shared,
   optional, processed ephemerally for the SMS text (only parsed fields are stored), encrypted in transit, deletable.
   Messages → "SMS or MMS": collected (only bank alerts the user opts in to), not shared, optional, not stored.
5. Wait for approval before promoting beyond internal testing. If it is refused, ship the Android build without
   `READ_SMS` (drop it from `mobile/app.json` `host.android.permissions`); the iPhone Shortcut and the alert
   endpoint keep working, and Android people can import statements.

## The form

**Which permissions?** `READ_SMS` only. Lift does not request `RECEIVE_SMS`, `SEND_SMS`, `READ_CALL_LOG` or any
call log permission. (Lift checks for new alerts when the person opens Money or taps "Check now"; it does not run in
the background and does not intercept messages as they arrive.)

**Core functionality / permitted use:** *SMS-based money management* — "Apps that track and manage budgets"
(the exception listed under "Financial features" in the SMS and Call Log permissions policy).

**Is this the app's core functionality?** Yes. Lift is a personal life organiser whose Money section tracks the
person's spending and budgets. Recording bank transactions automatically from the person's bank alert SMS is the
feature that keeps the budget current; without it the person must import a statement by hand.

**Describe how the app uses the permission (≤ 500 characters):**

> Lift tracks your spending and budgets. With your permission, it reads SMS alerts from your banks (sender IDs such
> as HDFCBK, ICICIB, SBIUPI) to record each debit and credit as a transaction. On the phone, Lift keeps only
> messages from known bank senders that describe money moving; OTPs, offers and personal messages are never sent.
> The amount, date, account's last 4 digits and merchant are stored; the SMS text is not. Off by default.

**Why can't the app work without it / alternatives considered:** The SMS Retriever and User Consent APIs are for
one-time codes to the app's own server and cannot read existing bank alerts. Account Aggregator access needs a
licensed partner. Statement import (which Lift already offers) is manual and weeks late, which defeats budgeting.

**User-facing disclosure (prominent disclosure, shown before the system prompt):** Money → Bank alerts on Android
shows "What Lift reads" with four bullet points and an **Allow SMS access** button; the permission is requested only
when that button is tapped. Text (`mobile/screens/money-alerts.contract`):

- Only messages from your banks' sender IDs (like HDFCBK or ICICIB), or naming a bank. Messages from people are
  never read.
- Of those, only alerts that look like money moving (debited, credited, spent) leave your phone. OTPs, offers and
  reminders stay on it.
- Lift reads each alert once to find the amount, account and merchant. The message itself is never kept.
- Turn it off here, or remove SMS access in Android Settings, at any time.

**Data handling:** sent over TLS to Lift's backend (Convex). The message text is parsed in memory and dropped; only
parsed fields are stored, under the person's account, covered by account export and deletion. An optional AI reader
(off by default, separate switch) sends an unrecognised alert with long numbers masked to Anthropic; disclosed in the
switch's text and the privacy policy.

**Demo video (≤ 90 s, unlisted YouTube link in the form):** open Lift → Money → Bank alerts; show the disclosure;
tap Allow SMS access; the system dialog; allow; "Check now"; a bank alert appears as a transaction in Money; show
Turn off. Record it on the test phone with a test bank alert (send one to the emulator with
`adb emu sms send HDFCBK "Sent Rs.250.00 From HDFC Bank A/C *1234 To SWIGGY On 28/11/26 Ref 433212345678"`).

## Policy notes

- Policy: Google Play "Use of SMS or Call Log permission groups"
  (https://support.google.com/googleplay/android-developer/answer/10208820) and its list of exceptions
  (https://support.google.com/googleplay/android-developer/answer/9047303).
- Prominent disclosure and consent: https://support.google.com/googleplay/android-developer/answer/11150561.
- Lift must not use SMS data for ads, credit decisions or selling it, and must not use it outside the declared feature.
- A non-default SMS handler may not request `SEND_SMS`/`WRITE_SMS`; Lift requests neither.
