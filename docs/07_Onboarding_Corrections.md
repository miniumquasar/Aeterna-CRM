# 07 — Import corrections, onboarding additions and HMRC (the onboarding correction area)

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 (Part C: 31 Oct 2026) · **Status:** **built in part** — Phases 1 to 8 of `docs/06_Plan.md` carry Parts A, B and C; the owner's rulings of 2 November 2026 (OD-64, OD-65) built the HMRC integration, the Companies House watch and the deadline corrections ahead of Phases 1 and 2, and the clean-slate review of pass 142 checked that build, so most of this document now exists in the code. Lines marked *current* were true when written; where a section says *proposed* or *target*, read the code and `06_Plan.md` for what was built. Part A's tasks are Phase 5 of `docs/06_Plan.md` and may not start before P2.53 is ticked (`CLAUDE.md`); Part C's deadline corrections in OD-29's set may run earlier if the owner chooses OD-29 (a) and `CLAUDE.md` is amended first (C14.7). Three small corrections to today's screens are in Phase 3 because they fix existing states rather than add a capability: P3.94a is done, with its follow-up P3.94b (the commit held to the report's file), and P3.111a and P3.111b are scheduled. **Part B (§15–§21)** holds the owner's second request of the same day — the data folder at first run and on a shared folder, the Companies House red-flags page and the check's confirmation, the vault ready for the workbook's logins, and HMRC in Settings — as a design and task list, now in `06_Plan.md`. **Part C (§22–§36)** answers the owner's third request (31 Oct 2026). It covers why the imported data shows history but not the current and next periods, with the corrections. It also covers the HMRC integration from the owner's research bundle, the sync that keeps the deadlines current, how to prove the database is being updated, and the final correction build plan across Parts A, B and C (§34). It is likewise in `06_Plan.md` now.

> **What this answers.** The import preview of the practice's real master workbook listed four things under *Not imported, and why*: 225 passwords, 235 login IDs, 457 unattributed email addresses and 478 historic periods; it listed 1,243 data issues to work through. The owner asked for a way to keep that data reachable behind password authentication, and for a correction area where the practice can put things right, leave things out of an import on purpose, and be sure it can bring the data in later. This document is the design and the development plan for that, read against the code as it is.

---

## 1. What happens to each of the four today

| Held back | Count in the real preview | What the code does today (*current*) | Can it be recovered later today? |
|---|---|---|---|
| Passwords | 225 | Counted in `bundle.excluded` and carried only in `bundle.logins`, never into the plan, report or database (`src/main/import/adapters/master-workbook.ts:749-776`, `src/main/import/pipeline.ts:106-119`). A separate loader puts them in the vault: preview → permission → unlock → load (`src/main/references/workbook.ts:77-200`, `src/renderer/src/screens/import/PasswordsPanel.tsx`). | **Yes, on the Import screen** (*current* since P3.94a): `PasswordsPanel` shows after a commit and, once an import is in place, under the report of a recognised workbook before Import (not while Import runs), while the file token lives (`ImportFlow.tsx:184-201`; `IMPORT_TOKEN_MINUTES`, 30 minutes from its last use). The setup step still shows it only after its own commit. Before P3.94a it showed only in the render after a commit, and the only way back was to choose the workbook and press Import again. The report's wording — "Never part of the import" — says the opposite of what the panel does. |
| Login IDs | 235 | Same path as the passwords: a row with a user ID and no password is loaded "flagged, not refused" (`workbook.ts:102-105`). The preview table shows the user ID in clear (`PasswordsPanel.tsx:46`). | Same as passwords. |
| Unattributed email addresses | 457 | An `Email_Directory` row whose `MATCH_STATUS` does not start with "matched", or whose `CLIENT_ID` is blank or unknown, is counted and dropped; nothing of the row is kept (`master-workbook.ts:808-819`). | **No.** Not in any table, link or journal. |
| Historic periods | 478 | A register period the workbook's calendar no longer lists as live (`archived`), still `open`, is dropped before any intent exists (`src/main/import/core/project.ts:216-219`); archived periods that are *filed* or *not needed* are imported. PRD KL-19. | **No.** Not in any table, link or journal. A credentials row whose `CLIENT_ID` matches no client is also dropped before it reaches the vault loader (`master-workbook.ts:756`, an `orphan_row` finding), so its password can never be loaded. |

So nothing is destroyed — the workbook still has it all — but two of the four are unreachable from the app afterwards, and the other two are reachable only by a path the report tells the partner does not exist.

---

## 2. Principles the design keeps

1. **Passwords go into the vault and nowhere else** (`docs/01_PRD.md` §4.11, US-REF-05; `src/main/import/core/canonical.ts:17-18`). The vault's passphrase, the practice's government-sign-in switch and each client's permission stay the gates. This design adds no second store for passwords.
2. **Personal data is held with a purpose and for a bounded time.** An email address nobody has attributed to a client is held *for attribution*, for a set number of days, then deleted automatically. Every look at one is behind a recent password re-entry and is written to the audit log — without the address.
3. **"Import later" is the re-import.** A second import of the same workbook changes nothing already in place and adds only what is missing (`tests/main/import/workbook.test.ts:189-193`). So anything a partner leaves out of one import comes in by running the import again without the omission. No separate "deferred rows" store is needed for omitted data.
4. **History is kept as history.** A period with no known outcome is still the client's compliance history. It is imported, shown on the client file, and hidden from every worklist and overdue count — not dropped.
5. **Undo stays whole.** Everything the import writes for this area is written through the import engine, so it is journalled, fingerprinted and undone with its batch (`src/main/import/core/engine.ts:402-530`, `:581-655`).
6. **UI components stay visual** (`CLAUDE.md`). Every new screen is a hook plus a presenter from the start.

---

## 3. Options considered

### 3.1 Passwords and login IDs

| Option | What it means | Verdict |
|---|---|---|
| (a) **Keep the vault loader; make it reachable at any time** | The correction area has a *Workbook logins* section that asks for the workbook file (the same dialog as the import, but it only previews the Credentials sheet; it never imports). Preview → permission → unlock → load, exactly as today. Orphan credential rows (unknown `CLIENT_ID`) are held as metadata (row id, system, user ID sealed; never the password) so a partner can attach them to the right client and then load them. | **Chosen.** No new secret store; the passphrase stays the gate; the HMRC Standard for Agents notice and the permission rule still apply because `storeLogin` enforces them (`src/main/references/vault.ts:804`). |
| (b) Seal the passwords under the vault key at import time, in a references-owned holding table | Loads later without the file. | Rejected: needs the vault unlocked during every import, a new AAD scheme, an entry in the passphrase-change resealing loop (`vault.ts:423-442`), and withdrawal semantics for a second table; and it stores a password before the client's permission is on record. |
| (c) Seal passwords with field-crypto in an import table | Simple. | Rejected: field-crypto keys derive from the database key, which sits beside the database (`docs/05_Schema.md` §8.3, GAP-SC-11); the PRD forbids passwords outside the vault. |

### 3.2 Unattributed email addresses

| Option | Verdict |
|---|---|
| (a) Keep dropping them | Rejected by the owner: the addresses are the practice's own triage list. |
| (b) Raise one data issue per address with the address in the text | Rejected: the register is readable by every member of staff with client access and browsable in the Data explorer with no re-authentication; `raiseIssue` overwrites the text on every re-raise; import-raised issues vanish on undo (`src/main/records/aml/issues.ts:145-149`, `src/main/access/issues.ts:69-75`). |
| (c) **A held-rows table in the import domain, sealed, with a retention date and its own states** | **Chosen.** Written by the engine (journalled, undoable, idempotent), value in a `payload_enc` column (sealed, so the explorer shows "held"), states *held / attributed / discarded / expired*, the value deleted the moment a row leaves *held*. |

### 3.3 Historic periods

| Option | Verdict |
|---|---|
| (a) Import them as `not_needed` with a reason | Zero migration, but it labels history "Not needed" and conflates two meanings in reports and the done views. |
| (b) **A `historic` flag on `deadlines`** (compliance migration, `ALTER TABLE … ADD COLUMN`, precedent `0410_client_registers.ts:47`) | **Chosen.** Rows keep `status = 'open'`, so every CHECK and the UNIQUE key hold unchanged (`0501_compliance.ts:79-82`); one predicate in `openWhere()` hides them from the Deadlines screen, Home, notifications, calendar, forecast, risk, reports, templates and the assistant at once, because every open or overdue figure goes through it (`src/main/records/compliance/deadlines.ts:218-248`); regeneration never touches imported rows (`:455`); the UNIQUE key stops a duplicate generated row. |
| (c) A separate `historic_periods` table | Touches no deadline query but loses the UNIQUE guard and needs its own channel and card. |
| (d) A new status value | Needs a table rebuild (SQLite cannot alter a CHECK; no precedent), a fake `done_at`, and changes in twelve `DeadlineStatus` consumers. Most touches of the four. |

### 3.4 Omitting rows while importing

| Option | Verdict |
|---|---|
| Per row | Too fine: omitting one contact can silently skip a payroll scheme that points at it (`engine.ts:320-335`, `project.ts:366`). |
| **Per client and per optional sheet** | **Chosen.** A client is the unit the engine already cascades on ("unknown client" skips every child row); an optional sheet (Email_Directory, Credentials, Data_Issues, the VAT/payroll/pension/SA registers) is the unit the adapter already reads one at a time. The report shows the cascade before anything is written. |

### 3.5 Where the area lives

A new route, `importCorrections` — **Import corrections** — with no sidebar entry, reached from the Import screen, Settings → Import, the import's done panel, the report, Home's data-issues hint and *Go to…*. A client-file tab was rejected because held emails have no client yet; a Settings section was rejected because the smoke run and the section registry suit configuration, not a work screen.

---

## 4. The Import corrections screen (target)

### 4.1 Route

| Route id | Title | Group | Min role | Params read | Screen |
|---|---|---|---|---|---|
| `importCorrections` | Import corrections | — | partner (manager if OD-4 chooses (a)) | `tab` (`emails` default \| `history` \| `logins` \| `issues` \| `leftOut`) | `screens/import/CorrectionsScreen.tsx` (proposed) |

### 4.2 Screen spec (the `02_AppFlow.md` §11 form)

| Aspect | Detail | Status |
|---|---|---|
| Channels | `import.heldSummary`, `import.heldList`, `import.revealHeld` (re-auth), `import.attributeHeld`, `import.discardHeld` (allowed read-only); history tab `deadlines.forClient`, `deadlines.setHistoric`, `deadlines.markFiled`, `deadlines.markNotNeeded`, `deadlines.sweep`; logins tab `import.chooseFile`, `import.previewPasswords`, `import.loadPasswords`, `vault.status`, `vault.unlock`, `vault.recordConsents`; issues tab `issues.summary`; left-out tab `import.status` | target |
| Tiles | **Email addresses held** (count; "deleted on {date}"), **Historic periods** (count, clients), **Logins waiting** (needs permission · no client · switch off), **Data issues** (open · need fixing) | target |
| Actions | *Emails*: search, tick rows, **Show** (one row; re-auth), **Attach to a client…** (client picker; creates the contact), **Discard** (confirm, tone danger), **Discard all unreviewed**. *History*: by client, **Mark filed…**, **Not needed…**, **Treat as live work**, **Sweep…** (§6.4). *Logins*: **Choose the workbook…** (previews the Credentials sheet only), then the existing passwords panel; orphan rows: **Attach to a client…**. *Issues*: counts by kind with **Open the register** filtered. *Left out*: what each import left out on purpose, with **Import again** (opens Import). | target |
| Transitions | `clientFile { clientId, tab }`; `issues { source, kind }`; `import`; `settings { section: 'vault' }` | target |
| Loading | "Reading what the import held back…" | target |
| Empty | "Nothing is waiting" — "Every email address has been attached or discarded, every historic period dealt with, and the workbook's logins are in the vault." Per tab: "No email addresses are held", "No historic periods", "No logins waiting", "No imports yet" | target |
| Error | `LoadProblem` "What the import held back couldn’t be read" with Try again | target |
| Assurance copy (shown under the tiles and in the import's done panel) | "Nothing is lost. Passwords and login IDs are loaded into the vault from here, from the workbook, whenever you choose. Email addresses are held here until {date}, to attach to a client or discard. Historic periods are on each client’s file as history, hidden from the worklist. Anything you left out of an import comes in when you run the import again without it: only what is missing is added." | target |

### 4.3 Entry points

- The import's done panel (`ImportFlow.tsx:170-182`) gains **Open Import corrections** and the assurance copy.
- The report's *Not imported, and why* fold is split into **Held for later** and **Left out**, each line saying where it is dealt with (P3.111a/b; no action inside the fold, which stays visual — the host passes a callback).
- Settings → Import's button "Import again, or load the passwords" becomes two: **Import again** and **Open Import corrections**.
- Home's data-issues hint (`screens/home/HomeScreen.tsx:229-236`) points at the register, which gains the kind facet (§6).

### 4.4 The re-authentication dialog for a reveal (the `02_AppFlow.md` §13 form)

| State | Behaviour | Status |
|---|---|---|
| Show pressed, no recent proof | `import.revealHeld` refuses `forbidden`, field `reauth`; the renderer's `withReauth` opens "Enter your password again" — "To show a held email address, confirm it’s you." | target |
| Confirmed | The row expands to the address, the name on record and the workbook's notes for that row; a toast "This look is recorded in the audit log". The value is never copied to the clipboard by the app. | target |
| Cancelled | `ReauthCancelled`; nothing shown, nothing recorded. | target |
| Proof alive (≤ 5 min) | Further Shows in the same window do not ask again (`REAUTH_MINUTES`). | target |

---

## 5. Leaving things out of an import (omission)

**Request.** `import.preview` takes `{ token, omit?: { clientKeys?: string[]; sheets?: string[] } }` (*proposed*). `clientKeys` are the workbook's `CLIENT_ID` values; `sheets` are optional sheet names (never one of `REQUIRED_SHEETS`, `master-workbook.ts:42`).

**Where it is applied.** Sheets: the adapter skips the sheet (its records are not read, so its findings are not raised either). Clients: the projector drops the client intent and every intent whose client token is in the set, and reports the cascade — "Leaving out n clients also leaves out m deadlines, k contacts, … and j data issues" — in a new report section *Left out on purpose* and in the Markdown.

**Binding.** The omission set is hashed into the plan fingerprint explicitly (`engine.ts:376-381` covers ops only; a row that was already *skipped* would not change it), stored in `Selection.preview` and replayed at commit exactly as `today` is (`service.ts:102`, `:119`), recorded on the batch (`import_batches.stats_json.omitted`) and in the `import.commit` audit entry. A commit whose omission set differs from the preview's is refused like any other fingerprint mismatch.

**Import later.** Re-run the import without the omission: the plan shows only the additions; nothing already in place changes (idempotent re-import). The *Left out* tab lists, per batch, what was left out and offers **Import again**.

---

## 6. Historic periods

**Schema.** Compliance migration `0503_deadline_historic` (*proposed*; 0502 is reserved by P1.39): `ALTER TABLE deadlines ADD COLUMN historic INTEGER NOT NULL DEFAULT 0 CHECK (historic IN (0, 1))`, plus a partial index `deadlines_historic ON deadlines(client_id, period_end) WHERE historic = 1`. Row types, `docs/05_Schema.md` §6.3.1 and the import dictionary (`bools`) in the same task.

**Writes.** The projector no longer drops an archived, open period: it emits the ordinary `deadlines` intent with `historic: 1` (origin `imported`, rule `workbook`, status `open`, `done_at` null — every CHECK holds). The report counts them under *Held for later* as "Historic periods: imported as history on each client's file, hidden from the worklist", and the *Open deadlines already past their due date* insight excludes them.

**Reads.** `openWhere()` gains `d.historic = 0` (`deadlines.ts:220`), as does the client file's open query (`:395`); `ClientDeadlines` gains `historic: DeadlineRow[]`; `toRow` gives a historic row `urgency: null`. The done views already use `status <> 'open'`, so nothing changes there. `countOpenDeadlines` stays equal to `openDeadlines().length` (test `tests/main/compliance/deadlines.test.ts:172`).

**Showing.** `statusWords` → "Historic"; `DueCell` → "No filing date recorded" (never the overdue tone); table sort after open rows. The client file gets a third card, **Historic periods**, with the same table and dialog.

**Changing.** `deadlines.setHistoric { id, historic }` (compliance contract, *proposed*; write; audited `deadlines.setHistoric`): **Treat as live work** clears the flag (the row then appears on the worklist, overdue if it is); **Treat as history** sets it on an open row (manager or above). Marking a historic row filed or not needed clears the flag in the same update, so "Historic" means exactly "open, outcome unknown". The HMRC log and tasks may still link to a historic row (it is open); their pickers list live rows first.

**Sweep (§6.4).** A guided bulk action for the two biggest piles the preview showed — 343 open imported deadlines already past their due date, and the workbook's own "deadline has passed with no filing date recorded" issues — on the history tab: for each kind, choose **Mark filed on the due date**, **Treat as history** or **Leave open**, see the count, confirm. It writes through compliance (`deadlines.sweep { kind, olderThanDays, action }`, *proposed*, partner; one audit entry per row plus a summary) and resolves the matching import issues by dedupe-key prefix.

---

## 7. Held rows (email addresses and orphan logins)

### 7.1 Table (import migration `1003_import_held_rows`, *proposed*; 1002 is reserved by P1.37)

| Column | Type | Rules | Notes |
|---|---|---|---|
| `id` | INTEGER | primary key | |
| `source_system` | TEXT | not null | As `import_links.source_system` |
| `external_key` | TEXT | not null; UNIQUE with `source_system` | `email:<EMAIL_ID>` or `login:<CRED_ID>` — the import link key |
| `kind` | TEXT | not null; CHECK in (`email`, `login`) | |
| `source_sheet`, `source_row`, `source_id` | TEXT, INTEGER, TEXT | not null | Where in the workbook; shown as "Email_Directory row 212 (EM-0457)" |
| `client_ref` | TEXT | | The workbook's `CLIENT_ID` as written; not a key |
| `match_words` | TEXT | | `MATCH_STATUS` as written (no personal data) |
| `payload_enc` | TEXT | `encryptedCheck()`; context `import_held_rows.payload` | Sealed JSON. Email: `{ address, nameOnRecord, matchedTo, action, source, notes }`. Login: `{ platform, loginId, lastVerified, notes }` — **never a password** |
| `status` | TEXT | not null, default `held`; CHECK in (`held`, `attributed`, `discarded`, `expired`) | |
| `expires_on` | TEXT | not null; `dateCheck()` | Plan date + `HELD_RETENTION_DAYS` (OD-20; proposed 90) |
| `client_id` | INTEGER | references `clients(id)` ON DELETE CASCADE | Set by attribution; in the engine's `DERIVED_ROWS` as `'1 = 1'` so it never blocks undoing the client |
| `contact_id` | INTEGER | references `client_contacts(id)` ON DELETE SET NULL | The contact an attributed email became |
| `resolved_at`, `resolved_by` | TEXT, INTEGER → `users` SET NULL | | |
| `created_at`, `updated_at`, `created_by`, `updated_by` | | as every table | |
| table CHECKs | | `(status = 'held') = (payload_enc IS NOT NULL)`; `(status = 'held') = (resolved_at IS NULL)` | The value exists only while held |

Dictionary: domain `imports`, grain "row the import held back", `browse: 'managers'` (the sealed column shows as "held"; nothing else in the row is personal), `bools` none, `orderBy` `expires_on`. Field-crypto inventory (`05_Schema.md` §8.3) gains the column.

### 7.2 How rows get there

- The adapter keeps the dropped `Email_Directory` rows (ten columns, `master-workbook.ts:38`) and the orphan `Credentials` rows (without the password) in new typed bundle arrays, `heldEmails` and `heldLogins` (*proposed*), instead of only counting them.
- The projector emits one `import_held_rows` intent per row: `match: ['source_system', 'external_key']`, `policy: 'insert_only'` (a re-import never changes a held row — a person's discard or attribution stands, and a workbook change cannot revive a discarded address), payload as a `$sealed` token so the engine seals it at commit (`project.ts:91`, `engine.ts:420`).
- `import_held_rows` joins `EntityTable`/`TABLE_ORDER` after `data_issues`; the engine's undo excludes it from `settleRemovedRecord` (`engine.ts:631`) and treats `status`, `payload_enc`, `client_id`, `contact_id`, `resolved_at`, `resolved_by` as bookkeeping in the "changed after the import" check (`:598-610`), so triage never blocks an undo; undo deletes the rows with the batch.
- After a commit, a held email whose `EMAIL_ID` is now linked to a `client_contacts` row (the workbook matched it since) is marked `attributed` with that contact, payload cleared (one audited step in the pipeline).

### 7.3 Channels (import contract, *proposed*; names must match `^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$`, `tests/contract.test.ts:51`)

| Channel | Kind / flags | Who | Does |
|---|---|---|---|
| `import.heldSummary` | read | partner (OD-19) | Counts by kind and status, next expiry date, logins-waiting counts from the last passwords preview if any |
| `import.heldList` | read | partner | Rows of one kind: source ref, `client_ref`, `match_words`, status, expiry, and a **masked** form computed in main (`j•••@example.org`; `ab•••` for a user ID). Never the value |
| `import.revealHeld` | write, `allowWhenReadOnly` (a look, like `clients.reveal`) | partner; `requireRecentReauth(ctx, 'show a held email address')` | Decrypts one row; audit `import.revealHeld` with `after: { shown: 'email address' }` — never the value |
| `import.attributeHeld` | write | partner | Email: creates the client's contact through the clients domain (`saveContact`, exported from its index), sets `client_id`, `contact_id`, status `attributed`, payload NULL; login: sets `client_id`, status `attributed`, payload NULL — the next passwords preview matches that `CRED_ID` to the client. Audit `import.attributeHeld` naming the row by source ref |
| `import.discardHeld` | write, `allowWhenReadOnly` (deleting personal data must work with a lapsed licence, as `vault.withdrawConsent` does) | partner | `ids[]` (≤ 5,000): status `discarded`, payload NULL; one audit entry per row plus a summary with counts |

Every channel is classified for the access-matrix test (P1.42/P1.47) as *no client data* except `import.attributeHeld` (client-scoped), and the two `allowWhenReadOnly` channels are added to `01_PRD.md` §6.3 (P1.55 pins that list).

### 7.4 Retention

`HELD_RETENTION_DAYS` (shared constant; OD-20). A background job `import.heldExpiry` (interval job, first run after 2 minutes, then every 6 hours; unique name) sets `status = 'expired'`, `payload_enc = NULL`, `resolved_at = now` on every held row whose `expires_on` is before today and writes one `SYSTEM_ACTOR` audit entry `import.expireHeld` with the count. The screen shows the date on the tile and on every row. A partner can discard earlier; nobody can extend (the number is the practice's policy, not a per-row choice).

### 7.5 What the audit log gets

Actions `import.revealHeld`, `import.attributeHeld`, `import.discardHeld`, `import.expireHeld`, entity `import_held_row`, `entityId` the row id, summaries naming the workbook row ("Email_Directory row 212 (EM-0457)") and the kind word. The address, the name on record and the user ID are never written: the redactor keys on names (`src/main/access/audit.ts:66`), `email` is not one of them, and the log can never be pruned (`05_Schema.md` §9).

---

## 8. Workbook logins

Unchanged rules, three changes to reach them:

1. **Reachable any time.** Since P3.94a (*current*), the Import screen shows `PasswordsPanel` under the report of a recognised workbook once an import is in place, not only in the render after a commit; the setup step still shows it only after its own commit. The *Logins* tab of Import corrections (P5.29) uses the same panel with a **Choose the workbook…** that previews the Credentials sheet only, with no import preview.
2. **Orphan rows.** A credentials row with an unknown `CLIENT_ID` becomes a held login (§7) instead of an `orphan_row` finding alone. Once attached to a client, `workbookLogins()` (`pipeline.ts:106-119`) maps its `CRED_ID` to that client, and the next preview gives it an outcome like any other row.
3. **Words.** The report says "Held for later — loaded into the vault from Import corrections, from the workbook, after each client's permission is on record", not "Never part of the import".

---

## 9. The data-issues workbench

The register already has what the PRD asks (four statuses, bulk by ticked rows, notes, waived stays waived). What the 1,243 issues need is the next layer:

| Need | Today (*current*) | Target |
|---|---|---|
| See the issues by kind | `kind` is raw text with no label, filter or facet; only the import preview groups by kind (`src/main/records/aml/issues.ts:211-222`, `src/main/import/core/report.ts:19-45`) | A `kind` facet with counts and a shared label map (`KIND_LABELS` moves to `src/shared/contracts/aml.ts`); a *Kind* select and column |
| Act on a whole kind | `issues.setStatus` takes explicit ids, ≤ 1,000; select-all ticks the 500 shown (`issues.ts:254-256`, `:186`) | `issues.setStatus` also accepts the current query (`view`, `severity`, `source`, `kind`, `clientId`, `search`) with a cap of 5,000 and a count-first confirm ("Waive 110 issues of this kind?") |
| Go to the record, not just the tab | The target is a route plus client-file tab; import findings carry the workbook row id (`issues.ts:105-115`, `project.ts:437`) | `issueTarget` resolves the workbook id through `import_links` to the CRM row and passes `recordId` so the tab opens the record |
| Work through them | The dialog closes after every status change (`IssueDialog.tsx:31`) | **Next issue** keeps the dialog open and moves down the list |
| Fix a value in place | "Two different values for one field" and "due date differs from the statutory rule" name the other value only in the text | A `params_json` column on `data_issues` (aml migration `0703`, *proposed*) carries the two values; the dialog offers **Use the workbook's value** / **Use the rule's date** as one click |
| Clear the historic pile | 343 open imported deadlines past due; the workbook's own "passed with no filing date" issues | The sweep (§6.4) |

### 9.1 What the real preview's kinds resolve to

Counts from the owner's preview; no client data. "Register" means the Data issues screen.

| Kind (count) | Severity | What resolves it | Where |
|---|---|---|---|
| Workbook's own log: clients (153 + 124) | needs fixing / worth a look | Missing company numbers, probable duplicate spellings, clients only in historic sheets: correct the client, or merge/close it | Register → client file; **Next issue** |
| Workbook's own log: accounts (121 + 94), confirmation statement (105 + 110) | needs fixing / worth a look | Mostly "deadline passed with no filing date": mark filed on the due date or treat as history | **Sweep** (§6.4), then the register's bulk resolve by kind |
| Workbook's own log: self assessment (56 + 31 + 58) | mixed | Register stops at 2016-17; UTRs with name variants; no NI number on file | Bulk waive by kind for the informational ones; per client for the rest |
| SA returns, two sources disagree (172) | worth a look | The earlier value was kept; confirm or correct | Register, **Next issue**; bulk waive once reviewed |
| A reference that doesn't pass its check (16) | needs fixing | Re-enter the UTR/VAT number | Client file → References tab (target exists) |
| Something the rules need is missing (28) | worth a look | Year end missing for accounts rows | Client file → Overview |
| Two different values for one field (7); due date differs from the rule (6) | worth a look | Choose one | The one-click fixer (§9 row 5) |
| A personal code with no director named (8); status written where a code belongs (34); contact with no name (93); more than one primary contact (2) | worth a look / information | Informational after one look | Bulk waive by kind |
| Credentials in plain text in the workbook (2) | needs fixing | Load the logins into the vault, then delete them from the workbook | Import corrections → Logins |
| PAYE reference "NOT REG"/"NOT KNOWN" on 48 clients (2 issues) | needs fixing | Clear the placeholder references | Client file → Payroll register |
| Unattributed emails (1 practice issue); byte-identical exports (1) | information | Dealt with in Import corrections → Emails; waive | — |

---

## 10. Security model, in one table

| What | Who may | Gate | Audited | Open while read-only |
|---|---|---|---|---|
| See counts, masked rows, source refs | partner (manager if OD-4 (a)) | role | no | yes (read) |
| Show a held address or user ID | partner | role + recent password (`requireRecentReauth`, 5 min) | yes, never the value | yes (a look) |
| Attach a held row to a client | partner | role; client access on the chosen client | yes | no |
| Discard held rows | partner | role | yes, per row + summary | yes (data minimisation) |
| Automatic expiry | the app | — | yes, `SYSTEM_ACTOR` | — |
| Load passwords into the vault | manager+ (OD-5) | vault passphrase; switch; each client's permission | yes (`vault.loadWorkbook`) | no |
| Treat a period as history / live; sweep | manager+ / partner | role | yes | no |
| Leave clients or sheets out of an import | partner | fingerprint binds the omission | yes (`import.commit`) | no |

---

## 11. Owner decisions this design needs

Recorded in `docs/06_Plan.md` (OD-19 to OD-24) with the recommended default marked; a Phase 5 task naming one cannot start until the choice is recorded here.

| Id | Decision | Recommended |
|---|---|---|
| OD-19 | Who opens Import corrections: partners only, or managers too (follows OD-4) | Partners; managers if OD-4 chooses (a). OD-4 chose (b) (2 Nov 2026): Import is for partners and main refuses managers (P1.52) |
| OD-20 | Retention for held email addresses | 90 days from the import; automatic deletion; no extension |
| OD-21 | Historic periods: flag on `deadlines` (§3.3 b), separate table (c), or `not_needed` (a) | (b) |
| OD-22 | Omission unit: per client and per optional sheet, or per row | Per client and per sheet |
| OD-23 | Reveal rule for held values: recent password re-entry and partner-only | Yes to both; align with OD-7 for the existing reveals |
| OD-24 | Passwords stay file-based (load from the workbook whenever chosen) rather than sealed into a holding store | File-based |

---

**Decided by the owner on 2 Nov 2026** (`06_Plan.md`): OD-21 (b), a `historic` flag on `deadlines`, so that Part A's history is built on the HMRC path (OD-65). OD-19, OD-20 and OD-22 to OD-24 are still open.

## 12. Task map

Phase 3 corrections (existing states): P3.94a, P3.111a, P3.111b. Phase 5 (after P2.53), 59 tasks in `docs/06_Plan.md`: 5A schema (P5.1–P5.2a), 5B the pipeline, history and omission (P5.3–P5.9), 5C history in compliance (P5.10–P5.15b), 5D held rows: service and channels (P5.16–P5.23), 5E the screen (P5.24–P5.32), 5F the data-issues workbench (P5.33–P5.37d), 5G documents and passes (P5.38–P5.40). Every task is at most three code files and leaves the full `npm test` passing (P1.16f): a migration task describes its table or column in the data dictionary and `05_Schema.md` in the same task, the regenerated `schema.generated.ts` not counted (OD-60); a channel is classified in the task that declares and handles it, a client-scoped one by its access fixture (P1.47a); a service comes before its channel, and where tests would make a fourth file they are a lettered task of their own.

## 13. Out of scope

A second store for passwords; per-row omission; extending a held row's retention; a client portal for the practice's clients to confirm their own details; changing what the workbook's own issue log says (it is carried over as written).

## 14. Sources

Read for this document: `src/main/import/**`, `src/main/references/workbook.ts`, `vault.ts`, `src/main/records/aml/issues.ts`, `src/main/access/issues.ts`, `src/main/records/compliance/deadlines.ts`, `src/main/db/migrations/0500_compliance/0501_compliance.ts`, `1000_import/1001_import.ts`, `src/main/auth/reauth.ts`, `src/main/security/field-crypto.ts`, `src/main/access/audit.ts`, `src/renderer/src/screens/import/**`, `screens/data/**`, `screens/aml/Issue*.tsx`, `navigation/routes.ts`, `tests/main/import/*.test.ts`, `tests/contract.test.ts`, `e2e/smoke.mjs`, and `docs/01_PRD.md` §3.2, §4.6, §4.8, §4.10, §4.11, §6.3, §9; `docs/02_AppFlow.md` §6.4, §11.18–11.20, §13.4; `docs/05_Schema.md` §3, §4, §6.3.1, §6.10, §7, §8.3, §9; `docs/DOMAINS.md`; `docs/legal/PRIVACY-NOTICE.md`.

---

# Part B — Onboarding and settings additions (owner request, 28 Oct 2026)

**Status:** **planned and built** in `docs/06_Plan.md` (OD-64, OD-65), as the section headings and *current* marks say. This part answers the owner's second request of 28 Oct 2026 (the data folder at first run, a page for the Companies House red flags, confirmation after a check, the vault ready for the workbook's logins, and HMRC in Settings). Its tasks have plan numbers; what is built was last checked by pass 142 (the clean-slate review since pass 46). Lines marked *current* were read from the code at `fe3c92b`.

## 15. Where the practice's data lives

### 15.1 Today (*current*)

- Everything is one folder, `<appData>\AETERNA CRM\`: `aeterna.db` (with `-wal` and `-shm`), `database-key.json`, `documents\`, `backups\`, `logs\` (`src/main/app/paths.ts:1-11`). Start-up step 2 resolves it as `app.getPath('appData')` + the product's folder name, or `AETERNA_DATA_DIR` for tests and smoke runs; there is no other way to choose it (`src/main/app/paths.ts:33-37`; `src/main/index.ts:80-97`).
- The database runs in WAL mode (`src/main/db/connection.ts:63-65`); the one caller that opens without WAL is the backup snapshot (`:269`).
- The key file sits beside the database and is readable by anyone signed in to that Windows account (`docs/01_PRD.md` §8). The recovery sheet lets another PC open a copy (US-BAK-01); the unlock window at `#/unlock` asks for it when the key file is missing or wrong (`src/main/startup/database.ts`).
- Backups can already live elsewhere: Settings → Backups → *Choose a folder for backups, ideally on another drive* (`backup.chooseFolder`, `src/main/ipc/backup.ts:261-265`; `SaveBackupSettingsInput.folder`, `src/shared/contracts/backup.ts:154`).
- Moving to another PC is backup → restore on the new PC's first screen (*Moving to a new PC?*, `RestoreOffer.tsx`; `docs/ADMIN-GUIDE.md` §10).
- **Multi-PC shared database is a stated non-goal**: "One database per Windows account per PC … data moves between PCs only by backup and restore. A licence covers many PCs, but each PC holds its own data" (`docs/01_PRD.md` §7). The single-instance lock is per PC (`src/main/index.ts:62`), so nothing today stops two PCs opening one shared file at once.

### 15.2 What the owner asked for

At first onboarding, let the practice create or choose where its databases are saved — one place, or both/all — and let it point the app at a database on a shared location so another PC can open it and work on it directly.

Read against the code, "one, both/all" maps onto three things the app can honestly offer:

| Choice | Meaning | Exists today |
|---|---|---|
| **This PC** | The default folder under the Windows profile | Yes (the only option) |
| **A folder you choose** | The whole data folder on another drive or a network share | No |
| **Both** | The data folder in one place and automatic backups in another | Backups elsewhere: yes (Settings → Backups); offered at first run: no |

### 15.3 The shared folder, honestly

SQLite's own documentation says a database on a network file system must not be opened by more than one process at a time, and WAL mode does not work across machines at all (`-shm` is a memory-mapped file). The honest shape of "another PC can work on it directly" is therefore **one PC at a time, never two at once**, and the app must enforce that rather than hope:

1. **A lease file.** `data-lease.json` in the data folder — `{ pc, user, since, heartbeat }`, refreshed every minute while the app is open, removed at exit. Start-up step 2 refuses to open a folder whose lease is fresh (heartbeat under 3 minutes) and shows *In use on another PC* with the PC's name and the time; a stale lease (the other PC crashed) is taken over after a confirmation. The single-instance lock keeps covering one PC.
2. **No WAL on a network root.** When the root is a UNC path or a mapped network drive, `openDatabase` is called with `wal: false` (`journal_mode = DELETE`, which the code already supports, `connection.ts:63-65`) and `synchronous = FULL`. Local folders keep WAL. The existing set-aside and orphaned-`-wal` rules apply unchanged.
3. **The key file stays on each PC**, not on the share (recommended; OD-26). The share then holds only ciphertext, documents and backups; the second PC is given the key once from the recovery sheet through the existing unlock window, and keeps its own `database-key.json` locally. The sealed Companies House and email keys open on both PCs because they are sealed under the same database key (`docs/04_TRD.md` §10, "a key sealed under another database key … reads as 'no key'" is avoided this way).
4. **Background jobs run on the PC holding the lease**: the daily Companies House check, the stream, automatic backups and the vault's idle lock. Nothing changes in them; they simply run where the app is open.
5. **The Chromium profile, logs and crash reports stay local** (as they already do for `AETERNA_DATA_DIR`, `src/main/index.ts:57`). Only `aeterna.db`, `documents\` and `backups\` move.
6. **Licence**: a key bound to one machine code still binds one PC (`src/main/licence/machine.ts`); the practice needs an unbound key or one per PC. Nothing to build; a line in the guide.

What this does **not** give: two people on two PCs at the same time. That needs a server, which stays out of scope (`01_PRD.md` §7). The screen copy must say "one PC at a time" in those words.

### 15.4 Options considered

| Option | For | Against |
|---|---|---|
| **A. A pointer file plus a wizard step** — `<appData>\AETERNA CRM\data-location.json` names the root; step 2 reads it; the wizard's first screen offers the choice and the app moves its (still nearly empty) data folder and relaunches, as a restore does today (`backup.restartToRestore`) | Uses the existing relaunch path; the database is tiny before the first partner, so the move is instant; the same block in Settings → Backups moves it later | The choice happens after the database has been created in the default place; one relaunch |
| B. A chooser window before step 3, like the unlock window | No move, no relaunch | A second pre-start window to build, test and smoke; blocks every first start on a question most practices skip |
| C. Settings only (no wizard step) | Smallest | Misses the request: the owner wants it at first onboarding |

**Chosen: A, with the Settings block from C** as the later path. The pointer file is deliberately outside the database (the database is what it points at) and outside backups (a restore on another PC must not inherit a path).

### 15.5 Screen spec (the `02_AppFlow.md` §5 and §12 forms)

**Wizard step 0 — "Where the data lives"** (before Firm details; shown only while `setupNeeded` and only to the first partner-to-be, like *Restore from a backup*):

| Card | Copy | Action |
|---|---|---|
| This PC (recommended) | "Kept under your Windows profile at `<path>`. Backups can go to another drive." | **Continue** (nothing changes) |
| A folder you choose | "On another drive or a shared folder. One PC at a time can use it; the key stays on this PC." | **Choose a folder…** → `data.chooseFolder` → confirmation "Move the data folder and restart?" → `data.relocate` → relaunch |
| Both | "This PC, with automatic backups to a folder you choose." | **Choose the backup folder…** → the existing `backup.chooseFolder`, then **Continue** |

Step-level states: `Loading` "Reading where the data is…"; `LoadProblem` "The data folder couldn't be read"; the chosen folder already holds a practice ("A practice's data is already here. Open it instead?" → `data.relocate` with `adopt: true`, then the unlock window if the key file is missing); folder not writable; folder in use (lease fresh) — "In use on *PC-NAME* since 09:12. Try again when it has closed the app."

**Settings → Backups → new block "The data folder"** (partners): the current path, *This PC* / *Shared folder* badge, **Move the data folder…** (same dialog and relaunch), and **Open the folder**. Read-only state: shown, buttons off.

**Start-up "In use on another PC" window** (`#/in-use`, like `#/unlock`): PC, person, since; **Try again**, **Take over** (only when the lease is stale; confirmation), **Quit**.

### 15.6 Data and channels (*proposed*)

- `data-location.json` in `<appData>\AETERNA CRM\`: `{ version: 1, root: string }`. Absent → the default root. `resolveDataRoot` gains it after the `AETERNA_DATA_DIR` override.
- `data-lease.json` in the root: `{ version: 1, pc, user, since, heartbeat }`.
- Channels (system contract; names match `^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$`): `data.location` (read; path, kind local/network, lease), `data.chooseFolder` (write, partner, `allowWhenReadOnly`), `data.relocate` (write, partner, re-auth; moves `aeterna.db` set, `documents\`, `backups\` unless they are elsewhere; writes the pointer; relaunches), `data.openFolder` (read).
- No migration. `app_meta` is not touched; the pointer is a file so that a database never knows where it is.

### 15.7 Security notes

Moving the folder is audited (`data.relocate`, from → to, no secrets). The pointer file and lease are not secrets. The key file is never copied onto a network root by the app (OD-26 a); if the owner chooses OD-26 b, the privacy notice and `ADMIN-GUIDE.md` §8 must say that anyone with the share can open the database.

## 16. Companies House: the red flags page, and confirming a check

### 16.1 Today (*current*)

What the daily check and the stream write, per company, in one transaction (`recordProfile`, `src/main/integrations/companies-house/watch.ts:398-424`):

| Written | Where | Note |
|---|---|---|
| The company as last seen | `ch_company_state` (one row per company number) | status, strike-off detail, accounts and confirmation due dates and overdue flags, the raw profile |
| Each change since the last look | `ch_changes` (`INSERT OR IGNORE` on `change_key`, `watch.ts:309-317`) | category, red flag yes/no, summary |
| A notification per **red-flag change** | `notifications`, kind `companiesHouse.redFlag`, to managers and to the client's assignee, opening the client's Companies House tab (`watch.ts:321-334`) | "Found at Companies House. Open the client's Companies House tab to see the register." |
| The client's company status | `clients.company_status`, audited by the *Companies House check* actor (`applyCompanyStatus`, `watch.ts:363-380`) | Only the status; name, year end and address are applied by hand through *Update from Companies House* (`companiesHouse.preview` / `applyToClient`) |
| A "not found" data issue | `data_issues` key `ch:not-found:<clientId>`, resolved when found again | |
| The run's summary | settings `companiesHouse.last_run` (`settings.ts:156-162`): checked, changes, problems, stopped-because | Written once at the end (`service.ts:229-233`) |

What the person sees afterwards: the status line and four tiles in Settings → Companies House (`CompaniesHouseSection.tsx:63-66`: *Red flags* is a number, nowhere to click), the *Today* panel in Activity (last **one day**, 50 changes, `TodayTab.tsx:151-152`), the client's Companies House tab (its own changes, last year, `ClientCompaniesHouseTab.tsx:161`), the Risk screen's points (strike-off 35, non-active status 30, accounts overdue 15, confirmation overdue 10) and the per-change notifications. `companiesHouse.changes` already takes `days` (1–400), `redFlagsOnly`, `category`, `clientId` and `limit` ≤ 1,000 (`integrations.ts:328-336`), so a list screen needs no new query for changes.

**Not done today:** no notification or toast when a check finishes (the start shows a toast, `CompaniesHouseSection.tsx:44`; the end only logs and emits `companiesHouse.changed` when something changed, `service.ts:238-239`); no page that lists the companies with a red flag *as last seen* (the tile counts `ch_company_state`, the notifications are per change, so a flag from months ago has no list to appear in once its notification is done).

**To verify, not assumed:** the owner's screenshot says "Checked 262 companies … 181 changes found" beside "Client companies 196". `checked` counts the companies due at that run (`companiesDue`, every live company with a number older than 20 hours, `watch.ts:96`), and `companies` counts live client companies now; 262 > 196 means either clients became former since, or a company number is shared by several clients, or something else. Task C2.1 reconciles the two in a test before anything is built on them.

### 16.2 Target: the Companies House watch screen

Route `companiesHouseWatch` ("Companies House", group *clients*, managers and partners; staff see only their own clients' rows through `clientScopeSql`), screen `screens/companies-house/WatchScreen.tsx` with `useWatch.ts` holding every call (`CLAUDE.md`, state separation). Three tabs:

| Tab | Rows | Source | Row actions |
|---|---|---|---|
| **Red flags** (default) | Every watched company with a red flag as last seen: client, company, the flags in words (`profileRedFlags`, `client.ts:104-112`), since when, the client's status in the app | new `companiesHouse.flagged` (read) over `ch_company_state` joined to live clients | **Open client** (Companies House tab), **Update from Companies House** (existing dialog), **Open Risk** |
| **Changes** | `ch_changes`, newest first, red flags first | existing `companiesHouse.changes`; filters: period (today, 7, 30, 90, 365 days), red flags only, category, client | **Open client** |
| **Not found** | Companies the check could not find, with the number as held | new `companiesHouse.notFoundList` (read) | **Open client** (Registers tab, to fix the number), **Search the register** |

Header: the status line and the four tiles from Settings, **Check every client company now** (the same mutation), and a *Last check* line. Empty states: "No red flags as last seen"; "No changes in this period"; "Every client company was found". Error: "The Companies House watch couldn't be read". Loading: "Reading the Companies House watch…".

**Entry points:** the *Red flags* and *Not found* tiles in Settings → Companies House become buttons (and a **See the red flags** button under the status line); the Activity → Today panel's footer gets **See every change**; the end-of-check notification (§16.3) opens the screen; Go to… (Ctrl K) lists it. Nothing new is stored: the screen is a view over tables the check already writes, so there is no migration and no "seen" state (notifications already carry done/undone; the Risk screen carries the score).

### 16.3 Confirming that the check updated the database

Three signals, all from the one `finally` block that already writes `last_run` (`service.ts:227-243`):

1. **A notification when the check finishes** (new), kind `companiesHouse.checkFinished`, audience managers, dedupe key `companiesHouse.checkFinished:<finishedAt>`, severity `info` when nothing changed, `warning` when red flags were found, `danger` when it stopped. Title: "Companies House check done: 196 companies, 3 changes, 1 red flag"; body: what was updated — "Company statuses brought in line for 2 clients; 1 company not found." Route: `companiesHouseWatch`. The nightly check therefore leaves a line in the bell even when nobody was watching.
2. **A toast while someone is in the app**: the renderer already receives `companiesHouse.checkProgressed` (`TodayTab.tsx:157`); when it goes from running to `null`, Settings → Companies House and Today show `toast.success('The check finished', { description })` with the same counts; when the last run stopped (read-only, the lease lost, an error: `ChLastRun.stoppedBecause` is set), both show `toast.warning('The check stopped', { description })` with why it stopped instead (P6.17d). (A small Phase 3 state fix, since the start already toasts.)
3. **The status line names what was updated**, not only what was found: "Checked 196 companies at 11:16 on 28 Oct; 181 changes found; 12 client statuses updated; 0 not found." `ChLastRun` gains `clientsUpdated` and `notFound` (the service already counts `clientsUpdated`, `service.ts:239`).

"Updated properly" also means the counts agree: C2.1 adds the reconciliation test (checked = due at the start of the run; companies = watched now; the status line says both when they differ: "262 checked, 196 watched now").

**Owner decision OD-27 — what the daily check may change on the client record.** Today it changes only `company_status`. Options: (a) status only, as now, with the watch screen showing "n clients differ from the register" and the existing *Update from Companies House* dialog to apply the rest (recommended: the dialog previews each field and is audited per client); (b) also name, year end and registered address automatically (changes deadlines through year end; needs its own audit summary and an undo path).

### 16.4 Channels (*proposed*, integrations contract)

`companiesHouse.flagged` (read; `{ limit? }` → rows as in §16.2), `companiesHouse.notFoundList` (read). Both `kind: 'read'`, manager and above or staff-scoped. `ChLastRun` gains `clientsUpdated: number` and `notFound: number` (older stored values read as 0).

## 17. The vault at first run: ready for the workbook's logins

### 17.1 Today (*current*)

- The wizard's order is Firm → First partner → Recovery sheet → **Vault passphrase** → Trial or licence → **Import** → Ready (`screens/setup/steps.ts:39-47`). Setting the vault up derives the key and leaves the vault **unlocked** (`setUpVault`, `vault.ts:291`, `state.key = key`), until 15 minutes without use (`VAULT_IDLE_MINUTES`, `reference-types.ts:386`).
- **The practice's switch for storing HMRC and GOV.UK sign-ins is off on a fresh installation** (`governmentSignIn`, `vault.ts:226-229`: `allowed === true` only once a partner has switched it on; Settings → Vault says so, `VaultSection.tsx:142`). While it is off, every government sign-in row in the workbook's Credentials sheet gets the outcome *Switch is off* (`workbook.ts:78`; `PasswordsPanel.tsx:27, 37, 126`) — and the workbook's logins are all government sign-ins (`workbook.ts:24-25`).
- Each client's **written permission** must be on record before their government sign-in is stored (`workbook.ts:84-87`; `GOVERNMENT_SIGN_IN_NEEDS_PERMISSION`). The passwords panel records it in one step for every waiting client, with the date and method (`PasswordsPanel.tsx:159-208`, *Record permission for n clients*).
- The import step's copy says "Passwords never come in with the records. They can be loaded into the vault afterwards, once each client's permission is on record" (`ImportStep.tsx:15`), and the panel appears only after a commit. P3.94a makes it reachable before Import on the Import screen once an import is in place; the wizard's step still shows it only after its own commit.
- Why it is off by default: HMRC's Standard for Agents treats a client's Government Gateway or One Login details as the client's own; the notice the switch carries says the practice holds them only with written permission, shows them only with the client present or asking, and deletes them when permission is withdrawn (`GOVERNMENT_SIGN_IN_NOTICE`, `reference-types.ts:310`; `docs/legal/PRIVACY-NOTICE.md`).

So the owner's experience — "the import refuses to store the logins and passwords" — comes from two gates, not from the vault being locked: the switch is off, and no permission is on record. The vault itself is open for 15 minutes after the Vault step.

### 17.2 Options

| Option | What changes | For | Against |
|---|---|---|---|
| (a) Switch **on** by default on a fresh installation | `governmentSignIn()` returns `allowed: true` when nothing is stored | One line; the wizard's import can load logins straight away | Nobody chose it, nothing is audited; the legal position in the notice and the privacy notice ("only once a partner switches that on") becomes untrue |
| **(b) The Vault step asks, default *Store them*** | The Vault step gains the switch (the same `Toggle` and confirmation as Settings → Vault, `VaultSection.tsx:135-142`), checked by default, saved through `vault.setGovernmentSignIn` when the step continues; the audit log records the partner's choice as it does today | Same outcome as (a) for the owner, in the wizard, with a partner's name on it; the notice stays true | One more control on the step |
| (c) Keep it off; make the import step explain the two gates and link to Settings → Vault | Copy only | Nothing to decide | Does not meet the request |

**Recommended: (b)**, with three companions:

1. **Permission in the wizard.** The import step's passwords panel (shown after the step's own commit; P3.94a leaves the wizard as it is) keeps *Record permission for n clients* as the one-step path; its method list already offers *Engagement letter* (`CONSENT_METHODS`, `reference-types.ts:298`), so a practice whose letters cover it records that truthfully today. The panel's first line changes to: "Logins are loaded into the vault, after this practice's switch is on and each client's permission is on record. Both can be done here."
2. **The vault stays open through the wizard.** The idle lock is paused while `setup.status` reports the wizard open (the main process knows; `vault.ts` idle check takes a `paused` flag), so a long import does not end with a locked vault at the passwords panel. The inline unlock stays as the fallback (`PasswordsPanel.tsx:129-133`).
3. **Copy.** `ImportStep.tsx:15` becomes "Passwords are loaded into the vault in the same step, once the practice's switch is on and each client's permission is recorded; they never go into the records." (Aligns with P3.111a's wording change.)

**Owner decision OD-28 — the switch's default in the wizard:** (a) on by default with no question; **(b) asked in the Vault step, default on** (recommended); (b′) asked in the Vault step, default off; (c) off, as now. If the HMRC integration goes ahead (OD-30), Part C recommends (b′) instead, because HMRC's terms of use say software should not store customers' HMRC sign-in details (OD-34, §31 item 4).

## 18. HMRC in Settings

**There is no HMRC section in Settings, by design** (*current*: `SETTINGS_SECTIONS`, `sections.ts:43-54` — Appearance, Your sign-in, Firm details, People, Email, Backups, Licence, Notifications, Vault, Companies House, Assistant, Import). The product makes **no HMRC API call** of any kind: "HMRC filing or MTD submission through HMRC APIs" is a stated non-goal, and there is no HMRC host in `src/main` (`docs/01_PRD.md` §4.6 and §7). So there is no key to enter and nothing to configure — unlike Companies House, which has a key and a daily check.

Where HMRC lives today, for the owner's tour of the app:

| What | Where | Source |
|---|---|---|
| The practice's own HMRC agent references (agent codes, the agent dedicated line reference) | *The practice* → Practice details (identifiers, category `hmrc`, issuer HMRC) | `reference-types.ts:30-74` |
| Storing clients' HMRC and GOV.UK sign-ins (the switch, the passphrase, its sheet) | Settings → **Vault** | `VaultSection.tsx:135` |
| A client's HMRC sign-ins, agent authorisations (64-8 and the like) and the codes HMRC posts | Client file → **References** tab; permission to hold sign-in details is recorded there | `ClientReferencesTab.tsx`, `AuthorisationDialog.tsx`, `reference-types.ts:197-199, 271` |
| What was filed with HMRC and what HMRC said | Compliance → **HMRC** (`hmrc`; until OD-63 the HMRC tab of one screen with AML) | `HmrcScreen.tsx`, `HmrcTab.tsx`, `SubmissionDialog.tsx` |
| HMRC deadlines, including MTD quarterly updates computed from the rules | Compliance → **Deadlines** | `src/shared/domain/deadlines.ts:250` |
| Loading the workbook's HMRC logins | Import → the passwords panel (§17) | `PasswordsPanel.tsx` |

If the owner wants an HMRC area in Settings, the plan is theirs to give (they said they would). Two things to settle in it before any task is written: whether it is a **view** (one place that gathers the rows above, no new data) or an **integration** (HMRC APIs: agent services, MTD, the Agent Authorisation API — each needs HMRC developer-hub registration, OAuth, a production-credentials review, and lifts the §7 non-goal), and which roles see it. This document holds the place: **§18.1 — the owner's plan (an integration), designed in Part C.**

### 18.1 The owner's plan: an integration

The owner chose an **integration** and supplied a research bundle (31 Oct 2026). It is designed in **Part C** (§22–§36): what HMRC offers (§25), the architecture (§26), the sync and reconciliation with the deadlines (§27–§29), the screens, including Settings → HMRC (§30.1), the decisions OD-29 to OD-56 (§32), tasks C6–C15 (§33) and the final build plan (§34). Until Part C's tasks land, the table above stays true.

## 19. Owner decisions this part needs

Candidates (OD-25 to OD-28), numbered after OD-24; to be copied into `docs/06_Plan.md` with Part B's tasks.

| Id | Decision | Recommended |
|---|---|---|
| OD-25 | Lift the §7 non-goal to "one PC at a time on a shared folder, enforced by a lease" (§15.3), or keep backup-and-restore as the only way between PCs | Lift it, one PC at a time, with the copy saying so |
| OD-26 | The key file on a shared folder: (a) never — each PC keeps its own, given once from the recovery sheet; (b) beside the database on the share | (a) |
| OD-27 | What the daily check may change on the client record: (a) company status only, the rest through *Update from Companies House*; (b) also name, year end and address | (a) |
| OD-28 | The government sign-in switch at first run: (a) on, no question; (b) asked in the Vault step, default on; (b′) asked, default off; (c) off | (b); (b′) if the HMRC integration goes ahead (OD-34, §31 item 4) |

**Decided by the owner on 2 Nov 2026** (`06_Plan.md`): OD-25, lift the non-goal to one PC at a time on a shared folder, enforced by a lease, with the copy saying so; OD-26 (a), the key file never goes on the share; OD-27 (a), the daily check changes only the company status, the rest through *Update from Companies House*. OD-66 sets the check's schedule: at each start, whatever was last checked over an hour ago, then whatever was checked over four hours ago. OD-28 is still open.

## 20. Candidate task map (not in `06_Plan.md` yet)

Numbered **C-n** so they do not collide with plan numbers; each is at most three code files (`CLAUDE.md`), documentation does not count, and a lettered task carries tests where a table, channel or screen plus its tests would make four. Placement: **C1, C2.2–C2.6 and C3 are new capabilities and wait for P2.53** like Phase 5; **C2.1, C2.7 and C3.3 fix existing states** and could join Phase 3 (the owner decides when the plan is adopted). A channel's declaration and its handler must land in the same commit (`tests/contract.test.ts:27-35`), and after P1.42 its access classification too, so C1.4 with C1.5 and C2.2 with C2.2a are each built on one branch and ticked together; Part C's §33 shows the split that keeps every task green, which C14.6 applies to these when the plan is adopted.

### C1. The data folder (§15) — after P2.53; OD-25, OD-26

| Id | Task | Files | Depends on |
|---|---|---|---|
| C1.1 | `data-location.json`: read in `resolveDataRoot` after the env override; `dataPathsFor` reports `kind: 'local' \| 'network'` (UNC or mapped drive) | `src/main/app/paths.ts`, `tests/main/app/paths.test.ts` (new) | — |
| C1.2 | The lease: write, refresh, release, staleness; `openDatabase` with `wal: false` on a network root | `src/main/app/lease.ts` (new), `src/main/startup/database.ts`, `tests/main/app/lease.test.ts` (new) | C1.1 |
| C1.3 | The *In use on another PC* window at `#/in-use` (take over only when stale) | `src/main/startup/in-use-window.ts` (new), `src/main/index.ts`, `src/renderer/src/InUse.tsx` (new) | C1.2 |
| C1.4 | Contract: `data.location`, `data.chooseFolder`, `data.relocate`, `data.openFolder` with flags | `src/shared/contracts/system.ts`, `tests/contract.test.ts` | C1.1 |
| C1.5 | Handlers: relocate moves the database set, documents and backups, writes the pointer, audits, relaunches (reusing the restore relaunch) | `src/main/ipc/system.ts`, `src/main/app/relocate.ts` (new), `tests/main/app/relocate.test.ts` (new) | C1.2, C1.4 |
| C1.6 | Wizard step 0 *Where the data lives* (three cards; states of §15.5) | `screens/setup/steps.ts`, `screens/setup/DataStep.tsx` (new), `screens/setup/useDataLocation.ts` (new) | C1.5 |
| C1.6a | Step 0 tests and smoke (`e2e/smoke.mjs` visits the step) | `tests/renderer/auth/data-step.test.tsx` (new), `e2e/smoke.mjs` | C1.6 |
| C1.7 | Settings → Backups block *The data folder* (path, kind, Move, Open) | `screens/settings/BackupsSection.tsx`, `screens/settings/DataFolderBlock.tsx` (new), its test | C1.5 |
| C1.8 | Guide and notices: `ADMIN-GUIDE.md` §10a "Sharing the data folder between PCs, one at a time", the licence note, `PRIVACY-NOTICE.md` if OD-26 (b) | docs only | C1.7 |

### C2. Companies House watch (§16) — C2.1 and C2.7 are state fixes; the rest after P2.53; OD-27

| Id | Task | Files | Depends on |
|---|---|---|---|
| C2.1 | Reconcile the counts: test that `checked` equals the companies due at the run's start and that the status line says both when `checked` ≠ `companies`; `ChLastRun` gains `clientsUpdated`, `notFound` | `src/shared/contracts/integrations.ts`, `src/main/integrations/companies-house/service.ts`, `tests/main/integrations/service.test.ts` | — |
| C2.2 | `companiesHouse.flagged` and `companiesHouse.notFoundList`: queries over `ch_company_state` joined to live clients, staff-scoped | `src/main/integrations/companies-house/watch.ts`, `src/shared/contracts/integrations.ts`, `tests/main/integrations/watch.test.ts` | C2.1 |
| C2.2a | Handlers and contract flags for the two channels | `src/main/ipc/integrations.ts`, `tests/main/integrations/handlers.test.ts`, `tests/contract.test.ts` | C2.2 |
| C2.3 | The end-of-check notification (`companiesHouse.checkFinished`, dedupe by `finishedAt`, severity by outcome, route to the screen) | `service.ts`, `src/main/access/notify.ts` (only if a kind registry exists by then), `tests/main/integrations/service.test.ts` | C2.1 |
| C2.4 | Route `companiesHouseWatch`, `WatchScreen.tsx` with `useWatch.ts`, the Red flags tab | `navigation/routes.ts`, `screens/companies-house/WatchScreen.tsx` (new), `screens/companies-house/useWatch.ts` (new) | C2.2a |
| C2.5 | Changes and Not found tabs with filters | `screens/companies-house/ChangesTab.tsx` (new), `screens/companies-house/NotFoundTab.tsx` (new), `WatchScreen.tsx` | C2.4 |
| C2.5a | Screen tests and smoke (`main[data-route] h1`, every tab) | `tests/renderer/integrations/watch.test.tsx` (new), `e2e/smoke.mjs` | C2.5 |
| C2.6 | Entry points: tiles as buttons and **See the red flags** in Settings; **See every change** in Today; Go to… keywords | `screens/settings/CompaniesHouseSection.tsx`, `screens/activity/TodayTab.tsx`, `navigation/routes.ts` | C2.4 |
| C2.7 | The finish toast on `checkProgressed` running → null, in Settings and Today, with the counts | `screens/settings/CompaniesHouseSection.tsx`, `screens/activity/TodayTab.tsx`, their test | C2.1 |

### C3. The vault at first run (§17) — after P2.53 except C3.3; OD-28

| Id | Task | Files | Depends on |
|---|---|---|---|
| C3.1 | The switch in the Vault step, default as OD-28 decides (OD-34 recommends off with HMRC), saved on Continue through `vault.setGovernmentSignIn` (the existing confirmation copy) | `screens/setup/VaultStep.tsx`, `screens/setup/useVaultStep.ts` (new), its test | OD-28 |
| C3.2 | Idle lock paused while the wizard is open (`setup.status` not finished); resumes at `setup.finish` | `src/main/references/vault.ts`, `src/main/ipc/auth.ts`, `tests/main/references/vault.test.ts` | — |
| C3.3 | Copy: the import step's point and the passwords panel's first line (§17.2, 3) | `screens/setup/ImportStep.tsx`, `screens/import/PasswordsPanel.tsx`, `tests/renderer/import/screens.test.tsx` | P3.111a |

### C4. HMRC in Settings (§18) — see Part C

The HMRC tasks are C7–C13 in §33, with their documents in C14. Settings → HMRC is C7.16–C7.17a. The deadline corrections that the owner's third request uncovered are C6.

### C5. Documents

| Id | Task |
|---|---|
| C5.1 | `01_PRD.md`: US-SYS (data folder) and US-INT (watch screen, check notice) stories; §7 row for the shared folder reworded per OD-25; GAP-16 (red flags have no list), GAP-17 (no confirmation after a check), GAP-18 (the two gates at first run) |
| C5.2 | `02_AppFlow.md`: §3 step 2 (pointer, lease, `#/in-use`), §5 step 0, §10/§11 `companiesHouseWatch`, §12 Backups block and Vault step switch, §13 relocate and take-over dialogs |
| C5.3 | `04_TRD.md`: the lease and WAL rule; `05_Schema.md` §2.1 (network roots), §6.11 `last_run` fields; `ADMIN-GUIDE.md` §10a; `PASSES.md` entries as the tasks land |

**Counts:** C1 9 tasks, C2 9, C3 3, C5 3 — 24 (the HMRC plan's tasks are counted in §33). Migrations needed: **none** (every new thing is a file beside the database, a settings value, a notification or a view over existing tables).

## 21. Sources for Part B

`src/main/app/paths.ts`, `src/main/index.ts:40-112`, `src/main/startup/database.ts`, `src/main/db/connection.ts:60-120, 269`, `src/main/ipc/backup.ts:255-270`, `src/shared/contracts/backup.ts:148-160`, `src/renderer/src/components/recovery/RestoreOffer.tsx`; `src/main/integrations/companies-house/{watch,service,settings,client}.ts`, `src/shared/contracts/integrations.ts:314-440, 618-653`, `src/renderer/src/screens/settings/CompaniesHouseSection.tsx`, `screens/activity/TodayTab.tsx:150-180`, `screens/companies-house/ClientCompaniesHouseTab.tsx`, `screens/risk/RiskScreen.tsx`, `src/main/access/notify.ts`; `src/main/references/{vault,workbook}.ts`, `src/shared/domain/reference-types.ts:30-74, 197-199, 271, 310, 358-392`, `src/renderer/src/screens/setup/{steps.ts,VaultStep.tsx,ImportStep.tsx}`, `screens/settings/{VaultSection.tsx,sections.ts}`, `screens/import/PasswordsPanel.tsx`; `docs/01_PRD.md` §4.6, §7, §8, `docs/02_AppFlow.md` §3, §5, §12, `docs/04_TRD.md` §10, `docs/05_Schema.md` §2.1, §6.1.6–6.1.7, `docs/ADMIN-GUIDE.md` §7, §10; the owner's screenshot of Settings → Companies House (28 Oct 2026, counts only).

---

# Part C — HMRC integration, and current and next periods (owner request, 31 Oct 2026)

**Status:** **planned and mostly built**, except where a line is marked *current* or *proposed*. Its tasks (§33) are numbered C6–C15 so they do not collide with Part B's C1–C5, and each has a plan task in `06_Plan.md`. The owner's rulings of 2 November 2026 (OD-64, OD-65) lifted the freeze for the HMRC integration, the Companies House watch and the deadline corrections, so they were built ahead of Phases 1 and 2; pass 142 reviewed that build. The Income Tax and second-factor parts follow the same plan.

> **What this answers.** The owner gave the research bundle they built for an HMRC integration (a Developer Hub knowledge book, a 48-API endpoint reference, a build brief and the raw captures, all dated 31 Oct 2026) and asked for four things:
> 1. A plan to integrate every HMRC feature that is useful here, as a failproof system.
> 2. An explanation of a symptom: with the old data imported, the app shows historic VAT due dates and other history, but does not work out the latest and upcoming VAT periods or the other deadlines.
> 3. Research and a plan to check that the existing database works and is updated by the API-synchronised data.
> 4. The final correction build plan.
>
> §18.1, which was waiting for the owner's HMRC plan, now points here.

**The research bundle stays outside the repository.** It holds the Developer Hub account's identifiers: the application ID, the sandbox client ID, the ending of a client secret, a push-secret prefix and the account email. Treat it like `database-key.json` (`CLAUDE.md`, *Secrets and client data*). This part quotes no identifier from it. Citations: **KB §x** is the knowledge book, **REF** the endpoint reference or OpenAPI file for the API named. Code citations are `path:line` at `644cfa6`. Every root cause in §23 marked *confirmed* was reproduced: the real import pipeline was run on a scratch copy of a stale workbook, the regex was copied and run against 51 spellings, and the real rules were run with today set to 31 Oct 2026. The repository was not changed. No real client data was seen; counts on the practice's own database are for the owner to run (§23.4).

---

## 22. The short answers

| Owner's question | Short answer | Where |
|---|---|---|
| Why does the old data show historic VAT due but not the latest or next period? | It is not lost data. Four things in the code combine. (1) The workbook's VAT periods text is read with patterns that miss common spellings, such as "Jan/Apr/Jul/Oct". When it misses, or when the client has no VAT service ticked, the rules have nothing to work from and make **no** VAT deadlines. (2) The periods between the workbook's last row and a month ago are never created. (3) Imported open rows from the past are never reconciled, so they stay "overdue". (4) The Deadlines screen opens on the next 30 days with every overdue row added first, so even the deadlines that were made can be pushed out of view. Accounts, Corporation Tax and Self Assessment for the year in progress are absent today: rows are created only when they fall due within a year. The owner has decided to store them from the day their period starts, and the next one after every filing (OD-46, §36). | §23 |
| Can it be fixed without HMRC? | Yes, for every kind except MTD for Income Tax where the service is not ticked: who is signed up comes only from HMRC (§24 item 3). Read the stagger properly and infer it from the workbook's own period ends. Derive the services from the evidence. Fill the gap as history. Reconcile the imported rows. Store the year in progress and roll forward on every filing (§36). Then a re-import heals the existing records. | §24, C6 |
| What can HMRC's APIs add for the latest and next period? | **VAT:** the open obligations, which are the period now due and the period already running, with HMRC's own dates; filed periods with the date HMRC received them; liabilities, payments, penalty points and interest. **MTD Income Tax:** the whole tax year's quarterly updates and tax return obligation from April; the client's MTD status for this year and, when HMRC has set it, next year; the account balance and payments on account (main agent only). **Not available from HMRC's REST APIs:** Corporation Tax, PAYE/RTI, CIS returns and pre-MTD Self Assessment obligations. These stay rule-based, and accounts and confirmation statements come from Companies House. For VAT, HMRC holds a period only from its first day, so the period after the running one is projected by the rules and replaced when HMRC creates it. For MTD Income Tax, HMRC creates the whole tax year's quarters in April, so only next tax year's are projected. | §25.2 |
| Integrate every possible feature | 32 catalogue entries were reviewed (every API in the bundle that touches tax-agent work, grouped): 4 for release 1, 6 for release 2 (Income Tax, read-only), 6 sandbox test tools, 13 later (the "Individuals …" family and the legacy pre-population APIs count as one entry each), 3 not for this product. | §25.1 |
| Failproof | Single writer of deadlines; HMRC fed in as facts; a two-phase circuit breaker that sees every trigger; nothing HMRC confirmed is deleted when the feed stops; per-connection token lock; one paced queue; resumable runs; a ledger of every run; an idempotent sync; 40 failure modes, each with detection, handling and a test. | §26–§28 |
| How do we know the database works and is being updated? | A deadline health check (counts only) before and after; the background check's last run time; a sync ledger; a reconciliation report; "as at" on every HMRC figure; a run-finished notification; staleness alarms; a sandbox scenario matrix in the tests; a manual acceptance script; a per-client pilot. | §29 |
| The final correction build plan | Stage 0 is the owner's actions now, including one with a January deadline. Then diagnose, fix the deadlines and the default view, re-import and recheck. Then the gate (P2.53). Then Part A, Part B and HMRC VAT in the sandbox. Then production approval, then Income Tax. | §34 |

**One date the owner must act on.** HMRC deletes a sandbox application that has made no API call for 6 months (KB §A6, §B16). The sandbox application last called on 11 Jul 2026, so it needs at least one sandbox call **before about 11 Jan 2027**, or it and its subscriptions, redirect URI and credentials are lost (§34, Stage 0, action A1, written as steps).

---

## 23. Why imported clients show history but not the current or next period (*current*)

### 23.1 How deadlines are made today

One writer makes every generated deadline: `applyFacts` (`src/main/records/compliance/deadlines.ts:447-548`). It reads the client's facts and calls the pure rules `deadlineOccurrences(facts, range)` (`src/shared/domain/deadlines.ts`). It inserts a new row only when the row's **due date** falls between today − 31 days and today + 365 days (`CREATE_LOOKBACK_DAYS`, `CREATE_HORIZON_DAYS`, `deadlines.ts:74-77`, `:493-503`). It updates or removes only rows with `origin = 'generated'` that are still open (`:455`); removal is a hard delete. It writes an audit entry only when something was added, removed, moved or closed (`:526`). It runs after an import commit for the clients the commit touched (`src/main/import/pipeline.ts:71-79`), on any change to a client's deadline facts (`listeners.ts`), and in the background a minute after start and every six hours (`src/main/ipc/compliance.ts:43-44`).

VAT returns come from the rules only when the client has an **active `vat` service and a `vat_stagger`** (`src/shared/domain/deadlines.ts:533-534`). The import supplies both from the workbook. Rows the import brings in keep `origin = 'imported'` and are not touched by the rules (C6.6 will let the rules set the `source` of a matching imported payroll or pension row, and §27.4 lets HMRC adopt or close imported rows).

### 23.2 Root causes

| Id | Cause | Kinds | Evidence | How shown |
|---|---|---|---|---|
| **DC-1** | **VAT periods text the importer cannot read becomes no stagger, so no VAT deadline is ever made.** The text is matched by a list of patterns that only accepts months in the stagger's own order (`mar.*jun.*sep.*dec`, `apr.*jul.*oct.*jan`, `may.*aug.*nov.*feb`). Calendar order ("Jan/Apr/Jul/Oct", "Feb/May/Aug/Nov"), "Jun/Sep/Dec/Mar", "Q1"–"Q3", "Quarterly - Mar" and a single abbreviated month ("Mar", "Jun") all fail; of single months, only "March" and "April" written in full are read. The text goes only into the client's notes ("VAT periods in the workbook: …"), and no finding is raised, so the preview is silent. | VAT | `src/main/import/adapters/master-workbook.ts:479`; `src/main/import/core/project.ts:126-139`, `:251`, `:255`; `src/shared/domain/deadlines.ts:533-534`; fixture covers only "Stagger 1 (Mar/Jun/Sep/Dec)" and "Monthly" (`tests/fixtures/workbook.ts:112-114`) | *Confirmed.* Of 51 realistic spellings, 22 mapped correctly, 24 were missed, 5 were wrong. In the pipeline, clients with "Jan/Apr/Jul/Oct", "Feb/May/Aug/Nov" or "Quarterly - Mar" ended with no stagger and no VAT deadline, and the Deadlines screen showed only the imported 2025 overdue row. |
| **DC-2** | **Wrong quarters from some spellings.** `\b1\b`, `\b2\b` and `\b3\b` match month numbers inside lists: "3,6,9,12" becomes stagger 3 (it is 1), "1,4,7,10" becomes 1 (it is 2), "2,5,8,11" becomes 2 (it is 3). `/annual/` is tested first, so "Stagger 1 – annual review" becomes annual. The rules then make returns for the wrong months, and the imported history (right months) never meets them, so both show. | VAT | `project.ts:126-132` | *Confirmed* (5 wrong cases; pipeline client "3,6,9,12" made Aug/Nov/Feb/May returns beside Mar/Jun history) |
| **DC-3** | **A VAT client with no active VAT service gets no VAT deadlines, and nothing says so.** Services come only from the `SVC_*` columns, and only for Y/YES/TRUE/1/X. "Yes - MTD", a tick or "Active" is ignored. A VAT number or a sheet of VAT periods never switches the service on. The rules' "cannot work out" note and the onboarding gaps check only clients that already have the service, so the client looks complete. | VAT | `master-workbook.ts:220-229`; `src/main/import/core/normalise.ts:88-95`; `master-workbook.vocab.ts:130-153`; `src/main/records/compliance/facts.ts:166`; `src/shared/domain/deadlines.ts:743-746`; `src/main/records/compliance/onboarding.ts:46`, `:144-145` | *Confirmed* (pipeline: stagger set, service blank or "Yes - MTD" → no VAT deadline, empty "cannot work out" box) |
| **DC-4** | **The stagger is never inferred from the workbook's own period ends, and contradictions are not flagged.** The VAT sheet's `PERIOD_END` dates show the quarter months exactly. They are imported as periods but never used to set or check the stagger. A blank or "TBC" first `STAGGER` cell wins (`??=`). | VAT | `master-workbook.ts:476-489` | *Confirmed* (blank stagger, period ends 31 Mar and 30 Jun → no stagger, no deadline) |
| **DC-5** | **The periods between the workbook's last row and a month ago never exist.** A generated row is made only when due within today − 31 days. A workbook last kept up, say, in mid-2025 leaves every quarter from then to September 2026 neither imported nor generated, and nothing fills them later: the window moves forward with today. The client shows its last historic row as overdue, then jumps to the current cycle. Whether those returns were filed is unknown to the app. | VAT, accounts, CT, CS, SA, payroll, re-declaration, CIS | `deadlines.ts:74-77`, `:455-458`, `:493-503` | *Confirmed* (workbook to 30 Jun 2025, imported 31 Oct 2026: quarters Sep 2025 – Jun 2026 missing) |
| **DC-6** | **Imported open history is never reconciled, and a calendar row still listed is imported open however old it is.** Only generated rows are updated or removed. The import archives only the calendar-driven kinds missing from `Deadline_Calendar`, and SA returns more than 365 days old. Everything else with no filing date comes in open. This is the "historic VAT due and others" the owner sees, and it never goes away. Part A's historic flag and sweep (§6, P5.2, P5.15) are the planned remedy. | all | `deadlines.ts:455`; `master-workbook.ts:672`, `:744-745`; `project.ts:216-219`; §1, §6, §9 (343 open imported rows past due in the real preview) | *Confirmed* |
| **DC-7** | **The default views hide the next period behind history.** Deadlines opens on "Next 30 days", and every overdue row is added to every window and sorted first (the Overdue chip exists, but the other windows include overdue rows as well). On 31 Oct 2026 a stagger-2 client's next return (quarter to 31 Oct, due 7 Dec) is 37 days away and a stagger-3 client's is 68 days away, so neither shows. Home's priorities (top 12, due within 7 days, overdue first) fill with history. The header, summary and overdue facet count history as overdue. | all | `src/renderer/src/screens/compliance/deadlinesState.ts:20`; `deadlines.ts:298-303`, `:322`, `:337`, `:377`; `src/shared/contracts/compliance.ts:43-48`, `:132-134`; `src/main/records/insights/home.ts:23-24`, `:75-114` | *Confirmed* (stagger 1: 4 made, 1 visible; stagger 2: 4 made, 0 visible; stagger 3: 5 made, 1 visible) |
| **DC-8** | **The year in progress is not made at all.** Rows are created only when **due** within 365 days. For a 31 March year end on 31 Oct 2026, the year ending 31 Mar 2027 has accounts due 31 Dec 2027, CT payment 1 Jan 2028 and CT600 31 Mar 2028, so none exists. SA 2026-27 (due 31 Jan 2028) likewise. This follows `01_PRD.md` §4.6 ("a month back to a year ahead"), but it is what the owner reads as "not calculating the upcoming period". **Decided (OD-46):** the year in progress is stored from the day its period starts, and the next one after every filing (§36, C15.8, C15.9). | accounts, CT, SA, P11D, payroll YE | `deadlines.ts:458`, `:494`, `:503` | *Confirmed* |
| **DC-9** | **Confirmation statements follow the incorporation anniversary, not the last made-up-to date.** The workbook's `LAST_STATEMENT_DATE` is read but never stored, and Companies House's `cs_last_made_up_to` / `cs_next_due` (stored by the daily check) are not facts. A company whose date moved gets the real imported CS and a generated one on the wrong date. Its next cycle is then wrong too. | CS | `src/shared/domain/deadlines.ts:509-530`; `master-workbook.ts:373`, `:395`; `src/main/db/migrations/1200_integrations/1201_companies_house.ts:35-37`; `facts.ts:40-42`, `:184-197` | *Confirmed* (fixture: 3 companies with an off-cycle generated CS) |
| **DC-10** | **The import never sets the services some kinds need, so they never recur.** There are no `SVC_*` columns for P11D, partnership return, trust return, CIS or MTD for Income Tax. The calendar's rows come in once and next year's are never made. | P11D, SA800, SA900, CIS, MTD | `master-workbook.vocab.ts:130-138`; `deadlines.ts:596-613`, `:639-649`, `:667-669` | *Confirmed* (fixture: P11D 2025-26 imported, no 2026-27) |
| **DC-11** | **Open CT payment and re-declaration calendar rows are dropped "for the rules" even when the rules cannot make them** (no CT service or year end; no duties start date). The import report says the rules will handle them. | CT payment, re-declaration | `master-workbook.ts:714-718`, `:829`; `deadlines.ts:475-476`, `:691-692` | *Confirmed* |
| **DC-12** | **One obligation shows twice when the rules key it to a register row.** Generated payroll year ends carry source `payroll:<scheme>` and re-declarations `pension:<scheme>`. Imported rows carry source `''`, so the unique key does not see them as the same deadline. | payroll YE, re-declaration | `deadlines.ts:441`, `:460`, `:502`; `src/shared/domain/deadlines.ts:619`, `:705`; `project.ts:325`; `0501_compliance.ts:79` | *Confirmed* |
| **DC-13** | A year end written without a year ("31 March", "31/03") is refused, which blocks accounts, CT, CT payment and annual VAT. The Companies House accounting reference date is not used as a fallback. | accounts, CT, VAT annual | `normalise.ts:49-80`; `master-workbook.ts:239`, `:417-421`; §9.1 (28 "something the rules need is missing") | *Likely* |
| **DC-14** | Working a period end back from a due date is a month out when the due date is after the 7th (a Direct Debit date, a typo): due 10 Nov gives 31 Oct, not 30 Sep. Accounts lose the month end (30 Sep due → 30 Dec, not 31 Dec). Such rows never meet the generated ones. | VAT, accounts | `master-workbook.ts:88`, `:91-112`, `:484-487`, `:719` | *Possible* (depends on the workbook's DUE_DATE habits) |
| **DC-15** | Self Assessment without the SA service ticked needs the register route "own agent". Only the exact words in `OWN_PRACTICE_WORDS` give it; any other spelling of the practice's name becomes "other agent". | SA | `src/shared/domain/deadlines.ts:577-579`; `master-workbook.vocab.ts:16`, `:155-162` | *Likely* |
| **DC-16** | A PAYE scheme with a blank RTI status is "unknown", which gives no payroll year end or CIS without `SVC_PAYROLL`. | payroll YE, CIS | `master-workbook.ts:525`, `:534-546`; `deadlines.ts:616-618`, `:649` | *Possible* |

**Most likely explanation of the owner's symptom, in order:** DC-1, DC-3 or DC-4 (no stagger or no service, so no VAT deadline is made at all); DC-7 (the next return exists but is out of view); DC-5 (the latest periods were never made); DC-6 (the history never clears). DC-8 explains why next year's accounts and CT are missing (now decided: stored, §36). DC-17 to DC-20, found while designing OD-46, are in §36.1.

### 23.3 Ruled out

- **The Companies House check** cannot stop a live client's deadlines. It writes only `company_status`, and only "dissolved" makes a client no longer a client (`src/main/integrations/companies-house/watch.ts:363-383`; `src/shared/domain/client-status.ts:105-110`). Housekeeping: `companyStatus` is not in `DEADLINE_FIELDS` (`listeners.ts:18`), so a change waits for the six-hourly run.
- **The rules not running.** The commit runs them in the same transaction, and the background job runs every six hours (`pipeline.ts:71-79`, `ipc/compliance.ts:42-44`). A re-import that changes only services or registers waits for the job, because "touched" covers only client rows (`engine.ts:447-512`).
- **Imported and generated VAT rows clashing for the same period.** Both use source `''`, so the key matches and only one row exists (`tests/main/import/workbook.test.ts:175`). Duplicates arise only through DC-2 and DC-14.

### 23.4 Counting it on the practice's own database (owner, read-only)

The figures above come from scratch data. The real counts settle which causes matter and size the re-import. A backup file is not a database (it is the app's own container, `src/main/backup/file.ts`), and restoring one replaces the live data, so the counts are taken on a **copy of the database file**:

1. Close AETERNA CRM on every PC.
2. Copy `aeterna.db` (and `aeterna.db-wal` and `aeterna.db-shm`, if present) from the data folder into a new, empty folder. Never open the original.
3. Open the copy read-only with a SQLCipher 4 tool, for example DB Browser for SQLite (SQLCipher build): encryption *SQLCipher 4 defaults*, key type *Raw key*, key `0x` followed by the 64 hexadecimal characters of the database key. Since P1.20 (OD-11) `database-key.json` holds the key wrapped by the Windows key store, not in the clear, so on a PC with a key store the characters can no longer be read from the file; only a plain file from an earlier build, or from a PC without a key store, shows them. The app opens the file with `PRAGMA cipher = 'sqlcipher'; PRAGMA legacy = 4; PRAGMA key = "x'<64 hex>'";` (`src/main/db/connection.ts:52-56`). The recovery sheet's 13 groups are an encoding of the same key with check characters, not the key itself.
4. Run H1–H8 and copy only the numbers. H1 also lists the workbook's stagger spellings; look at them, but send only the counts.
5. Delete the copy. Never put the key, the file or the results with names into the repository or a chat.

Every query returns counts or the workbook's own stagger text, never a name. C6.18 builds the same checks into the app as a read-only *Deadline health check*; this step is optional only if C6.18 runs before the re-import (§34, Stage 2). `date('now')` is UTC; the app uses London time, so a count can differ near midnight. "Live client" below means `c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'`.

```sql
-- H1 (DC-1): live clients whose workbook VAT periods text could not be read, and the spellings
SELECT CASE WHEN instr(rest, ' · ') > 0 THEN substr(rest, 1, instr(rest, ' · ') - 1) ELSE rest END AS stagger_text, count(*) AS n
FROM (SELECT substr(c.notes, instr(c.notes, 'VAT periods in the workbook: ') + 29) AS rest
      FROM clients c
      WHERE c.vat_stagger IS NULL AND instr(c.notes, 'VAT periods in the workbook: ') > 0
        AND c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved')
GROUP BY 1 ORDER BY 2 DESC;

-- H2 (DC-3): VAT number, stagger or VAT history on file, but no VAT service at all
SELECT count(*) AS n FROM clients c
WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'
  AND (c.vat_number IS NOT NULL OR c.vat_stagger IS NOT NULL
       OR EXISTS (SELECT 1 FROM deadlines d WHERE d.client_id = c.id AND d.kind = 'vat_return' AND d.origin = 'imported'))
  AND NOT EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = 'vat');

-- H2b: the same evidence, but the VAT service is recorded as not running (SVC_VAT N, or VAT in HISTORIC_MODULES):
--      deregistered clients, to check by hand, never to switch on
SELECT count(*) AS n FROM clients c
WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'
  AND (c.vat_number IS NOT NULL OR c.vat_stagger IS NOT NULL
       OR EXISTS (SELECT 1 FROM deadlines d WHERE d.client_id = c.id AND d.kind = 'vat_return' AND d.origin = 'imported'))
  AND EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = 'vat' AND s.active = 0)
  AND NOT EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = 'vat' AND s.active = 1);

-- H3 (DC-4): no stagger, but the client's own VAT period ends settle it
SELECT count(*) AS n FROM (
  SELECT c.id, count(DISTINCT CAST(substr(d.period_end, 6, 2) AS INTEGER) % 3) AS residues, count(*) AS periods
  FROM clients c JOIN deadlines d ON d.client_id = c.id AND d.kind = 'vat_return'
  WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved' AND c.vat_stagger IS NULL
  GROUP BY c.id) WHERE residues = 1 AND periods >= 2;

-- H4 (DC-2, and DC-14 rows a month out): a stagger that contradicts the months of the imported VAT periods
SELECT count(DISTINCT c.id) AS n FROM clients c
JOIN deadlines d ON d.client_id = c.id AND d.kind = 'vat_return' AND d.origin = 'imported'
WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'
  AND c.vat_stagger IN ('1','2','3') AND (CAST(substr(d.period_end, 6, 2) AS INTEGER) % 3) <> (CAST(c.vat_stagger AS INTEGER) - 1);

-- H5 (DC-6, DC-7): open deadlines by kind, origin and due bucket (how much history dominates)
SELECT d.kind, d.origin,
  CASE WHEN d.due_date < date('now') THEN '1 overdue' WHEN d.due_date <= date('now','+30 days') THEN '2 next30'
       WHEN d.due_date <= date('now','+90 days') THEN '3 next90' ELSE '4 later' END AS bucket, count(*) AS n
FROM deadlines d JOIN clients c ON c.id = d.client_id
WHERE d.status = 'open' AND c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'
GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

-- H6 (DC-5): per kind, clients with a gap between the last imported and the first generated period
SELECT g.kind, count(*) AS clients_with_gap FROM (
  SELECT client_id, kind, max(CASE WHEN origin = 'imported' THEN period_end END) AS last_imported,
         min(CASE WHEN origin = 'generated' THEN period_end END) AS first_generated
  FROM deadlines GROUP BY client_id, kind) g
JOIN clients c ON c.id = g.client_id
WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'
  AND g.last_imported IS NOT NULL AND g.first_generated IS NOT NULL
  AND julianday(g.first_generated) - julianday(g.last_imported) >
      CASE g.kind WHEN 'vat_return' THEN (CASE c.vat_stagger WHEN 'monthly' THEN 45 WHEN 'annual' THEN 400 ELSE 100 END)
                  WHEN 'cis_return' THEN 45 WHEN 'mtd_update' THEN 100 ELSE 400 END
GROUP BY g.kind;

-- H7 (DC-10): imported kinds whose service the import never sets, so they will not recur
SELECT d.kind, count(DISTINCT d.client_id) AS clients FROM deadlines d JOIN clients c ON c.id = d.client_id
WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'
  AND d.origin = 'imported' AND d.kind IN ('p11d','partnership_return','trust_return','cis_return','mtd_update')
  AND NOT EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = d.client_id AND s.active = 1
                  AND s.service = CASE d.kind WHEN 'cis_return' THEN 'cis' WHEN 'mtd_update' THEN 'mtd_income_tax' ELSE d.kind END)
GROUP BY d.kind;

-- H8 (DC-12, and near-duplicates such as a 4-4-5 end beside a month end): two open rows for one obligation.
--    Two PAYE schemes or two pensions on one date are separate obligations and are not counted.
--    The 20 days are wider than the ±10-day slot of §27.1 on purpose, to catch near misses; DC-14 rows, a month out, show in H4.
SELECT a.kind, count(*) AS pairs FROM deadlines a
JOIN deadlines b ON b.client_id = a.client_id AND b.kind = a.kind AND b.id > a.id AND a.status = 'open' AND b.status = 'open'
 AND ((a.period_end = b.period_end AND a.source <> b.source AND '' IN (a.source, b.source))
      OR (a.period_end <> b.period_end AND abs(julianday(a.period_end) - julianday(b.period_end)) < 20))
JOIN clients c ON c.id = a.client_id
WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'
GROUP BY a.kind;
```

Twenty further checks (year end missing, confirmation statement off the Companies House cycle, SA-registered people with no route, PAYE schemes that give nothing, CT evidence with no CT service, period ends worked back from a due date after the 7th, and so on) are specified with C6.18. The record of a run goes to `PASSES.md` as counts only.

C6.18 (`deadlineHealth()`, `src/main/records/compliance/health.ts`, P7.18) runs H1–H8 with London's day in place of `date('now')`, and these six, over live clients, each by a stable id:

| Id | Cause | Counts |
|---|---|---|
| `year_end_missing` | DC-13 | Clients with no year end whose running service needs one: accounts (company, LLP, charity), Corporation Tax (company, charity) or VAT with the annual stagger; broken down by the kind it blocks |
| `cs_off_cycle` | DC-9 | Clients with an open confirmation statement made up to a date after the last made-up-to date Companies House holds that is not the end of a review period counted on from it; only where Companies House's data is fresh, read through the fact sources (`registerDeadlineFactSource`) |
| `sa_no_route` | DC-15 | Individuals and sole traders registered for Self Assessment with no running Self Assessment service and no `own_agent` filing route, so no return is worked out |
| `paye_gives_nothing` | DC-16 | PAYE schemes of `unknown` status on a client with no running payroll service and no running scheme, so no payroll year end is worked out |
| `ct_without_service` | DC-11 | Clients with a Corporation Tax UTR or imported CT600 or CT payment rows, and no Corporation Tax service at all |
| `vat_period_month_out` | DC-14 | Imported VAT returns due no later than a month after their period end, which no VAT return is: the period end was worked back from a due date after the 7th (accounts that lost the month end show as near misses in H8) |

Later checks are added with the tasks that make what they count: OD-46's H9–H18 (§36) and §29.3's data readiness counts (P8.64b).

---

## 24. Making the current and next period appear without HMRC (target)

These fixes make every kind of deadline right from the workbook alone, except MTD for Income Tax sign-up, which only HMRC knows. HMRC (§27) then confirms VAT and Income Tax and replaces what it knows better. Each fix names the cause it closes and its task in C6.

1. **One stagger reader, in one place** (DC-1, DC-2; C6.1). A pure `parseVatStagger(text)` in `src/shared/domain/` reads every month name or number in any order and maps the set by month mod 3 (0 → stagger 1, 1 → 2, 2 → 3). It accepts "stagger N" and a bare N. It treats "Qn" and a single month as ambiguous unless the period ends agree (point 2). It matches "monthly" and "annual" only when no months are present. The importer uses it, and C6.1a adds a VAT periods column to the paste import that uses it too; the client form already takes a fixed choice (`src/main/records/clients/clients.ts:210`). Text it cannot read raises a warning finding `vat_stagger_unreadable` on field `STAGGER`, so it shows in the preview and the data-issues register.
2. **The stagger from the client's own period ends** (DC-4; C6.2). After the VAT sheet and the calendar are read, the months of the client's VAT period ends settle the stagger: one residue across at least two periods gives that stagger; consecutive months give monthly; a single period end with the next 12 months later gives annual. Precedence, highest first: HMRC's obligations once connected (§27.3), then the period-end evidence, then the text. Where the text and the period ends disagree, the period ends win and a warning finding `vat_stagger_conflict` is raised.
3. **Services from evidence, not only from ticks** (DC-3, DC-10, DC-16; C6.3, C6.3b, C6.11). The `vat` service is running when the VAT sheet has a VAT number, a period ending in the last 15 months, or an open calendar VAT row, unless `SVC_VAT` is explicitly N, `HISTORIC_MODULES` lists VAT (recorded as no longer running, `master-workbook.vocab.ts:140`, `master-workbook.ts:228`), or the client is no longer a client. A VAT number with VAT in `HISTORIC_MODULES` raises a warning finding instead (H2b). Calendar P11D rows give `p11d`. A partnership or LLP with SA or partnership-return rows gives `partnership_return`; a trust likewise gives `trust_return`. A running scheme with CIS subcontractors gives `cis`. These four create recurring deadlines the import never made, so they are C6.3b, outside the early set unless the owner accepts each as a fix (OD-29). A scheme with employees in its latest year counts as running. `mtd_income_tax` comes from HMRC's MTD status once connected (§25.2), never guessed. Each derived service is an info finding, so the partner sees it in the preview. An `SVC_*` value the vocabulary does not know becomes an `unknown_value` finding instead of being dropped.
4. **Say what is missing** (DC-3; C6.4, C6.4a). The rules' "cannot work out" note gains "VAT number or VAT history on file but no VAT service (fix: services)". That needs two new facts, `vatNumber` and `hasVatHistory`, in `DeadlineFacts` (`facts.ts:184-197` maps only today's fields). The onboarding gaps gain the same. Today both are silent unless the service is already on.
5. **Keep a calendar row unless the rules really make it** (DC-11; C6.5). An open CT-payment or re-declaration calendar row is dropped only when the rules will produce the same key: same service active, year end or duties date present, same period end. Otherwise it is imported, with a warning finding naming what to add.
6. **One row per obligation** (DC-12; C6.6). Before inserting a register-keyed row (`payroll:n`, `pension:n`), `applyFacts` adopts a stored row of the same kind and period end with source `''` when the client has exactly one such scheme. It sets that row's source rather than adding a second row.
7. **Confirmation statements from the last made-up-to date** (DC-9; C6.7–C6.7b). In order: the later of Companies House `cs_last_made_up_to` (when fresh) and the latest filed CS row's period end (the made-up-to date recorded at filing, C15.5c), then the workbook's `LAST_STATEMENT_DATE`, then incorporation. It reaches the rules as a new fact `csMadeUpTo`, supplied by a **Companies House fact source** registered by integrations through `registerDeadlineFactSource()` in compliance, the same registry §27.1 uses for HMRC (compliance never reads `ch_company_state` itself; the precedent is `registerOnboardingEvidence`, `onboarding.ts:181`). No schema change. Accounts gain the same cross-check against Companies House's `accounts_next_due`. The rules change bumps `DEADLINE_RULES_VERSION`.
8. **A year end needs no year** (DC-13; C6.8, C6.8a). `YEAR_END` accepts day and month alone (C6.8, in the import). A company client with none falls back to the Companies House accounting reference date, supplied by the same fact source inside compliance's facts, not by the import (the import adapter sees only `{ today }`, `pipeline.ts:52-58`) (C6.8a). The finding names the services it unblocks.
9. **Period ends worked back from a due date snap to the stagger or the year end** (DC-14; C6.9). Unknown stagger means a finding, not a guess.
10. **The practice's own name for "own agent"** (DC-15; C6.10, C6.10a). Taken from Firm details and passed to the adapter in a new `AdapterContext.firmName` (`canonical.ts:197`, read in `pipeline.ts`), matched by name key. A recent `SA_Returns` row (last two tax years) counts as evidence for the SA service.
11. **Fill the gap as history, not as work** (DC-5; C6.12, after P5.2). At the import commit, and from the deadline check, every period of a running service between the last imported period of that kind and today − 31 days is created **historic**: open, `historic = 1`, basis "Not in the workbook; outcome unknown". It is visible on the client file. Part A's sweep selects only imported rows (P5.15), so C6.12a widens it to historic rows of either origin. For VAT and Income Tax, HMRC's obligations close them with the real received date (§27.4). Depends on OD-21 (b), the historic flag.
12. **Old open imported rows become history at import** (DC-6; C6.13). An open imported row due more than N days before the import day is imported historic. N is the owner's choice (OD-41), recommended 90. This extends P5.5.
13. **Show what is next, not what is old** (DC-7, DC-8; C6.14, C6.16 and C15).
    - *Deadlines* (C6.14, C6.14b): the existing Overdue chip stays; overdue rows stop being added into every other window and are shown in their own section above the list. The default window becomes "Next 90 days" (`quarter` already exists, `contracts/compliance.ts:44-54`). Historic rows are excluded by Part A (P5.10), not by C6.14. These are corrections of today's view and join the early set (OD-29).
    - *Client file*: the year in progress is stored as real rows (OD-46, §36) and shown in two groups, *Due within 12 months* and *Later: periods under way*; the worklist gains a *Later* window. The *Coming up* projection first planned here (C6.15) is withdrawn. Rows confirmed by HMRC carry the HMRC chip once §27 is live.
    - *Home*: priorities exclude history and keep slots for the next 7 days.
    - *Clients list*: a Next deadline column is **not** in C6. The clients domain never imports compliance (`listeners.ts:11-12` runs the other way), so it needs a registry from compliance into the clients list; it is left for the clients-list work in Phase 3 with its own design.
14. **Rerun the rules when a status changes** (§23.3 housekeeping; C6.17). Add `companyStatus` to `DEADLINE_FIELDS`. Add every client whose child rows a commit wrote to the touched set.
15. **The deadline health check** (§23.4; C6.18–C6.18d). A read-only channel (C6.18, early) and a panel (Compliance → Deadlines → *Health check*, managers; C6.18b, after P2.53) that run the H-checks of §23.4 and the twenty more, and give counts with a link to the filtered list. It also shows when the six-hourly check last finished (C6.18d), because the audit log stays silent when nothing changes. It runs before and after a re-import and every sync (§29).

**Healing the existing records.** The import engine's three-way merge (`src/main/import/core/engine.ts:190-213`) replaces a value that still equals the last import's snapshot, so a stagger stored as blank last time is filled now. It keeps anything a person changed or cleared since: when the workbook's value also changed, the preview lists the field under *Kept as is* (`src/renderer/src/screens/import/kit.tsx:94`, `:124`) and the app's value stays; to take the workbook's value, change it on the client record. It adds missing `client_services` rows. The tests are `workbook.test.ts:211-228` (a workbook change comes through; a clash is kept). So after C6.1–C6.5 **and C6.17** (or a *Recheck all clients*), **running the import again with the same workbook** sets the missing staggers and services, corrects wrong staggers nobody has edited by hand, and the rules then make the current and next periods.

**Before committing a re-import, read one number.** The re-import adds back every row imported before and deleted here since (`engine.ts:374`: "… deleted here since and will be added again"), clients, contacts and deadlines alike, and the preview counts them. If that count is not 0, stop: either wait for Part A's omission tools (P5.6–P5.9), or commit and delete those rows again at once, and record which in the pass.

---

## 25. What HMRC offers the practice

### 25.1 The catalogue, tiered

Release 1 is what HMRC will approve for production now, and what answers the owner's question about the latest and next VAT period. Release 2 is built and tested in the sandbox alongside release 1, and switched on in production only after HMRC's Software Developer Support Team (SDST) confirms access (§25.3, OD-31). "Later" waits for HMRC's availability or a separate decision. All are user-restricted with the practice's agent services account token unless marked **app** (application-restricted, client credentials) or **open**. Versions are the ones to pin in the `Accept` header (`application/vnd.hmrc.<v>+json`).

| Tier | API (version) | Powers in the CRM | Notes |
|---|---|---|---|
| **R1** | Agent Authorisation (2.0) | Relationship status per client and service (MTD VAT; MTD Income Tax main or supporting) with "checked at"; the *Request authorisation* wizard (creates the request, gives the client's link and a 21-day countdown); the request tracker (the CRM keeps its own history, because HMRC lists only 30 days); cancel; de-authorise; **a check of the identifiers held**: HMRC refuses a wrong VRN, VAT registration date, NINO or postcode with a named error | Not 1.0 (no de-authorise). Agent type is found by checking with `agentType=main`, then `supporting` (the response has no body). HMRC says fraud headers are not required here; send them anyway (KB §C1). REF agent-authorisation-api 2.0; KB §D2 |
| **R1** | VAT (MTD) (1.0) | **Open obligations** (the period now due to file and the period already running, with HMRC's start, end and due dates); filed periods with HMRC's **received** date (on-time or late); file a return (9 boxes, declaration, receipt); view a filed return (4 years, MTD era); liabilities and payments; penalty points, late-payment penalties and interest; customer information (effective registration date, Flat Rate Scheme) | Mandatory for approval: obligations and submit. Period keys are never shown. Obligations: ranges at most 366 days. Liabilities and payments: at most 365 days (the OpenAPI file; the guide says 366), `from` no earlier than 2017-12-01, `to` no later than today. HMRC creates an obligation on the first day of its period. Fulfilment: updated by the next morning for a filing Monday–Friday in working hours; after 6pm on a Friday, possibly not until the Tuesday (the Wednesday after a bank-holiday weekend). Sandbox data is canned for 2017–2019. REF vat-api 1.0; KB §E3 |
| **R1** | Check a UK VAT number (2.0) **app** | Check a client's VAT number at onboarding, on a person's action. The name and postcode returned are compared with the record and Companies House. Optional proof of the check (`consultationNumber`) with the practice's own VAT number as requester | Sandbox and production (test with HMRC's mock VRNs; production credentials only after sandbox testing). Version 2 needs its own registration (HMRC: about 2 weeks). HMRC restricts the API to traders' due diligence on VAT-registered businesses, so periodic re-checks and diagnosing a 404 from VAT obligations wait for SDST's answer (A4 g). A 404 (`NOT_FOUND`) means HMRC has no registration for that number; the cause is not stated. Accepts 9- or 12-digit numbers. KB §E8 |
| **R1** (subject to A4 e) | Initiate payment (1.0) **app** | **Pay now** on a VAT liability or a Self Assessment balance: HMRC's own payment page opens in the browser with the amount filled in; the CRM records HMRC's status (`InProgress`, `Completed`, `Failed`) until HMRC's ledger catches up. The page is for whoever pays: the button says "Open HMRC's payment page (you will be paying)". *Send the payment link to the client* is offered only if SDST confirms both agent use and how long a journey stays valid (HMRC: lifetimes "not yet determined") | No money is handled. HMRC designs the journey for the customer's browser, and KB §E4 says agents pay VAT through the unauthenticated pay-online route; ask SDST (A4 e). The VAT reference is the 9-digit VRN. KB §G3 |
| **R2** | Self Assessment Individual Details (2.0) | MTD for Income Tax status per client for this year and, when HMRC has set it, next year (`futureYears=true`; HMRC says availability after the current year varies): MTD Mandated, MTD Voluntary, Annual, MTD Exempt, Digitally Exempt, Dormant or No Status, with HMRC's reason; "not signed up" badge on `CLIENT_NOT_MTD_ENROLLED`; drives whether quarterly updates are expected and **suggests** switching the `mtd_income_tax` service on or off (previewed, applied by a person, OD-40) | Supporting agents: allowed. KB §F2 |
| **R2** | Business Details (2.0, reads) | Each self-employment and property business with its `businessId`, trading name, start and end dates, quarterly reporting type, latency ("reporting annually until …"; never the word *latent*), cash or accruals | Writes are later. Supporting agents: most reads. KB §F3 |
| **R2** | Obligations (3.0) | **The whole tax year's quarterly updates per business** and the tax return obligation, with HMRC's due dates and received dates; replaces the rule-made `mtd_update` rows | Due on the 7th from 2026-27 (the guide is inconsistent; HMRC's `dueDate` is the authority). Ranges at most 366 days. Fulfilment up to an hour after filing. KB §F3 |
| **R2** | Individual Calculations (8.0, read and in-year) | In-year estimate of Income Tax and NIC with the disclaimer; the calculation viewer | **Main agent only.** HMRC's corrections and revenue amendments (`customerServiceMessages`) arrive only in 9.0, which is "[test only]", breaking and sandbox-only (December 2026, TBC). KB §F6 |
| **R2** | Self Assessment Accounts (4.0, reads) | Balance: overdue, payable now, pending (the next payments on account) with due dates; payments and how HMRC used them; charge history; Income Tax penalties; coding-out status | **Main agent only.** Data since MTD sign-up only. KB §F7 |
| **R2** | Business Income Source Summary (3.0) | Year-to-date profit or loss per business, the only in-year profit figure a supporting agent may see | KB §F5 |
| Test | Hello World (1.0), Create Test User (1.0), Test Fraud Prevention Headers (1.0), Agent Authorisation Test Support (1.0, **open**), Self Assessment Test Support (1.0), legacy test stubs | *Test connection* in Settings; sandbox tools (development builds only); the fraud-header check in the sandbox and its CI gate; simulated client acceptance; repeatable Income Tax sandbox state | Create Test User, the two Test Support APIs and the legacy stubs: development builds and the sandbox only. **Hello World is also in production**, for *Test connection*. Test Fraud Prevention Headers exists **only in the sandbox** and reports only on sandbox requests; in production, Diagnostics shows the local collector check and HMRC's monthly status (§26.4, C13.8) |
| Later | Income Tax filing: Self Employment Business 5.0, Property Business 6.0, BSAS 7.0, Individual Losses 7.0, Tax Liability Adjustments 1.0, CIS Deductions 3.0, Other Income 3.0, the "Individuals …" additional-information family, Individual Calculations 9.0 (the tax return, amendments and HMRC's corrections) | Quarterly updates, year-end adjustments, losses and the tax return through the CRM | Only if the practice files Income Tax through this product, and only after SDST confirms the market window (§25.3). Needs HMRC's minimum functionality standards in full (KB §F9) |
| Later | Self Assessment Assist (1.0), VAT Assist (from April 2027) | HMRC's messages on a draft, shown word for word and in order, then acknowledged | VAT Assist is alpha |
| Later | View Self Assessment Account (1.0) | **The only UTR-keyed Self Assessment account for non-MTD clients**: overdue, payable, pending (with dates), interest, payment history, up to 6 + 1 years | Sandbox-only today. Supporting agents refused. Needs each client's Self Assessment authorisation linked to the agent services account (HMRC's online journey; the Agent Authorisation API covers only MTD VAT and MTD Income Tax). Add when HMRC moves it to production (KB §G2) |
| Later | Legacy SA pre-population (one entry): Individual Tax 1.1, Employment 1.2, Income 1.2, Benefits 2.1, National Insurance 1.1, Marriage Allowance 2.0 | "HMRC data to help complete the return" for non-MTD clients | Needs the SA-for-agents enrolment; whether an agent services account token works is unverified (KB §G1) |
| No | Push Pull Notifications; Individual Losses 6.0; customs, transit, excise, ISA, Relief at Source, IRR, Pillar 2, SDES and the rest | — | No in-scope API uses notification boxes, so sync must poll. **Unsubscribe the two sandbox-only Customs Declarations 2.0 subscriptions**: they block production credentials (KB §A6) |

**Counting:** R1 4, R2 6, Test 6, Later 13 (9 in the first row, 2, 1, and the legacy pre-population as one), No 3 groups: 32.

### 25.2 The latest and the next period: what HMRC can and cannot give

| Obligation | Latest (now due, or just filed) | Next (already running) | After that | Source of truth |
|---|---|---|---|---|
| **VAT return** | HMRC: open obligation with start, end and due; or fulfilled with the received date | HMRC: created on the first day of its period, so present as an open obligation | Not at HMRC yet: **projected** from the stagger, replaced by HMRC's obligation on the first day of the period | HMRC for periods it holds; rules beyond |
| **VAT owed or paid** | HMRC liabilities and payments, after filing, next morning | Before filing, only the CRM's own draft 9-box figure | — | HMRC |
| **MTD Income Tax quarterly updates and tax return** | HMRC Obligations: the year's four quarters and the tax return obligation, from the start of April | Same (the whole year exists) | Next tax year: status from Individual Details `futureYears` when HMRC has set it; obligations appear in April | HMRC, with the rules as fallback before connection |
| **Self Assessment payments on account** | MTD clients: SA Accounts pending balances with due dates (main agent) | Same | — | HMRC for MTD clients; rules for the rest |
| **Non-MTD Self Assessment return** | No REST API (View SA Account is sandbox-only) | — | — | Rules (31 January) |
| **Corporation Tax, PAYE/RTI, P11D, CIS returns** | No REST API: these are the XML Transaction Engine services and the 64-8 (KB §G6, §D1) | — | — | Rules |
| **Accounts, confirmation statement** | Companies House (already checked daily) | Companies House next due dates | Rules | Companies House |

So "the latest and the next period from the API" is fully answerable for **VAT** and for **MTD Income Tax**. For everything else the answer comes from the rules, made right by §24 and checked against Companies House for accounts and confirmation statements.

### 25.3 What HMRC requires (the rules the build must keep)

| Rule | What the product does | Source |
|---|---|---|
| OAuth 2.0 authorisation code for user-restricted APIs; PKCE S256; `state`; exact redirect URI; code used within 10 minutes; client secret never sent to `/authorize`; handle `error=access_denied` | A loopback listener on the registered `http://localhost:8095/hmrc-callback`, opened in the **system browser**. HMRC's sign-in pages are never automated, scripted or filled in. | KB §B5, §B8, §B1 |
| Agents sign in with their **agent services account** user ID | The connect screen says so, in HMRC's terms | KB §D1, §E2 |
| Access token 4 hours; refresh token **single-use**; refreshing invalidates the old access token; 18-month grant; users may revoke at any time | Refresh under a per-connection lock; store the new token in the same step; `invalid_grant` means *Reconnect to HMRC* | KB §B5 |
| Request every scope up front: adding one later forces a new grant with 2-step verification | One connection asks for every scope the product will use within the grant's life: R1 (`read:vat`, `write:vat`, the five Agent Authorisation scopes, `hello` for the connection check of §26.3) and, if the production application is already subscribed, R2's `read:self-assessment`. If R2 is added later, the release tells every practice that one reconnect (with 2-step verification) is needed | KB §B6, §B7 |
| `Accept: application/vnd.hmrc.<version>+json` on every call; log `Deprecation`, `Sunset` and `Link` | Pinned per API; deprecation surfaced in Settings → HMRC | KB §B9, §B10 |
| **3 requests per second per application**, across every installation of every firm; HMRC advises against batching and asks to be contacted when the limit keeps being hit | Paced queue, back-off on 429; see §26.7 | KB §B12 |
| Fraud-prevention headers on every VAT and Income Tax call, by law; no placeholder values; a value may be left out (or sent empty) only after HMRC has agreed it | §26.4 | KB §C1–§C6 |
| Error format `{code, message, errors[]}`; evidence that errors are handled to the specification | One mapper from every documented code to a plain sentence and an action | KB §B11 |
| TLS 1.2+, no certificate pinning, no CORS (no call from the renderer) | Calls only from the main process, through the transport OD-16 settled: `net.fetch`, Chromium's network stack, so the PC's proxy settings apply (`04_TRD.md` §10.6, P2.8) | KB §B1, §B14 |
| Encrypt tokens and personal data at rest; separate customers' data; role-based access; export and delete; **"You should not store customers' HMRC sign-in details"**; 72-hour breach reporting to HMRC and the ICO | §26.6; the vault conflict in §31 | KB §B18 |
| Period keys never shown to users | Stored, hidden in the data explorer, never in any channel's result | KB §E3 |
| HMRC's Income Tax wording ("Making Tax Digital for Income Tax", "quarterly update", "tax return"; never "crystallisation", "EOPS", "latent" or "final declaration") | UI copy | KB §F13; HMRC's MTD terminology guide (the KB wrongly allows "final declaration") |
| One production application per vendor, named after the organisation, with a privacy policy and terms URLs | Owner actions A5–A7 | KB §B15, §B17, §B19 |
| Sandbox application deleted after 6 months with no call; test users after 90 days unused | A1; a weekly sandbox regression (C13.6) keeps both alive | KB §A6, §B16 |
| **Income Tax market window**: "HMRC is no longer accepting production credential access requests for new 2026–27 quarterly update products, as the market window for these products has now closed." The banner also appears on the read-only Income Tax APIs | Release 2 is built in the sandbox; production waits for SDST's answer on read-only agent access and on 2027-28 (A4) | KB §F1; REF landing pages |

### 25.4 Mandatory texts (verbatim; held as constants in `src/shared/contracts/hmrc.ts`, except the VAT agent declaration: `src/main/integrations/hmrc/vat-return.ts` holds it, shown through `hmrcVat.returnForm`; P8.41 and P8.42)

- **VAT return, agent** (shown before submission; `finalised: true` only after confirmation): "I confirm that my client has received a copy of the information contained in this return and approved the information as being correct and complete to the best of their knowledge and belief."
- **VAT return, business**: "When you submit this VAT information you are making a legal declaration that the information is true and complete. A false declaration can result in prosecution."
- **Income Tax tax return, agent** (later tier): "I confirm that my client has received a copy of all the information being filed and approved the information as being correct and complete to the best of their knowledge and belief. My client understands that they may have to pay financial penalties and face prosecution if they give false information."
- **Income Tax tax return, individual** (later tier), held as **two constants** with the tick box between them, because HMRC leaves the control to the vendor: the lead-in "Before you can submit the information displayed here in response to your notice to file from HM Revenue & Customs, you must read and agree to the following statement by", then the declaration "I declare that the information and tax return I have submitted are (taken together) correct and complete to the best of my knowledge. I understand that I may have to pay financial penalties and face prosecution if I give false information."
- **In-year calculation disclaimer** (a disclaimer is mandatory; this is HMRC's suggested wording): "This calculation is only based on information HMRC have received about your income and expenses to {date}. This may change as we receive further information about you during the tax year."
- **Connect screen** (HMRC's requirement, the CRM's words): "Sign in with your agent services account user ID, not an old Government Gateway agent ID. HMRC asks you to use your agent services account to authorise software."
- **HMRC Assist** (later): messages shown word for word, in HMRC's order, then acknowledged; filing is never blocked.

---

## 26. Architecture (target)

### 26.1 Where it lives

The codebase's conventions win over the build brief's wherever they differ (the brief assumes `src/main/hmrc/`, an `IElectronAPI` type, zod, renderer stores, two-dot channel names and migrations with rollback; none of these exists or is allowed here).

- **Main process:** `src/main/integrations/hmrc/**`, owned by the integrations domain (`docs/DOMAINS.md`; C14.8 records the new paths there). `config.ts`, `settings.ts`, `platform.ts`, `oauth/{pkce,loopback,authorize,client-credentials,refresh}.ts`, `connections.ts`, `fph/{collect,encode,headers}.ts`, `http/{limiter,client,errors}.ts`, `api-log.ts`, `apis/*.ts` (one hand-written client per API, written against the REF, versions pinned), `relationships.ts`, `vat-return.ts`, `sync/{service,store,ledger,facts,shadow,report,schedule}.ts`, `notices.ts`, `preview.ts`, `risk.ts`, `index.ts` (what other domains may call). Handlers in `src/main/ipc/hmrc.ts`, called from `registerIntegrationsHandlers()`, so `register-all.ts` is untouched.
- **Pure rules:** `src/shared/domain/hmrc/{identifiers,vat-return,hints,errors}.ts`: the 9-digit VRN for VAT (MTD) paths, box arithmetic in whole pence, the KB §E6 prompts, error code to sentence and action. Unit-tested without a network.
- **Contract:** `src/shared/contracts/hmrc.ts` (`HmrcContract`, `hmrcChannels … satisfies ChannelTable`), spread into the integrations contract, so `src/shared/ipc/contract.ts` and the preload are untouched. Channel names have one dot (`tests/contract.test.ts:51`). **The `hmrc.*` area is already taken:** `hmrc.list`, `hmrc.get`, `hmrc.save` and `hmrc.delete` are compliance's submission-log channels (`src/shared/contracts/compliance.ts:410-413`) and stay there. The integration's areas are `hmrcConnection.*` (settings, connection, tests, diagnostics), `hmrcAgent.*`, `hmrcVat.*`, `hmrcItsa.*`, `hmrcPay.*`, `hmrcApiLog.*` (the API log; compliance's "HMRC log" is the submission log), `hmrcSync.*` and `hmrcSandbox.*`. The client file's previews, the identity confirmation and the shared-VRN choice (C10.12a, P8.62a) are in `hmrcSync.*`: `hmrcSync.identity` and `hmrcSync.suggestions` (reads; staff for their own clients), `hmrcSync.applySuggestion` (staff for their own clients, once the identity is confirmed), `hmrcSync.confirmIdentity` and `hmrcSync.chooseVatFiler` (managers and partners). `hmrcSync.identity` and `hmrcSync.confirmIdentity` take an optional `service`, `MTD-VAT` unless given (OD-74 (b), P8.83c): for `MTD-IT` the identity lists HMRC's businesses and the record's income sources (`itsa`) in place of the VAT name and registration date, with the key of what is shown (`itsa.listKey`), and the confirmation sends that key back and is refused when HMRC's list or the income sources have changed; neither carries the NINO or an HMRC business id. Inputs are checked with `src/main/ipc/input.ts`; no new dependency. Events in the integrations block of `src/shared/ipc/events.ts`: `hmrcConnection.changed`, `hmrcSync.progressed`, `hmrcData.changed`. Notification kinds (§30.6) keep the `hmrc.` prefix; they are not channels.
- **Every channel is declared, handled and classified in one task** (§33): `tests/contract.test.ts:27-35` fails on a channel with no handler, and after P1.42 the access-matrix test fails on a channel not classified.
- **Renderer:** `src/renderer/src/screens/hmrc/**` in the target layers from the first commit: a `use<Screen>.ts` hook, a `*View.tsx` presenter and a thin container (`CLAUDE.md`, *State Separation*). The Companies House screens are not copied, because they fetch inside the component.
- **Compliance stays the only writer of deadlines.** HMRC data reaches it through a registered fact source (§27.1), not through a second writer. Compliance tells integrations that a row was filed through a second registry, `registerDeadlineFiledListener()` (C10.10a), so compliance never imports integrations.
- **References stay the owner of authorisation records.** An exported `applyHmrcRelationship()` maps HMRC's request and relationship states onto `agent_authorisations` (method `asa_request`).
- **The vault is never imported by the HMRC module.** A boundary test enforces it (C7.19).

### 26.2 Connecting the practice's agent services account

1. A partner presses **Connect to HMRC** in Settings → HMRC and re-enters their password (`requireRecentReauth`, `src/main/auth/reauth.ts:68-75`).
2. Main builds the authorise URL (PKCE S256 verifier and challenge, a random `state`, the scopes of §25.3, the registered redirect URI). It starts a one-shot listener on `127.0.0.1` and `::1`, port 8095, path `/hmrc-callback`, and opens the **system browser** at HMRC (`HmrcPlatform.openBrowser`, which opens only HMRC's two authorise URLs and a checked payment redirect: Initiate payment 1.0's `redirectURL`, on exactly `tax.gov.uk` under `/payments/start/`, the one page HMRC's published documentation for the API names, for both environments; read 9 November 2026, P8.47a). The structure copies the Microsoft 365 sign-in (`src/main/email/microsoft.ts:63-81`, `:148-229`). The differences: a fixed port and path, a 10-minute wait instead of 5, a client secret in the token request, and fallback ports 8096–8099 tried in order **if** the owner registers them on the hub (A3). A busy port gives "Port 8095 is in use by another program".
3. On the callback: check `state`; `error=access_denied` gives a friendly page and "HMRC sign-in was cancelled" in the app; otherwise exchange the code (with the verifier and secret) at once. The friendly page says "You can close this window and return to AETERNA CRM."
4. Store: the **refresh token sealed** with `field-crypto` in `hmrc_connections.refresh_token_enc` (the `*_enc` column rule with `encryptedCheck`, `docs/ARCHITECTURE.md`; context `hmrc_connections.refresh_token`), with the ARN, environment, the granted `scope` string, the grant's start (for the 18-month countdown) and the status. The **access token stays in memory only**. Tokens sealed under the database key open on any PC that holds the same key, which is what Part B's shared folder needs (§15.3, OD-26 (a)). Electron `safeStorage` would tie them to one Windows profile and force a reconnect after every move, so it is not used.
5. Application-restricted calls (Check a UK VAT number, Initiate payment, Create Test User, Test Fraud Prevention Headers, Hello World `/hello/application`) use a client-credentials token kept in memory for its 4 hours, with no refresh token. Agent Authorisation Test Support and Hello World `/hello/world` are open (no token); Self Assessment Test Support uses the user token.
6. **Several agent services accounts.** A practice with clients spread over two sign-ins holds two connections; each client's relationship row records which connection is authorised (`hmrc_relationships.connection_id`, §27.2). HMRC answers the wrong connection's token with 401 for that client (KB §B5), which §26.3 treats as a client routing problem, never as a broken connection.

### 26.3 Every call, in one pipeline (`HmrcClient`)

limiter (wait for a token) → token (memory, or refresh under the lock) → fraud headers for the call's connection method → `Accept` for the API → `AbortSignal` timeout (30 s) → send through the OD-16 transport → map the result. **This table is the one retry policy**; §28 refers to it.

| Result | Handling |
|---|---|
| 2xx | Parse; capture `Deprecation`, `Sunset`, `Link`; write `hmrc_api_log` |
| 401 (`INVALID_CREDENTIALS`, `UNAUTHORIZED`) | Refresh once under the lock and retry once. If it fails again, probe the same token with a call tied to no client (Hello World `/hello/user`, scope `hello`). If the probe also gets 401, the connection is *needs reconnect*. If the probe succeeds, the problem is this client only: try the client's other connections (§26.2 item 6), mark the client "not reachable with this account" if none works, and leave the connection as it is |
| 400 `invalid_grant` on refresh | Connection `needs_reconnect`; notify partners and managers (`hmrc.reconnect`); stop the run |
| 403 `CLIENT_OR_AGENT_NOT_AUTHORISED` / `FORBIDDEN` | Re-check the relationship under every connection; the client is *authorisation lost* only when no connection is authorised; skip it |
| 403 `RESOURCE_FORBIDDEN` / `INVALID_SCOPE` | Configuration problem: stop the run, tell the partner (subscription or scope missing) |
| 404 `NOT_FOUND` / `MATCHING_RESOURCE_NOT_FOUND` | Often "no data": recorded per endpoint as *nothing held*, never as an error |
| 429 `MESSAGE_THROTTLED_OUT` | Expected, not an error. Full-jitter back-off, base 2 s, cap 120 s, up to 5 tries per call; then the client stays *due*, not failed. More than 20 throttled calls in one run stop the run, rescheduled 30–90 minutes later |
| 500, 502, 504 `SERVER_ERROR` | Reads: 2 retries with the same back-off; then the client is marked *error* and the run moves on. 5 clients in a row in error stop the run |
| 503 `SCHEDULED_MAINTENANCE` | Stop the run; retry in 60 minutes |
| Network error or timeout | As 500 for reads |
| Any failure of a **POST** | Never retried. A submission's outcome is *unknown* until obligations are re-read (§28) |

The API log keeps time, person, client, API, method, path template (no identifiers), status, error code, HMRC's correlation header if present, duration and deprecation. It never keeps a token, a body, a VRN or a NINO. It is read by managers and partners and exported like the audit log.

### 26.4 Fraud-prevention headers

| Connection method | When | Headers |
|---|---|---|
| `DESKTOP_APP_DIRECT` | Anything a person starts: connect, refresh now, request authorisation, file, pay | The 14 of KB §C3 |
| `BATCH_PROCESS_DIRECT` | The background sync (no person started it) | The batch set of 11 (no Multi-Factor, Screens or Window-Size) |

Which CRM user goes in `Gov-Client-User-IDs` for a batch call (the person who connected is proposed) is unverified: ask SDST (A4 c). If the product ever routes calls through a vendor server (OD-32 (b)), the method becomes `DESKTOP_APP_VIA_SERVER` and five more headers apply (`Gov-Client-Public-IP`, `-Public-IP-Timestamp`, `-Public-Port`, `Gov-Vendor-Public-IP`, `Gov-Vendor-Forwarded`), 19 in all; the server must collect the client's public IP and port. (KB §C2 and Appendix 3 say 18; HMRC's page lists 19.)

| Header | Collected from | Gap and what is done |
|---|---|---|
| `Gov-Client-Connection-Method` | `DESKTOP_APP_DIRECT` or `BATCH_PROCESS_DIRECT`, by trigger (§27.5) | — |
| `Gov-Client-Device-ID` | A UUID made once **per device** and kept outside the data folder: Windows `%ProgramData%\Bitopi\AETERNA CRM\device-id`, readable by every Windows user of the PC; if that cannot be written, the per-user `HKCU\Software\Bitopi\AETERNA CRM` value the licence store uses (`src/main/licence/store.ts:201`), with the fallback logged; elsewhere an outside file (`:232-236`) | Not the database's `install_id`: that moves with backups and the shared folder. HMRC asks for an identifier unique to the device and persistently stored on it; whether a per-user fallback is acceptable goes to SDST (A4 i) |
| `Gov-Client-Local-IPs`, `-Local-IPs-Timestamp`, `-MAC-Addresses` | `os.networkInterfaces()` immediately before each request | Every address and MAC available to the device (HMRC: "all local IPv4 and IPv6 addresses available to the originating device"). Whether to include virtual, VPN and loopback adapters is confirmed with the Test API and, if unclear, SDST. IPv6 values and MACs percent-encoded, commas not |
| `Gov-Client-Screens`, `-Window-Size` | Electron `screen` and the main window | — |
| `Gov-Client-Timezone` | The system offset (`UTC+00:00` / `UTC+01:00`) | — |
| `Gov-Client-User-Agent` | `os` plus the maker and model (Windows: `reg.exe`, as the licence code reads the registry; macOS: `sysctl hw.model`) | No new dependency |
| `Gov-Client-User-IDs` | `os=<OS user>&aeterna-crm=<CRM user id>` | — |
| `Gov-Client-Multi-Factor` | **Nothing today**: the CRM signs in with a password only (`01_PRD.md` GAP-06) | Left out only with HMRC's written agreement through the missing-data procedure, **or** optional TOTP built first (OD-33) |
| `Gov-Vendor-License-IDs` | `aeterna-crm=<SHA-256 hex of the canonical licence key>`, percent-encoded; the hash comes from a new `activeKeyHash()` in the licence service, exposed as `currentLicenceHash()` (C7.9) | On the trial there is no key: left out only if HMRC agrees (A4 f); a production connection needs an entered licence (OD-37) |
| `Gov-Vendor-Product-Name` | `PRODUCT_NAME` (`src/shared/product.ts`), percent-encoded | Never hard-coded |
| `Gov-Vendor-Version` | `aeterna-crm=<app version from the build>` (plus any other component of this product that handles the request), percent-encoded | Never the Electron or Node version |

Encoding follows KB §C5: US-ASCII, values percent-encoded and separators not, timestamps `yyyy-MM-ddThh:mm:ss.sssZ`. **A value that cannot be collected is never faked.** In production a header may be left out, or sent empty, only when it is on the list HMRC has agreed in writing (Multi-Factor, and License-IDs on the trial, if agreed). Any other failure to collect blocks the call: a submission is refused with "A security detail HMRC requires could not be read on this PC", and reads are held for the run. In the sandbox the call goes ahead with the header left out. Every omission is logged, and Diagnostics shows which collector failed (KB §C6). Settings → HMRC → *Diagnostics* shows the local collector check (each header collected, or its agreed omission) in both environments. In the **sandbox** it also calls the Test Fraud Prevention Headers API (`/validate`, and `validation-feedback` for `vat-mtd` and each Income Tax API) and shows each header's result; that API exists only in the sandbox. In **production** it links to the production application's *Fraud prevention* page on the Developer Hub, which C13.8 checks monthly. CI runs the sandbox validation on every sandbox run (C13.6).

### 26.5 Environments

Sandbox and production are two separate profiles: base URLs, credentials, connections and the data they bring. **Every HMRC table has an `environment` column**, every query filters on the current one, and switching (partner, re-auth) never shows sandbox data as real. Every HMRC screen shows the environment badge and the connected agent services account. Test tools exist only in development builds and only against the sandbox (the `dev.firstUser` pattern, `src/main/ipc/auth.ts:58-59`); they are drawn at the end of Settings → HMRC (§30.1, *Sandbox tools*).

### 26.6 Data protection

- Tokens and the client secret are sealed with `field-crypto` in `*_enc` columns or settings keys, inside a SQLCipher database (KB §B18: "encrypt access tokens … at rest").
- The renderer never receives a token, the secret (only its last four characters, in development builds), a period key or a raw HMRC body.
- Per-firm separation is by installation (one database per practice). Role checks are in main (§30.7).
- Export and delete: HMRC data is part of the client's record for export, and is deleted with the client (`ON DELETE CASCADE`), except the rows of `vat_returns`: every attempt to file a return through the CRM, whatever its state (`sending`, `accepted`, `refused` or `unknown`), stops a client being deleted, like `hmrc_submission_log` (OD-69, the owner, 10 Nov 2026). An attempt left `sending` or `unknown` may still be at HMRC, and a refused one's payload hash is the evidence of what was sent; migration 1219's key to the client does not cascade.
- The HMRC module never reads the vault (§31, item 4).
- A security incident process (HMRC ticket within 72 hours, ICO within 72 hours) goes in `docs/RELEASING.md` and the admin guide (C13.4).

### 26.7 The rate limit, honestly

HMRC allows **3 requests per second per application**, and one production application serves every installation of the product at every firm (KB §B12, §B15). HMRC's rate limits "are designed to encourage real-time interactions", it advises against batching requests, and it asks developers who keep hitting the limit to contact it. A limiter in one desktop process can only pace that process.

1. **Pacing.** Each installation paces itself at about **1 request per second sustained**, with bursts of at most 3 for a person's own action.
2. **One schedule** (§27.5). The job looks once an hour; a client is due when its last good sync is over four hours old (OD-66: at start, whatever was last fetched over an hour ago, then whatever is over four hours). The first look after start waits 2 minutes plus 0–10 minutes taken from a stable hash of the device id, so practices that open at 9:00 do not all call at once. After the first catch-up, clients stay spread by the time they were last synced.
3. **Size.** A 300-VAT, 100-ITSA practice makes about **1,100–1,300 calls a day** (§27.5). A run stops at 600 calls, so its first full sync takes about three hourly looks.
4. **Capacity (estimate).** At 3 per second, one application saturates at about 70 such firms if every call were spread perfectly over 8 hours (86,400 calls). Throttling starts much earlier, whenever four or more installations sync at the same moment. So the limit must be raised with HMRC (A4 b, which describes this design) or a vendor relay built (OD-32 (b)) **before more than about 10 firms are live**.
5. Any 429 backs off as §26.3 says.

This is recorded as a known limitation, not hidden.

---

## 27. Synchronisation and reconciliation (target)

### 27.1 The flow, and the rules that keep it safe

```
Phase 1, for every client due in this look (writes nothing but pending snapshots):
HMRC ─► hmrc_snapshots (exactly what HMRC returned, content hash, state pending)
     ─► parsed obligations ─► candidate DeadlineFacts.hmrc ─► planDeadlineChanges()   pure; nothing applied
Circuit breaker: destructive steps totalled per client and per run
     ─► a held run keeps every staged snapshot held and applies nothing; a held client has its answers accepted, and only the counted steps wait
        as hmrc_change_held issues for a partner (hmrc.changesHeld)
Phase 2, for each client not held, one short transaction each:
snapshots accepted ─► normalised rows (vat_obligations, itsa_obligations, …; never deleted, gone_since instead)
     ─► registerDeadlineFactSource()   a compliance registry (C6.7a), like registerOnboardingEvidence
     ─► DeadlineFacts.hmrc             facts, read in one batch (no N+1)
     ─► deadlineOccurrences()          pure: HMRC-confirmed periods up to HMRC's horizon, rule-projected beyond it
     ─► planDeadlineChanges()          pure: the same plan as phase 1; slots; insert / update / rekey / close / supersede / remove / flag
     ─► applyFacts()                   the single writer of deadlines; the same breaker test for every other trigger
     ─► audit_log ("Worked out … again"), data_issues (flags), notifications
```

**The rule:** `applyFacts` stays the only automatic writer of `deadlines`, whatever starts it: the sync, the six-hourly check, a client change, an import. HMRC data is a **fact**, like the year end or the pension register. So the six-hourly check and the sync always reach the same answer, and nothing HMRC returns can bypass the rules' tests.

**The planner is shared with OD-46.** `planDeadlineChanges()` is created by C15.2, which moves today's `applyFacts` decisions into it unchanged, and C15.3 makes it retire rows a person has touched instead of deleting them (§36.5). C10.5 extends it with HMRC's slots, frozen feeds and the breaker counts.

**The circuit breaker (two-phase, every trigger).** Destructive steps are close, supersede, remove, rekey, and a due date moved **later** by more than 7 days. A client is held when its plan has more than 2 destructive steps in the synced kinds, or would remove or supersede every open row of a synced kind. A run (one look) is held when its total is over 100 or over 20% of the open rows of the synced kinds, or when the per-client test would hold more than 20% of the clients the look staged and at least 5 of them (counted in clients, so a mass change of few rows a client, such as 30 of 40 obligations lists coming back empty, is caught; one held client of a small look is still held on its own; P8.65q; the owner keeps the share with its floor of 5, OD-79, 10 Nov 2026). A run plans every due client before it applies any (phase 1), so the run total is known before anything is written. Held means two things. A held **run** keeps every staged snapshot *held* and applies nothing. A held **client** has its answers accepted (its snapshots, normalised rows and every step the breaker does not count are applied), and only the counted steps wait, as `hmrc_change_held` issues. Either way partners get `hmrc.changesHeld` with the diff to accept (password re-entry) or reject; managers see the held run read-only. **A rejected change is not asked again until HMRC's answer or the record changes** (OD-71 (a), the owner, 10 Nov 2026). A rejected answer is remembered by its content: while it is the last answer decided for its client, endpoint and request, and the client's record is as it was when the partner rejected it (its type and status, VAT number, stagger, scheme and registration date, year end, incorporation date, tax references, and services with their dates), an answer from HMRC with the same content hash is not staged again; the look counts the client `unchanged`, writes no held run and sends no partner notice. The window's dates are not part of the test, because they move every day and the same answer a day later is the same answer. A different answer from HMRC, or a changed record, is staged and held as before, and an answer HMRC gives again after a different one was decided counts as new. A body the parser refused is never taken for a partner's rejection. The rejection is kept in `hmrc_snapshots.reject_reason` ("Rejected by {name}", the note, and a digest of the record), with no schema change (P8.63n); the held deadline changes of a client the per-client breaker held follow the same rule (P8.63o): a rejected step is remembered by its deadline, its action, the period end it leaves the deadline on and the date it sets, and while a plan still has that step, whatever its trigger, the step is neither applied nor held again, so no issue is raised, no held run written and no notice sent; a step with other content is held as new, a rejection lapses once the plan no longer has its step (so the same step met again after a different one is asked again), and accepting applies the whole plan as before. The step's content is kept on its `hmrc_change_held` issue (`data_issues.field`) when it is raised, and rejecting renames the resolved issue's key from `hmrc:{client}:held:{deadline}` to `hmrc:{client}:rejected:{deadline}:{action}:{period end}:{date}` (`…:lapsed:{issue id}` once it lapses), with no schema change; a change held before this version has no content kept and is asked again once. *Held changes* lists a rejection in force as "rejected on {date}" (P8.63p, P8.63q). The same per-client test runs inside `applyFacts` for every other trigger (the six-hourly check, a client edit, the feed setting, an environment switch, a parser upgrade, a rules bump), for steps that touch HMRC-sourced rows or the synced kinds of a connected client. A plan held there is recorded in the ledger with its trigger. **A held plan holds only the steps the breaker counts** (destructive steps on HMRC-sourced rows or the synced kinds of a connected client); every other step of the same plan, every insert included, applies in the same transaction, and a held step stays held without being planned again until a partner accepts or rejects it. A stop, an undo or an accounting-period change a person has previewed is never split: it needs a partner's confirmation when its count would hold the client, and then applies whole (§36.8). Clients not connected to HMRC never pass through the breaker. The first applying run after the shadow sign-off is normally held, because it closes old periods; a partner reviews and accepts it (§29.4).

**When the feed stops** (the setting off, the environment switched, the VAT service ended, the VRN or NINO changed, authorisation lost; OD-48). Nothing HMRC confirmed is deleted. The fact source keeps returning the client's last accepted obligations with feed state `stopped`, and the planner treats them as **frozen**:

- Filed and not-needed rows stay as they are, because a received date is a fact.
- Open rows HMRC created or adopted keep their dates. Their basis gains "(HMRC's record as at {last good sync}; no longer updated)", the chip reads *HMRC, stale*, and a warning `hmrc_feed_stopped` asks a person to keep, file or mark each one not needed.
- The rules project only beyond the last HMRC period end.
- Existing `hmrc:` flags are kept as they are, neither raised again nor resolved.
- The planner never removes a row whose rule is `*.hmrc@*` except on HMRC's own complete-window evidence that the obligation is gone (§27.4).
- The switch and the environment switch show the count of rows that would be frozen before they change.

Without this, `applyFacts` would hard-delete any HMRC-made key the rules do not make (a 4-4-5 end, monthly periods when the record says quarterly, an overdue return outside the 31-day lookback) (`deadlines.ts:455`, `:472-478`, `:493-503`).

**Identity: one VRN, one client** (OD-49). `clients.vat_number` is not unique (`0001_core.ts:175`).

- A VRN feeds deadlines for **at most one live client**. Two or more live clients with the same VRN get a data issue `vat_number_shared`, and neither gets HMRC deadlines until a person names the client that files. The others are flagged "VAT group member (files under {client})".
- A client's feed starts only after a person confirms once that the VAT number is this client's. **HMRC's customer information has no name** (OD-78 (c), the owner's ruling of 10 Nov 2026): its published `Information` schema has only `customerDetails.effectiveRegistrationDate` and `flatRateScheme`, so `/information` returns no organisation, trading or personal name. The confirmation therefore rests on the VAT number, HMRC's effective registration date beside the record's, the client's accepted authorisation and, when a person has run it, the name Check a UK VAT number returns (§25.1; kept for the confirmation by P8.62j). The confirmation is previewed and audited.
- **The owner's addition** (OD-78). The record is kept whatever the comparison shows. The person is warned that HMRC gives no name and decides on the data available. The possible matches in the practice's own database (this client's record, and any other live client with the same VAT number or name) are shown with a recommended action. What is saved after an edit is checked against that data again before it is saved.
- **How the comparison is made** (P8.62k). The pure `matchHmrcIdentity()` (`src/main/integrations/hmrc/identity-match.ts`) sets HMRC's effective registration date, the Check a UK VAT number name and postcode (when a person has run it) and the authorisation's state beside this client's record and every other live client with the same VAT number or name key. It returns the basis (`name` when a check gave a name, otherwise `facts`), each fact as `match`, `differs` or `unknown`, the possible matches with what each shares (`vatNumber`, `name`, `hmrcName`, `registrationDate`), a warning and one recommended action: `chooseFiler` (the number is shared and no client is named to file), `correctVatNumber` (HMRC's name differs from this client's, or HMRC's date differs and fits another client), `updateRegistrationDate` (the name agrees and only the date differs), `checkWithHmrc` (no name, and the date doesn't agree or can't be compared) or `confirm` (everything known agrees). With no name the warning opens "HMRC gives no business name for a VAT number. Decide on what is shown: the VAT number, HMRC's registration date and the client's authorisation." `previewHmrcIdentity` offers the confirmation to a manager or partner once the relationship is `ok` under the current fingerprint and HMRC's customer information is held, with or without a name; a difference never blocks it. `confirmPreviewedIdentity` takes the name (or null) and the registration date the person was shown and refuses if either has changed. The match writes nothing.
- **Where the two choices are kept** (OD-72 (b)). The confirmation is on the client's relationship row: who and when (`hmrc_relationships.identity_confirmed_by`, `identity_confirmed_at`) and the keyed fingerprint of the number it was given for (`identity_confirmed_fp`, migration 1231). A client is fed only while that fingerprint equals the row's `identifier_fp`, so a changed number needs a new confirmation, and the confirmation is deleted with the client. The client named to file for a shared VRN is in the `hmrc` settings key `vat_filers`, a map from the VAT number's keyed fingerprint to the client's id: it belongs to a VAT number, not to a relationship. Its entry is removed when that client is deleted or its VAT number changes, and the remaining sharers are flagged `vat_number_shared` again (P8.59k). Neither holds a VRN. The settings map `identity_confirmations` that once held the confirmation's fingerprint is gone.
- **Income Tax: one NINO, one person** (OD-74 (b), the owner's ruling of 10 Nov 2026; P8.83b). The Income Tax feed needs its own confirmation, once, as the VAT feed does. The fact source feeds Income Tax deadlines only for an `MTD-IT` relationship whose `identity_confirmed_fp` equals the keyed fingerprint of the NINO the client has now; the authorisation the client accepted against a NINO and postcode is not enough, because a mistyped NINO that belongs to another client of the practice would feed the wrong person's deadlines. Until a person confirms, the client has no Income Tax feed (the rules alone) or, where rows HMRC made exist, a `stopped` one (frozen, as above), with the reason "Confirm the person HMRC returns first" (`itsaFeedWaits()`, shown as the preview's `itsa.feedWaits`). `previewHmrcIdentity` takes the service: for `MTD-IT` it shows HMRC's business list (`itsa_businesses`: type, trading name, start, and the end of one that has ceased) beside the record's name and active income sources, every other live client holding the same NINO (by its keyed fingerprint) as a possible match, a warning, and one recommended action (confirm, or check the National Insurance number when it is on another client or HMRC's running businesses are not among the record's income sources). The NINO and HMRC's business ids are never shown or sent. It is offered to a manager or partner once HMRC has answered for the NINO held (`ok`, or `no_obligations`) and has listed a business; a difference never blocks it. `confirmPreviewedIdentity` for `MTD-IT` takes the key of what the person was shown and refuses when HMRC's list, the income sources or the match have changed; the confirmation is audited (`hmrc.confirmIdentity`, service `MTD-IT`). A changed NINO asks again. A relationship fed before this rule is not carried over: it waits for its confirmation (only sandbox data existed).
- When the identifier fingerprint changes, the old feed stops for that client (frozen, as above). Rows HMRC inserted under the old fingerprint are flagged `hmrc_identifier_changed` for review. Filed ones are labelled "from the previous VAT number" and are never silently kept as the practice's record.
- `vatNumber` and `nino` join `DEADLINE_FIELDS` (`listeners.ts:18`), so the change acts at once instead of at the next six-hourly check (C10.6b).

**No new origin value.** HMRC-confirmed rows are told apart by their rule, `vat.hmrc@<version>`, `mtd.hmrc@…` or `sa.hmrc@…`, not by a new `origin`. The `origin` CHECK (`0501_compliance.ts:67`) therefore never needs a table rebuild. A row HMRC creates is `generated`. An imported or manual row HMRC confirms keeps its origin and its key. A re-import finds an imported row through `import_links` first and by natural key only as a fallback (`engine.ts:347-355`), so HMRC's changes to it survive a re-import. Bringing in the HMRC rules bumps `DEADLINE_RULES_VERSION` once. A change of `rule` alone (same dates and basis) is counted as `reversioned`, not *moved*, and written as one practice-wide audit entry. The planner re-versions HMRC-adopted imported rows too.

**Confirmed and projected periods side by side.** Up to the latest period end HMRC returned (its *horizon*), inside the window fetched in full, HMRC is the authority and the rule is not used. Beyond the horizon the rules project at the stagger, or at the stagger inferred from HMRC's periods when the record is blank or contradicts them. On the first day of each new period HMRC creates the obligation, and the projected row is adopted in place under the same key. For staggers 1, 2, 3 and monthly the keys are identical (month-end period ends, due = 1 month and 7 days; checked with the real rules). In the usual case, connecting HMRC therefore changes only the rule and the basis sentence of the rows the practice already sees. A `9999` obligation (ceasing to trade) ends the projection (§27.4).

**Slots.** A slot is the same client and kind, with the nearest period end within ±10 days, exact key first, matched one to one. For Self Assessment the slot is the tax year. VAT quarter ends are at least 89 days apart and month ends at least 28, so a match can never jump to the neighbouring period. Non-month-end periods (4-4-5 calendars) and calendar-quarter Income Tax periods are matched by slot, keyed by HMRC's end. **Manual rows are matched only on the exact key** (OD-40). A `0000` obligation is never matched to a slot.

**The window fetched in full.** A local row may be removed or flagged for lack of an HMRC obligation only when its whole period lies inside a window fetched in full in one accepted run. Its start must be on or after the window's `from` (for a row with no start, its end must be at least one period length after `from`), and its end on or before `to`. HMRC does not document whether `from` and `to` filter on an obligation's start, end or overlap (A4 h). This rule is safe under all three.

**What the engine is given** (`DeadlineFacts.hmrc`, pure, no timestamps, no period keys): per service a *feed* with a state (`ok`, `stale`, `stopped`, `not_authorised`, `insolvent`, `not_found`, `not_enrolled`, `no_obligations`), the window fetched in full in one accepted run (`complete`; null means *never remove anything*), and the obligations (start, end, due, open or fulfilled, received). The fact source returns accepted rows of the active environment only, and only for clients whose `identifier_fp` matches their current VRN or NINO and whose VRN is not shared. It also follows the setting `hmrc.feedsDeadlines` (OD-47):

- `off` is **shadow mode** (§29.4).
- `pilot` feeds only the clients on the partner-kept pilot list (`hmrc_relationships.feeds_deadlines = 1`).
- `all` feeds every authorised client.

Moving from `off` to `pilot` or `all`, or adding clients to the pilot, needs a recorded sign-off (§29.4). An environment switch, a different ARN, a parser change or a change to the HMRC rules returns the setting to `off` until the next sign-off. Sandbox rows never feed a packaged build.

### 27.2 Tables (integrations range 1210–1249, each *proposed*)

1201 and 1202 are taken and 1203 is reserved by P1.34, so HMRC starts at 1210, and its tables are 1210–1230 and 1232. Ids follow the build order of §33 (C7, C8, C9, C10, C11), so each migration lands after the ones below it; 1230 came later, with OD-68, and 1231, which adds a column to 1212's table and no table, with OD-72, and 1232 with OD-73. Every table is STRICT and carries `environment` with a CHECK (`sandbox`, `production`). Each is described in `05_Schema.md` and the import dictionary in its **migration pair**: the migration task and its lettered task are one unit, built on one branch, and `npm test` is run once both are done (the explorer test fails on a table with no description, `tests/main/import/explorer.test.ts:14-19`); both are ticked together. Integrations tables may reference clients, users and deadlines, and reference deadlines only `ON DELETE SET NULL`, never RESTRICT or CASCADE: `applyFacts` hard-deletes rows, and the six-hourly check runs every client in one transaction (`deadlines.ts:565-583`). Compliance never references integrations.

| Id | Table | Holds | Notes |
|---|---|---|---|
| 1210 | `hmrc_connections` | The agent services account grant: ARN, granted scopes, **`refresh_token_enc`** (sealed), granted at, grant expires at (+18 months), last refreshed, status `connected` / `needs_reconnect` / `disconnected`, who connected, the refresh lease (owner, started) | The access token is never stored. One row per account; several accounts allowed (§26.2) |
| 1211 | `hmrc_api_log` | One row per HTTP attempt: time, environment, run, connection, user (null for batch), client, API and version, method, path **template**, status, error code, correlation id, duration, attempt, connection method, omitted headers, `Deprecation` / `Sunset`, test scenario | Never a token, body, period key, VRN or NINO. Dictionary: managers. Kept 24 months |
| 1212 | `hmrc_relationships` | What HMRC last said per client, service (`MTD-VAT`, `MTD-IT`) and **connection** (`connection_id`, FK `hmrc_connections` `ON DELETE SET NULL`; unique on client, service, connection): identifier fingerprint (a keyed HMAC, not a plain hash: a 9-digit VRN could be brute-forced), agent type, state (`unknown`, `ok`, `not_authorised`, `not_enrolled`, `insolvent`, `not_found`, `invalid_identifier`, `missing_identifier`, `no_obligations`, `shared_identifier`), since, last attempt, last good, next check after, failures in a row, last error code, the identity confirmation (who, when, and from 1231 the fingerprint of the number it was given for, `identity_confirmed_fp`), **`feeds_deadlines`** (0 or 1, the pilot list) | Changes are passed to the references domain (`agent_authorisations`). The client that files for a shared VRN is not here: it is the `hmrc` settings key `vat_filers` (§27.1, OD-72 (b)) |
| 1213 | `hmrc_invitations` | Authorisation requests: HMRC's id, client, service, agent type, connection, status, the client's link, expires on, created, updated | The CRM keeps the history; HMRC lists only 30 days |
| 1214 | `vat_obligations` | Start, end, due, open or fulfilled, received on, **period key (hidden)**, first seen, last seen, gone since | Never deleted. Used to submit or view a return; the key is never in a DTO, basis, audit entry, notification or log. `0000` rows are stored but never matched |
| 1215 | `vat_liabilities` | Period from and to, charge type, original and outstanding (pence), due, seen dates | Never changes a deadline. Feeds the KB §E6 prompts, risk reasons and the *payment outstanding* badge |
| 1216 | `vat_payments` | Amount (pence), received on | HMRC does not link payments to liabilities |
| 1217 | `vat_penalties` | Active and inactive points, threshold, charges, late-payment penalties posted and estimated, details | Points at stake on open VAT rows; risk reasons |
| 1218 | `vat_customer_info` | Effective registration date, Flat Rate Scheme category and start, `business_name`: the name Check a UK VAT number returns when a person has run the check (P8.62j; `/information` has no name, OD-78), for the identity confirmation | Previewed suggestions only (§27.3) |
| 1219 | `vat_returns` | Returns filed through the CRM: the obligation row, the 9 boxes (pence), payload SHA-256, the declaration text version, who confirmed and when, **the client's approval** (date, method, optional document; OD-51), **`state`** (`sending`, `accepted`, `refused`, `unknown`), processing date, form bundle number, payment indicator, charge reference, **`refusal_code`** (HMRC's error code, only when `refused`) | Written with `state = 'sending'` **before** the POST (§28). Every row, whatever its state, is kept like `hmrc_submission_log`: a client with one cannot be deleted (OD-69, §26.6). An accepted return's receipt is also saved as a document on the client file |
| 1220 | `hmrc_payment_journeys` | Initiate payment journeys: regime, reference kind, amount, journey id, status (`InProgress`, `Completed`, `Failed`), started by, at, **`status_checked_at`** (when the status was last read from HMRC) and **`updated_at`** | No card or bank data ever |
| 1221 | `hmrc_sync_runs` | The run ledger: trigger (`startup`, `daily`, `manual_all`, `manual_client`, `after_filing`, `reconnect`, `backfill`, or the non-sync trigger of a held plan), PC name, started, heartbeat (every 30 s), finished, outcome (`running`, `completed`, `stopped`, `interrupted`, `held`; the CHECK also allows `shadow`, which no run is given: a look made while the feed is off ends `completed`, and `shadow` is the outcome of each client's result, row 1222; OD-70, the owner, 10 Nov 2026), why it stopped (including *read-only*), clients due and done, calls, throttled, server errors, added, closed, moved, reversioned, superseded, removed, flagged, held, rules version, parser version, app version | Written at the start, finished in `finally`. A stale heartbeat is marked `interrupted` at the next start. Kept 400 days |
| 1222 | `hmrc_sync_client_results` | Per run, per client and service: outcome, error code, calls, obligations seen, the counts, and a **diff** (kind, period end, change, due and status before and after) | For the reconciliation report and shadow mode. Never holds period keys |
| 1223 | `hmrc_snapshots` | The raw response per client, endpoint and window, with its content hash, parser version and state (`pending`, `accepted`, `held`, `rejected`, `superseded`) | Unchanged responses write nothing. A `pending` snapshot left by a run that did not finish is discarded at the next start. After a parser upgrade the stored bodies are parsed again without calling HMRC. Dictionary: never (holds period keys). Kept: latest accepted, latest held and the two before, and the latest answer a partner rejected (§27.1, OD-71) |
| 1224 | `itsa_status` | Status per tax year (MTD Mandated, MTD Voluntary, Annual, MTD Exempt, Digitally Exempt, Dormant, No Status), HMRC's reason, submitted on, qualifying income | Next year only when HMRC has set it |
| 1225 | `itsa_businesses` | `businessId`, type, trading name, start and end, quarterly period type, latency | — |
| 1226 | `itsa_obligations` | Quarterly (per business) and tax return obligations: tax year, start, end, due, open or fulfilled, received | — |
| 1227 | `itsa_calculations` | Calculation id, type, tax year, triggered by, retrieved summary | Main agent only |
| 1228 | `sa_account_snapshots` | Balance and transactions, payments and allocations (summary plus details) | Main agent only |
| 1229 | `sa_penalties` | Income Tax penalty points and late-payment penalties | Main agent only |
| 1230 | `vat_return_drafts` | A VAT return being prepared (OD-68 (a)): the obligation row, the 9 boxes (pence, each may be empty), the client's approval as far as recorded (date, method, optional document; OD-51), who prepared it, who last changed it, created and updated | At most one per environment, client and obligation. Never sent to HMRC; removed once HMRC accepts the return (§30.3). Not a filing attempt, so, unlike `vat_returns`, it is deleted with the client (§26.6). No period key, VRN or token. Dictionary: managers |
| 1231 | `hmrc_relationships` (column `identity_confirmed_fp`) | The keyed fingerprint (64 hex digits, as `identifier_fp`) of the VRN or NINO an identity confirmation was given for (OD-72 (b)); null until a person confirms. The migration moves each entry of the `hmrc` settings map `identity_confirmations` to its confirmed row and removes the map; a confirmed row with no stored fingerprint loses its confirmation and its place on the pilot list, and is confirmed again | No new table. Triggers, since 1212 is released: a confirmation time never stands without its fingerprint, and a row joins the pilot list only when it is confirmed for the number it holds. Never the VRN or NINO. Dictionary: hidden, as `identifier_fp` |
| 1232 | `itsa_biss` | HMRC's year-to-date summary (Business Income Source Summary, §25.1; OD-73 (a)) per client, business (`businessId`, type of business) and tax year: income, expenses, additions, deductions, net and taxable profit and loss (pence), first seen, last seen | One row per environment, client, business and tax year, replaced by the sync. Read for main **and supporting** agents: the only in-year profit figure a supporting agent may see (§27.3). HMRC's figures, shown as HMRC's; never changes a deadline or the record. No NINO. Deleted with the client (§26.6). Dictionary: managers |

Outside the range: compliance **0503 `deadline_historic`** (P5.2, Part A) is needed by the gap fill and the reconciliation, clients **0414 `vat_registered_on`** if the owner chooses it (OD-35), and OD-46's clients **0415 `ceased_on` and `trading_ceased_on`** and compliance **0504 `accounting_periods`** (§36); 0411–0413 are reserved by P1.35, P1.38 and P1.40. There is no token table and no device table: the refresh token is a column on `hmrc_connections`, and the device id lives on the device (§26.4).

### 27.3 What maps where

| HMRC field | Goes to | Rule |
|---|---|---|
| VAT obligation `end` | `deadlines.period_end` (kind `vat_return`, source `''`) | The key. Standard periods equal the rule's key exactly; others match by slot |
| `start` | `period_start` | Stored as the civil date given, never through `Date` |
| `due` | `due_date` | **HMRC's date wins.** Rule `vat.hmrc`. Basis "VAT return for 1 Jul 2026 to 30 Sep 2026: due 7 Nov 2026 (HMRC's record)"; when it differs from the usual date, the basis adds "; the usual 1 month and 7 days gives …". Built only from HMRC's fields, never from sync times, so a repeat sync writes nothing |
| `status` F and `received` | `status = 'filed'`, `done_on = received`, note "HMRC shows this return received on {date}." | Closes an open row in the slot, clears `historic`, completes its reminders. Status O never reopens a filed or not-needed row; it raises a flag instead, and clears `historic` on an open row |
| `periodKey` | `vat_obligations.period_key` only | `#` percent-encoded as `%23`. `9999` (ceasing to trade) is a real final return and ends the projection. `0000` (transactions outside a period) is stored, never matched to a slot and never a deadline |
| The periods' lengths and end months | A suggested `clients.vat_stagger`, and the projection cadence | Two or more ~3-month periods sharing one end-month residue give stagger 1, 2 or 3. ~1-month periods give monthly. One ~12-month period gives annual: the VAT year end is derived on the fly from HMRC's last annual period and never stored (no column holds it, and the rule otherwise assumes the accounts year end). Irregular periods give no value and no projection. Blank record: offer to fill it (previewed, audited). Disagreement: plan problem `vat_stagger_conflict` with **Set VAT periods to stagger n** (previewed). Never written automatically (OD-40) |
| `/information` effective registration date | Suggested `clients.vat_registered_on` (if 0414) and the VAT service's start | Previewed and applied by a person. A mismatch with a stored date is a warning, because it is the invitation's known fact |
| Check a UK VAT number name (when a person has run the check; `/information` has no name, OD-78) | The identity confirmation (§27.1) | Shown, never written to the record |
| `/information` Flat Rate Scheme | Suggested `vat_scheme = 'flat_rate'` | Only when the scheme is blank or standard; otherwise flagged. Shows the first-year 1% discount reminder |
| Obligations returned at all | Suggested `clients.mtd_vat = 1`; VAT service check | If the VAT service is off: plan problem "HMRC has VAT returns for this client but the VAT service is off", with **Add the VAT service**. Not added automatically |
| Liabilities, payments, penalties | Their tables | Never change a deadline's status |
| Income Tax status per year | `itsa_status`; suggested `mtd_income_tax` service | MTD Mandated or MTD Voluntary: HMRC quarterly obligations expected, service suggested on from 6 April. Annual, MTD Exempt, Digitally Exempt, Dormant or No Status: no quarterly updates that year; suggestion to switch the service off. `CLIENT_NOT_MTD_ENROLLED`: state `not_enrolled` |
| Income Tax quarterly obligations (per business) | One `mtd_update` row per quarter slot: start = the earliest start, end = the latest end, due = the earliest open due | The slot is fulfilled only when every business in it is, with `done_on` = the latest received date. Basis "MTD quarterly update for 6 Apr 2026 to 5 Jul 2026 (2026-27): due 7 Aug 2026 (HMRC's record, 2 businesses, 1 received)". **Never pass a calendar-quarter end to `mtdUpdateDue()`**: it gives 7 Jul for 30 Jun, while HMRC keeps 7 Aug (KB §F3). Projections stay on the standard quarters |
| Income Tax tax return obligation | `self_assessment`, period end 5 April, keyed by tax year | Rule `sa.hmrc`; same key as the rule `sa.31jan`; only for years with status MTD Mandated or MTD Voluntary |
| Agent type | `hmrc_relationships.agent_type` | Supporting agent: obligations and status are fed; Calculations and SA Accounts are not called; the SA row says "filed by the client's main agent" |
| A VRN or NINO | The request path only | VRN: `checkVatNumber`, strip `GB`, send 9 digits. XI, 12-digit and GD/HA forms are not sent (state `invalid_identifier`, unverified behaviour). NINO opened only in main, with one exception (OD-77, the owner, 10 Nov 2026): the Request authorisation dialog reveals the record's NINO to the person for §30.4's confirm step (`clients.reveal`, audited and scoped) and sends it back over `hmrcAgent.request` and `hmrcAgent.check`; De-authorise reads it in main (P8.29g, P8.29h). Neither is ever logged |

### 27.4 Reconciliation rules

**The filing grace** (one rule, used here, in §27.5, §28 and §29.5): for VAT, until the end of the second working day after the local filing date (England and Wales bank holidays counted), so Tuesday 23:59 for a Friday filing and Wednesday 23:59 when the Monday is a bank holiday (HMRC: by the next morning in working hours; after 6pm on a Friday possibly not until the Tuesday, or the Wednesday after a bank-holiday weekend). For Income Tax, until the end of the next working day (HMRC: up to an hour).

**Service dates** (OD-50): HMRC rows pass the same service test as rule rows (`withinService`, `src/shared/domain/deadlines.ts:341-346`).

| Situation | Outcome | What the person sees |
|---|---|---|
| HMRC open; no local row in the slot | Insert open, rule `vat.hmrc`, HMRC's dates, the client's assignee, **whatever its due date** (HMRC says it is outstanding, so the 31-day lookback does not apply). Before the VAT service's start: inserted with the flag `hmrc_before_service`. For a period ending after the service ended: not inserted; flag `hmrc_after_service` | A new row with an **HMRC** chip and "as at {time}"; overdue if HMRC's due date has passed |
| HMRC open; local open row with the same key (manual included) | Adopt it: due, basis, rule and start from HMRC where they differ (one "moved" line). **`historic` cleared.** Origin, assignee, notes and reminders kept. A row brought back from history: the assignee gets `hmrc.stillOpen` "HMRC shows this return outstanding (as at {time})", and the audit says "brought back to the worklist by HMRC" | The same row, now with the HMRC chip, on the worklist |
| HMRC open; local open **generated** row in the slot, different period end | Rekey in place, keeping the id and assignee; `historic` cleared as above | Period dates change to HMRC's; the audit says "moved" |
| HMRC open; local open **imported** row in the slot, different period end (e.g. a 4-4-5 period recorded at the month end) | Close the imported row as not needed, "Replaced by HMRC's record of this period ({start}–{end})", and insert HMRC's (not historic). The workbook row keeps its link (`import_links`), so a re-import updates that row and adds none | One live row; the workbook row in Done with the reason |
| HMRC open or fulfilled; local open **manual** row in the slot, different period end | Never closed, superseded or rekeyed. Warning `hmrc_manual_slot`; HMRC's row is inserted beside it | "HMRC's record of this period is {start}–{end}; keep this row or mark it not needed." |
| HMRC fulfilled; local **open** row in the slot (generated, imported or historic; manual only on the exact key) | Close it: filed, `done_on` = received, by nobody, note "HMRC shows this return received on {date}.", historic cleared, reminders completed | **This clears the stale history the owner sees (DC-6) for every connected VAT client.** Home, overdue and header counts go down |
| HMRC fulfilled; no local row; period end on or after the history start (default today − 24 months, OD-40) | Insert as filed. A period before the VAT service's start follows OD-50 (recommended: labelled "filed before the practice acted (HMRC's record)" and left out of the practice's figures) | **This fills the gap (DC-5) with known outcomes** |
| HMRC fulfilled; local row marked filed by Part A's sweep (*Mark filed on the due date*: `done_on` equals the due date, audit `deadlines.sweep`) | `done_on` replaced by HMRC's received date; note "Filing date from HMRC"; one audit line | Late filings show as late, not as on time |
| HMRC fulfilled; local row filed any other way | Nothing | "Filed 3 Nov · HMRC received 5 Nov", marked late when received is after due |
| HMRC fulfilled; local row not needed | Nothing; info flag `hmrc_received_not_needed` | "HMRC received a return for this period on {date}." |
| HMRC open; local row filed, past due and past the filing grace | Never reopened. Warning `hmrc_still_open`, the assignee told (`hmrc.stillOpen`); resolved when HMRC shows it received | "Marked filed here on 2 Nov, but HMRC still shows this return outstanding (as at 9 Nov). Check the submission." |
| HMRC open; local row not needed | Nothing; error `hmrc_open_not_needed` | "HMRC expects this return" |
| Local open row; **no HMRC obligation** in its slot; its whole period inside the window fetched in full (§27.1) | A rule-made row (`vat.*`, not `*.hmrc`) is removed, as the rules already do when a basis goes; audit "HMRC has no VAT period ending …". A row whose rule is `*.hmrc@*` is handled by the *stops listing* row below. Imported or manual row kept, warning `hmrc_no_obligation`. Until C6.9 runs, an imported VAT row whose due date is after the 7th gets `vat_period_from_due_date` instead (DC-14) | "HMRC has no return for this period: mark it not needed, or check the VAT number." / "This period was worked out from a due date after the 7th and may be a month late; HMRC has a return ending {nearest end}." |
| Local open row whose period starts before the window | Unchanged; a candidate for the historic sweep | — |
| Stagger on the record contradicts HMRC | HMRC wins to its horizon; projection beyond at HMRC's cadence; plan problem with the previewed fix | "HMRC's VAT periods end Jan, Apr, Jul, Oct; the client record says Mar, Jun, Sep, Dec." |
| Stagger blank (DC-1, DC-4) | Projection at the inferred stagger; offer to fill | Current and next periods appear at once; "Save stagger 2 to the record?" |
| Irregular periods | Keyed by HMRC's end; no projection | "Next period: HMRC adds it on {end + 1 day}" |
| Annual accounting | HMRC's row and due date; no projection beyond HMRC's horizon while connected (whether HMRC returns annual obligations to agents is A4 j) | A note when the VAT year differs from the accounts year |
| A `9999` obligation (ceasing to trade) | A real final return. No rule-made VAT row after its end; projected open rows after it are removed (destructive, so counted by the breaker); a previewed suggestion "End the VAT service on {end}" and a plan problem | "HMRC shows a final VAT return for the period ending {end}." |
| A `0000` obligation | Stored; never matched to a slot, never closes or keeps a row, never counts as "an HMRC obligation in its slot" | Listed on the HMRC tab only |
| 403 `RULE_INSOLVENT_TRADER` | Snapshot not replaced; state `insolvent`; last accepted obligations still used, nothing removed; managers told; next check in 30 days | Red "HMRC: insolvent trader"; deadlines stay, noting the insolvency practitioner may now file |
| 403 `CLIENT_OR_AGENT_NOT_AUTHORISED` / `FORBIDDEN` under every connection | State `not_authorised`; feed `stopped` (frozen); retry in 7 days or when a request is accepted; references updated | "Not authorised at HMRC for VAT since 2 Nov. **Request authorisation**"; chips read *HMRC, stale* |
| 404 for VAT obligations | State `not_found`; data issue; a previewed suggestion to end the VAT service at HMRC's last period end; nothing removed. Check a UK VAT number is used to tell deregistration from a wrong number only if SDST allows (A4 g) | "HMRC has no VAT record for this VAT number. Deregistered, or a wrong number?" |
| VRN missing or invalid; 400 `VRN_INVALID` | No call; state recorded; retried when the number changes | The onboarding gap "VAT number"; coverage reason "No valid VAT number" |
| One VRN on two or more live clients | No HMRC deadlines for any of them; data issue `vat_number_shared` until a person names the filing client; the others flagged "VAT group member (files under {client})" | "This VAT number is on 2 clients. Choose the one that files." |
| The VRN or NINO changed | The old feed stops (frozen); rows HMRC inserted under the old fingerprint flagged `hmrc_identifier_changed`; filed ones labelled "from the previous VAT number"; the identity is confirmed again | "These periods came from the previous VAT number. Check them." |
| HMRC has VAT obligations; VAT service off | No VAT deadlines (only active services count); plan problem | **Add the VAT service** |
| Income Tax: not signed up, or Annual / MTD Exempt / Digitally Exempt / Dormant / No Status | No HMRC quarterly feed; if `mtd_income_tax` is on, the rule projection stays with a plan problem; SA from the rule | "Not signed up for Making Tax Digital for Income Tax (HMRC, as at …)" |
| Income Tax: supporting agent | Obligations fed; no Calculations or SA Accounts | "Supporting agent" chip |
| Income Tax: every business reporting annually (404 `NO_OBLIGATIONS_FOUND`) | Feed `no_obligations` for the year; projections suppressed | "Reporting annually until {date}" (never *latent*) |
| Two open rows for one obligation (DC-12) | Once HMRC confirms the slot, the row matched one to one survives; the unmatched rows go to the no-obligation rule (generated removed; imported flagged). Without HMRC: flag only | One live row per period |
| HMRC stops listing an obligation it listed before (complete, accepted fetch covering its whole period) | `gone_since` set; the open local row kept and flagged `hmrc_obligation_withdrawn`; never deleted automatically. Where the breaker holds the client (§27.1; an empty list is the usual sign of an outage), the row is left as it is and the flag waits with the held change; when a partner accepts, the row stays open, its basis ends "(HMRC no longer lists this period; kept open to be checked)" and it is flagged, and it is not counted or held again (OD-80). HMRC listing the period again writes its own basis back and resolves the flag | "HMRC no longer lists this period (since 8 Nov). Check before filing." |
| A row the rules stored early for the year in progress (§36) | Adopted in place by HMRC under the same key, like any generated row | The same row, now with the HMRC chip |
| An HMRC obligation for a period that opens after the client's `ceased_on` (§36.5) | Kept; flagged `hmrc_after_stop`; never removed | "HMRC still expects a return for {period}, after the date this business stopped. Check it." |
| The feed stops (§27.1) | Frozen: no insert, update, close or removal of HMRC-sourced rows; open ones marked *HMRC, stale*; warning `hmrc_feed_stopped`; existing `hmrc:` flags kept | "HMRC is no longer updating this client (as at {last good sync}). Keep, file or mark each period not needed." |

The flags above are data issues raised and resolved inside `applyFacts` with the dedupe prefix `hmrc:<clientId>:` (`raiseIssue` / `resolveIssuesNotIn`, `src/main/access/issues.ts:41`, `:91`), so every trigger agrees and a flag clears itself when the cause goes (except while frozen). Two kinds sit outside that prefix on purpose, so `applyFacts`' `resolveIssuesNotIn` for `hmrc:<clientId>:` cannot clear them: the identity issues use `hmrc-identity:` (the shared VAT number, `facts.ts`) and the sync's refusals and rejected answers use `hmrc-sync:<clientId>:` (`service.ts`). The sync and the identity code raise and resolve those themselves, because their cause is an HMRC answer or a person's choice, not a plan `applyFacts` works out.

### 27.5 When it runs, and how fast

The job `integrations.hmrcSync` is registered from `registerHmrcHandlers()` (`src/main/jobs.ts`; runs never overlap). **One schedule** (§26.7): it looks once an hour and takes the clients that are due. A client is due when its last good sync is over four hours old, or a trigger below makes it due (OD-66). The first look after start waits 2 minutes plus 0–10 minutes taken from a stable hash of the device id.

| Trigger | What | Connection method |
|---|---|---|
| **Refresh from HMRC** on a client file (staff, own clients) | That client now; at most once every 5 minutes per client; the diff is returned and shown | `DESKTOP_APP_DIRECT` |
| **Every four hours**, in the background (OD-66; named *Daily* before it) | Every connected client whose last good sync is over four hours old, looked at once an hour while the app is open | `BATCH_PROCESS_DIRECT` |
| **After filing** | When a VAT, quarterly-update or SA row is marked filed for a connected client, or the CRM files it (compliance tells integrations through `registerDeadlineFiledListener()`, C10.10a): check again at 07:30 on the next working day (VAT) or 65 minutes later (Income Tax), then daily until HMRC shows it received; after the filing grace (§27.4) raise `hmrc_still_open` and keep checking daily for 5 more working days | Batch |
| **Catch-up at start** | If the last completed run is over an hour old or was interrupted, the first look takes everything over an hour old (OD-66) | Batch |
| **Sync every client now** (managers) | Everything due | Person-started |
| **History at first connection** | Four 366-day fulfilled-obligation windows per VAT client (4 years), lowest priority, at most 50 clients a day | Batch |

Calls per client:

- **VAT, daily:** obligations `status=O` with no dates (HMRC allows this: `from` and `to` are "mandatory unless the status is O"; whether it returns open periods older than 366 days is unverified, so it is checked in the sandbox and with SDST), and obligations for today − 365 to today (fulfilment). Only the dated window counts as fetched in full (§27.1).
- **VAT, weekly:** customer information.
- **VAT liabilities and payments:** 365-day windows; daily while an obligation fell due in the last 45 days or a liability is outstanding; otherwise weekly.
- **VAT penalties:** weekly, or daily while points are above 0 or a late-payment penalty is accruing.
- **Income Tax (R2):**
  - status for this year and next: weekly, and daily from 6 to 30 April;
  - businesses: weekly;
  - this year's quarterly obligations: daily;
  - the tax return obligation: weekly, and daily through January;
  - each stored business's year-to-date summary (Business Income Source Summary, §25.1; OD-73 (a), P8.83g) for this tax year: once a London day, after the client's other calls, while the relationship is `ok`, for main and supporting agents. It is inside the 8 calls per client per day, changes no deadline, and a summary HMRC refuses or has nothing for fails nothing.

**Volume (estimate):** for 300 VAT clients, obligations are 600 calls a day, liabilities and payments about 300 (half the clients at a time), information and penalties about 90; 100 Income Tax clients add 130–230. That is about **1,100–1,300 calls a day** (§26.7).

**Order:** clients with an HMRC-kind row due within 14 days or past due at HMRC; then those waiting for confirmation after filing; then never-synced; then the oldest last good sync. **Limits:** a look stops at 600 calls or 60 minutes, and the rest stays due; at most 8 calls per client per day, except the first connection's history windows. Background pacing is one request every 1.1 s through the shared waiting bucket, which always keeps one token for a person's own action.

**Two phases per look** (§27.1). Phase 1: for each due client, all calls, then one short transaction that stores its snapshots as *pending*; the plan is computed in memory. Then the breaker totals the look. Phase 2: for each client not held, one short transaction: accept its snapshots, upsert the normalised rows, `regenerateDeadlines(db, clientId, { actor: HMRC_ACTOR, now })`, write the client's result row. Nothing is held across an `await`.

**The lease, checked every time.** On a shared folder (C1.2), before every token refresh and every phase 2 transaction, the sync re-reads `data-lease.json` and continues only if the lease is still this PC's with a heartbeat under 60 seconds. On a mismatch, or on Electron `powerMonitor` *resume*, it drops the in-memory token, stops the look as *interrupted* and writes nothing more.

**Nothing starts** while the licence is read-only, without the lease on a shared folder, while the connection needs reconnecting, or when the database health gate fails (§29.1). No run, refresh or call starts while the licence is read-only. If it turns read-only during a look, the call in flight finishes. A refresh token already rotated is saved and the API-log row is written. The look then stops as *stopped (read-only)*. Not refreshing does not shorten the 18-month grant.

---

## 28. Failproofing: what can go wrong, and what the product does

Retries and back-off follow the one policy in §26.3; capacity is §26.7; the circuit breaker, the frozen feed and the identity rules are in §27.1; the filing grace is in §27.4.

| Failure | Detection | Handling | Test |
|---|---|---|---|
| **Refresh race** (refresh tokens are single-use; parallel refreshes fail) | 400 "Refresh operation is already in progress", or `invalid_grant` straight after another refresh | One async lock per connection: every caller shares one refresh promise. Refresh 5 minutes before expiry. The new refresh token is sealed and written synchronously as soon as it arrives, before the new access token is used. "Already in progress": wait 2 s, read the row again. (The Microsoft 365 code has no lock, `email/service.ts:348-367`; it is not copied as is.) | 20 concurrent calls with an expired token make exactly one token request; the stored token is the last issued |
| Crash after HMRC issued a new refresh token but before it was saved | Next refresh gives `invalid_grant` | Window minimised by the synchronous write; connection `needs_reconnect`; `hmrc.reconnect` to partners and managers; sync stops; cached rows and deadlines stay, labelled "as at" | Fake token endpoint rotates and the save throws: next start shows *needs reconnect*, deadlines unchanged, no error dialog |
| The 18-month grant expires | `grant_expires_at`; `invalid_grant` | Warnings at 60, 30 and 7 days; then *Reconnect* (partner, password, HMRC 2SV) | Injected clock at +17 and +18 months |
| Authority revoked; scope missing; application not subscribed | 401 after a fresh refresh **and** a failed probe (§26.3); 403 `INVALID_SCOPE`; 403 `RESOURCE_FORBIDDEN` | Reconnect; reconnect with the scopes of §25.3; stop all sync and tell the vendor. **None of these ever marks a client "not authorised"** | One fixture per code: the run stops, no relationship row changes |
| **429 throttling** (3 rps per application, shared by every firm) | Counted per call and per run | §26.3. Capacity and the schedule: §26.7 | Fake clock: never more than 3 calls in a second. Fake HMRC answering 429 to half the calls: run completes, every client synced or still due, no deadline touched for a client put off; 21 throttles stop the run and reschedule it |
| 5xx and maintenance | Status and code | §26.3. Snapshots and deadlines never change on these | Fixture sequences: two 500s then 200 succeeds; five clients in error stop the run; 503 maintenance reschedules in 60 minutes; deadlines checksum unchanged |
| Network, proxy or TLS loss mid-run | The transport rejects; 30 s timeout | Phase 1 writes only pending snapshots; nothing is applied until phase 2, client by client, so nothing is half-written; the rest stay due | Fake fetch throws from client 7 of 20: clients 1–6 applied (breaker not tripped), 7–20 due, the next look resumes at 7 |
| The app quits mid-run | Stopping flag; a run with no finish and an old heartbeat | Phase 2 commits per client; pending snapshots are discarded at the next start; the due list ordered by last good sync is the resumable cursor; the old run is marked *interrupted*, not reported as a problem | Stop during phase 1 and during phase 2: next start marks it interrupted; nothing half-written |
| Clock skew, time zone, the clocks changing | HMRC's `Date` header against the local clock | Over 5 minutes: warning; over 24 hours: no sync. All comparisons on London civil dates; token expiry on a monotonic clock; liabilities "to" = today in London, retried with yesterday on `DATE_TO_INVALID` | 30 Jun 2026 23:30 UTC (1 Jul in London); 29 Mar 2026 00:59 and 01:01 UTC; 25 Oct 2026 00:59 and 01:01 UTC; 31 Dec 2026 23:30 UTC; a clock 2 days fast refuses |
| Partial or malformed data | A hand-written parser per endpoint | Snapshot *rejected*, previous accepted kept. Obligations use only a complete pair (open plus the fulfilled window) from one run; a missing half means no removals. A liabilities failure never blocks obligations. In the transaction that stores it, the client gets one data issue per endpoint: source `hmrc`, kind `hmrc_response_rejected`, warning, key `hmrc-sync:<clientId>:rejected:<endpoint>` (`obligations`, `liabilities`, `payments`, `penalties` or `information`; outside the `hmrc:<clientId>:` prefix `applyFacts` resolves), title "HMRC's {VAT obligations, liabilities, payments, penalties or customer information} for this client couldn't be read, so the last good answer is still used. It is tried again at the next look.", the parser's reason as detail (no VRN, period key, amount or body). The same body again keeps the one issue open; an answer for that endpoint accepted in phase 2 resolves it (P8.58b) | One obligation missing `due`: snapshot rejected, deadlines unchanged, issue raised |
| **HMRC is slow to show a filing** | Local filed date against HMRC's open | The filing grace of §27.4 before `hmrc_still_open`. A filed row is never reopened | Filed Friday 18:30 before an ordinary weekend: no issue through Tuesday, an issue on Wednesday. Filed Friday 18:30 before a bank-holiday Monday: no issue through Wednesday, an issue on Thursday |
| **A submission's outcome is unknown** (timeout or 5xx after POST /returns, or a crash) | A `vat_returns` row still `sending`, or no response | Before the POST, a `vat_returns` row is committed with `state = 'sending'`, the payload hash, who confirmed and when. A 201 sets `accepted` and the receipt. A timeout or 5xx sets `unknown`. A `sending` row found at start-up becomes `unknown`. Never re-posted automatically. While a row for the obligation is `sending` or `unknown`, the dialog refuses a new submission ("A return for this period may already be with HMRC; we're checking"). The block lifts when obligations show it fulfilled, or still open after the filing grace, or when a partner overrides with password re-entry (audited). `DUPLICATE_SUBMISSION` on a later attempt is read as *already filed*; View return gives the boxes, but the form bundle number and charge reference come only in the 201, so they are marked "not returned by HMRC" | Fake POST times out after HMRC "accepted": no second POST; the dialog refuses a resubmission; the next read shows fulfilled; a crash between 201 and the local write leaves `unknown`, never a silent loss |
| Two PCs sync one database (Part B's shared folder) | The lease file; another PC's run with a fresh heartbeat | Production HMRC on a shared folder needs the C1.2 lease: only the lease holder syncs and refreshes tokens; a second run refuses to start; a run already going re-checks the lease before every refresh and every transaction, and stops on `powerMonitor` *resume* (§27.5) | Two sync instances on one file: the second refuses, exactly one refresh. Lease taken over mid-run: no refresh and no commit from the old holder |
| Database locked or busy | `SQLITE_BUSY` | Short per-client transactions; on busy the client is put off to the next look | A second connection holds a write lock: client put off, run continues |
| Rules or parser version changes | `DEADLINE_RULES_VERSION`; `parser_version` | A change of `rule` alone is counted as `reversioned`, with one practice-wide audit entry; HMRC-adopted imported rows are re-versioned too. A parser bump re-parses stored bodies without calling HMRC. A parser change or a change to the HMRC rules returns `hmrc.feedsDeadlines` to `off` until the next sign-off (§27.1) | Bump in a test: only `rule` changes, counted as reversioned; the second run changes nothing; the setting is `off` |
| An HMRC API version is deprecated | `Deprecation` / `Sunset` / `Link` captured | `hmrc.deprecation` to partners once per API version (C7.11a); Settings → HMRC diagnostics shows the date; the weekly sandbox regression catches breaking changes | A fixture with the headers gives one notification, and a second call gives none |
| Sandbox and production mixed up | `environment` on every table, with a CHECK | Every read filters on the active environment; sandbox never feeds a packaged build (its canned 2017–2019 data would otherwise add or close real deadlines); switching shows the count of rows that would be frozen and returns the feed setting to `off` | Sandbox rows present, production active: facts empty |
| A fraud header cannot be collected | Each collector returns a value or a reason | §26.4: never faked. In production, only an omission HMRC has agreed lets the call go ahead; otherwise a submission is refused and reads are held for the run. In the sandbox the call goes ahead. Every omission is in the API log and diagnostics | A collector throws in production: the POST is not sent and reads are held; in the sandbox: header left out and logged, call made; an agreed omission in production: call made |
| A client's VRN or NINO is corrected | Fingerprint no longer matches; `vatNumber` / `nino` in `DEADLINE_FIELDS` | The old feed stops for the client (frozen); rows inserted under the old VAT fingerprint flagged `hmrc_identifier_changed`; the identity is confirmed again, per service, before the new feed starts: the business for a VAT number, the person for a NINO (OD-74 (b), §27.1) | Change the VAT number, then the NINO: nothing deleted, old VAT rows flagged, no new feed of either service until its confirmation; another live client with the same NINO is listed as a possible match |
| One VRN on two live clients (a VAT group, a duplicate record, a typing slip) | The fact source counts live clients per fingerprint | No HMRC deadlines for any of them until a person names the filing client; `vat_number_shared`; the others flagged as group members | Two clients share a VRN: one set of calls, no deadlines for either; after choosing, only the filing client is fed |
| **The feed stops** (switch off, environment switched, VAT service ended, authorisation lost) | The fact source's feed state `stopped` | Frozen, never deleted (§27.1): open HMRC rows keep their dates, marked *HMRC, stale*, with `hmrc_feed_stopped`; filed rows stay; the rules project only beyond HMRC's last period end | Sync with HMRC on, switch off, run the six-hourly check: every open HMRC row is still there, with the stale chip; an overdue HMRC row outside the 31-day lookback is still there |
| A backup is restored (its refresh token was rotated since) | `invalid_grant` on the first refresh; old snapshots | *Needs reconnect* is an expected state, not an error. After reconnecting, the first sync lists fulfilled obligations received after the backup was taken that have no `vat_returns` receipt, and raises `hmrc_receipt_missing` ("A return for {period} was received by HMRC on {date} but its receipt is not in this database"): one data issue on the client per fulfilled obligation HMRC received on or after the day the restored backup was made (the latest `backup.restore` audit entry's `backup_made`) with no accepted `vat_returns` row, key `hmrc-sync:<clientId>:hmrc_receipt_missing:<period end>` (outside the `hmrc:<clientId>:` prefix `applyFacts` resolves), raised once and resolved by the look that finds an accepted return for the period (P8.65h); receipts are also kept as documents on the client file (C9.11). A folder move keeps the connection: nothing to do | After a restore: needs reconnect, no error dialog, deadlines unchanged; a return filed after the backup gives `hmrc_receipt_missing` |
| **A mass change** (an HMRC outage returns empty lists or 404s for many clients; wrong environment; a bug; a bad due date on every client) | Phase 1 plans every due client before anything is applied | The circuit breaker of §27.1: a held run changes nothing and a held client changes only what the breaker does not count; partners accept or reject (password re-entry); managers see it read-only. The same test runs for every other trigger | 30 of 40 clients return 200 with an empty obligations list: nothing applied, outcome *held*, and the six-hourly check run afterwards also changes nothing. A due date moved 30 days later on every client: held |
| The workbook is imported again after a sync | An imported row lands in a slot HMRC already holds | The import finds its rows by their import link, and by key only as a fallback (`engine.ts:347-355`), so a re-import still matches; a row for a period whose key HMRC changed comes in new and the next check supersedes or flags it. Once HMRC has changed an imported row, that import can no longer be undone (`engine.ts:605-610`); the undo dialog names HMRC as the change | Import, sync, import: one live row per period; undo refused with the reason |
| Licence read-only | `writeRefusal()` before each run, refresh and call | No run, refresh or call starts. If it turns read-only during a look, the call in flight finishes, a rotated refresh token is saved, the API-log row is written, and the look stops as *stopped (read-only)* | Read-only before a look: no call. Read-only mid-look: token saved, log row written, no snapshot or deadline change |
| The loopback port is in use, or a firewall blocks it | `EADDRINUSE`; no callback within 10 minutes | Try the registered fallback ports in order (A3); else "Port 8095 is in use by another program"; a timeout says what to check | Port held by a test server: next port tried; none free: the message |
| HMRC's sign-in is cancelled or refused (`error=access_denied`) | The callback's `error` | A friendly page and "HMRC sign-in was cancelled"; nothing stored | Callback with `error=access_denied`: no connection row |
| The wrong agent services account for a client (agencies with several sign-ins) | 401 for that client with a successful probe; 403 under one connection | §26.3: try the client's other connections; record which one is authorised (`hmrc_relationships.connection_id`); the connection stays *connected*; *authorisation lost* only when no connection is authorised | Two connections, client on the second: the first gives 401 for that client, the probe succeeds, the connection stays `connected` and the second is used; 403 under the first and 200 under the second: not "authorisation lost" |
| A year-end edit, or Update from Companies House, invents an overdue past period or deletes the CT rows of a period that has really ended | Anchors from stored ended accounts rows; plan problem period_change_assumed | Ended periods are pinned. A new end is taken as shortened, with a one-click fix. A correction is an explicit, previewed manager action. | Year end changed from 31 Mar to 31 Dec: the ended period's CT rows keep their ids, and there is no period ending 31 Dec 2025 |
| A changed basis deletes a row that a person worked on (note, assignment, task, HMRC link) | 'touched' check in applyFacts and registerDeadlineLinkSource | The row is retired (not_needed, rule 'retired:...'), never deleted, and revived on the same key | Service removed and restored: same id, note kept |
| Filed in error and reopened after a period change, then deleted at the next check | Reopen finds that the rules no longer give the row's key | It reopens as origin manual | Reopen an orphan, run regenerateAllDeadlines: the row is still present |
| Next year's row filed or linked instead of this year's | filingOpensOn on markFiled and the hmrc.save link | Refused with the period end named; the Submission dialog disables running periods | Marking the 2027-03-31 accounts filed on 2026-10-31 is refused |
| Filing leaves no next deadline on the queue | H17 successor invariant | afterDeadlineClosed reruns the rules in the same transaction; rule (c), without the 31-day lookback after a close; a successor held by the breaker is reported as held, never as "on the list" | Early CT payment: its successor exists before commit. Accounts to 31 Mar 2024 filed on 31 Oct 2026: the 2025 accounts are on the list, live and overdue |
| Status set to Dissolved or Ceased (by hand or by the daily Companies House check) hides final returns still owed | `deadlineClientsSql()`; H10 and H11 | With or without `ceased_on`, rows already under way stay visible; without it, nothing new opening after today is made and each row asks for the date; only a former client is hidden | Ceased with no date: the final VAT return and CT600 still listed and counted; former client: hidden as today, counted on the client file |
| An undone stop leaves keys blocked, duplicates, rows lost, or the client hidden | Round-trip comparison | Retired rows (touched or overdue) revived on the same key as an update; the stop's final CT period removed unless a filing depends on it; the status the stop changed put back, or undo refused if it has changed since | Stop and undo give the same (kind, period end, status) set, ids, status and lists; a back-dated stop with an untouched VAT row more than 31 days overdue comes back whole |
| The background check reverts a due date a person changed | origin manual | Overrides make the row manual; the rules never touch it; override_stale notes a drift | Override, then two rechecks: the date is kept |
| A rules version bump floods the audit with 'moved' entries | A rule-only difference | Counted as reversioned, one practice-wide line | Version bump: no per-client 'moved' |
| A re-import merges into a manual row | C15.33 test | Guard in project.ts if needed | Re-import with the same key leaves the manual row unchanged |
| A company that only stopped trading has its accounts and confirmation statements stopped | The stop records which fact it is | Two dates: `trading_ceased_on` never stops accounts, confirmation statements or SA; only `ceased_on` (struck off, dissolved, final cessation) stops everything | A trading stop without `ceased_on`: next year's accounts and confirmation statement are still made |
| A confirmation statement filed early leaves the next one on the old anniversary, months late | The made-up-to date asked at filing; H18 | The filed row's period end moves to the made-up-to date before the rules rerun (s853A) | Anniversary 15 Mar, made up on 1 Nov 2026: next due 15 Nov 2027, no row on 15 Mar 2028 |

---

## 29. Proving the database works and is being updated (verification)

### 29.1 Before every run: the database health gate

`PRAGMA quick_check` before every run. `PRAGMA integrity_check` (as restore does, `src/main/backup/restore.ts:138`) before the first production sync and weekly. `PRAGMA foreign_key_check`. The applied migrations (`src/main/db/migrate.ts:60-63`) equal the shipped list exactly: at the head, none unknown. The journal mode is WAL on a local folder and DELETE on a network root (§15.3). **Pass:** all "ok", no rows, lists equal, mode as expected. Otherwise the sync does not start, the status says "The database check failed: …" and partners are told.

### 29.2 The deadline engine works today, without HMRC

- `tests/shared/compliance/deadlines.test.ts` (35/35 pass at `644cfa6`) and `tests/main/compliance/deadlines.test.ts` (21/21 pass under the Electron runtime), including "changes nothing, and writes nothing to the audit log, when nothing has changed".
- On the real database: a partner presses Compliance → Onboarding gaps → **Recheck all clients** (`OnboardingGapsScreen.tsx:106`); the counts are recorded; a second press returns 0 added, 0 removed, 0 updated.
- **The background check is alive.** The audit log cannot show this: `applyFacts` writes an entry only when something changed (`deadlines.ts:526`), and the job logs only on change (`ipc/compliance.ts:72-75`). So C6.18d records the time each six-hourly check finishes (a settings value `compliance.deadlineCheck.lastRunAt`), and the health check fails when it is more than 7 hours old while the app has been open.
- The query "VAT service and stagger present but no open VAT return due from today" returns 0.
- After a rules change: no open generated row, and no HMRC-adopted imported row, carries an older rules version.

### 29.3 Data readiness, before sync is switched on (counts only)

The §23.4 checks plus:

- live clients with the VAT service and no valid VRN;
- VRNs on more than one live client (`vat_number_shared`);
- `mtd_income_tax` on with no NINO;
- VAT clients with no VAT registration date (if 0414 is chosen);
- postcodes missing where Income Tax requests will need them.

Recorded as a pass in `PASSES.md`. **Pass:** every blocking count is fixed, or accepted by the owner in writing, before `hmrc.feedsDeadlines` leaves `off`.

### 29.4 Shadow mode: HMRC compared before it may change anything

With `hmrc.feedsDeadlines` at `off`, every sync runs the planner with and without the HMRC facts and stores the difference: each client's result has the outcome `shadow`, and the look itself ends `completed`, because a run's outcome says how the look ended and, with a pilot, one look mixes shadowed and fed clients (OD-70). Settings → HMRC shows **What HMRC would change**, client by client. **Every** planned insert, close, supersede, remove, rekey and due-date move counts as a difference, so another business's obligations under a wrong VRN show up too. The owner compares at least 20 clients with the agent services account (client list, VAT periods, due and received dates), and a partner marks each difference *explained*.

**Pass, enforced in main** (OD-42, OD-47): the setting can move to `pilot` for chosen clients, or to `all`, only when the shadow ledger shows at least 14 days and 10 runs for those clients with every difference explained. The sign-off is recorded in the audit (who, when, the run ids). An environment switch, a different ARN, a parser change or a change to the HMRC rules returns the setting to `off`. **Expect the first applying run to be held** by the breaker, because it closes old periods; a partner reviews and accepts it in *Held changes*.

### 29.5 After each run: the reconciliation report

- The run's counts: added, closed as received, moved, reversioned, superseded, removed, flagged, held.
- The per-client diffs.
- An **invariant** check over every fed client: every accepted, current production VAT obligation ending on or after the history start has exactly one `vat_return` deadline in its slot whose status agrees (open with open and not historic; fulfilled with filed and a filed date). The exceptions are a local filed row still inside the filing grace (§27.4), an open data issue, or a plan problem explaining why. An HMRC-open obligation whose slot row is historic is a violation.

**Pass:** 0 violations; the run totals equal the sum of the client rows; clients done plus clients still due equal clients due.

### 29.6 A second run changes nothing (idempotency)

Run the sync again on identical responses (in production: the next run when HMRC has not changed), then *Recheck all clients*. Compare a checksum over the deadlines: SHA-256 of `id|kind|period_end|period_start|source|due_date|status|historic|basis|rule|done_on|not_needed_reason|assignee_id`, in id order. **Pass:** every client *unchanged* (same content hash), 0 deadline writes, 0 new regenerate audit rows, Recheck all zeros, the same checksum.

### 29.7 Coverage: every client has its latest and next period, or a reason

`deadlineCoverage(db, now)` (read-only, compliance) runs over every live client and every kind its services and registers produce. *Latest* is the most recent period ending on or before today, any status, history excluded. *Next* is the first open period ending after today, a stored row (§36); *projected* is used only for HMRC's projection beyond its horizon. Each is labelled **HMRC**, **rule**, **import** or **manual**; a missing one carries the reason from the plan problems or the HMRC state. It is a tile in Settings → HMRC and a panel in the deadline health check. **Pass:** 0 clients with neither latest nor next nor a stated reason. For every fed VAT client, latest and next are HMRC-confirmed, or the next is "projected beyond HMRC's latest period". The health check also runs H9–H18 of §36.9 (C15.6b, C15.9b, C15.17, C15.21a, C15.32e).

### 29.8 People can see it

- Every HMRC-sourced value on screen carries **"as at {time}"**. HMRC-confirmed rows have the HMRC chip (*HMRC, stale* when frozen); projected rows say *Projected*.
- The Settings → HMRC status line: "Synced 312 of 318 clients at 07:42; 14 added, 9 closed as received, 2 moved, 3 need a look".
- A run-finished notification, `hmrc.syncFinished`, goes to managers, deduped on the finish time. Its severity is info when nothing changed, warning with flags, and danger when the run stopped or held changes (the §16.3 pattern). A toast shows when progress ends.
- Staleness alarms, measured in working days and only over time the app was open, so a weekend with the PCs off raises nothing:
  - a client is amber when it is fed and its last good sync is more than 2 working days old;
  - managers get `hmrc.stale` when the last completed run is more than 1 working day old, counted only once the app has been open for at least 2 hours that day; when more than 10% of fed clients are amber; or when the connection needs reconnecting;
  - grant-expiry warnings at 60, 30 and 7 days.
  - Each alarm completes itself after the next good run.

### 29.9 Tests that prove the sync, with no network

- **Scenario matrix.** Fixtures are recorded once from the sandbox for each VAT obligations scenario and replayed through the sync into a migrated test database. The clock is set inside the sandbox's canned 2017–2019 data. Half the cases give the record the opposite cadence. HMRC documents which periods are fulfilled in each scenario, not how many are returned, so every count is taken from the recorded fixture.

  | Scenario | Expected |
  |---|---|
  | Default (no `Gov-Test-Scenario`) | One period filed with its received date; every other returned period open |
  | `QUARTERLY_NONE_MET` | Every returned period open; the next period projected |
  | `QUARTERLY_ONE_MET` … `FOUR_MET` | n filed with the received date; the rest of the returned periods open |
  | `QUARTERLY_OBS_nn_OPEN` (01–04) | Earlier quarters of 2018 filed, quarter nn open |
  | `MONTHLY_*_MET` | Likewise, with `vat_stagger_conflict` when the record says quarterly |
  | `MONTHLY_OBS_nn_OPEN` | Earlier months filed, month nn open |
  | `*_OBS_*_FULFILLED` | All filed; only the projection open |
  | `MULTIPLE_OPEN_*` | Every returned open period open locally |
  | `OBS_SPANS_MULTIPLE_YEARS` | Keyed by HMRC's end, no projection |
  | `INSOLVENT_TRADER` | 0 writes, an issue |
  | `NOT_FOUND` | 0 writes, an issue |

  Synthetic cases are added: 401 with a successful probe and with a failed one; 403 under one connection and 200 under another; 429; 503; a `9999` final return (projection ends, previewed suggestion); a `0000` obligation (never matched); a fulfilled obligation straddling the window's `from` (the row is closed, never removed); 30 of 40 clients with an empty obligations list (held); a historic gap row with HMRC open (back on the worklist); a manual row in a slot with a different end (kept and flagged); a VRN on two clients; the feed switched off after a sync (every open HMRC row kept). Every scenario runs twice; the second run must be *unchanged*.
- **Fault injection.** Each row of §28 has its test in CI, with a fake HTTP layer and an injected clock.
- **No leaks.** A test scans every row HMRC code wrote (audit entries by `HMRC_ACTOR` or with an `hmrc*` action, the API log, `hmrc.*` notifications, data issues with the prefix `hmrc:`) and the app log for VRNs and NINOs; and the whole database export and every log for tokens, the secret and the sandbox's known period keys. It must find none. (The audit log already holds VAT numbers by design, `clients.create` records the client row, so the VRN scan is limited to HMRC's own rows.)
- **The weekly live sandbox regression** (KB §B10, §B15), as a scheduled CI job that never touches production. It connects as a test agent with an organisation test user and reads obligations, information and liabilities. It validates the fraud headers (`/validate` and `validation-feedback` for `vat-mtd`) and expects VALID_HEADERS or only the agreed omissions. It also keeps the sandbox application and its test users alive (§25.3).

### 29.10 Manual acceptance script (sandbox), recorded as a pass

1. Settings → HMRC: Sandbox; connect as a test agent (also try **Do not grant**).
2. Create an organisation test user with `mtd-vat`; request authorisation; accept through Agent Authorisation Test Support.
3. Give a client the VAT service and that VRN, with no stagger; confirm the identity HMRC returns.
4. **Refresh from HMRC** with each scenario from the development picker; check Deadlines, the chips, the HMRC tab and the coverage tile.
5. Mark a period filed: no "still open" issue within the filing grace.
6. Prepare a VAT return and kill the app while it is *Submitting*: on restart the return shows *outcome unknown* and a second submission is refused.
7. Revoke the grant on HMRC's applications page: the next call prompts *Reconnect*; reconnect.
8. Switch environment: the frozen-row count appears and the feed setting returns to `off`.
9. Turn the feed off after a sync: the HMRC rows stay, marked *HMRC, stale*.
10. Close the app mid-run, reopen: the run resumes.

### 29.11 Production pilot

Shadow mode for every client first (§29.4). Then `pilot` on 5 clients, then on 25, then `all` (OD-47). At each step, compare open and received periods and due dates with the agent services account. **Pass:** a 100% match, or every difference explained, before the next step; each step is a recorded sign-off.

---

## 30. Screens (target)

### 30.1 Settings → HMRC (section `hmrc`, managers and partners; the `02_AppFlow.md` §12 form)

| Aspect | Detail |
|---|---|
| Header | The environment badge (**Sandbox** amber, **Production** green), the connected agent services account, "as at" of the last run |
| Connection card | Status (*Connected*, *Needs reconnecting*, *Not connected*), the agent reference number, scopes granted, "Authority ends on {date}" (18 months), who connected and when. **Connect to HMRC** / **Reconnect** (partner, password re-entry; the agent services account notice of §25.4 above the button). **Disconnect** forgets the tokens here and says "To withdraw the authority at HMRC as well, use HMRC's *Manage authority* page", with the link (KB §B5). A practice with several agent services accounts sees one card per connection |
| Credentials | **Packaged builds** (OD-32 (a)): "Supplied with your licence; last changed {date}", read-only. **Development builds** against the sandbox: client ID and secret ("ends …" and its last four characters) with **Replace…** (partner, re-auth). The environment switch (partner, re-auth, with the frozen-row count of §28) |
| Sync | The status line (§29.8); **Sync every client now**; **HMRC may update deadlines**: `off` (shadow mode), `pilot` (with the **Pilot clients** list) or `all`, partner, re-auth, enabled only after the sign-off of §29.4; **What HMRC would change** (shadow diff, with *explained* per difference); **Held changes** (accept or reject, partner, re-auth; managers read-only). Drawn by `ShadowView` from `useHmrcShadow()` (P8.63d), after the connection and credentials and before *Coverage* (placed by P8.64c) |
| Coverage | The last run's reconciliation report (§29.5: the status line, the run's counts, the add-up and VAT invariant checks) and the tile of §29.7, with a link to the clients missing a latest or next period. Drawn by `ReportView` from `useHmrcReport()` (P8.64a), after *Sync* and before *Diagnostics* (placed by P8.64c) |
| Diagnostics | **Test connection** (Hello World `/hello/world`, `/hello/application` and `/hello/user`), in both environments; **Check the fraud-prevention headers**: the local collector check in both environments, HMRC's Test API result in the sandbox only, and in production the link to the Developer Hub's *Fraud prevention* page (C13.8); deprecation notices with their dates; requests and 429s today |
| API log | Filterable list (date, API, status, error code, client); export (allowed while read-only) |
| Sandbox tools | A copy run from source only, partners only, against the sandbox only (§26.5, §30.7): last in the section, after the API log, the test scenario picker, **Create test user** and answering an authorisation request as the client would (`SandboxToolsView`, P8.18c; placed by P8.18f). An installed copy draws nothing here and calls nothing |
| Loading / empty / error | "Reading the HMRC connection…"; "Not connected to HMRC" with what connecting gives and what it needs (an agent services account, a partner); `LoadProblem` "The HMRC settings couldn't be read" with Try again |

### 30.2 Client file → HMRC tab (`clientFile { tab: 'hmrc' }`; staff for their own clients)

- **Header:** environment badge, connected agent services account, "HMRC as at {time}", **Refresh from HMRC** (at most every 5 minutes).
- **Authorisation:** one row per service (VAT; Income Tax main or supporting) with HMRC's status, the connection it is under, and "checked {time}". **Request authorisation…**, **Cancel request**, **De-authorise** (partner, re-auth).
- **Identity:** the business HMRC returns for the VRN, with **This is the client** (once, before the feed starts; §27.1).
- **VAT:**
  - the obligations timeline: open and filed periods with start, end and due; *Received by HMRC {date}*; *Late*; *Projected* beyond HMRC; **never a period key**;
  - liabilities and payments, with **Pay now** ("Open HMRC's payment page (you will be paying)");
  - penalty points ("2 of 4 points; a £200 penalty at 4") and late-payment penalties with HMRC's prompts (KB §E6);
  - customer information with any suggestion to apply (registration date, Flat Rate Scheme, VAT periods);
  - **Prepare VAT return…** on an open, ended period.
- **Income Tax (R2):**
  - until it is made, the identity confirmation first (§27.1; OD-74 (b)): HMRC's businesses beside the record's income sources, with **This is the client** for a manager or partner; then "Confirmed on {time}";
  - the status for this year and, when HMRC has set it, next year;
  - the businesses, each with HMRC's year-to-date profit or loss for the tax year (income, expenses and the net and taxable figure from the quarterly updates HMRC has received so far, "HMRC as at {time}"; `itsa_biss`, §27.2 row 1232; OD-73 (a)), for main and supporting agents alike: it is the only in-year profit figure a supporting agent may see (§25.1). A business HMRC has no summary for yet says so;
  - the quarterly updates and tax return obligation;
  - the in-year estimate with the disclaimer (main agent);
  - the account balance, payments on account and penalties (main agent);
  - a *Supporting agent* chip where it applies.
- **States:**
  - *Not connected* says how to connect (managers see a button to Settings);
  - *Not authorised* offers **Request authorisation**;
  - *No VAT number* links to the record;
  - *VAT number on another client* offers the choice of §27.4;
  - *HMRC, stale* (the feed stopped) says why and since when;
  - errors give the plain sentence of §26.3.

### 30.3 The VAT return dialog (the `02_AppFlow.md` §13 form)

| State | Behaviour |
|---|---|
| Choose the period | Open obligations whose end has passed, shown by dates. `TAX_PERIOD_NOT_ENDED` is prevented, not just reported. A period with a return `sending` or `unknown` cannot be chosen ("A return for this period may already be with HMRC; we're checking") |
| Enter | Boxes 1–9 with live checks: box 3 = 1 + 2, box 5 = \|3 − 4\|, ranges, whole pounds for 6–9. The draft is kept in the encrypted database (`vat_return_drafts`, §27.2 row 1230; OD-68 (a)), one per client and period, so a restart keeps it and it can be opened on another PC; it may be half-entered. It is never sent to HMRC, and it is removed once HMRC accepts the return for the period |
| Review | All nine boxes and the period |
| Client's approval | When and how the client approved these figures (date, method, optional document), required before the declaration (OD-51), because the declaration says the client "approved the information" |
| Declaration | The agent text of §25.4, verbatim, with a tick. **Submit** is enabled only when ticked |
| Confirm it's you | Password re-entry (manager or partner, OD-36) |
| Submitting | "Sending the return to HMRC…"; the `vat_returns` row is already saved as `sending`; cannot be cancelled once sent |
| Receipt | Processing date, form bundle number, how to pay (Direct Debit or bank) and the charge reference; **Pay now**; the deadline is marked filed and logged in compliance's submission log (reference = form bundle number); the receipt is saved as a document on the client file |
| Refused | HMRC's code as a sentence (`VAT_TOTAL_VALUE`, `DUPLICATE_SUBMISSION`, `NOT_FINALISED`, `RULE_INSOLVENT_TRADER`, …) with what to do |
| Outcome unknown | "We didn't hear back from HMRC. We're checking whether the return arrived." Obligations are re-read; no automatic resend; a new submission for the period is refused until the check settles or a partner overrides (§28) |
| Amending | No API: the dialog explains VAT Notice 700/45 (correct on the next return, or tell HMRC in writing) (KB §E4) |

### 30.4 The Request authorisation dialog

| Step | Behaviour |
|---|---|
| Choose the service and the connection | VAT, or Income Tax (main or supporting agent); the agent services account to use, when there are several |
| Known facts | VAT: the VRN and the VAT registration date (from the record; editable). Income Tax: the NINO and the postcode **as HMRC holds it**, with a confirm step, because the record's address may differ (`POSTCODE_DOES_NOT_MATCH`) |
| Result | The client's link, **Copy**, **Email it to the client** (a comms template), "Expires on {date}" (21 days) |
| Refused | `ALREADY_AUTHORISED`, `DUPLICATE_AUTHORISATION_REQUEST` (the existing request is recovered), `CLIENT_REGISTRATION_NOT_FOUND`, `VAT_REG_DATE_DOES_NOT_MATCH` and the rest, each as a sentence; a mismatch raises a data issue on the record |

### 30.5 Changes to existing screens

- **Deadlines:** the HMRC chip (and *HMRC, stale*); overdue rows in their own section above the list and no longer added to every other window (the Overdue chip stays); the default window "Next 90 days"; the **Later** window and the "N more due later" footer; the badges *Period in progress*, *Added by hand* and *Changed by hand*; **Health check** (managers).
- **Client file → Deadlines:** the open card in two groups (*Due within 12 months*, *Later: periods under way*); **Add a deadline**; **Stop deadlines…** and the "Deadlines stopped from {date}" banner; the **Accounting periods** card and **Change the accounting period…**; the Historic periods card (P5.12).
- **Deadline dialog:** **Edit**, **Remove**, **Change the due date…**, **Return to the worked-out date**; the filing guard's message; the "Next: …" note after filing.
- **Home:** priorities keep slots for the next 7 days; the chart caption "Open deadlines due in the next 12 months, by month".
- **Compliance → HMRC:** API-filed returns appear in the submission log with the form bundle number.
- **Risk:** HMRC reasons (penalty points at or near the threshold, late-payment penalties accruing, overdue liabilities, authorisation lost).

### 30.6 Notifications (kinds, *proposed*)

| Kind | Who | When | Task |
|---|---|---|---|
| `hmrc.reconnect` | Partners and managers | Needs reconnecting; grant ends in 60, 30 or 7 days | C10.11 |
| `hmrc.syncFinished` | Managers | Each finished run (deduped on its finish time) | C10.11 |
| `hmrc.changesHeld` | Partners | The breaker held a run's or a client's changes | C10.11 |
| `hmrc.stale` | Managers | §29.8 thresholds | C10.11 |
| `hmrc.authorisationChanged` | The client's assignee | A request accepted, rejected or expired; authorisation lost | C8.6a |
| `hmrc.vatPrompt` | The client's assignee | KB §E6: return due with points at stake; payment 3, 15 and 30 days late; deduped per obligation | C9.14a |
| `hmrc.stillOpen` | The client's assignee | §27.4: filed here but still open at HMRC after the grace, or brought back from history | C10.11 |
| `hmrc.insolvent` | Managers | §27.4: HMRC refused a client's VAT obligations as an insolvent trader; once per client and state change (not again while still insolvent, again after an `ok` answer); never for a 404 | C10.15 (P8.65n) |
| `hmrc.deprecation` | Partners | Once per API version | C7.11a |
| `hmrc.syncHealth` | Partners | The database check failed and the sync did not start (§29.1); deduped on the environment | C10.8, P8.58 |

### 30.7 Who may do what (enforced in main; OD-36)

| Action | Staff | Manager | Partner |
|---|---|---|---|
| See HMRC data for a client | Own clients | All | All |
| Refresh from HMRC (one client) | Own | All | All |
| Sync every client now | — | Yes | Yes |
| Request, cancel or check authorisation | Own | All | All |
| Confirm a client's identity at HMRC; choose the filing client for a shared VRN | — | Yes | Yes |
| De-authorise a client | — | — | Yes, re-auth |
| Prepare a VAT return | Own | All | All |
| File a VAT return | — | Yes, re-auth | Yes, re-auth |
| Override a *sending* or *unknown* block | — | — | Yes, re-auth |
| Pay now (hand-off) | Own | All | All |
| Settings → HMRC (view) | — | Yes | Yes |
| Connect, reconnect, disconnect; secret (development builds); environment; *HMRC may update deadlines* and the pilot list; shadow sign-off; held changes | — | — | Yes, re-auth |
| API log (read, export) | — | Yes | Yes |
| Add a deadline by hand (OD-53) | Own | All | All |
| Change a due date by hand; return it to the worked-out date | — | Yes | Yes |
| Stop a client's deadlines from a date; undo it | — | Yes | Yes |
| Change the accounting period | — | Yes | Yes (over 18 months or a second extension within 5 years: partner only, with the exception) |
| Set or clear the stop dates (`ceased_on`, `trading_ceased_on`) | — | Only through *Stop deadlines…* and its undo | Same |
| Sandbox tools | Development builds only | | Partner |

**Prepare, then file (OD-68 (a)).** The draft a member of staff prepares for one of their own clients is kept (§30.3), and it is that draft a manager or partner opens to file: they see who prepared it and when, may change it, and go on to review, the client's approval, the declaration and re-authentication. A member of staff never reaches **Submit**.

While the licence is read-only, every HMRC write is refused except **Disconnect** and the API log export (OD-37), which are flagged `allowWhenReadOnly` and listed in `01_PRD.md` §6.3 (P1.55's pinned list).

---

## 31. Rules this product must change, or answer honestly

1. **The non-goal.** `01_PRD.md` §7 lists "HMRC filing or MTD submission through HMRC APIs" as a non-goal, and §4.6 says "the app makes no HMRC API call". Both must be lifted before any HMRC code (OD-30, C14.1). §8 "no internet needed" becomes "works offline; HMRC and Companies House are optional connections". §6.3 gains the two HMRC channels open while read-only.
2. **Payments.** The §7 non-goal "online payments, payment links" is reworded: the app may start HMRC's own payment journey in the browser and read its status, but never takes card or bank details or moves money (OD-38).
3. **The feature freeze.** `CLAUDE.md` forbids new features until Phases 1 and 2 are done (3 of 375 tasks were ticked when this was written; `06_Plan.md` *Progress* keeps the count). Planning and documents are allowed now; no HMRC code before P2.53. Only part of C6 corrects existing behaviour: C6.1–C6.11 (without C6.1a and C6.3b), C6.14–C6.14b, C6.17, C6.18, C6.18a, C6.18d and C6.19. The rest of C6 is new capability and waits for P2.53. OD-46's fixes (C15.1–C15.7 (except C15.5c and C15.6b) and C15.13) join that set only if the owner accepts OD-55; DC-20 waits for C15.8 and C15.9. Even the corrections need `CLAUDE.md` amended first to name them as the allowed exception, then `.cursorrules` (C14.7), because an owner decision in a design document does not change the rule (OD-29).
4. **Stored HMRC sign-ins.** HMRC's terms of use say software "should not store customers' HMRC sign-in details" (KB §B18). The vault stores clients' government sign-ins under each client's permission, and Part B recommends switching that on at first run (OD-28 (b), default on).
   - With an HMRC integration the production questionnaire asks this directly.
   - Recommended (OD-34): the HMRC module never reads the vault (boundary test C7.19), and OAuth replaces stored sign-ins for MTD VAT and Income Tax.
   - OD-28 is revisited to "asked in the Vault step, **default off**" (Part B §17.2, §19 and C3.1 now point here).
   - The questionnaire is answered truthfully: sign-ins are held only where a client has given written permission, kept separately and never used by the software.
5. **No second factor.** `Gov-Client-Multi-Factor` cannot be sent truthfully while the CRM signs in with a password only (GAP-06). Either HMRC agrees the omission in writing, or optional TOTP is built first (OD-33). OD-33 (b) also rewords the PRD §7 non-goal "Single sign-on, second factor, passkeys" to "single sign-on and passkeys" (an optional TOTP is in scope, closing GAP-06) (C14.1).
6. **The client secret in a desktop app.** HMRC allows one production application per vendor, and its secret goes in every token request, so it ships to every firm and "may be discoverable" (KB §B3). Options (OD-32): (a) delivered with the licence, sealed at rest, rotated by licence update, with the risk recorded (C7.1a, which needs its own short design pass); (b) a small vendor service holding the secret and the shared pacing. (b) changes the connection method to `DESKTOP_APP_VIA_SERVER` and lifts the "no cloud service" rule (`ARCHITECTURE.md`).
7. **The shared rate limit** (§26.7): a known limitation until HMRC raises it or (b) above exists, and a hard ceiling of about 10 live firms until then.
8. **The Income Tax market window** (§25.3): release 2 is built in the sandbox; production waits for SDST.
9. **The VAT registration date** is the known fact for VAT authorisation requests, and the CRM has no column for it (OD-35).
10. **The device ID** must live on the device, not in the database, because the database moves (Part B) and is restored from backups (§26.4).
11. **The shared folder.** Production HMRC on a shared data folder needs Part B's lease (C1.2), so that one PC syncs and refreshes tokens, and the sync re-checks it before every refresh and write (OD-43).
12. **The build brief's conventions.** Its folder, types, validation library, stores, channel names and migration rollback do not match this codebase; the codebase's rules win (§26.1). Migrations are forward-only: undoing one is a new migration or a backup restore.
13. **Supporting agents.** Individual Calculations and Self Assessment Accounts are main-agent only; the build brief's Phase 4 list would call them for every client. They are gated by the agent type (§27.3).
14. **The deadline horizon.** `01_PRD.md` §4.6 says deadlines run "a month back to a year ahead". OD-46 changes it to: every period that has started, everything due within a year, and the next period after each one closed (§36, C14.1).
15. **Release tooling.** The weekly sandbox regression needs CI with network access to HMRC's sandbox and the sandbox secret as a CI secret. CI is not running today (OD-18, GAP-TRD-21).

---

## 32. Owner decisions this part needs

Numbered after OD-28. To be copied into `06_Plan.md` with Part C's tasks (C14.6).

| Id | Decision | Recommended |
|---|---|---|
| OD-29 | The deadline corrections that fix today's behaviour (C6.1–C6.11 without C6.1a and C6.3b; C6.14–C6.14b; C6.17; the read-only health check C6.18, C6.18a, C6.18d; C6.19): (a) run before P2.53 as Phase 3 correction tasks (`P3.n`, "Depends on: P1.1", committed as `fix(...)`, each citing GAP-19; the precedent is P3.111a), with `CLAUDE.md` amended first to name them as the allowed exception, then `.cursorrules` (C14.7); (b) wait for P2.53 like everything else. C6.3b (P11D, partnership, trust and CIS from evidence) creates new recurring deadlines, so it waits for P2.53 unless the owner accepts it as a fix | (a): the practice is using the app with this data |
| OD-30 | Lift the PRD §7 non-goal "HMRC filing or MTD submission through HMRC APIs" and the §4.6 sentence; reword §8 | Lift it, for the tiers of OD-31 |
| OD-31 | Release scope: R1 = Agent Authorisation, VAT (MTD), Check a UK VAT number, Initiate payment (subject to A4 e), sync and verification; R2 = Income Tax read-only, sandbox now, production after SDST confirms; filing and the rest later | As stated |
| OD-32 | The client secret and the connection method: (a) vendor secret delivered with the licence, sealed, rotated by licence update, `DESKTOP_APP_DIRECT` (C7.1a, after its own design pass); (b) a vendor token and pacing service, `DESKTOP_APP_VIA_SERVER` | (a) for R1 and the pilot; (b) before more than about 10 firms are live, unless HMRC raises the limit (§26.7) |
| OD-33 | `Gov-Client-Multi-Factor`: (a) omitted with HMRC's written agreement; (b) optional TOTP sign-in first (closes GAP-06; rewords the PRD §7 non-goal) | (b) before production; (a) is fine in the sandbox |
| OD-34 | Stored sign-ins and HMRC's terms: keep the vault separate from the HMRC module, revisit OD-28 to default **off**, answer the questionnaire as §31 item 4 | Yes |
| OD-35 | The VAT registration date: (a) clients migration 0414 `vat_registered_on` (0411–0413 are reserved by Phase 1), with an onboarding gap when the VAT service is on and a field on the client form; (b) inside an integrations table | (a) |
| OD-36 | Roles as §30.7 (connect partner; file manager; staff prepare) | As §30.7 |
| OD-37 | Licence: a production HMRC connection needs an entered licence (the trial uses the sandbox only); while read-only, only Disconnect and the log export stay open | Yes |
| OD-38 | Reword the payments non-goal for the Initiate payment hand-off | Yes |
| OD-39 | The background sync sends `BATCH_PROCESS_DIRECT` headers; person-started calls send `DESKTOP_APP_DIRECT` (confirm with SDST, A4) | Yes |
| OD-40 | HMRC's authority:<br>• HMRC's due date wins.<br>• HMRC's *received* closes open generated, imported and historic rows (manual rows only on the exact key).<br>• Filed HMRC periods are inserted as filed history for 24 months (OD-50 for periods before the service's start).<br>• Stagger, registration date, Flat Rate Scheme, `mtd_vat`, the VAT service and `mtd_income_tax` change only after a person applies a preview.<br>• HMRC never adds a service by itself. | As stated |
| OD-41 | At import, open imported rows due more than N days before the import day come in as history (with OD-21 (b)) | N = 90 |
| OD-42 | Shadow mode and the breaker:<br>• Shadow mode for at least 14 days and 10 runs for the clients concerned, every difference (insert, close, supersede, remove, rekey, due-date move) explained, plus a 20-client comparison with the agent services account; the sign-off is recorded and enforced in main (§29.4).<br>• Breaker thresholds as §27.1, for every trigger, the run's share of clients among them: a look is held when the per-client test would hold more than 20% of the clients it staged and at least 5 of them (P8.65q; kept by the owner, OD-79, 10 Nov 2026).<br>• **Partners** accept held changes. | As stated |
| OD-43 | Production HMRC on a shared data folder only after C1.2 (the lease), re-checked before every refresh and write | Yes |
| OD-44 | Retention: API log 24 months, sync runs 400 days, raw responses the latest accepted, the latest held and the two before | As stated |
| OD-45 | Income Tax rows:<br>• One `mtd_update` per quarter combining the client's businesses.<br>• A supporting agent keeps the SA row marked "filed by the client's main agent".<br>• `mtd_income_tax` on but HMRC says not signed up: keep the projection with a plan problem. | As stated |
| OD-46 | The year in progress (DC-8), roll-forward, stopping deadlines, deadlines added by hand, and changed accounting periods | **Decided (owner, 31 Oct 2026): (b), extended.** The decision has five parts.<br>1. Next year's accounts, Corporation Tax and Self Assessment deadlines, and those of every other kind whose period has started, are stored now as real deadlines.<br>2. They are shown, they stay in the deadline queue, they count as upcoming, and they are never overdue before they are due.<br>3. When a deadline is filed, the next one for that kind is on the queue at once, as long as the company remains active.<br>4. A person can stop a company's deadlines from the date it was struck off or dissolved (or, for a sole trader, its final cessation), and separately record the date trading stopped (accounts and confirmation statements continue until dissolution), keeping what is still owed; and can add a deadline or change a due date by hand.<br>5. A person can change the accounting period (shortened, extended, one-off or final), and the deadlines follow.<br>Design: §36, task block C15. *Coming up* (C6.15, C6.15a) is withdrawn. Reminders do not start early, because notices still follow the alert window. Only assignment starts early. |
| OD-47 | The feed cohort: `hmrc.feedsDeadlines` is `off` (shadow), `pilot` (a partner-kept list of clients) or `all`; moving on needs the recorded sign-off; an environment switch, a different ARN, a parser change or a change to the HMRC rules returns it to `off` | **Decided (owner, 31 Oct 2026): yes**, a small pilot group first, with a recorded sign-off before each step |
| OD-48 | When the feed stops for a client or for all: (a) **freeze**: keep every HMRC row, mark open ones *HMRC, stale* and ask a person; (b) return to the rules, which deletes the keys the rules do not make | **Decided (owner, 31 Oct 2026): (a)**, keep its deadlines, never delete them |
| OD-49 | Shared VRNs and VAT groups: a VRN feeds at most one live client, chosen by a person; the others are flagged as group members; a client's feed starts only after a person confirms HMRC's business is this client | **Decided (owner, 31 Oct 2026): yes**, VAT group members flagged, never given duplicate returns |
| OD-50 | Service dates: open obligations before the VAT service's start are inserted with a flag; nothing is inserted for periods ending after the service ended; filed history before the start is (a) inserted, labelled "filed before the practice acted (HMRC's record)" and left out of the practice's figures, or (b) left out | **Decided (owner, 31 Oct 2026): (a)**, labelled as before the practice's time and kept out of its figures |
| OD-51 | The client's approval before filing: a required "client approved on {date} by {method}" with an optional document, stored with the return, because the agent declaration says the client approved it | **Decided (owner, 31 Oct 2026): yes, required** |
| OD-52 | Part A's sweep before HMRC is live: for VAT and MTD rows of clients with a VAT number, offer only *Treat as history* until Stage 6, so HMRC closes them with the real received date (§27.4 also corrects a sweep's guessed filing date) | **Decided (owner, 31 Oct 2026): yes**, *Treat as history* only |
| OD-53 | Who may use OD-46's actions: add a deadline (staff for their own clients, managers and partners for all); change a due date by hand, return it to the worked-out date, stop a client's deadlines and change the accounting period (managers and partners); a period over 18 months (partners only) | As §30.7 |
| OD-54 | Sign-off of the statutory readings the rules will use: CA 2006 s442(3) (a first period over 12 months, including one extended or shortened), s442(4) (a shortened period: 3 months from the notice), s390(3) (the 7-day rule), s391(5) (only the first period as set at incorporation) and s392 (shortening has no minimum; extensions capped at 18 months by s392(5) and once in 5 years by s392(3), both errors with their listed exceptions; no change to a previous period after its filing deadline, s392(4)), s853A (the next confirmation statement runs from the date actually used), FA 1998 Sch 18 para 14(1) (the CT600 date of a split period), CTA 2009 s10(1)(a) (CT periods of at most 12 months) and s10(1)(d) and s12 (a CT period ends when trading stops or winding up begins, never on dissolution) | A qualified person at the practice signs them off before C15.7 and C15.26; each basis cites its section, and any date can be changed by hand |
| OD-55 | Extend OD-29's early set with OD-46's fixes C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 (data lost on a year-end edit, a reopen or a touched row; a period not ended marked filed; wording). DC-20, the missing next deadline after a filing, is not in this set: it comes with C15.8 and C15.9 in Stage 4 | (a) yes, as Phase 3 correction tasks under C14.7, because they stop data loss today |
| OD-56 | Annual VAT stays on the client's year end when the accounting period changes; the preview warns | Yes |

**Owner actions now (no decision needed; Stage 0 of §34):**

- **A1.** Make one sandbox API call **before about 11 Jan 2027**, then at least every 6 months until the weekly regression (C13.6) runs. Do it on the owner's own PC; never put the secret in the repository, a document or a chat.
  1. Developer Hub → the sandbox application → *Client secrets*. HMRC shows a secret only once: if it is no longer to hand, generate a new one, keep it in a password manager and delete the old one (this also does A8).
  2. Check that *Create Test User* 1.0 is subscribed (A2).
  3. In Windows PowerShell (`Read-Host` keeps the secret out of the command history):
     ```powershell
     $secret = Read-Host "Sandbox client secret"
     $t = Invoke-RestMethod -Method Post -Uri "https://test-api.service.hmrc.gov.uk/oauth/token" -Body @{ client_id = "<CLIENT ID>"; client_secret = $secret; grant_type = "client_credentials" }
     Invoke-RestMethod -Uri "https://test-api.service.hmrc.gov.uk/create-test-user/services" -Headers @{ Accept = "application/vnd.hmrc.1.0+json"; Authorization = "Bearer $($t.access_token)" }
     ```
     A list of services means the call counted.
  4. Note the date, without credentials, with the owner actions, and set a reminder for 5 months later.
- **A2.** Prune the sandbox subscriptions: unsubscribe Customs Declarations 2.0 and Customs Declarations Information 2.0 (sandbox-only; they block production credentials) and the customs, transit, excise, ISA, Relief at Source, IRR, SDES and Pillar 2 APIs; subscribe Hello World 1.0 and keep Create Test User 1.0; keep Agent Authorisation at 2.0; register for Check a UK VAT number 2.0 (HMRC: about 2 weeks).
- **A3.** Register up to four fallback redirect URIs: `http://localhost:8096/hmrc-callback` to `:8099`.
- **A4.** Write to SDST and ask about:
  - (a) production access for a read-only agent view of MTD Income Tax, and for 2027-28 products, given the market-window banner;
  - (b) the per-application rate limit for a desktop product sold to many firms, describing the design (paced at 1 call per second per installation, spread by device, due clients only, about 1,100–1,300 calls a day per practice; §26.7), and whether the limit can be raised;
  - (c) `Gov-Client-User-IDs` for background calls;
  - (d) the Multi-Factor omission, if OD-33 (a);
  - (e) whether an agent may use Initiate payment for a client, and how long a payment journey stays valid;
  - (f) `Gov-Vendor-License-IDs` during a trial;
  - (g) whether Check a UK VAT number may be used to check a client's number at onboarding, periodically, and to diagnose a 404 from VAT obligations;
  - (h) whether the VAT obligations `from` and `to` filter on a period's start, end or overlap, and whether `status=O` without dates returns open periods older than 366 days;
  - (i) whether a per-Windows-user device id is acceptable where a machine-wide one cannot be written;
  - (j) whether annual-accounting VAT obligations are returned to agents.
- **A5.** Decide the production application's name: the organisation's, not "Aeterna-CRM", and without "HMRC".
- **A6.** Publish a product-specific privacy policy and terms on bitopi.co.uk.
- **A7.** Name the responsible individual and have the registration evidence ready (KB §B18).
- **A8.** Keep the research bundle outside the repository. When development starts, generate a fresh sandbox secret, switch to it and delete the old one (KB §B3).
- **A9.** Run the §23.4 counts on a copy of the database file (the steps in §23.4) and send the counts. Optional only if C6.18 and C6.18a run before the re-import in Stage 2.

---

**Decided by the owner on 2 Nov 2026** (`06_Plan.md`): OD-29 (a), OD-30 to OD-45 as recommended above, OD-53 as §30.7 and OD-55 (a). OD-64 lifts the feature freeze for this part and the Companies House watch, OD-65 builds the shortest path to HMRC first, and OD-66 reads HMRC at each start (whatever was last fetched over an hour ago) and every four hours while the app is open. OD-54 is still open.

## 33. Candidate task map (not in `06_Plan.md` yet)

The same form as §20, with these rules:

- **Size.** Each task is at most three code files; tests count; documents do not. A lettered task carries the tests where they would make four.
- **Migration pairs are one unit.** A migration task and its lettered dictionary task are built on one branch; `npm test` is run once both are done, because the explorer test fails on a table with no description (`tests/main/import/explorer.test.ts:14-19`); both are ticked together. (Phase 5 had the same gaps: P5.1/P5.1a split a table from its description, P5.13 and P5.15 declared channels that only P5.23 classified, and P5.37b's `issues.applyValue` had no class. P1.16f re-cut it to `CLAUDE.md`'s rule, with OD-60: there a migration task describes its table or column in the same task, and the task that declares a channel classifies it, a client-scoped one by its `proveClientScoping()` fixture under `tests/main/access/` (P1.47a), so the full `npm test` passes after each task. The pairs below, and the channel tasks below that name no fixture for a client-scoped channel, are raised for the next Review pass.)
- **Channels.** A channel is declared, handled and classified in one task: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts` and the access-matrix list of P1.42 (`tests/main/access-matrix.test.ts`), because `tests/contract.test.ts:27-35` fails on a channel without a handler and the access-matrix test fails on one not classified. The handler tests are the lettered task. A channel open while read-only gets its `allowWhenReadOnly` flag, P1.55's pinned list (`tests/main/licence/handlers.test.ts`) and `01_PRD.md` §6.3 in that lettered task. `tests/contract.test.ts` is never edited; it must pass unchanged.
- **Paths.** File paths under `screens/` are in `src/renderer/src/`. HMRC tests follow `tests/<layer>/<domain>/`: `tests/main/integrations/hmrc/` (written `tests/…/` below), `tests/shared/integrations/hmrc/` and `tests/renderer/integrations/hmrc/`.
- **Smoke.** `npm run smoke` visits a new settings section or client-file tab by itself (it reads `SETTINGS_SECTIONS` and `CLIENT_FILE_TABS`, `e2e/smoke.mjs:33-34`), so `e2e/smoke.mjs` is not edited for those.
- **Gates.** **Every C7–C13 code task depends on P2.53, OD-30 and C14.1.** In C6, only OD-29's set may run earlier; every other C6 task names P2.53. In C15, only C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 may run earlier, and only under OD-55 with C14.7.

### C6. Deadline corrections (§23–§24): OD-29's set fixes today's behaviour; the rest is new capability after P2.53

| Id | Task | Files | Depends on |
|---|---|---|---|
| C6.1 | `parseVatStagger()` and its spelling table; the importer uses it | `src/shared/domain/vat-stagger.ts` (new), `tests/shared/compliance/vat-stagger.test.ts` (new), `src/main/import/core/project.ts` | — |
| C6.1a | A VAT periods column in the paste import, read with `parseVatStagger()` (an addition, not a fix) | `src/shared/contracts/clients.ts` (`IMPORT_FIELDS`, labels, headings), `src/main/records/clients/paste-import.ts`, `tests/main/clients/registers.test.ts` | C6.1, P2.53 |
| C6.2 | The stagger from the workbook's period ends; findings `vat_stagger_unreadable` and `vat_stagger_conflict` | `src/main/import/adapters/master-workbook.ts`, `src/main/import/core/project.ts`, `tests/main/import/workbook.test.ts` | C6.1 |
| C6.3 | The VAT service from evidence (respecting `SVC_VAT` N and `HISTORIC_MODULES`); unknown `SVC_*` values become findings | `master-workbook.ts`, `master-workbook.vocab.ts`, `tests/main/import/workbook.test.ts` | C6.2 |
| C6.3b | P11D, partnership and trust returns, and CIS from evidence (new recurring deadlines) | `master-workbook.ts`, `master-workbook.vocab.ts`, `tests/main/import/workbook.test.ts` | C6.3; P2.53 unless OD-29 accepts it |
| C6.4 | Plan problem: VAT evidence with no VAT service (`vatNumber` and `hasVatHistory` in `DeadlineFacts`) | `src/shared/domain/deadlines.ts`, `src/main/records/compliance/facts.ts`, `tests/shared/compliance/deadlines.test.ts` | — |
| C6.4a | The same onboarding gap | `src/main/records/compliance/onboarding.ts`, `tests/main/compliance/onboarding.test.ts` | C6.4 |
| C6.5 | Keep calendar CT-payment and re-declaration rows unless the rules make the same key | `master-workbook.ts`, `project.ts`, `tests/main/import/workbook.test.ts` | C6.3 |
| C6.6 | One row per obligation: register-keyed occurrences adopt a `''`-source row | `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts` | — |
| C6.7 | `csMadeUpTo` in the rules: confirmation statements from the last made-up-to date, and the accounts cross-check; bump `DEADLINE_RULES_VERSION` | `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts` | — |
| C6.7a | `registerDeadlineFactSource()`: the registry, and `loadFacts` reading every source in one batch | `src/main/records/compliance/facts.ts`, `src/main/records/compliance/index.ts`, `tests/main/compliance/facts.test.ts` (new) | C6.7 |
| C6.7b | The Companies House fact source (made-up-to date, accounts next due, accounting reference date), registered by integrations | `src/main/integrations/companies-house/facts.ts` (new), `src/main/ipc/integrations.ts`, `tests/main/integrations/ch-facts.test.ts` (new) | C6.7a |
| C6.8 | A year end without a year (day and month alone) | `src/main/import/core/normalise.ts`, `master-workbook.ts`, `tests/main/import/normalise.test.ts` | — |
| C6.8a | The Companies House accounting reference date as the year end's fallback, through the C6.7b source | `src/shared/domain/deadlines.ts`, `src/main/integrations/companies-house/facts.ts`, `tests/shared/compliance/deadlines.test.ts` | C6.7b, C6.8 |
| C6.9 | Period ends worked back from a due date snap to the stagger or the year end | `master-workbook.ts`, `tests/main/import/workbook.test.ts` | C6.2 |
| C6.10 | The firm's name reaches the adapter (`AdapterContext.firmName`) | `src/main/import/core/canonical.ts`, `src/main/import/pipeline.ts`, `master-workbook.vocab.ts` | — |
| C6.10a | "Own agent" from the practice's name; a recent SA return counts as SA evidence | `master-workbook.ts`, `tests/main/import/workbook.test.ts` | C6.10 |
| C6.11 | A PAYE scheme with employees counts as running | `master-workbook.ts`, `tests/main/import/workbook.test.ts` | — |
| C6.12 | Fill the gap as history (historic rows for the missing periods) | `src/main/records/compliance/deadlines.ts`, `src/main/import/pipeline.ts`, `tests/main/compliance/deadlines.test.ts` | P5.2a |
| C6.12a | Part A's sweep also selects historic generated rows | P5.15's sweep module, its test | C6.12, P5.15 |
| C6.13 | Old open imported rows come in as history (cut-off N days) | `src/main/import/core/project.ts`, `master-workbook.ts`, `tests/main/import/workbook.test.ts` | P5.5, OD-41 |
| C6.14 | Overdue rows no longer added into every other window; default "Next 90 days" | `src/main/records/compliance/deadlines.ts` (`inWindow`, the default), `src/shared/contracts/compliance.ts`, `screens/compliance/deadlinesState.ts` | — |
| C6.14a | Its main-process tests | `tests/main/compliance/deadlines.test.ts` | C6.14 |
| C6.14b | The Overdue section above the list; `NEXT_WINDOW` and the subtitle | `screens/compliance/DeadlinesScreen.tsx`, `tests/renderer/compliance/screens.test.tsx` | C6.14 |
| C6.16 | Home priorities keep slots for the next 7 days | `src/main/records/insights/home.ts`, its test | P5.10 |
| C6.17 | `companyStatus` reruns the rules; the commit's touched set includes child rows | `src/main/records/compliance/listeners.ts`, `src/main/import/core/engine.ts`, `tests/main/import/engine.test.ts` | — |
| C6.18 | `deadlineHealth()`: the read-only counts of §23.4 and the twenty more | `src/main/records/compliance/health.ts` (new), `tests/main/compliance/health.test.ts` (new) | — |
| C6.18a | The channel `deadlines.health` (managers): contract, handler and, once P1.42 has landed, its access classification | `contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts` | C6.18 |
| C6.18b | The Health check panel (Deadlines, managers) | `screens/compliance/health/useDeadlineHealth.ts` (new), `DeadlineHealthView.tsx` (new), `screens/compliance/DeadlinesScreen.tsx` | C6.18a, P2.53 |
| C6.18c | Its tests | `tests/renderer/compliance/health.test.tsx` (new) | C6.18b |
| C6.18d | The background check's last run time (`compliance.deadlineCheck.lastRunAt`), shown and checked by the health check | `src/main/ipc/compliance.ts`, `health.ts`, `tests/main/compliance/health.test.ts` | C6.18 |
| C6.19 | A stale-workbook fixture and the workbook test at a later today | `tests/fixtures/workbook.ts`, `tests/main/import/workbook.test.ts` | C6.1–C6.5 |
| C6.20 | `deadlineCoverage()` (latest and next per client and kind, with the reason), in the health check's result | `health.ts`, `contracts/compliance.ts`, `tests/main/compliance/health.test.ts` | C6.18a, C15.8 |

C6.15 and C6.15a (the *Coming up* projection) are withdrawn by OD-46: the year in progress is stored instead (C15).

After OD-29's set (Stage 2): run the health check, **re-import the workbook** (§24, *Healing*, with the deleted-rows check), press *Recheck all clients*, run the health check again, and record all of it as one pass.

### C7. HMRC foundation, in the sandbox (§26)

| Id | Task | Files | Depends on |
|---|---|---|---|
| C7.1 | Environments, pinned versions, scopes (with `hello`), flags; the settings group (sealed values in `*_enc` keys) | `src/main/integrations/hmrc/config.ts`, `settings.ts`, `tests/…/settings.test.ts` | OD-32 |
| C7.1a | OD-32 (a): the licence carries the sealed production client secret, rotated by licence update. Needs its own short design pass first (licence format version, the generator, rotation) | `tools/licence-generator/issue.ts`, `src/main/licence/format.ts`, `tests/main/licence/format.test.ts` (as the design pass settles) | C7.1, OD-32 (a) |
| C7.2 | `HmrcPlatform` (the OD-16 transport, browser allow-list, displays, OS facts, the device id of §26.4) | `hmrc/platform.ts`, `tests/…/platform.test.ts` | P2.8 |
| C7.3 | PKCE and the loopback listener (8095, fallbacks, 10 minutes, `access_denied`) | `hmrc/oauth/pkce.ts`, `hmrc/oauth/loopback.ts`, `tests/…/oauth.test.ts` | — |
| C7.4 | Authorise URL, code exchange; client credentials | `hmrc/oauth/authorize.ts`, `hmrc/oauth/client-credentials.ts`, `tests/…/oauth.test.ts` | C7.3 |
| C7.5 | Migration 1210 `hmrc_connections` | `migrations/1200_integrations/1210_hmrc_connections.ts` (new), its `index.ts`, `schema.generated.ts` | P1.28 |
| C7.5a | Its dictionary entry and `05_Schema` text (one unit with C7.5) | `src/shared/contracts/import-dictionary.ts` | C7.5 |
| C7.6 | Connections and refresh (the lock, single-use rotation, `invalid_grant`) | `hmrc/connections.ts`, `hmrc/oauth/refresh.ts`, `tests/…/refresh.test.ts` | C7.5a |
| C7.7 | The waiting limiter; `HmrcError` and the code mapper | `hmrc/http/limiter.ts`, `hmrc/http/errors.ts`, `src/shared/domain/hmrc/errors.ts` (new) | — |
| C7.7a | Their tests | `tests/…/limiter.test.ts`, `tests/shared/integrations/hmrc/errors.test.ts` | C7.7 |
| C7.8 | Fraud headers: encoding and collectors | `hmrc/fph/encode.ts`, `hmrc/fph/collect.ts`, `tests/…/fph.test.ts` | C7.2 |
| C7.9 | The licence key's hash: `activeKeyHash()` in the licence service, `currentLicenceHash()` in the gate | `src/main/licence/service.ts`, `src/main/licence/gate.ts`, `tests/main/licence/service.test.ts` | — |
| C7.9a | Header sets by connection method, in the formats of §26.4 | `hmrc/fph/headers.ts`, `tests/…/fph.test.ts` | C7.8, C7.9, OD-39 |
| C7.10 | Migration 1211 `hmrc_api_log` | migration, `index.ts`, `schema.generated.ts` | C7.5a |
| C7.10a | Its dictionary entry and `05_Schema` text | `import-dictionary.ts` | C7.10 |
| C7.11 | `HmrcClient` (the pipeline and retry policy of §26.3) and the API log writer | `hmrc/http/client.ts`, `hmrc/api-log.ts`, `tests/…/client.test.ts` | C7.6, C7.7a, C7.9a, C7.10a, P2.8 |
| C7.11a | `hmrc.deprecation` from the `Deprecation`/`Sunset` capture, once per API version | `hmrc/notices.ts` (new), `hmrc/http/client.ts`, `tests/…/notices.test.ts` (new) | C7.11 |
| C7.12 | Hello World and Test Fraud Prevention Headers clients | `hmrc/apis/hello.ts`, `hmrc/apis/test-fph.ts`, `tests/…/apis.test.ts` | C7.11 |
| C7.13 | Scaffold: an empty `hmrcChannels` table spread into the integrations contract | `src/shared/contracts/hmrc.ts` (new), `src/shared/contracts/integrations.ts` | — |
| C7.13a | Scaffold: an empty `registerHmrcHandlers()` called from `registerIntegrationsHandlers()` | `src/main/ipc/hmrc.ts` (new), `src/main/ipc/integrations.ts` | C7.13 |
| C7.14 | Channels `hmrcConnection.settings`, `saveSettings`, `status`, `connect`, `disconnect`, `testConnection`, `testHeaders`, `diagnostics`, with handlers (partner and re-auth on connect) and their access classification | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` | C7.12, C7.13a |
| C7.14a | Their handler tests; `hmrcConnection.disconnect` open while read-only (P1.55's list, `01_PRD.md` §6.3) | `tests/…/handlers.test.ts` (new), `contracts/hmrc.ts` (the flag), `tests/main/licence/handlers.test.ts` | C7.14 |
| C7.15 | Events `hmrcConnection.changed`, `hmrcSync.progressed`, `hmrcData.changed` (integrator) | `src/shared/ipc/events.ts`, its test | C7.13 |
| C7.16 | Settings → HMRC: hook, presenter, container | `screens/hmrc/settings/useHmrcSettings.ts`, `HmrcSettingsView.tsx`, `screens/settings/HmrcSection.tsx` (all new) | C7.14 |
| C7.16a | The section in the list (integrator) and its test; `npm run smoke` visits it by itself | `screens/settings/sections.ts`, `tests/renderer/integrations/hmrc/settings.test.tsx` (new) | C7.16 |
| C7.16b | Channels `hmrcApiLog.list`, `hmrcApiLog.export`, with handlers and classification | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` | C7.14a |
| C7.16c | Their handler tests; `hmrcApiLog.export` open while read-only | `tests/…/handlers.test.ts`, `contracts/hmrc.ts` (the flag), `tests/main/licence/handlers.test.ts` | C7.16b |
| C7.17 | Diagnostics and API log: hook and presenters | `screens/hmrc/settings/useHmrcDiagnostics.ts`, `DiagnosticsView.tsx`, `ApiLogView.tsx` (new) | C7.16a, C7.16c |
| C7.17a | Their tests | `tests/renderer/integrations/hmrc/diagnostics.test.tsx` (new) | C7.17 |
| C7.18 | Sandbox tool clients: Create Test User, Agent Authorisation Test Support | `hmrc/apis/test-user.ts`, `hmrc/apis/agent-test-support.ts`, `tests/…/sandbox-apis.test.ts` | C7.11 |
| C7.18a | Channels `hmrcSandbox.*` (development builds only, the `dev.firstUser` pattern), with handlers and classification | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` | C7.18, C7.14a |
| C7.18b | Their handler tests | `tests/…/handlers.test.ts` | C7.18a |
| C7.18c | The sandbox tools and the scenario picker: hook, view, test | `screens/hmrc/sandbox/useSandboxTools.ts`, `SandboxToolsView.tsx` (new), `tests/renderer/integrations/hmrc/sandbox.test.tsx` (new) | C7.18b |
| C7.19 | Boundary tests: the HMRC module never imports the vault; no channel result carries a token, the secret or a period key; the renderer has no HMRC host | `tests/…/boundary.test.ts` (new) | C7.14 |
| C7.20 | HMRC's four hosts in the egress register and `04_TRD.md` §10.1 | `src/main/app/egress.ts` (created by P2.7; integrator) | P2.7 |

### C8. Agent authorisation (§25.1, §30.4)

| Id | Task | Files | Depends on |
|---|---|---|---|
| C8.1 | Migration 1212 `hmrc_relationships` (with `connection_id` and `feeds_deadlines`) | migration, `index.ts`, `schema.generated.ts` | C7.10a |
| C8.1a | Its dictionary entry | `import-dictionary.ts` | C8.1 |
| C8.2 | Migration 1213 `hmrc_invitations` | migration, `index.ts`, `schema.generated.ts` | C8.1a |
| C8.2a | Its dictionary entry | `import-dictionary.ts` | C8.2 |
| C8.3 | Clients migration 0414 `vat_registered_on` | `src/main/db/migrations/0400_clients/0414_vat_registered_on.ts` (new), its `index.ts`, `schema.generated.ts` | OD-35, P1.40 |
| C8.3a | Its dictionary entry | `import-dictionary.ts` | C8.3 |
| C8.3b | The onboarding gap "VAT registration date" when the VAT service is on (`CLIENT_FACT_COLUMNS` reads the column) | `src/main/records/compliance/facts.ts`, `onboarding.ts`, `tests/main/compliance/onboarding.test.ts` | C8.3a |
| C8.3c | The client record carries it: contract, civil-date validation, row mapping | `src/shared/contracts/clients.ts`, `src/main/records/clients/clients.ts`, `src/main/records/clients/rows.ts` | C8.3a |
| C8.3d | The client form field, and the tests | `screens/clients/ClientEditDialog.tsx`, its renderer test, `tests/main/clients/clients.test.ts` | C8.3c |
| C8.4 | Agent Authorisation 2.0 client (fixtures) | `hmrc/apis/agent-authorisation.ts`, `tests/…/agent-authorisation.test.ts` | C7.11 |
| C8.5 | Requests, list, get, cancel, check (agent-type probe), de-authorise, per connection; the CRM's own history | `hmrc/relationships.ts`, `tests/…/relationships.test.ts` | C8.2a, C8.4 |
| C8.6 | `applyHmrcRelationship()` in references (status mapping) | `src/main/references/authorisations.ts`, `src/main/references/index.ts`, its test | C8.5 |
| C8.6a | `hmrc.authorisationChanged` from `applyHmrcRelationship()` and the request poll | `hmrc/notices.ts`, `hmrc/relationships.ts`, `tests/…/notices.test.ts` | C8.6, C7.11a |
| C8.7 | Channels `hmrcAgent.*`, with handlers and classification | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` | C8.6 |
| C8.7a | Their handler tests | `tests/…/handlers.test.ts` | C8.7 |
| C8.8 | Client file → HMRC tab: container, tab registration (clients domain), authorisation presenter | `screens/hmrc/ClientHmrcTab.tsx` (new), `screens/clients/clientFileTabs.ts`, `screens/hmrc/client/AuthorisationView.tsx` (new) | C8.7a |
| C8.9 | Request authorisation dialog and hook | `screens/hmrc/client/RequestAuthorisationDialog.tsx`, `useRequestAuthorisation.ts`, `useClientHmrc.ts` (new) | C8.8 |
| C8.9a | Their tests; `npm run smoke` visits the tab by itself | `tests/renderer/integrations/hmrc/client.test.tsx` (new) | C8.9 |

### C9. VAT (MTD) (§25.1, §30.2–§30.3)

| Id | Task | Files | Depends on |
|---|---|---|---|
| C9.1–C9.6 | Migrations 1214 `vat_obligations`, 1215 `vat_liabilities`, 1216 `vat_payments`, 1217 `vat_penalties`, 1218 `vat_customer_info`, 1219 `vat_returns` (with `state` and the client's approval), each with its lettered dictionary task (C9.1a–C9.6a) | per pair | in order, from C8.2a |
| C9.7 | Pure: the 9-digit VRN; box arithmetic in pence | `src/shared/domain/hmrc/identifiers.ts`, `vat-return.ts` (new), `tests/shared/integrations/hmrc/vat.test.ts` (new) | — |
| C9.8 | VAT (MTD) client: 8 endpoints, both error-name sets, the date-range limits of §25.1 | `hmrc/apis/vat.ts`, `tests/…/vat.test.ts` | C7.11 |
| C9.9 | Check a UK VAT number and Initiate payment clients | `hmrc/apis/vat-check.ts`, `hmrc/apis/payments.ts`, `tests/…/apis.test.ts` | C7.11 |
| C9.10 | `recordApiSubmission()` in compliance (marks the deadline filed, logs the form bundle number in the submission log) | `src/main/records/compliance/hmrc.ts`, `compliance/index.ts`, `tests/main/compliance/hmrc.test.ts` | — |
| C9.11 | The submit flow: the `sending` row before the POST, checks, the client's approval (OD-51), declaration version, re-auth, POST, receipt (also as a client document), the unknown outcome and the resubmission block | `hmrc/vat-return.ts`, `tests/…/vat-return.test.ts` | C9.6a, C9.8, C9.10 |
| C9.12 | Channels `hmrcVat.*`, `hmrcPay.*`, with handlers and classification | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` | C9.11, C9.17, C9.18 |
| C9.12a | Their handler tests | `tests/…/handlers.test.ts` | C9.12 |
| C9.13 | VAT section: obligations, liabilities and payments presenters and the hook | `screens/hmrc/vat/useClientVat.ts`, `ObligationsView.tsx`, `LiabilitiesPaymentsView.tsx` (new) | C9.12a |
| C9.14 | Penalties and HMRC's prompts (pure hints) | `src/shared/domain/hmrc/hints.ts` (new), `screens/hmrc/vat/PenaltiesView.tsx` (new), `tests/shared/integrations/hmrc/hints.test.ts` (new) | C9.13 |
| C9.14a | `hmrc.vatPrompt`, deduped per obligation | `hmrc/notices.ts`, `tests/…/notices.test.ts` | C9.14, C8.6a |
| C9.15 | The VAT return dialog: hook, form, approval and declaration | `screens/hmrc/vat/useVatReturn.ts`, `VatReturnDialog.tsx`, `VatReturnView.tsx` (new) | C9.12a |
| C9.15a | The receipt view, tests and smoke | `screens/hmrc/vat/ReceiptView.tsx` (new), `tests/renderer/integrations/hmrc/vat.test.tsx` (new), `e2e/smoke.mjs` | C9.15 |
| C9.16 | Migration 1220 `hmrc_payment_journeys` (+ C9.16a) | migration, `index.ts`, `schema.generated.ts` | C9.6a |
| C9.17 | Pay now: start, open HMRC's page, poll the status | `hmrc/payments-flow.ts`, `tests/…/payments-flow.test.ts` | C9.16a, C9.9 |
| C9.18 | Check the VAT number at onboarding (a person's action); periodic checks only if SDST allows (A4 g); a data issue on a mismatch | `hmrc/vat-check-run.ts`, `tests/…/vat-check-run.test.ts` | C9.9 |

### C10. Synchronisation, reconciliation and verification (§27–§29): the part that answers "latest and next"

| Id | Task | Files | Depends on |
|---|---|---|---|
| C10.1–C10.3 | Migrations 1221 `hmrc_sync_runs`, 1222 `hmrc_sync_client_results`, 1223 `hmrc_snapshots`, each with its lettered dictionary task | per pair | C9.16a (id order) |
| C10.4 | Pure: `DeadlineFacts.hmrc` (feed states, `stopped` included); HMRC-confirmed occurrences and projection beyond the horizon; `9999` ends it; the rules version bump | `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts` | C6.7a |
| C10.5 | Pure: HMRC in `planDeadlineChanges()` (created by C15.2): slots, manual rows on the exact key, the window fetched in full, frozen rows, `0000`, breaker counts, `reversioned` | `src/shared/domain/deadline-plan.ts`, `tests/shared/compliance/deadline-plan.test.ts` | C10.4, C15.3 |
| C10.6 | `applyFacts` (executing the plan since C15.2) gains the breaker test for every trigger; `loadFacts` reads the HMRC source | `src/main/records/compliance/deadlines.ts`, `facts.ts`, `index.ts` | C10.5, C6.7a, P5.2a |
| C10.6a | Its tests (every row of §27.4) | `tests/main/compliance/deadlines.test.ts`, `tests/main/compliance/hmrc-facts.test.ts` (new) | C10.6 |
| C10.6b | `vatNumber` and `nino` in `DEADLINE_FIELDS` | `src/main/records/compliance/listeners.ts`, its test | C10.6 |
| C10.7 | The store: pending and accepted snapshots, parsers, normalised rows, `gone_since` | `hmrc/sync/store.ts`, `tests/…/store.test.ts` | C10.3a, C9.6a |
| C10.8 | The sync service: due list, order, pacing, the two phases and the breaker, stop rules, heartbeat, resume, the lease re-check and `powerMonitor`, the health gate | `hmrc/sync/service.ts`, `hmrc/sync/ledger.ts`, `tests/…/sync.test.ts` | C10.7, C10.2a, C1.2 |
| C10.9 | The fact source and the HMRC actor: the feed setting, the identity confirmation, shared VRNs, frozen feeds | `hmrc/index.ts`, `hmrc/sync/facts.ts`, `tests/…/facts.test.ts` | C10.6a, C10.7 |
| C10.10 | The job (one schedule), after-filing re-checks, the start-up catch-up, staleness alarms | `ipc/hmrc.ts`, `hmrc/sync/schedule.ts`, `tests/…/schedule.test.ts` | C10.8, C10.10a |
| C10.10a | `registerDeadlineFiledListener()` in compliance, called from `afterDeadlineClosed()` (C15.9) whenever a row is closed (including `recordApiSubmission()`) | `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/index.ts`, `tests/main/compliance/deadlines.test.ts` | C9.10, C15.9 |
| C10.11 | Notifications `syncFinished`, `changesHeld`, `stale`, `reconnect`, `stillOpen`, and the finish toast | `hmrc/notices.ts`, `screens/hmrc/settings/useHmrcSettings.ts`, `tests/…/notices.test.ts` | C10.10, C8.6a |
| C10.12 | Previewed record updates from HMRC (stagger, registration date, Flat Rate Scheme, `mtd_vat`, the VAT service, `mtd_income_tax`) and the identity confirmation | `hmrc/preview.ts`, `tests/…/preview.test.ts` | C10.9, OD-40 |
| C10.12a | Channels for the previews, the identity confirmation and the shared-VRN choice, with handlers and classification | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` | C10.12 |
| C10.12b | Their handler tests | `tests/…/handlers.test.ts` | C10.12a |
| C10.12c | The client-file suggestions and identity presenters | `screens/hmrc/client/SuggestionsView.tsx` (new), `screens/hmrc/client/IdentityView.tsx` (new), `tests/renderer/integrations/hmrc/suggestions.test.tsx` (new) | C10.12b |
| C10.13 | Shadow mode: the plan with and without HMRC, the diff, *explained*, the sign-off and its checks, held changes (accept or reject) | `hmrc/sync/shadow.ts`, `tests/…/shadow.test.ts` | C10.8, OD-42 |
| C10.13a | The feed setting `off` / `pilot` / `all`, the pilot list, the resets (environment, ARN, parser, HMRC rules) | `hmrc/settings.ts`, `hmrc/sync/facts.ts`, `tests/…/feed-setting.test.ts` | C10.9, C10.13, OD-47 |
| C10.13b | Channels `hmrcSync.status`, `syncNow`, `refreshClient`, `shadowDiff`, `markExplained`, `signOff`, `setFeed`, `setPilot`, `held`, `acceptHeld`, `rejectHeld`, `report`, `coverage`, with handlers (partner and re-auth as §30.7) and classification | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` | C10.13a, C10.14 |
| C10.13c | Their handler tests | `tests/…/handlers.test.ts` | C10.13b |
| C10.13d | Shadow, pilot and held changes: hook and presenter | `screens/hmrc/settings/useHmrcShadow.ts`, `ShadowView.tsx` (new), `tests/renderer/integrations/hmrc/shadow.test.tsx` (new) | C10.13c |
| C10.14 | The reconciliation report and coverage (service) | `hmrc/sync/report.ts`, `tests/…/report.test.ts` | C10.8, C6.20 |
| C10.14a | Report and coverage tile: hook and presenter | `screens/hmrc/settings/useHmrcReport.ts`, `ReportView.tsx` (new), `tests/renderer/integrations/hmrc/report.test.tsx` (new) | C10.13c |
| C10.15 | Recorded sandbox fixtures and the scenario matrix, with the synthetic cases (§29.9) | `tests/fixtures/hmrc/*.json` (new), `tests/…/matrix.test.ts` (new) | C10.9 |
| C10.15a | Fault injection: every row of §28 | `tests/…/faults.test.ts` (new) | C10.15 |
| C10.15b | Idempotency, the invariant query and the leak scan | `tests/…/verify.test.ts` (new) | C10.15 |
| C10.16 | Risk reasons from HMRC | `hmrc/risk.ts`, `ipc/hmrc.ts`, its test | C9.13 |

### C11. MTD Income Tax, read-only (R2; production after SDST, A4)

| Id | Task | Files | Depends on |
|---|---|---|---|
| C11.1–C11.6 | Migrations 1224 `itsa_status`, 1225 `itsa_businesses`, 1226 `itsa_obligations`, 1227 `itsa_calculations`, 1228 `sa_account_snapshots`, 1229 `sa_penalties`, each with its lettered dictionary task | per pair | C10.3a |
| C11.7 | Individual Details and Business Details clients | `hmrc/apis/itsa/individual-details.ts`, `business-details.ts`, their test | C7.11 |
| C11.8 | Obligations and Calculations clients | `hmrc/apis/itsa/obligations.ts`, `calculations.ts`, their test | C7.11 |
| C11.9 | SA Accounts and BISS clients | `hmrc/apis/itsa/sa-accounts.ts`, `biss.ts`, their test | C7.11 |
| C11.10 | Pure rules: `mtd_update` per quarter slot and the MTD tax return from HMRC (never `mtdUpdateDue()` on a calendar quarter) | `src/shared/domain/deadlines.ts`, `deadline-plan.ts`, `tests/shared/compliance/deadlines.test.ts` | C10.5, OD-45 |
| C11.11 | Sync for Income Tax; agent-type gating | `hmrc/sync/store.ts`, `hmrc/sync/service.ts`, `tests/…/itsa-sync.test.ts` | C11.6a, C11.10 |
| C11.12 | Channels `hmrcItsa.*`, with handlers and classification | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` | C11.11 |
| C11.12a | Their handler tests | `tests/…/handlers.test.ts` | C11.12 |
| C11.13 | The Income Tax section (status, businesses, obligations, estimate with the disclaimer, account) | `screens/hmrc/itsa/useIncomeTax.ts`, `IncomeTaxView.tsx` (new), `tests/renderer/integrations/hmrc/itsa.test.tsx` (new) | C11.12a |

### C12. Later (each needs its own design pass before tasks)

- Income Tax filing to HMRC's minimum functionality standards: quarterly updates, annual submissions, BSAS, losses, tax liability adjustments, other income, the tax return and amendments, HMRC corrections (Individual Calculations 9.0). Only if SDST confirms a market window and the practice files through the CRM.
- Self Assessment Assist; VAT Assist from April 2027.
- View Self Assessment Account when it reaches production, with each client's Self Assessment authorisation linked to the agent services account. It is the only UTR-keyed balance for non-MTD clients.
- Legacy SA pre-population.

### C13. Production readiness

| Id | Task | Who |
|---|---|---|
| C13.1 | The production application, named after the organisation and subscribed only to the APIs in use (A2, A5) | Owner |
| C13.2 | Privacy policy, terms, responsible individual, registration evidence (A6, A7); `docs/legal/` drafts updated for HMRC data | Owner, docs |
| C13.3 | The terms-of-use evidence pack in `docs/HMRC.md` (created by C14.5): error handling to the specification, encryption, roles, export and delete, the accessibility statement, the honest sign-in answer (§31, item 4) | Docs |
| C13.4 | The incident process (HMRC ticket within 72 hours, ICO within 72 hours) in `RELEASING.md` and `ADMIN-GUIDE.md` | Docs |
| C13.5 | Optional TOTP sign-in, if OD-33 (b): auth migration (0100 range) with C13.5a dictionary, service and channels C13.5b, setup and sign-in screens C13.5c, tests C13.5d | Code |
| C13.6 | The weekly sandbox regression and fraud-header validation as a scheduled CI job (also keeps the sandbox application and test users alive) | `ci(hmrc)`, after OD-18 |
| C13.7 | VAT approval: in the sandbox, test obligations, submit and every optional endpoint used (view return, liabilities, payments, penalties, financial details, information) with fraud headers; email SDST within 2 weeks of finishing; complete the 2 questionnaires; HMRC checks the headers and the testing and answers within 10 working days; accept the terms of use; optionally, a live submission with its VRN for the Software Choices listing | Owner |
| C13.8 | The monthly fraud-prevention status: who watches the production application's Developer Hub page, and what is done on *Missing* / *Invalid* | Docs |
| C13.9 | Income Tax approval, after SDST's answer | Owner |
| C13.10 | The production pilot of §29.11 (the cohort control is C10.13a), recorded in `PASSES.md` | Owner |

### C14. Documents

| Id | Task |
|---|---|
| C14.1 | `01_PRD.md`: §7 and §4.6 per OD-30 and OD-38; the §7 "second factor" row if OD-33 (b); §8 wording; §6.3 (Disconnect and the API log export open while read-only); §4.6's horizon and new stories per OD-46 (adding a deadline, stopping deadlines, changing the accounting period, §36); §4.5 `ceased_on`; §3.2 rows for OD-53; US-HMRC stories under §4.14; §3.2 rows (§30.7); gaps GAP-19 (no current-period deadlines from the workbook: DC-1 to DC-8), GAP-20 (no HMRC data), GAP-21 (no second factor for HMRC, linking GAP-06); KL rows for the rate limit and the market window |
| C14.2 | `02_AppFlow.md`: Settings → HMRC, the client file's HMRC tab, the two dialogs, the health check; the add, edit, stop and accounting-period dialogs; the *Later* window; §3.4 the job |
| C14.3 | `03_UI_Spec.md`: the HMRC chip and *HMRC, stale*, *Projected* (HMRC only), *Period in progress*, *Later*, *Added by hand*, *Changed by hand*, *Deadlines stopped from*, *Assumed shortened*, due words up to 23 months, the environment badge, the approval and declaration steps |
| C14.4 | `04_TRD.md`: §10 egress, OAuth and the loopback, the token lock, fraud headers, the limiter and retry policy, the API log; `05_Schema.md`: every table of §27.2, 0414, 0415, 0503, 0504, and the rule markers (`manual`, `manual:override:`, `retired:`) |
| C14.5 | `docs/HMRC.md` (new): admin and user guide, the owner actions, and the evidence pack of C13.3; `ADMIN-GUIDE.md` and `USER-GUIDE.md` pointers |
| C14.6 | `06_Plan.md`: adopt Parts B and C as phases with full task entries; owner decisions OD-25 to OD-56; OD-29's set first (Stage 0), the rest before Stage 3's exit; `PASSES.md` entries as tasks land |
| C14.7 | `CLAUDE.md`, then `.cursorrules`: name OD-29's corrections as the allowed exception to the feature freeze (only if OD-29 (a)), with C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 if OD-55 |
| C14.8 | `DOMAINS.md`: integrations also owns `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `src/shared/domain/hmrc/**`, `src/renderer/src/screens/hmrc/**`, `screens/settings/HmrcSection.tsx` and `tests/*/integrations/hmrc/`; compliance also owns `deadline-plan.ts`, `accounting-periods.ts`, `manual.ts`, `stop.ts`, `periods.ts` and `accounting_periods`; clients owns `ceased_on` |

### C15. The year in progress, roll-forward, stopping deadlines, deadlines by hand and accounting periods (§36, OD-46)

C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 fix today's behaviour (DC-17 to DC-19, the statutory readings of OD-54, and two wordings) and may join OD-29's early set only if the owner accepts OD-55 (with C14.7); if OD-55 is refused, they are built first in Stage 4, after P2.53. DC-20 needs C15.8 and C15.9, after P2.53. Every other C15 task depends on P2.53. **One-unit pairs:** besides the migration pairs (C15.18/C15.18a, C15.25/C15.25a), C15.3/C15.3a, C15.6/C15.6a and C15.8/C15.8a change behaviour that existing tests assert, so each pair is built on one branch, `npm test` is run once both are done, and both are ticked together.

| Id | Task | Files | Depends on |
|---|---|---|---|
| C15.1 | Pure: `opensOn` on every `DeadlineOccurrence`; `dueInWords` reads "In N months" up to 23 months. No stored field changes and no rules version bump *(fix)* | `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts` | P2.53, or OD-55 with C14.7 |
| C15.2 | Pure `planDeadlineChanges()` in `deadline-plan.ts`, reproducing today's `applyFacts` decisions exactly; `applyFacts` executes the plan; a parity test against golden output taken before the change *(refactor)* | `src/shared/domain/deadline-plan.ts` (new), `tests/shared/compliance/deadline-plan.test.ts` (new), `src/main/records/compliance/deadlines.ts` | C15.1 |
| C15.3 | Retire touched rows (a note, a hand assignment, an HMRC link, or overdue) instead of deleting them; revive retired rows on the same key as an update; move accounts, CT600, CT payment and confirmation statement rows in place (one to one by largest overlap, never onto a used key); count rule-only changes as `reversioned`, in one practice-wide line *(fix)* | `deadline-plan.ts`, `tests/shared/compliance/deadline-plan.test.ts`, `src/main/records/compliance/deadlines.ts` | C15.2 |
| C15.3a | Main tests, one unit with C15.3: rewrite `tests/main/compliance/deadlines.test.ts:42-55` (the CT rows move to 2026-06-30 and keep their ids; the audit says moved, not removed); a noted, hand-assigned or overdue row survives the removal of its service and returns with the same id; a version-only change writes no "moved" *(fix)* | `tests/main/compliance/deadlines.test.ts` | C15.3 |
| C15.3b | `registerDeadlineLinkSource()` in compliance, so rows another domain links to count as touched; work registers `tasks.deadline_id` *(fix)* | `src/main/records/compliance/index.ts`, `src/main/records/compliance/deadlines.ts`, `src/main/ipc/work.ts` | C15.3 |
| C15.3c | Tests for C15.3b: a task-linked row is retired, never deleted *(fix)* | `tests/main/compliance/deadlines.test.ts`, `tests/main/work/tasks.test.ts` | C15.3b |
| C15.4 | Reopening a row whose key the rules no longer give reopens it as origin `manual` *(fix)* | `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts` | C15.2 |
| C15.5 | Filing guard: pure `filingOpensOn()`; `markFiled` and the submission-log link refuse a filing on or before the period end for accounts, CT600, VAT, SA100, SA800, SA900 and P11D *(fix)* | `src/shared/domain/deadlines.ts`, `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/hmrc.ts` | C15.1 |
| C15.5a | Its tests, including that `hmrc.test.ts:36` still picks the period that has ended *(fix)* | `tests/shared/compliance/deadlines.test.ts`, `tests/main/compliance/deadlines.test.ts`, `tests/main/compliance/hmrc.test.ts` | C15.5 |
| C15.5b | The submission dialog shows periods still running as disabled options ("Period ends {date}"), using the shared `filingOpensOn()` *(fix)* | `screens/compliance/SubmissionDialog.tsx` (or its presenter), `tests/renderer/compliance/submission-dialog.test.tsx` (new) | C15.5a |
| C15.5c | Confirmation statements: `MarkFiledInput.madeUpTo` (default, checks, refusal on a used key); the filed row's period end moves to it in the same transaction; the submission-log save takes it too; C6.7's order becomes "the later of" | `src/shared/contracts/compliance.ts`, `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts` | C15.5, P2.53 |
| C15.6 | Anchored periods of account: the generator in `accounting-periods.ts`; `facts.ts` loads `accountsOnFile`; a bare year-end edit gives a transitional period with `period_change_assumed` (a plan note only; no fix action yet); bump `DEADLINE_RULES_VERSION` *(fix)* | `src/shared/domain/accounting-periods.ts` (new), `src/shared/domain/deadlines.ts`, `src/main/records/compliance/facts.ts` | C15.3, C6.9 |
| C15.6a | Its tests, one unit with C15.6: a metamorphic check (with no change of year end or period, the output matches 2026.10 field by field except the rule's version suffix, and the planner gives only `reversioned` changes); the transitional-period case of `deadlines.test.ts:42-55` (ended-period CT rows kept with the same ids, transitional rows added) *(fix)* | `tests/shared/compliance/accounting-periods.test.ts` (new), `tests/shared/compliance/deadlines.test.ts`, `tests/main/compliance/deadlines.test.ts` | C15.6 |
| C15.6b | Health check H14 (assumed-shortened periods) | `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts` | C15.6, C6.18 |
| C15.7 | First accounts over 12 months per s442(3); correct the comment at `tests/shared/compliance/deadlines.test.ts:47`; bump the version *(fix)* | `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts` | C15.6, OD-54 |
| C15.8 | R1: rules (a), (b), (c) as §36.2 (VAT, CIS and MTD on (a) only; (c) without the lookback when run after a close, clearing `historic`); the range to the later of today + 42 months and the latest open generated period end; insert reasons; the header comment at `deadlines.ts:6-14` | `deadline-plan.ts`, `tests/shared/compliance/deadline-plan.test.ts`, `src/main/records/compliance/deadlines.ts` | P2.53, C15.3 (P2.19 recommended) |
| C15.8a | Fixtures, one unit with C15.8: ALDER 8 to 11 rows (`tests/main/compliance/deadlines.test.ts:25-34`, `:87-94`, `:130`); the accounts facet count at `:192` (3 to 4); the workbook `ct_payment` count (`workbook.test.ts:174`); the late-filer cases of §36.2 | `tests/main/compliance/deadlines.test.ts`, `tests/main/import/workbook.test.ts` | C15.8 |
| C15.8b | Pin that consumers do not change: no notice at 30 or 90 days; Home and the forecast unchanged; quarterly, monthly and annual VAT rows unchanged | `tests/main/insights/scheduler.test.ts`, `tests/main/insights/home.test.ts`, `tests/main/analytics/forecast.test.ts` | C15.8 |
| C15.9 | R3: `afterDeadlineClosed()` in `markFiled`, `markNotNeeded` and the closing submission-log save; the four result notes of §36.4 (never "on the list" for a row not written); `closeByRegister` counts as closed | `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/hmrc.ts`, `tests/main/compliance/deadlines.test.ts` | C15.8, C15.5a, C15.5c |
| C15.9a | Submission roll-forward tests, including a confirmation statement filed early | `tests/main/compliance/hmrc.test.ts` | C15.9 |
| C15.9b | Health check H16, H17 (successor stored live, or a reason) and H18 | `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts` | C15.9, C6.20 |
| C15.10 | R2 contract: `periodInProgress`; the client-file groups; the `deadlinesState` label | `src/shared/contracts/compliance.ts`, `src/main/records/compliance/deadlines.ts`, `screens/compliance/deadlinesState.ts` | C15.8, C6.14 |
| C15.10b | The due window `later`: `DUE_WINDOWS`, `DUE_WINDOW_DAYS`, labels, `inWindow` and its facet; the `later` entry in `NEXT_WINDOW` | `src/shared/contracts/compliance.ts`, `src/main/records/compliance/deadlines.ts`, the file that holds `NEXT_WINDOW` after P3.113 | C15.10, C6.14b, P3.113 |
| C15.10a | Main tests for C15.10 and C15.10b | `tests/main/compliance/deadlines.test.ts` | C15.10b |
| C15.11 | Deadlines screen: the Later chip, the footer, the badges | `screens/compliance/kit.tsx`, the Deadlines presenter from P3.113, `tests/renderer/compliance/screens.test.tsx` | C15.10a, P3.113 |
| C15.12 | Client file: the two groups, the hidden-open note, the stopped and "add the date" banners | the ClientDeadlinesTab presenter from P3.126, its hook, `tests/renderer/compliance/screens.test.tsx` | C15.10a, C15.21b, P3.126 |
| C15.13 | Home chart caption *(fix)* | `screens/home/HomeScreen.tsx` (or its presenter), its renderer test | — |
| C15.14 | Manual deadline service: add (including adds on a key the rules give), edit and override (recording origin and rule), undo the override (restoring the origin), remove; pure `nearDuplicate()` | `src/main/records/compliance/manual.ts` (new), `src/shared/domain/deadlines.ts`, `tests/main/compliance/manual.test.ts` (new) | P2.53, C15.3, C15.4 |
| C15.15 | Channels `deadlines.add`, `deadlines.edit`, `deadlines.revertToRules`, `deadlines.remove`, declared, handled and classified; the header comment at `ipc/compliance.ts:12-13` | `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts` | C15.14, P1.42 |
| C15.15a | Their handler tests | `tests/main/compliance/manual-handlers.test.ts` (new) | C15.15 |
| C15.16 | The deadline editor: hook, presenter and container wiring | `screens/compliance/manual/useDeadlineEditor.ts` (new), `screens/compliance/manual/DeadlineEditorView.tsx` (new), the ClientDeadlinesTab container from P3.126 | C15.15a, P3.126 |
| C15.16a | The deadline dialog's actions (and *Made up to* for confirmation statements), and the renderer tests | the DeadlineDialog presenter from P3.73, `tests/renderer/compliance/deadline-editor.test.tsx` (new) | C15.16, C15.5c, P3.73 |
| C15.17 | Plan notes `manual_off_rules` and `override_stale`; health check H12 and H13 | `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts` | C15.14, C6.18 |
| C15.18 | Clients migration 0415: `ceased_on` and `trading_ceased_on` | `src/main/db/migrations/0400_clients/0415_client_stop_dates.ts` (new), `0400_clients/index.ts`, `src/main/db/schema.generated.ts` | P2.53, P1.28 |
| C15.18a | The import dictionary entries and `05_Schema` text (one unit with C15.18) | `src/shared/contracts/import-dictionary.ts` | C15.18 |
| C15.19 | `setStopDates()` (validation, audit, announce), exported with `setClientStatus` for compliance; `clients.update` refuses both dates; `Client` shows them read-only | `src/shared/contracts/clients.ts`, `src/main/records/clients/clients.ts`, `src/main/records/clients/index.ts` | C15.18a |
| C15.19a | Its tests: `clients.update` with a stop date is refused for every role; `setStopDates` audits and announces | `tests/main/clients/clients.test.ts` | C15.19 |
| C15.20 | Rules: `stopsOn` (nothing opening after it; the cycle containing it gets the note) and `tradingStoppedOn` (VAT, PAYE, CIS and MTD offered to stop; accounts, confirmation statements and SA never stopped); both in `CLIENT_FACT_COLUMNS` | `src/shared/domain/deadlines.ts`, `src/main/records/compliance/facts.ts`, `tests/shared/compliance/deadlines.test.ts` | C15.19, C15.1 |
| C15.21 | Winding down with or without a date: `deadlineClientsSql()` and `isDeadlineClient()` in `openWhere`, `regenerateAllDeadlines`, `applyFacts` and `clientDeadlines`; nothing new opening after today without `ceased_on`; both dates in `DEADLINE_FIELDS` | `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/listeners.ts`, `tests/main/compliance/deadlines.test.ts` | C15.20 |
| C15.21a | Health check H9 (with H9a and H9b), H10 and H11 | `src/main/records/compliance/health.ts`, `src/shared/contracts/compliance.ts`, `tests/main/compliance/health.test.ts` | C15.21, C6.18a |
| C15.21b | `stoppedOn`, `tradingStoppedOn` and `hiddenOpen` in the client-deadlines result | `src/shared/contracts/compliance.ts`, `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts` | C15.21 |
| C15.21c | The risk report's deadline reasons cover winding-down clients | `src/main/records/analytics/risk.ts`, its test | C15.21 |
| C15.21d | Client communications' deadline merge fields and suggestions cover winding-down clients (the AML and engagement-letter guard stays) | `src/main/records/comms/templates.ts`, `tests/main/comms/templates.test.ts` | C15.21 |
| C15.22 | Stop service: `previewStop` (both dates, the breaker count), `stop` (the status before it recorded) and `undoStop` (dates cleared, status restored or refused); round-trip tests | `src/main/records/compliance/stop.ts` (new), `tests/main/compliance/stop.test.ts` (new) | C15.21 |
| C15.23 | Channels `deadlines.previewStop`, `deadlines.stop`, `deadlines.undoStop` (managers; staff refused) | `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts` | C15.22, P1.42 |
| C15.23a | Their handler tests | `tests/main/compliance/stop-handlers.test.ts` (new) | C15.23 |
| C15.24 | Stop dialog: hook, presenter and wiring | `screens/compliance/stop/useStopDeadlines.ts` (new), `screens/compliance/stop/StopDeadlinesView.tsx` (new), the ClientDeadlinesTab container from P3.126 | C15.23a, P3.126 |
| C15.24a | Its tests | `tests/renderer/compliance/stop.test.tsx` (new) | C15.24 |
| C15.25 | Compliance migration 0504 `accounting_periods` | `src/main/db/migrations/0500_compliance/0504_accounting_periods.ts` (new), `0500_compliance/index.ts`, `src/main/db/schema.generated.ts` | P2.53, P1.28 |
| C15.25a | The import dictionary entry and `05_Schema` text (one unit with C15.25) | `src/shared/contracts/import-dictionary.ts` | C15.25 |
| C15.26 | Rules with recorded periods: the ordered accounts rule (s442(2)–(4), s390(3)); CT periods of at most 12 months (s10(1)(a)), CT600 per para 14(1); `checkAccountingPeriod()` with the s392 errors and the paid-CT-payment guard; bump the version | `src/shared/domain/accounting-periods.ts`, `src/shared/domain/deadlines.ts`, `tests/shared/compliance/accounting-periods.test.ts` | C15.6, C15.7, C15.25a, OD-54 |
| C15.26a | Due-date tests for those periods (the §36.7 examples, a 30-month period, extended and shortened first periods) | `tests/shared/compliance/deadlines.test.ts` | C15.26 |
| C15.27 | `loadFacts` reads `accounting_periods` in one batch | `src/main/records/compliance/facts.ts`, `tests/main/compliance/facts.test.ts` | C15.26 |
| C15.28 | Period service: list, preview (with the breaker count), save (including a change of reference date through the clients domain's update) and remove | `src/main/records/compliance/periods.ts` (new), `tests/main/compliance/periods.test.ts` (new) | C15.27, C15.19 |
| C15.29 | Channels `accountingPeriods.list`, `.preview`, `.save`, `.remove` | `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts` | C15.28, P1.42 |
| C15.29a | Their handler tests | `tests/main/compliance/periods-handlers.test.ts` (new) | C15.29 |
| C15.30 | Periods card and Change dialog: hook and two presenters; the `period_change_assumed` actions | `screens/compliance/periods/useAccountingPeriods.ts` (new), `AccountingPeriodsView.tsx` (new), `ChangePeriodView.tsx` (new) | C15.29a |
| C15.30a | Wiring; the client edit dialog's year-end hint and its *Stop deadlines…* offer on Ceased or Dissolved; renderer tests | the ClientDeadlinesTab container from P3.126, `screens/clients/ClientEditDialogView.tsx` (after P3.72), `tests/renderer/compliance/periods.test.tsx` (new) | C15.30, C15.24, P3.126, P3.72 |
| C15.31 | The stop's final CT period (proposed by default from the trading stop; declined with a reason; `ct_period_ends_on_stop`), kept on undo when a filed row depends on it | `src/main/records/compliance/stop.ts`, `tests/main/compliance/stop.test.ts` | C15.22, C15.28 |
| C15.32 | Pure Companies House cross-check (`ch_period_differs`, `ch_due_differs`) | `src/shared/domain/accounting-periods.ts`, `tests/shared/compliance/accounting-periods.test.ts` | C15.26, C6.7a |
| C15.32a | The C6.7b fact source also supplies next made-up-to, the last period and `date_of_cessation` | `src/main/integrations/companies-house/facts.ts`, `src/main/integrations/companies-house/client.ts`, `tests/main/integrations/ch-facts.test.ts` | C6.7b |
| C15.32b | The cross-check in the period service's list and preview, with the two prefilled actions | `src/main/records/compliance/periods.ts`, `tests/main/compliance/periods.test.ts` | C15.28, C15.32, C15.32a, C15.15 |
| C15.32c | Companies House's cessation date as the stop preview's suggested date (never applied) | `src/main/records/compliance/stop.ts`, `tests/main/compliance/stop.test.ts` | C15.22, C15.32a |
| C15.32d | The card's Companies House notes and buttons; the stop dialog's suggested date | `screens/compliance/periods/AccountingPeriodsView.tsx`, `screens/compliance/stop/StopDeadlinesView.tsx`, `tests/renderer/compliance/periods.test.tsx` | C15.30a, C15.24, C15.32b, C15.32c |
| C15.32e | Health check H15 | `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts` | C15.32b, C6.18 |
| C15.33 | Test that a re-import never merges into a manual row; a guard only if the test fails *(fix)* | `tests/main/import/workbook.test.ts`, `src/main/import/core/project.ts` | C15.14 |

**Counts:** 33 tasks in C6, 35 in C7, 18 in C8, 28 in C9, 32 in C10, 20 in C11, 14 in C13 (C13.5 counted as five: the migration and C13.5a–d), 8 in C14 and 66 in C15: 254 before C12, counting each migration pair as two. Migrations: 20 integrations tables (1210–1229), clients 0414 (if OD-35 (a)) and 0415 (`ceased_on`, `trading_ceased_on`), compliance 0504 (`accounting_periods`), one auth migration (if OD-33 (b)), and Part A's 0503.

---

## 34. The final correction build plan

This is one order for everything in this document: Part A (Phase 5), Part B (C1–C5) and Part C (C6–C15). The gates are the existing ones: `CLAUDE.md`, P2.53, and the review after every five ticks.

| Stage | What | Entry | Exit (recorded in `PASSES.md`) |
|---|---|---|---|
| **0. Now: owner actions, no code** | A1 (a sandbox call **before about 11 Jan 2027**, as steps), A2–A8; record OD-19 to OD-56; C14.6 for OD-29's set and the decisions; C14.7 if OD-29 (a) | — | The decisions are recorded; the sandbox application is alive; the SDST letter is sent; OD-29's set is in `06_Plan.md` |
| **1. Diagnose (read-only)** | A9: the §23.4 counts on a copy of the database file; or C6.18 and C6.18a run first in Stage 2, before the re-import | — | Counts recorded (no names): unreadable staggers, VAT without the service, deregistered VAT (H2b), the gap, open history, duplicates |
| **2. Deadline corrections (OD-29's set)** | C6.1–C6.11 (without C6.1a and C6.3b), C6.14–C6.14b, C6.17, C6.18, C6.18a, C6.18d, C6.19, and C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 if OD-55; then the health check, **re-import the workbook** (with the deleted-rows check of §24), *Recheck all clients*, and the health check again | OD-29 (a) and C14.7 (otherwise after P2.53) | H1–H4, H7 and H8 at zero, or each remaining client explained; H5 and H6 recorded as the baseline Stage 4 must clear; every VAT client with a stagger and the service has its next return in the 90-day default view |
| **3. Foundation** | Phases 1 and 2 of `06_Plan.md` to P2.53 (includes P1.28 generated row types, P1.40 (migration 0413), P1.42 and P1.55 (the access and read-only lists), P2.7 the egress register and P2.8 the transport rule); C14.6 for the rest of Parts B and C | — | P2.53 ticked; Parts B and C adopted in `06_Plan.md` |
| **4. Make what the practice sees right** | Part A's history first: P5.2, P5.5, P5.10–P5.15 (the historic flag, the sweep; for VAT rows of clients who will be connected, *Treat as history* only, OD-52). Then C6.12, C6.12a, C6.13, C6.16, C6.18b, C6.18c, C6.1a and C6.3b. Then C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 unless already done in Stage 2, then **C15.8 onward** (OD-46: the year in progress, roll-forward, stopping deadlines, deadlines by hand, accounting periods) and C6.20, with a rollout pass: the health check before and after C15.8 on a copy of the database. Then a **second re-import** after P5.5 and C6.13, so old open imported rows become history, recorded as a pass. Then the rest of Phase 5 and Part B's C1–C3 with C5 (C1.2 the lease is needed before HMRC on a shared folder). Phase 3 and 4 tasks interleave as `06_Plan.md` orders them | P2.53; OD-19 to OD-28, OD-41, OD-46 (decided), OD-52 to OD-54, OD-56 | The health check and coverage give no client without a latest and a next period, or a stated reason; every live client has its period in progress stored and, after each filing, the next one (H16, H17); the overdue count is real work only |
| **5. HMRC VAT in the sandbox** | C7 (foundation), C8 (authorisation), C9 (VAT), C10 (sync, reconciliation, verification), C13.6 (weekly regression), with C14.2–C14.5 and C14.8 alongside the tasks they describe. It runs alongside Phases 3 and 4 once its entry is met, unless the owner decides otherwise when adopting (C14.6) | P2.53; C14.1 done (non-goals lifted); C15.3 done (C10.5 extends its planner); OD-30 to OD-40, OD-42 to OD-45, OD-47 to OD-51 | The §29.9 matrix, fault and idempotency suites pass; fraud headers VALID in the sandbox; the §29.10 acceptance script is passed |
| **6. VAT live** | C13.1–C13.4, C13.7 (approval; HMRC answers within 10 working days; C13.5 first if OD-33 (b)), C13.8; then shadow mode in production (§29.4), the sign-off and the pilot (§29.11, C13.10). The first applying run is normally held: a partner reviews and accepts it | HMRC production credentials; OD-33 settled | Shadow sign-off recorded; pilot 100% match or explained at 5, at 25 and at all; VAT latest and next from HMRC for every fed client |
| **7. Income Tax** | C11 in the sandbox alongside Stage 5; production after SDST's answer (C13.9); the same shadow mode and pilot | SDST confirms (A4 a) | Income Tax quarterly updates and tax return from HMRC for authorised clients |
| **8. Later** | C12, each with its own design pass | HMRC availability; owner decisions | — |

**What the owner gets, stage by stage:**

- After **Stage 2**, every VAT client whose workbook had a readable stagger, VAT period ends, or a VAT number with VAT history has its current and next returns stored and shown: on its client file, and in the Deadlines list's new 90-day default, with overdue rows in their own section above it. Old history still shows as overdue until Stage 4. The Stage 1 counts say how many clients this covers.
- After **Stage 4**, nothing old pretends to be overdue, and every client shows its latest and next period or says why not. Next year's accounts, Corporation Tax and Self Assessment are on the list as soon as their period starts; filing one puts the next on the list at once while the company remains active; and a person can stop a company's deadlines from a date, add a deadline, change a due date, or change the accounting period, with a preview.
- After **Stage 6**, VAT is HMRC-confirmed, with received dates, liabilities, points and filing from the CRM.
- **Stage 7** does the same for MTD Income Tax.
- Corporation Tax, PAYE, CIS and non-MTD Self Assessment stay rule-based, because HMRC offers no REST API for them. Accounts and confirmation statements keep coming from Companies House.

---

## 35. Sources for Part C

**Code** (at `644cfa6`; unchanged at `abca5db`):

- *Compliance and deadline rules:* `src/shared/domain/deadlines.ts`, `src/main/records/compliance/{deadlines,facts,listeners,onboarding,hmrc}.ts`, `src/main/ipc/compliance.ts`, `src/main/db/migrations/0500_compliance/0501_compliance.ts`.
- *Import:* `src/main/import/adapters/{master-workbook,master-workbook.vocab}.ts`, `src/main/import/core/{project,normalise,engine,canonical}.ts`, `src/main/import/pipeline.ts`, `src/renderer/src/screens/import/kit.tsx`.
- *Clients:* `src/main/records/clients/{clients,paste-import,rows,list}.ts`, `src/main/db/migrations/0001_core.ts`.
- *Screens and contracts:* `src/renderer/src/screens/compliance/{deadlinesState.ts,DeadlinesScreen.tsx,OnboardingGapsScreen.tsx}`, `src/renderer/src/screens/clients/ClientsScreen.tsx`, `src/main/records/insights/home.ts`, `src/shared/contracts/{compliance,clients,integrations,backup}.ts`.
- *Companies House:* `src/main/integrations/companies-house/{client,http,service,settings,watch,preview}.ts`, `src/main/integrations/risk-reasons.ts`, `src/main/db/migrations/1200_integrations/1201_companies_house.ts`.
- *Database, backup and licence:* `src/main/db/{connection,migrate}.ts`, `src/main/backup/{file,restore}.ts`, `src/main/app/paths.ts`, `src/main/licence/{store,service,gate}.ts`.
- *Precedents and shared helpers:* `src/main/email/{microsoft,service}.ts`, `src/main/security/field-crypto.ts`, `src/main/references/{vault,authorisations}.ts`, `src/main/auth/reauth.ts`, `src/main/app/external-links.ts`, `src/main/jobs.ts`, `src/main/access/{notify,issues,audit}.ts`, `src/shared/domain/references.ts`, `src/shared/ipc/events.ts`, `src/main/db/migrations/index.ts`.
- *Tests and fixtures:* `tests/contract.test.ts`, `tests/main/import/explorer.test.ts`, `tests/fixtures/workbook.ts`, `tests/main/import/workbook.test.ts`, `tests/shared/compliance/deadlines.test.ts`, `tests/main/compliance/deadlines.test.ts`, `e2e/smoke.mjs`.

**Documents:** `docs/01_PRD.md` §3.2, §4.6, §6.3, §7, §8, §10; `docs/06_Plan.md` (progress, OD-1 to OD-24, P1.35, P1.38, P1.40, P1.42, P1.55, P2.8, P3.126, Phase 5 including P5.15 and P5.23); `docs/DOMAINS.md`; `docs/ARCHITECTURE.md`; this document §1, §6, §9, §15–§20.

**The owner's research bundle** (31 Oct 2026, outside the repository):

- the knowledge book Parts A–I and Appendix 3 (two errors found and corrected here: the via-server header count, and the liabilities and payments range);
- the CORE endpoint reference;
- the build brief;
- the raw guides (`guides-core`, `fraud-prevention`, `guide-vat-mtd`, `guide-itsa`, `roadmap-itsa`, `guide-sa`, `guide-sa-liability`), the per-version availability captures, and the resolved OpenAPI files of the APIs in §25.1.

**Experiments** (scratch, outside the repository; none of the bundle's scripts were run):

- the stagger reader against 51 spellings;
- the real rules with today set to 31 Oct 2026;
- the import pipeline on a stale scratch workbook, with the fixture and duplicate cases;
- every §23.4 query against three scratch databases (the revised H1, H2, H2b and H8 checked again on a toy schema);
- the existing suites `tests/shared/compliance/deadlines.test.ts` (35/35), `tests/main/compliance/deadlines.test.ts` (21/21) and `tests/contract.test.ts` (5/5), which pass.

**OD-46 design** (31 Oct 2026): five read-only researchers (every reader of `deadlines`, the rules, manual changes and the client lifecycle, the documents, Companies House data), three independent designs (minimal change, an accounting-period model, risk first) and a judge who checked their claims against the code; also read: `src/main/services/scheduler.ts`, `src/main/records/insights/{home,calendar,notifications}.ts`, `src/main/records/analytics/forecast.ts`, `src/main/records/work/tasks.ts`, `src/renderer/src/screens/home/HomeScreen.tsx`, `src/renderer/src/screens/compliance/{ClientDeadlinesTab,DeadlinesScreen,searchProvider}.tsx`, `src/main/integrations/companies-house/{client,preview}.ts`.

**Review:** an adversarial review in four lenses (HMRC facts against the bundle, code facts against the repository, failproofing, internal consistency) found 127 points, many shared between lenses; each was checked and applied here (`PASSES.md`, pass 23).

---

## 36. The year in progress, roll-forward, stopping deadlines, deadlines by hand and accounting periods (OD-46, target)

The owner decided OD-46 on 31 Oct 2026, beyond the recommendation: *store next year's accounts, Corporation Tax and Self Assessment deadlines now; show them and keep them in the deadline queue; when one is filed, the next should be on the queue if the company remains active; a person can strike a company off or add a deadline by hand; the accounting period can be changed by hand*. This section is the design; its tasks are block C15 (§33). It was researched against the code and chosen from three independent designs (minimal change, an accounting-period model, risk first); the risk-first design won because it is the only one in which no path loses an obligation. A four-lens review (code, UK filing rules, failproofing, fit) then found 40 points, all applied here.

**It replaces *Coming up*.** The projection C6.15 and C6.15a is withdrawn: the year in progress is stored as real rows instead.

### 36.1 Today's behaviour this has to fix (*current*)

Building OD-46 on today's engine would lose work. Three behaviours (DC-17 to DC-19) are corrected first by C15.1–C15.7 (except C15.5c and C15.6b); they are fixes, not features (OD-55). DC-20 is fixed only by C15.8 (rule (c) and the longer range) and C15.9 (`afterDeadlineClosed`), which create rows today's engine never makes, so they wait for P2.53 (Stage 4). Until then, after a filing the client file can still say "Nothing open" until the next deadline is due within 365 days.

| Id | What happens today | Evidence |
|---|---|---|
| **DC-17** | A year-end edit, or *Update from Companies House*, re-derives every period from the new year end. An overdue phantom period can appear, and the CT600 and CT payment rows of a period that has really ended are deleted | `src/shared/domain/deadlines.ts:349-356`, `:430`, `:479`; `src/main/integrations/companies-house/preview.ts:83`; the current test asserts the deletion (`tests/main/compliance/deadlines.test.ts:42-55`) |
| **DC-18** | An open generated row whose key the rules stop giving is hard-deleted, even when a person has added a note, assigned it by hand, linked a task or an HMRC submission to it. A row a person reopens is deleted again at the next check if the rules no longer give it | `deadlines.ts:455`, `:472-479`; `tasks.deadline_id` and `hmrc_submission_log.deadline_id` are `ON DELETE SET NULL` (`0601_work.ts:48`, `0501_compliance.ts:102`) |
| **DC-19** | A period that has not ended can be marked filed (for example a VAT quarter not yet started), and a submission can be linked to it | `markFiled`, `deadlines.ts:665`; `hmrc.ts:328-357` |
| **DC-20** | After a filing, the next deadline of that kind appears only once it is due within 365 days, so the client file can say "Nothing open". `regenerateDeadlines` runs only from the client-change listeners, *Update from Companies House*, the import (through `regenerateAllDeadlines`) and the deadline checks; `markFiled`, `markNotNeeded` and the HMRC save never call it | `deadlines.ts:503`, `:665`, `:739`; `listeners.ts:28-34`; `companies-house/preview.ts:158`; `import/pipeline.ts:76`; `ipc/compliance.ts:73`; `ClientDeadlinesTab.tsx:92-96` |

Statutory readings in today's rules also need sign-off (OD-54): first accounts longer than 12 months (CA 2006 s442(3); differs from today only for an incorporation on 28 February, and the test comment at `tests/shared/compliance/deadlines.test.ts:47` is wrong), and the CT600 date of a split period of account (FA 1998 Sch 18 para 14(1): today's 2027-06-01 becomes 2027-06-30 for a 13-month period, `:155`). `dueInWords` reads "In 2 years" from 18 months (`src/shared/domain/deadlines.ts:822-831`) and becomes "In N months" up to 23 months.

### 36.2 Which rows are stored, and when (R1)

Every occurrence the rules produce gains **`opensOn`**, computed and never stored:

- accounts, CT600 and CT payment: the start of the period of account (incorporation for a first period; every CT period of a period of account uses the start of the period of account);
- confirmation statement: the day after the previous made-up-to date;
- SA100, SA800, SA900, P11D and payroll year end: 6 April;
- pension re-declaration: the anniversary;
- VAT, CIS and MTD: their period start (used only by the stop, §36.5).

An occurrence is **inserted** only when all of these hold: its key (`kind|period_end|source`, `deadlines.ts:441`) is not stored in any origin or status; `withinService` passes; the client gets deadlines (current, or winding down, §36.5); `opensOn` is on or before `ceased_on` when that is set; and the due date is on or after today − 31 days, except under (c) below. **And** at least one of:

- (a) it is due within 365 days (today's rule). **VAT, CIS and MTD keep exactly this rule and nothing more**: (b) and (c) do not apply to them, because OD-46 names accounts, Corporation Tax and Self Assessment, because each of them is due within a year of its predecessor's filing anyway, and because HMRC is their source in Part C;
- (b) its period has started (`opensOn` on or before today), for every kind except VAT, CIS and MTD;
- (c) it is the first occurrence of its chain (kind and source) after the latest **closed** row of that chain, for the same kinds. Closed means filed or not needed by a person, by HMRC, by the import or by the pension register; retired rows (below) do not count. **When `afterDeadlineClosed` runs (c) for a row a person or HMRC has just closed, the 31-day lookback does not apply**: the successor is inserted live (`historic = 0`) whatever its due date, and shows as overdue if its date has passed. If it is already stored as a historic row (C6.12, C6.13), its historic flag is cleared in the same transaction, with the audit line "brought back to the worklist: the previous period was filed on {date}". The background check and the import keep the lookback, so history closed in bulk does not flood the overdue count.

The range asked of the rules becomes from the earlier of today − 2 years and the oldest open generated period end, to the later of today + 42 months and the latest open generated period end. So no row is ever removed only because time passes, and 18-month periods and the successors of CT payment and re-declaration rows are always in range.

**Checked on the real rules:** the ALDER fixture on 27 Oct 2026 goes from 8 rows to 11 (accounts due 31 Dec 2027, CT payment 1 Jan 2028, CT600 31 Mar 2028); an individual gains SA 2026-27, due 31 Jan 2028; a 31 December company gains only the CT600 for the year to 31 Dec 2026; quarterly, monthly and annual VAT rows are unchanged. The furthest row is about 730 days ahead (913 for an 18-month extended period). Late filer: accounts to 31 Mar 2024 filed on 31 Oct 2026 put the accounts to 31 Mar 2025 (due 31 Dec 2025) on the list at once, live and overdue.

Inserting writes only the row: no task, reminder or notification is created at insert, and no reminders table exists. The row is assigned to the client's person (`deadlines.ts:515`) and follows the client when it is reassigned (`:598-605`), so **assignment starts early; reminders do not**. Each insert names its reason (`due_within_year`, `period_started` or `next_after_closed`) in the client's audit entry. A second run with the same facts writes nothing.

### 36.3 How they show (R2)

- **Overdue** stays only `daysLeft < 0` from the row's own due date (`deadlineUrgency`, `src/shared/domain/deadlines.ts:814-819`). Every row (b) adds is due more than 365 days ahead, so overdue, due today, the 7-, 30- and 90-day windows, *mine*, Home's figures and priorities are unchanged. Only a successor (c) brings in late is overdue, because it really is.
- **The worklist** gains a due window **Later** (due more than 90 days ahead; its own facet count). The chips read Overdue, Next 7 days, Next 30 days, Next 90 days (the default, C6.14), Later, All open. A footer under every window says "N more due later. Show". A row whose period has not ended carries the badge **Period in progress**. The list limit stays 500 (2,000 at most); P2.19 is recommended before C15.8 ships.
- **The client file**'s open card splits into *Due within 12 months* and *Later: periods under way*, each with a count, and shows "Deadlines stopped from {date}" when a stop is set.
- **Home**: the figures are unchanged; the chart caption becomes "Open deadlines due in the next 12 months, by month" (`HomeScreen.tsx:480`; the current wording is already inexact, because rows due in months 13–24 are left out).
- **Calendar** shows months 13–24 (`insights/calendar.ts:31`).
- **Unchanged readers:** the forecast (3, 6 and 12 months, `analytics/forecast.ts:100-109`), the practice report (90 days), the assistant (365 days), global search (sorted by due date). The risk report and client communications change only for winding-down clients (§36.5).
- **Notifications** only within the practice's alert window (`scheduler.ts:200`; the settings screen offers at most 90 days). The seen key includes the due date, so a moved due date is announced again. No email goes out on its own: email is sent only by a person.
- Year-in-progress rows are never historic, and Part A's sweep selects imported rows only (P5.15).

### 36.4 When a deadline is filed, the next one is on the queue (R3)

`afterDeadlineClosed(db, clientId, ctx)` reruns the client's rules **inside the same transaction** as `markFiled`, `markNotNeeded` and the HMRC submission log's save when it closes a deadline (`hmrc.ts:328-357`). Rule (c) then puts the successor on the list, whatever its due date (§36.2). It also covers the cases (b) alone leaves: a CT payment paid before its period ends, and a final FPS sent before 6 April. The result says one of:

- "Next: {kind} for {period}, due {date}, is on the list";
- "Next: {kind} for {period} was due on {date}; it is now on the list as overdue";
- "Next: {kind} for {period} is waiting for a partner to accept held changes" (an HMRC-sourced successor caught by the breaker, §27.1);
- "No next {kind}: {the service ended on d / deadlines stopped from d / it does not recur}".

It never says "is on the list" for a row that was not written. Part C's `registerDeadlineFiledListener()` (C10.10a) hooks into the same helper.

**Confirmation statements filed early.** The next review period runs from the confirmation date actually used (CA 2006 s853A), so marking a confirmation statement filed asks for **Made up to** (default: the earlier of the row's period end and the filing date; after the previous made-up-to date and not after the filing date). In the same transaction the filed row's period end moves to that date (the schema already defines `period_end` as the confirmation date for this kind, `0501_compliance.ts:55`; a collision with a used key is refused), before the rules rerun, so the successor is made up to one year later and due 14 days after that. The open successor on the old anniversary moves in place, never duplicated. C6.7's order becomes the later of Companies House's `cs_last_made_up_to` (when fresh) and the latest filed row's period end, then the workbook's `LAST_STATEMENT_DATE`, then incorporation. Example: anniversary 15 Mar; filed on 1 Nov 2026, made up to that day, no Companies House data: the successor is made up to 1 Nov 2027, due 15 Nov 2027.

**"If the company remains active"** means all four of:

1. the client gets deadlines: current, or winding down (§36.5);
2. the source runs: an active service, the SA register route, a running PAYE scheme, or a pension with a duties start date;
3. `withinService` passes;
4. the successor's `opensOn` is on or before `ceased_on`, when that is set.

These do **not** stop roll-forward: Dormant, prospects and onboarding (as today); a recorded trading stop (`trading_ceased_on`, §36.5) for accounts and confirmation statements; and Companies House's liquidation, administration, receivership, voluntary arrangement or a proposal to strike off. Those companies still have filings someone may make; they stay on the list with the Companies House warning, and a person records the stop.

**Reopen.** Reopening keeps the successor. If the rules no longer give the reopened row's key, it reopens as origin `manual` with the basis "Reopened by {name}; the rules no longer give this period" (DC-18).

**Filing guard** (DC-19). Marking filed, and linking a submission, are refused on or before the period end for accounts, CT600, VAT returns, SA100, SA800, SA900 and P11D ("This period ends on {date}; it can't be filed yet"). Allowed early: CT payment, payroll year end, confirmation statement (with its made-up-to date), CIS, MTD updates, re-declarations and *other*. The submission dialog shows periods still running as disabled options with "Period ends {date}" (C15.5b).

### 36.5 Stopping a company's deadlines (R4, the manual strike-off)

**Two dates, not one** (clients migration 0415). Stopping trading does not end a company's Companies House duties: a company still on the register files accounts and confirmation statements every year until it is dissolved, usually as dormant (CA 2006 s441–s442, s853A). So:

- **`ceased_on`**: "the day the business ceased to exist: struck off or dissolved, or for an unincorporated business its final cessation, with no further returns expected". Nothing whose period opens after it is made, for any kind. For a company or LLP, Companies House's `date_of_cessation` (`companies-house/client.ts:150`) is the date offered, never applied automatically (OD-27 (a)).
- **`trading_ceased_on`**: "the day trading stopped; the company is still on the register". It proposes the final CT period (below), and offers to stop VAT, PAYE (the payroll year end and P11D of that tax year are kept), CIS and MTD rows from that date, shown in the preview. It **never** stops accounts or confirmation statements: they keep rolling forward with the basis note "Trading stopped on {date}; dormant accounts and confirmation statements are still due until the company is dissolved", until `ceased_on` is recorded. For an individual it never stops SA100 or the SA payments: the return for the tax year containing the date is always kept, and later years stop only when a person records `ceased_on` or switches off the SA service once HMRC has withdrawn the notice to file.

Both are separate from `relationship_ended_on` (the AML relationship end, never in the future, `clients.ts:242-243`) and from `company_status`, which the daily Companies House check overwrites (`watch.ts:363-384`). Both reach the rules as facts (`stopsOn`, `tradingStoppedOn`) and join `DEADLINE_FIELDS`. **Neither is part of the public `clients.update`**: that channel refuses them with "Use *Stop deadlines…* on the client file to set or clear this date". They are written only by `deadlines.stop` and `deadlines.undoStop`, through an internal `setStopDates()` the clients domain exports (validated, audited, announced), and are shown read-only in the client edit dialog. `ceased_on` is not before incorporation and at most 366 days ahead (a DS01 already filed).

**What the rules do.**

- Nothing whose period opens after `stopsOn` is made, for any kind.
- The cycle containing `stopsOn` is kept, with the basis note "the business stopped on {date}: check whether this final one is needed". The final VAT return, the payroll year end and P11D of that tax year, the confirmation statement, and the accounts and CT under way all stay: keeping a row that may not be needed is safer than losing one that is.
- **The final CT period** ends when trading stops (CTA 2009 s10(1)(d)), or the day before winding up begins (s12), **never on a strike-off or dissolution date**. *Stop deadlines…* proposes it by default when `trading_ceased_on` is given (CT scope, from the start of the running CT period to the trading stop, change `final`, origin `stop`); a person may decline it with a reason. If it is declined, or a trading stop exists without one, the plan problem `ct_period_ends_on_stop` shows the earlier payment date with a one-click fix. The open CT rows move onto it in place. Its CT600 date comes from §36.7's para 14(1) rule, not a flat 12 months; its payment is 9 months and 1 day after it ends (TMA 1970 s59D). Examples: year end 31 Mar, trading stopped 31 Dec 2026, accounts to 31 Mar 2027 still required: payment 1 Oct 2027, CT600 31 Mar 2028; the CT600 is due 31 Dec 2027 only if the period of account is also shortened to 31 Dec 2026 (recorded separately as `shortened`, §36.7). Trading stopped 30 Jun 2026, dissolved 31 Dec 2026, year end 31 Dec: final CT period 1 Jan – 30 Jun 2026, payment 1 Apr 2027, CT600 31 Dec 2027. Sign-off: OD-54.
- Rows opening after `stopsOn`: an untouched open generated row is deleted; a **touched** one is **retired**: status `not_needed`, rule `retired:{old rule}`, reason "No longer applies: deadlines stopped from {date}". A row is touched if it has a note, a hand assignment, a task link or an HMRC submission, **or is overdue**. Reviving a retired row is an update of the same row, not an insert, so the 31-day lookback never blocks it. Imported and manual rows are listed in the preview for a person to keep (audited, basis note "Kept after the stop on {date} by {name}") or mark not needed. HMRC rows follow HMRC (§36.8).

**Visibility while winding down.** Today a client set to Ceased or Dissolved disappears from every list, final returns included (`liveClientsSql` in `openWhere`, `deadlines.ts:220`). A new `deadlineClientsSql()` (with a TypeScript twin `isDeadlineClient()`) replaces it in the lists, the checks, `applyFacts`, the risk report's deadline reasons (`analytics/risk.ts:247`) and client communications' deadline merge fields (`comms/templates.ts`): live, **or winding down**, which is Ceased or Dissolved, or dissolved at Companies House, **whether or not `ceased_on` is set**. Only a former client stays hidden. A winding-down client's open rows stay on every list, count, notice and the risk report until closed. Without `ceased_on`, no new occurrence opening after today is made, and the client file, each row and a Home warning say "Add the date it stopped (Stop deadlines…)". Choosing Ceased or Dissolved in the client edit dialog offers *Stop deadlines…*, prefilled from Companies House's cessation date when there is one. A former client's hidden open rows are counted on the client file ("{n} open deadlines are hidden because {client} is a former client") and in the health check.

**The action** (managers and above): *Stop deadlines…* on the client file asks which fact is recorded (the business ceased; trading stopped; or both, with two dates side by side), previews the effect (`deadlines.previewStop`, with its breaker count for a connected client, §36.8), then `deadlines.stop` in one transaction records the final CT period if chosen, sets the dates, marks the chosen imported and manual rows not needed, optionally sets the status to Ceased or Dissolved (offered only when the date is today or earlier), and writes the audit entry with the status before the stop. **Undo** (`deadlines.undoStop`) clears the dates, puts back the status the stop changed (through the clients domain's exported `setClientStatus`, `clients.ts:502`; refused if the status has changed again since: "{client} is now {status}; change the status first or keep the stop"), removes the stop's final CT period unless a filed row depends on it, and regenerates: retired rows come back on the same key with the same id, deleted untouched rows are made again, and the rows the stop marked not needed are offered for reopening. Round-trip tests check the same (kind, period end, status) set, the same ids for touched and overdue rows, the client's status, and the same rows on the lists and Home as before the stop.

### 36.6 Deadlines added or changed by hand (R4)

A service `src/main/records/compliance/manual.ts` with four channels, all writes, client-scoped, refused while read-only and audited with before and after values. No migration: origin `manual`, `title` and `source` already exist (`0501_compliance.ts:61-67`, `:79`), though nothing writes `manual` today (`05_Schema.md:729` already says deadlines can be "added by hand").

- **`deadlines.add`.** Kind, title (required for *other*, at most 120 characters), period end or tax year, period start, due date, why, assignee. Anyone with access to the client may add; choosing another person as assignee needs a manager. Refused when the exact key is already stored in any status ("There is already a {kind} for {period} ({status}). Open it instead."). A near duplicate (same kind, period end within 10 days, the §27.1 slot) needs a confirmation. Due date at most 5 years ahead; a past date is allowed with an overdue warning. **If the rules give the exact key** (they would make it later), the add is not a plain manual row: with the rule's due date it is stored as origin `generated` with the rule's basis; with another date it is an override (a manager with a reason, as below); for anyone else it is refused with "The rules give this {kind} for {period}, due {date}. A manager can change its date with a reason." Otherwise it is stored as origin `manual`, rule `manual`, basis "Added by {name} on {date}: {why}"; an *other* row gets source `manual:{n}`.
- **`deadlines.edit`.** On a manual row: title, due date, period (only onto a free key) and why. On an open generated or imported row: **only the due date, by a manager, with a reason** — an override for a Companies House extension, an HMRC agreement or a one-off arrangement. The row becomes origin `manual` with rule `manual:override:{origin}:{old rule}`; its basis states the worked-out date; the audit keeps the before values; its id, assignee, note, task link and notice stay.
- **`deadlines.revertToRules`** ("Undo the override", managers): restores the recorded origin and rule. A generated override goes back to origin `generated` when the rules still give its key, and the next plan restores the rule's date; otherwise it is refused and the `manual_off_rules` note shows. An imported override goes back to origin `imported` and rule `workbook`, with its date and basis from the audit's before values, so it stays in Part A's sweep, C6.13 and the anchors of §36.7.
- **`deadlines.remove`**: only an open manual row with rule `manual` and no HMRC link, by its creator or a manager. Filed or not-needed rows are refused ("Reopen or mark not needed").

The rules never insert beside, update or remove a manual row (`deadlines.ts:455`, `:460`, `:502`), and HMRC matches a manual row only on the exact key (OD-40). Plan notes keep them honest: `manual_off_rules` (a manual statutory row whose key the rules no longer give) and `override_stale` (any open manual statutory row whose key the rules give with a different due date, overrides included). A test proves a re-import never merges into a manual row (the engine matches by natural key whatever the origin, `engine.ts:352-355`), with a guard only if it does.

### 36.7 Changing the accounting period (R5)

**The model.** A compliance table `accounting_periods` (migration 0504): client, scope (`accounts`, a period of account, or `ct`, a Corporation Tax period only), starts on, ends on, change (`shortened`, `extended`, `one_off`, `first`, `final`, `correction`), the accounting reference date when the directors made the period up to a date within 7 days of it (CA 2006 s390(3)), the AA01 notice date (required for a person's `shortened` or `extended` change), a required reason, evidence, origin (`person`, `companies_house`, `stop`), a limit exception (`over_18_months`, `align_group`, `administration`, `secretary_of_state`) with its reason, timestamps and who. The client's year end stays as the pattern after the last fixed period.

**The generator** (pure, `src/shared/domain/accounting-periods.ts`) replaces the year-end stepping for accounts and CT. Its inputs are the recorded periods, **anchors** (the period ends of ended accounts rows that are filed, or generated and not retired; imported rows anchor only after C6.9), the year end and incorporation. Fixed periods are kept exactly; before the earliest fixed period it steps back 12 months at a time; after the latest, the period runs to the next year-end anniversary; a derived period never overlaps a fixed one. So **a bare year-end edit never invents an overdue phantom period and never deletes a real ended CT row** (DC-17): an ambiguous new end is taken as *shortened*, with the plan problem `period_change_assumed` (until C15.30 lands, a plan note counted in the health check; from C15.30 it offers *Confirm as shortened* and *It was extended*, each opening the Change dialog prefilled), and "the year end was recorded wrongly" (change `correction`, managers) re-derives every unfiled period behind a preview.

**Due dates.**

- **Accounts** (CA 2006 s442), worked out in this order. (1) The base date: if the period is the company's first and is longer than 12 months, whether set at incorporation, extended or shortened, the later of 9 months from the first anniversary of incorporation and 3 months after the period end (s442(3)); otherwise 9 months after the period end (s442(2)). The period end is the reference date when the period was made up within 7 days of it (s390(3)). (2) Shortened by a notice under s392: the later of the base date and 3 months from the notice date (s442(4)). (3) Extended: the base date. Examples: an extended period that is not the first, 1 Apr 2026 – 30 Jun 2027, gives 31 Mar 2028; an extended first period, incorporated 1 Jan 2026, to 30 Jun 2027, gives 1 Oct 2027; a first period shortened to 31 Mar 2027 by notice on 1 Sep 2027 gives 1 Dec 2027; shortened 1 Apr – 31 Dec 2026 with notice on 15 Oct 2026 gives 30 Sep 2027.
- **Corporation Tax.** Every period of account over 12 months splits into consecutive CT periods of 12 months from its start, the last taking the remainder (CTA 2009 s10(1)(a)), so a period over 24 months gives three or more. CT600 for each: the latest of 12 months after the CT period ends; 12 months after the period of account ends, if that is 18 months or less; or 30 months from its start, if longer (FA 1998 Sch 18 para 14(1)). CT payment: 9 months and 1 day after each CT period. CT-scope periods replace the derived ones. Examples: extended 1 Apr 2026 – 30 Jun 2027 gives both CT600s 30 Jun 2028 and payments 1 Jan 2028 and 1 Apr 2028; administration-extended 1 Apr 2026 – 30 Sep 2028 (30 months) gives CT periods ending 31 Mar 2027, 31 Mar 2028 and 30 Sep 2028, CT600s 30 Sep 2028, 30 Sep 2028 and 30 Sep 2029, payments 1 Jan 2028, 1 Jan 2029 and 1 Jul 2029, accounts 30 Jun 2029.
- **Annual VAT** stays on its VAT year (OD-56); the preview warns when an accounting-period change would leave the VAT year on the old year end. A period change never moves VAT periods, so it never trips Part C's breaker.

**Validation** (pure `checkAccountingPeriod()`, used by the dialog and the handler). Errors: the end not after the start; an overlap within a scope; changing a period whose accounts or CT600 are filed, or whose CT payment is marked paid, for every period the change touches ("Reopen it first", naming the row); more than 18 months (s392(5)) unless a partner records the administration exception; an extension within 5 years of the end of an earlier extended period (s392(3)) unless a partner records an exception (aligning with a subsidiary or parent undertaking, administration, or the Secretary of State's approval) with evidence; a notice for a previous period given after that period's filing deadline (s392(4), no override: the message points to "the year end was recorded wrongly", or to *Record Companies House's period* if Companies House accepted it); a person's shortened or extended change with no AA01 date; a reference date more than 7 days away. The s392 errors apply only to a person's `shortened` or `extended` change; `correction`, `first`, `final` and the `companies_house` and `stop` origins are exempt. Warnings: a first period of 6 months or less recorded as `first` (s391(5) fixes only the period as set at incorporation; a shortened one has no minimum length under s392(1), so record it as `shortened` with the AA01 date); an annual VAT client; a difference from Companies House.

**Existing rows.** Saving first runs the planner without writing (`accountingPeriods.preview`), with its breaker count for a connected client. Filed and not-needed rows are never changed. Open generated accounts, CT600, CT payment and confirmation statement rows **move in place**: same kind and source, one to one by the largest overlap, never onto a key already used; the id, assignee, note, task link and HMRC link stay. Rows for periods that are gone are deleted if untouched, retired if touched or overdue, and revived on undo. Imported and manual rows get a plan note. A change of accounting reference date writes the transitional period and the new year end in one transaction.

**Companies House cross-check**, through Part C's Companies House fact source (C6.7b, extended by C15.32a with next made-up-to, the last period and the cessation date): `ch_period_differs` with *Record Companies House's period* (prefilled, origin `companies_house`) and `ch_due_differs` with *Use Companies House's date* (an override), wired into the period list and preview (C15.32b), the stop preview's suggested date (C15.32c) and the card (C15.32d). Notes only when the data is under 30 days old; never applied automatically (OD-27 (a)).

**The screens.** An *Accounting periods* card on the client file's Deadlines tab lists each period with its source (*Recorded*, *From a filing*, *Worked out*, *Assumed shortened*) and the Companies House notes. *Change the accounting period…* (managers) offers three modes: this period only; change the year end from now on; the year end was recorded wrongly. It requires the AA01 date for a shortened or extended change, offers the 7-day option, shows the validation and the VAT warning, and previews the rows moved, added, retired and removed. The client edit dialog's year end gets a hint pointing to the card.

### 36.8 With HMRC (Part C §27)

The rules touch only generated rows and never remove HMRC rows. `planDeadlineChanges()` is created by C15.2 and extended by C10.5 for HMRC's slots. A year-in-progress row the rules stored early is adopted in place by HMRC under the same key (for Self Assessment, `sa.hmrc` and `sa.31jan` share the key). An HMRC obligation for a period after `ceased_on` is flagged `hmrc_after_stop`, never removed. Retiring is a destructive step for the breaker of §27.1, so a **held plan holds only the steps the breaker counts**; every other step of the same plan (every insert, the successor of §36.4 among them, and every step on kinds that are not synced) applies in the same transaction (§27.1). A stop, an undo or an accounting-period change that a person has previewed is never split later: its preview shows the breaker count; if the count would hold the client, the action needs a partner's confirmation with password re-entry, which counts as the acceptance, and then applies whole.

### 36.9 Proving it

- **Health check additions:** H9 open **generated** rows (rule not `*.hmrc@*`) whose period opens after the client's `ceased_on` (must be 0); H9a open HMRC rows flagged `hmrc_after_stop` (for review, never fixed by marking not needed); H9b open imported or manual rows after `ceased_on` kept in the stop preview or added later (for review); H10 winding-down clients without `ceased_on` (target 0); H11 former clients with hidden open rows; H12 manual rows off the rules; H13 manual statutory rows whose due date differs from the rules (overrides included); H14 assumed-shortened periods; H15 periods or due dates differing from Companies House; H16 every live annual chain (accounts, CT, SA, confirmation statement, P11D, payroll year end) has the row for its period under way; H17 every chain whose latest row is closed has its successor stored **live**, or a stated reason; H18 filed confirmation statements whose filing date is more than 14 days before their period end (probably made up early with no date recorded). Tasks: C15.21a (H9–H11), C15.17 (H12–H13), C15.6b (H14), C15.32e (H15), C15.9b (H16–H18).
- **Coverage** (§29.7): *next* now means a stored row; *projected* is used only for HMRC's projection beyond its horizon.
- **Pinned unchanged** (C15.8b): no notice at 30 or 90 days for a year-in-progress row; Home and the forecast unchanged; quarterly, monthly and annual VAT row sets unchanged.
- **Round trips:** stop then undo (dates, status, rows, ids, lists); a back-dated stop then undo with an untouched VAT row more than 31 days overdue (same id and status back); a service removed then restored (same id, note kept); a year end changed and back; an override then two rechecks (the date kept); an imported override undone (origin `imported`, the workbook date); a rules-version bump (no per-client "moved", counted as reversioned).
- **Rollout pass:** the health check before and after C15.8 on the practice's database copy (§23.4), recorded in `PASSES.md`.
