# The finance track: money in Lift, India first

Money is the life OS's first sensitive module (`docs/life-os.md`). This track builds it in seven
batches, each one merge-ready on its own: Convex schema and commands, the native app's screens, a
Today card or Daily Brief line, tests and the gate green, screenshots in both themes.

## Ground rules (every batch)

- **Sources we may use:** bank and card statements a person uploads (CSV, XLS/XLSX, PDF), bank SMS
  alerts (F3: Android with `READ_SMS` under Play's SMS-based money management exception, iPhone through a
  Shortcut the person adds), a forwarding address for bank alert emails (F3b), manual entry. **Not:**
  Account Aggregator (needs a licensed FIU partner), the Gmail API (restricted scope, a paid yearly security
  review). A batch that needs one of these stops and asks.
- **Amounts are integer paise** (`amountPaise: v.int64()`-safe integers stored as `v.number()`,
  checked with `Number.isSafeInteger`), never floats. Parsing goes from the statement's text to
  paise without a float in between. INR is shown the Indian way: ₹1,23,456.78.
- **Masked account numbers only.** We store and show the last four digits (`•• 4321`); a full
  number in a file is masked on parse and never written.
- **Agents are read-only on money.** Every money command declares `access('money', 'read')`; a
  write for agents needs `agentWriteOptIn` with a reason and Ankit's go-ahead. An agent's read of a
  money tool is logged to `activity` (what was read, never the data).
- **Nothing sensitive in logs, errors, notifications, widgets or the wall screen** without an
  opt-in. Raw statement contents never reach a log line or an error message.
- **Every batch feeds Today / the Daily Brief.**
- **UX:** native first (iOS, Android and the web build of `mobile/`), dark and light, empty states
  with a next step, before/after screenshots in the PR, a Mobbin reference for a new surface.
  The web app (`src/`) follows in F2 for the list and Today card (life-os rule 7).

## Batches

### F1 — Foundation: accounts, transactions, statement import (done, PR #6)

- Schema: `accounts` (bank, kind, masked last four), `transactions` (paise, direction, date,
  merchant, VPA, category, dedup hash, source), `categories`, `categoryRules`, `statements`
  (parse status, counts, file hash, retention), `statementLines` (staged rows awaiting review).
- Indian default categories and rules (Swiggy/Zomato → Food delivery, BigBasket/Blinkit/Zepto →
  Groceries, NACH/ECS EMI → EMI, SIP/Groww/Zerodha → Investments, Airtel/Jio/BESCOM → Bills, …).
- Import: CSV, XLS/XLSX, PDF (password-protected too; the password is used once, never stored)
  for HDFC, ICICI, SBI, Axis, Kotak, and PhonePe/Google Pay/Paytm exports. Bank detection, column
  mapping, Indian amount and date formats, Dr/Cr columns. UPI narrations cleaned into merchants
  (`UPI/DR/…/SWIGGY/…` → Swiggy) and VPAs.
- Dedupe: a hash of account, date, amount, direction, normalised narration and reference, with an
  occurrence counter so two real identical coffees on one day both stay. Re-importing a file adds
  nothing; an overlapping statement adds only what is new.
- Review, then confirm: preview rows, duplicates shown and skipped, categories editable before
  confirming. The original file is kept, encrypted, for a 30-day retention window (or not at all
  when no key is configured), then deleted by a scheduled job unless the person keeps it.
- Native: Money (from a Today card), the transactions list (month header, day groups, search,
  category filter), a transaction's detail (recategorise, rename merchant, note, "always use this
  category" rule, delete), the import flow, manual add (amount keypad, direction, category chips).
- Agents: `list_transactions`, `get_money_overview`, `list_money_accounts`, `list_statements`,
  `list_money_categories`, read-only; agent reads logged.
- Today: a Money card (this month's spend, today's spend, rows waiting for review, last import).

### F2 — Spend overview, budgets, the web (done)

- Month overview (`get_spend_breakdown`): spend by category (horizontal bars, not a pie), vs last
  month, top merchants, income vs spend, and a cash-flow line (net cash flow + cumulative spend pace
  against last month). Category drill-down (`get_spend_category`) with weekly bars, top merchants,
  budget progress and filtered transactions.
