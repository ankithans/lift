# The finance track: money in Lift, India first

Money is the life OS's first sensitive module (`docs/life-os.md`). This track builds it in seven
batches, each one merge-ready on its own: Convex schema and commands, the native app's screens, a
Today card or Daily Brief line, tests and the gate green, screenshots in both themes.

## Ground rules (every batch)

- **Sources we may use:** bank and card statements a person uploads (CSV, XLS/XLSX, PDF), a
  forwarding address for bank alert emails (F3), manual entry. **Not:** Account Aggregator (needs a
  licensed FIU partner), the Gmail API (restricted scope, a paid yearly security review), SMS
  reading (impossible on iOS, a Play review at best). A batch that needs one of these stops and asks.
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

### F3 — Bank alert emails by forwarding

- A per-person forwarding address (`<random>@in.lift…`, Cloudflare Email Routing → a Worker → a
  Convex HTTP action with a shared secret). Parsers for HDFC/ICICI/SBI/Axis/Kotak debit, credit,
  card and UPI alert formats; Gmail's forwarding-confirmation mail handled.
- Alerts land as transactions with `source: 'email'`, deduped against statements (the
  statement later confirms the alert's row instead of adding a second).
- The raw email is parsed and dropped; only the parsed fields are kept. Address rotation and
  "stop forwarding" in Settings. Today: "3 new transactions from alerts".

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
- **Forwarding domain for F3** (a subdomain of lift.ankithans.com on Cloudflare Email Routing).