- Budgets (`moneyBudgets`, `list_budgets`, `set_budget`) per category (and overall `all`) per month
  with rollover off by default (carrying leftover/overspent balance up to 3 months when toggled on);
  "safe to spend today" (remaining budgeted amount shared over days left, minus today's spend).
- Today / Daily Brief: `"₹1,240 spent yesterday · ₹8,300 left in Food this month"` (or the over-budget
  callout when a budget is exceeded) + safe-to-spend strip on both native and web; an over-budget
  nudge in the Daily Close (`PlanCloseScreen` / `CloseoutSheet`). Nothing sensitive reaches
  notifications, widgets or the wall screen.
- Web parity (`src/`): `/money` (Overview, Budgets, Transactions tabs + manual add sheet),
  `/money/$id` (detail, recategorise + rule, split editor, self-transfer pairing, delete),
  `/money/category/$key` (drill-down), `/money/import` (drag-and-drop CSV/XLS/XLSX/PDF + locked PDF
  prompt + staged review table), and the Today card (`TodayMoneyCard`) + Daily Close nudge.
- Split a transaction (`split_transaction`, parts in integer paise summing exactly to the total);
  mark transfers between own accounts (`get_transfer_match`, `mark_self_transfer`, paired within 3
  days across different accounts; self-transfers excluded from spend and income).
- Account export & deletion covers `moneyBudgets` alongside F1's money tables (`convex/lib/owned.ts`).
- Agent read-only tools (`get_spend_breakdown`, `get_spend_category`, `list_budgets`,
  `get_transfer_match`) logged to `activity` via Day 3's `readClause` (`"looked at your …"`).
- **Mobbin references for new surfaces:** Monarch Money / Copilot Money (horizontal category spend
  bars with vs-last-month deltas, safe-to-spend daily card, budget progress rows with rollover badge,
  and multi-part transaction split sheet).
- **Deferred / noted:**
  - The signed-in web app (`src/`) is dark-only globally (matching the rest of `src/`); native
    (`mobile/`) renders full light and dark themes from `app.forma` tokens.
  - Statement drag-and-drop import on web uses the same `api.money.importStatement` action and
    staged review flow as native; bulk multi-file drop can follow in F3/F7 if needed.

### F3 — Automatic capture: bank SMS alerts (done, branch `fin/3`)

**What shipped**

- **Android** (`mobile/modules/android/Module.kt`, `mobile/data/money-alerts.ts`, `mobile/data/money-sms.ts`,
  `mobile/screens/money-alerts.contract`): Money → Bank alerts (the speech-bubble button) shows a prominent
  disclosure, then asks for `READ_SMS` only when the person taps **Allow SMS access**. Lift reads the inbox from a
  watermark (`moneyCapture.scannedTo`; the first scan looks back 7 days) when Money opens and on **Check now**.
  On the phone, Kotlin looks past the sender only for known bank sender IDs (`SMS_SENDERS`, e.g. `VM-HDFCBK-S`) or
  bodies naming a bank, and never past a phone-number sender; the data module then keeps only alerts that look like
  money moving (no OTPs, offers, reminders, requests, declines). Only those leave the phone, in batches of 50,
  through the signed-in session (`capture_alerts`). `RECEIVE_SMS` is not requested: no background receiver.
  Exact allows only normal permissions in `host.android.permissions`, so `patches/exact-android-app-read-sms.patch`
  lets an app (never a package) declare `READ_SMS`.
- **iPhone** (`tools/shortcut.mjs` → `public/shortcuts/lift-bank-alerts.unsigned.shortcut`, signed as
  `public/shortcuts/Send to Lift.shortcut`): a "Send to Lift"
  Shortcut that POSTs the message (and its sender) to `POST <CONVEX_SITE_URL>/money/alerts` with
  `Authorization: Bearer lsms_…`. Its import questions ask for the key and the address, so no key is in the file.
  The in-app guide (native and web `/money/alerts`) walks through: make a key → add the Shortcut → Shortcuts →
  Automation → Message (Sender = the bank, or Message Contains "debited"/"credited") → Run Immediately → Run
  Shortcut with Shortcut Input. Step pictures are placeholders until real screenshots are taken on an iPhone.
- **Endpoint** (`convex/moneyHttp.ts`): per-person key (shown once, only its SHA-256 and last 4 kept,
  `create_alert_key`; a new key replaces the old; **Stop the Shortcut** clears it), HTTPS (Convex site URL),
  JSON `{sender, body, receivedAt}` or `{messages: [...]}` (≤ 50, body ≤ 1,000 chars, request ≤ 64 KB; also the
  Shortcut's `from`/`content`/`date`), 401 without a live key, 403 when capture is off, 413/400 on bad input,
  429 + `Retry-After` past 60 alerts a minute or 600 an hour per person (`@convex-dev/rate-limiter`).
- **Parsing** (`convex/money/sms.ts`): deterministic per-bank templates for HDFC, ICICI, SBI, Axis, Kotak and Paytm
  Payments Bank (UPI sent/received, card spend, NEFT/salary credit, account debit), then a generic reader for any
  known bank. Dates come from the message when within a day ahead / 10 days back of arrival, else the person's
  local arrival date. Amounts go text → paise with no float. Account numbers keep 3–4 last digits; ICICI's 3-digit
  `XX123` matches an account whose last four end in those digits.
- **AI fallback** (`convex/money/ai.ts`): only when the person turns on "Let AI read alerts Lift doesn't know" *and*
  `ANTHROPIC_API_KEY` is set on the deployment. An alert no bank template recognises is sent, with long digit runs
  masked, to Claude (`claude-opus-5-5`, low effort, structured JSON output, server-side refusal fallback). Its
  reading always waits for review.
- **Dedupe** (`convex/money/match.ts`): an alert matches an existing transaction (statement, forwarded email or an
  earlier alert) on amount + direction within ±2 days, and then: same UPI reference → same; different references →
  different payments; same account → likely the same; account unknown on one side → a weak match, which lands in
  review left out by default. The same SMS twice within 6 hours (vault HMAC fingerprint of sender + text) is a
  repeat. A **statement imported later confirms** an alert's transaction (`confirmsId` on the staged line): the
  alert row gains the statement, balance and reference, and no second row is added.
- **Review**: clear alerts are added straight away (`source: 'sms'`) unless the person turns that off; anything
  unclear (generic reader, a bank only named in the body, AI, a weak match) goes into a rolling "Bank SMS alerts"
  statement (`format: 'alerts'`) in the existing To review flow, where rows can be recategorised, left out,
  confirmed or discarded. Lines a parser guessed carry `guess: true`.
- **Storage**: the SMS text is never stored. `moneyAlerts` keeps per alert: bank, how it came, when, the parsed
  amount/direction/date, what happened (added, review, duplicate, confirmed, dismissed, unread) and the resulting
  transaction; `moneyCapture` keeps the switches, the key's hash and hint and the scan watermark. Both are in
  `OWNED` (export, with the key hash withheld, and account deletion).
- **Agents**: one new read-only MCP tool, `get_alert_capture` (switches, counts, recent alerts without text or key;
  logged as "looked at how your bank alerts reach Lift"). `set_alert_capture`, `create_alert_key` and
  `capture_alerts` are app-only (`access('money', 'none')`).
- **Today**: `get_money_overview.fromAlerts` (added in the last 24 h); the web Today card says "N new from bank
  alerts"; the alerts statement shows in the card's "to review" count.

**Proof (2026-12-01)**

- Android, on a Pixel 10 Pro XL emulator (Android 17) with the release APK against the in-memory backend: the
  disclosure, the system prompt after **Allow SMS access**, then four SMS sent to the phone (HDFC and ICICI debits,
  an HDFC OTP, a personal text with an amount): 2 added, and the OTP and the personal text never left the phone.
- iPhone, on an iOS 27.2 simulator: the signed Shortcut opens with Set Up Shortcut and the key question; a copy
  aimed at the in-memory backend (`mobile/server.ts` serves `POST /money/alerts`) posted an HDFC alert that Lift
  read and held for review (no sender on a text-only run).
- A new person reaches Bank alerts from the import screen ("Or add from bank alerts"), since Money's own header
  shows only once there is a transaction.

**Limits**

- Android reads new alerts when Lift opens (no background receiver); an alert from a phone left closed for days
  arrives on the next open.
- Templates cover the common formats as of late 2026; banks change wording. Unknown wording falls to the generic
  reader (review) or, with AI on, to Claude (review). Credit-card bill payments, EMIs and NACH debits are read as
  plain debits; F4 recognises them as recurring.
- iOS: iOS 15+ imports only a signed Shortcut. `public/shortcuts/Send to Lift.shortcut` is the generated file
  signed with `shortcuts sign --mode anyone` (Apple's signature, no Apple ID in it); `tools/shortcut.mjs --check`
  (in the gate) fails when the generator's output no longer matches what was signed, and the header of
  `tools/shortcut.mjs` says how to sign again. The app's "Get the Shortcut" opens
  `lift.ankithans.com/shortcuts/Send%20to%20Lift.shortcut`, live after the next web deploy: Safari downloads it,
  and opening it shows Set Up Shortcut with the key question (an iCloud share link would be one tap fewer).
  A text-only run (no Sender) still parses when the body names the bank, but waits for review.
- Fields stay in the clear like the rest of money until F7's field encryption.

**Store policy**

- Google Play: `READ_SMS` needs the Permissions Declaration (SMS-based money management). The text, data safety
  answers and demo plan are in `docs/play-sms-declaration.md`. Until it is approved, a Play upload of a build with
  `READ_SMS` is held; dropping the permission from `mobile/app.json` ships Android without SMS capture.
- Apple: no special entitlement; the Shortcut is the person's own automation. App Review notes should say the app
  does not read messages itself.

### F3b — Bank alert emails by forwarding (next)

- A per-person forwarding address (`<random>@in.lift…`, Cloudflare Email Routing → a Worker → a
  Convex HTTP action with a shared secret). Parsers for HDFC/ICICI/SBI/Axis/Kotak debit, credit,
  card and UPI alert formats; Gmail's forwarding-confirmation mail handled.
- Alerts land through the same ingest as SMS (`convex/money/ingest.ts`, `source: 'email'`) and the same dedupe;
  the raw email is parsed and dropped. Address rotation and "stop forwarding" in Settings.

### F4 — Recurring bills and subscriptions

- Detection over history: same merchant, similar amount, monthly/quarterly/yearly cadence
  (Netflix, rent, EMI, SIP, insurance, credit-card bill). Confirm or dismiss each.
- Due-date reminders on Today and in the Daily Brief ("Airtel ₹599 due Thursday"); a missed-bill
  flag when the expected debit does not show up. Card bill: statement total and due date.
- Price-change alerts on subscriptions.

### F5 — Goals, savings and net worth

- Goals (emergency fund, a trip) with target and date, linked to an account or manual
  contributions; savings rate per month.
- Net worth: balances from statements' closing balances, manual assets (FDs, EPF, PPF, gold,
  mutual funds as manual or CAS-PDF import), liabilities (loans, card dues). Monthly snapshots.
- Today: a weekly goal nudge; the Daily Close's "saved this month".

### F6 — Insights and agent tools

- Month review (generated from summaries, not raw rows), anomalies (an unusual merchant or a
  spend spike), "where did the money go" answers.
- Read-only MCP tools for summaries first (`get_month_review`, `get_category_spend`,
  `find_transactions`), each logged; a per-token "money" scope so a token can be denied money
  entirely. Agent writes (e.g. recategorise) only with an explicit opt-in per Ankit.

### F7 — Privacy and polish

- Field-level encryption at rest for amounts, merchants, narrations and notes, using the life
  OS's sealing pattern (Day 2's token encryption) with key rotation; only index fields in clear.
- Export (CSV and JSON) and delete for money (all of it, one statement's rows, one account),
  covered by the account export and deletion. Re-parse kept originals when parsers improve.
- An app lock (Face ID / biometric) for Money, amounts hidden on the wall screen and widgets by
  default, a "privacy blur" toggle.

## Decisions for Ankit

- **Field encryption timing.** F1 keeps transaction fields in the clear (like the rest of Lift) and
  encrypts only the kept original files; full field encryption lands in F7 with Day 2's pattern.
  Moving it earlier means F2's aggregations decrypt in queries.
- **The file key.** Originals are kept only when `MONEY_FILE_KEY` (32 random bytes, base64) is set
  on the deployment; without it nothing raw is stored. Setting it on prod is Ankit's call.
- **Retention window.** 30 days by default for kept originals.
- **Forwarding domain for F3b** (a subdomain of lift.ankithans.com on Cloudflare Email Routing).
- **F3 SMS capture:** submit the Play SMS declaration (`docs/play-sms-declaration.md`) before the next Play upload;
  set `ANTHROPIC_API_KEY` on prod only if AI reading should be offered; take the five guide screenshots on an iPhone (the steps show placeholders).
