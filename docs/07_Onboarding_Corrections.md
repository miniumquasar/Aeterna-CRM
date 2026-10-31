# 07 — Import corrections, onboarding additions and HMRC (the onboarding correction area)

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 (Part C: 31 Oct 2026) · **Status:** **target** — a new capability. Nothing in this document exists in the code yet except where a line is marked *current*. Its tasks are Phase 5 of `docs/06_Plan.md` and may not start before P2.53 is ticked (`CLAUDE.md`). Three small corrections to today's screens are scheduled in Phase 3 (P3.94a, P3.111a, P3.111b) because they fix existing states rather than add a capability. **Part B (§15–§21)** holds the owner's second request of the same day — the data folder at first run and on a shared folder, the Companies House red-flags page and the check's confirmation, the vault ready for the workbook's logins, and HMRC in Settings — as a design and a candidate task list that is **not yet in `06_Plan.md`**. **Part C (§22–§35)** answers the owner's third request (31 Oct 2026). It covers why the imported data shows history but not the current and next periods, with the corrections. It also covers the HMRC integration from the owner's research bundle, the sync that keeps the deadlines current, how to prove the database is being updated, and the final correction build plan across Parts A, B and C (§34). It is likewise **not yet in `06_Plan.md`**.

> **What this answers.** The import preview of the practice's real master workbook listed four things under *Not imported, and why*: 225 passwords, 235 login IDs, 457 unattributed email addresses and 478 historic periods; it listed 1,243 data issues to work through. The owner asked for a way to keep that data reachable behind password authentication, and for a correction area where the practice can put things right, leave things out of an import on purpose, and be sure it can bring the data in later. This document is the design and the development plan for that, read against the code as it is.

---

## 1. What happens to each of the four today

| Held back | Count in the real preview | What the code does today (*current*) | Can it be recovered later today? |
|---|---|---|---|
| Passwords | 225 | Counted in `bundle.excluded` and carried only in `bundle.logins`, never into the plan, report or database (`src/main/import/adapters/master-workbook.ts:749-776`, `src/main/import/pipeline.ts:106-119`). A separate loader puts them in the vault: preview → permission → unlock → load (`src/main/references/workbook.ts:77-200`, `src/renderer/src/screens/import/PasswordsPanel.tsx`). | **Yes, but only right after a commit**: `PasswordsPanel` is mounted only while `file?.adapter && done` in the same `ImportFlow` instance and while the 30-minute file token lives (`ImportFlow.tsx:173-183`, `IMPORT_TOKEN_MINUTES`). Afterwards the only path is to choose the workbook and press Import again (a re-import that changes nothing). The report's wording — "Never part of the import" — says the opposite of what the panel does. |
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

- The import's done panel (`ImportFlow.tsx:159-171`) gains **Open Import corrections** and the assurance copy.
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

**Binding.** The omission set is hashed into the plan fingerprint explicitly (`engine.ts:376-381` covers ops only; a row that was already *skipped* would not change it), stored in `Selection.preview` and replayed at commit exactly as `today` is (`service.ts:102`, `:118`), recorded on the batch (`import_batches.stats_json.omitted`) and in the `import.commit` audit entry. A commit whose omission set differs from the preview's is refused like any other fingerprint mismatch.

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

1. **Reachable any time.** P3.94a mounts `PasswordsPanel` whenever a recognised workbook is chosen and an import is already in place — not only in the render after a commit. The *Logins* tab of Import corrections uses the same panel with a **Choose the workbook…** that previews the Credentials sheet only.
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
| OD-19 | Who opens Import corrections: partners only, or managers too (follows OD-4) | Partners; managers if OD-4 chooses (a) |
| OD-20 | Retention for held email addresses | 90 days from the import; automatic deletion; no extension |
| OD-21 | Historic periods: flag on `deadlines` (§3.3 b), separate table (c), or `not_needed` (a) | (b) |
| OD-22 | Omission unit: per client and per optional sheet, or per row | Per client and per sheet |
| OD-23 | Reveal rule for held values: recent password re-entry and partner-only | Yes to both; align with OD-7 for the existing reveals |
| OD-24 | Passwords stay file-based (load from the workbook whenever chosen) rather than sealed into a holding store | File-based |

---

## 12. Task map

Phase 3 corrections (existing states): P3.94a, P3.111a, P3.111b. Phase 5 (after P2.53), 55 tasks in `docs/06_Plan.md`: 5A schema (P5.1–P5.2a), 5B the pipeline, history and omission (P5.3–P5.9), 5C history in compliance (P5.10–P5.15a), 5D held rows: service and channels (P5.16–P5.23), 5E the screen (P5.24–P5.32), 5F the data-issues workbench (P5.33–P5.37c), 5G documents and passes (P5.38–P5.40). Every task is at most three code files; where a table or channel and its tests would make four, the tests are a lettered task of their own.

## 13. Out of scope

A second store for passwords; per-row omission; extending a held row's retention; a client portal for the practice's clients to confirm their own details; changing what the workbook's own issue log says (it is carried over as written).

## 14. Sources

Read for this document: `src/main/import/**`, `src/main/references/workbook.ts`, `vault.ts`, `src/main/records/aml/issues.ts`, `src/main/access/issues.ts`, `src/main/records/compliance/deadlines.ts`, `src/main/db/migrations/0500_compliance/0501_compliance.ts`, `1000_import/1001_import.ts`, `src/main/auth/reauth.ts`, `src/main/security/field-crypto.ts`, `src/main/access/audit.ts`, `src/renderer/src/screens/import/**`, `screens/data/**`, `screens/aml/Issue*.tsx`, `navigation/routes.ts`, `tests/main/import/*.test.ts`, `tests/contract.test.ts`, `e2e/smoke.mjs`, and `docs/01_PRD.md` §3.2, §4.6, §4.8, §4.10, §4.11, §6.3, §9; `docs/02_AppFlow.md` §6.4, §11.18–11.20, §13.4; `docs/05_Schema.md` §3, §4, §6.3.1, §6.10, §7, §8.3, §9; `docs/DOMAINS.md`; `docs/legal/PRIVACY-NOTICE.md`.

---

# Part B — Onboarding and settings additions (owner request, 28 Oct 2026)

**Status:** **target**, *not yet planned*. This part answers the owner's second request of 28 Oct 2026 (the data folder at first run, a page for the Companies House red flags, confirmation after a check, the vault ready for the workbook's logins, and HMRC in Settings). It is a design and a candidate task list only: nothing here is in `docs/06_Plan.md` yet, no task has a plan number, and none may start before the owner has checked the app further and said so. When they do, §20 becomes a phase (or extra rows) in `06_Plan.md`, with the PRD, AppFlow and Schema entries §20 names. Lines marked *current* were read from the code at `fe3c92b`.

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
| **Red flags** (default) | Every watched company with a red flag as last seen: client, company, the flags in words (`profileRedFlags`, `client.ts:103-111`), since when, the client's status in the app | new `companiesHouse.flagged` (read) over `ch_company_state` joined to live clients | **Open client** (Companies House tab), **Update from Companies House** (existing dialog), **Open Risk** |
| **Changes** | `ch_changes`, newest first, red flags first | existing `companiesHouse.changes`; filters: period (today, 7, 30, 90, 365 days), red flags only, category, client | **Open client** |
| **Not found** | Companies the check could not find, with the number as held | new `companiesHouse.notFoundList` (read) | **Open client** (Registers tab, to fix the number), **Search the register** |

Header: the status line and the four tiles from Settings, **Check every client company now** (the same mutation), and a *Last check* line. Empty states: "No red flags as last seen"; "No changes in this period"; "Every client company was found". Error: "The Companies House watch couldn't be read". Loading: "Reading the Companies House watch…".

**Entry points:** the *Red flags* and *Not found* tiles in Settings → Companies House become buttons (and a **See the red flags** button under the status line); the Activity → Today panel's footer gets **See every change**; the end-of-check notification (§16.3) opens the screen; Go to… (Ctrl K) lists it. Nothing new is stored: the screen is a view over tables the check already writes, so there is no migration and no "seen" state (notifications already carry done/undone; the Risk screen carries the score).

### 16.3 Confirming that the check updated the database

Three signals, all from the one `finally` block that already writes `last_run` (`service.ts:227-243`):

1. **A notification when the check finishes** (new), kind `companiesHouse.checkFinished`, audience managers, dedupe key `companiesHouse.checkFinished:<finishedAt>`, severity `info` when nothing changed, `warning` when red flags were found, `danger` when it stopped. Title: "Companies House check done: 196 companies, 3 changes, 1 red flag"; body: what was updated — "Company statuses brought in line for 2 clients; 1 company not found." Route: `companiesHouseWatch`. The nightly check therefore leaves a line in the bell even when nobody was watching.
2. **A toast while someone is in the app**: the renderer already receives `companiesHouse.checkProgressed` (`TodayTab.tsx:157`); when it goes from running to `null`, Settings → Companies House and Today show `toast.success('The check finished', { description })` with the same counts. (A small Phase 3 state fix, since the start already toasts.)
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
- The import step's copy says "Passwords never come in with the records. They can be loaded into the vault afterwards, once each client's permission is on record" (`ImportStep.tsx:15`), and the panel appears only after a commit (P3.94a makes it reachable whenever a workbook is chosen).
- Why it is off by default: HMRC's Standard for Agents treats a client's Government Gateway or One Login details as the client's own; the notice the switch carries says the practice holds them only with written permission, shows them only with the client present or asking, and deletes them when permission is withdrawn (`GOVERNMENT_SIGN_IN_NOTICE`, `reference-types.ts:310`; `docs/legal/PRIVACY-NOTICE.md`).

So the owner's experience — "the import refuses to store the logins and passwords" — comes from two gates, not from the vault being locked: the switch is off, and no permission is on record. The vault itself is open for 15 minutes after the Vault step.

### 17.2 Options

| Option | What changes | For | Against |
|---|---|---|---|
| (a) Switch **on** by default on a fresh installation | `governmentSignIn()` returns `allowed: true` when nothing is stored | One line; the wizard's import can load logins straight away | Nobody chose it, nothing is audited; the legal position in the notice and the privacy notice ("only once a partner switches that on") becomes untrue |
| **(b) The Vault step asks, default *Store them*** | The Vault step gains the switch (the same `Toggle` and confirmation as Settings → Vault, `VaultSection.tsx:135-142`), checked by default, saved through `vault.setGovernmentSignIn` when the step continues; the audit log records the partner's choice as it does today | Same outcome as (a) for the owner, in the wizard, with a partner's name on it; the notice stays true | One more control on the step |
| (c) Keep it off; make the import step explain the two gates and link to Settings → Vault | Copy only | Nothing to decide | Does not meet the request |

**Recommended: (b)**, with three companions:

1. **Permission in the wizard.** The import step's passwords panel (reachable after P3.94a) keeps *Record permission for n clients* as the one-step path; its method list already offers *Engagement letter* (`CONSENT_METHODS`, `reference-types.ts:298`), so a practice whose letters cover it records that truthfully today. The panel's first line changes to: "Logins are loaded into the vault, after this practice's switch is on and each client's permission is on record. Both can be done here."
2. **The vault stays open through the wizard.** The idle lock is paused while `setup.status` reports the wizard open (the main process knows; `vault.ts` idle check takes a `paused` flag), so a long import does not end with a locked vault at the passwords panel. The inline unlock stays as the fallback (`PasswordsPanel.tsx:129-133`).
3. **Copy.** `ImportStep.tsx:15` becomes "Passwords are loaded into the vault in the same step, once the practice's switch is on and each client's permission is recorded; they never go into the records." (Aligns with P3.111a's wording change.)

**Owner decision OD-28 — the switch's default in the wizard:** (a) on by default with no question; **(b) asked in the Vault step, default on** (recommended); (c) off, as now.

## 18. HMRC in Settings

**There is no HMRC section in Settings, by design** (*current*: `SETTINGS_SECTIONS`, `sections.ts:43-54` — Appearance, Your sign-in, Firm details, People, Email, Backups, Licence, Notifications, Vault, Companies House, Assistant, Import). The product makes **no HMRC API call** of any kind: "HMRC filing or MTD submission through HMRC APIs" is a stated non-goal, and there is no HMRC host in `src/main` (`docs/01_PRD.md` §4.6 and §7). So there is no key to enter and nothing to configure — unlike Companies House, which has a key and a daily check.

Where HMRC lives today, for the owner's tour of the app:

| What | Where | Source |
|---|---|---|
| The practice's own HMRC agent references (agent codes, the agent dedicated line reference) | *The practice* → Practice details (identifiers, category `hmrc`, issuer HMRC) | `reference-types.ts:30-74` |
| Storing clients' HMRC and GOV.UK sign-ins (the switch, the passphrase, its sheet) | Settings → **Vault** | `VaultSection.tsx:135` |
| A client's HMRC sign-ins, agent authorisations (64-8 and the like) and the codes HMRC posts | Client file → **References** tab; permission to hold sign-in details is recorded there | `ClientReferencesTab.tsx`, `AuthorisationDialog.tsx`, `reference-types.ts:197-199, 271` |
| What was filed with HMRC and what HMRC said | Compliance → **HMRC & AML** → HMRC tab (`hmrcAml`) | `HmrcAmlScreen.tsx`, `SubmissionDialog.tsx` |
| HMRC deadlines, including MTD quarterly updates computed from the rules | Compliance → **Deadlines** | `src/shared/domain/deadlines.ts:250` |
| Loading the workbook's HMRC logins | Import → the passwords panel (§17) | `PasswordsPanel.tsx` |

If the owner wants an HMRC area in Settings, the plan is theirs to give (they said they would). Two things to settle in it before any task is written: whether it is a **view** (one place that gathers the rows above, no new data) or an **integration** (HMRC APIs: agent services, MTD, the Agent Authorisation API — each needs HMRC developer-hub registration, OAuth, a production-credentials review, and lifts the §7 non-goal), and which roles see it. This document holds the place: **§18.1 — awaiting the owner's plan.**

### 18.1 The owner's plan: an integration

The owner chose an **integration** and supplied a research bundle (31 Oct 2026). It is designed in **Part C** (§22–§35): what HMRC offers (§25), the architecture (§26), the sync and reconciliation with the deadlines (§27–§29), the screens, including Settings → HMRC (§30.1), the decisions OD-29 to OD-45 (§32), tasks C6–C14 (§33) and the final build plan (§34). Until Part C's tasks land, the table above stays true.

## 19. Owner decisions this part needs

Candidates (OD-25 to OD-28), numbered after OD-24; to be copied into `docs/06_Plan.md` with Part B's tasks.

| Id | Decision | Recommended |
|---|---|---|
| OD-25 | Lift the §7 non-goal to "one PC at a time on a shared folder, enforced by a lease" (§15.3), or keep backup-and-restore as the only way between PCs | Lift it, one PC at a time, with the copy saying so |
| OD-26 | The key file on a shared folder: (a) never — each PC keeps its own, given once from the recovery sheet; (b) beside the database on the share | (a) |
| OD-27 | What the daily check may change on the client record: (a) company status only, the rest through *Update from Companies House*; (b) also name, year end and address | (a) |
| OD-28 | The government sign-in switch at first run: (a) on, no question; (b) asked in the Vault step, default on; (c) off | (b) |

## 20. Candidate task map (not in `06_Plan.md` yet)

Numbered **C-n** so they do not collide with plan numbers; each is at most three code files (`CLAUDE.md`), documentation does not count, and a lettered task carries tests where a table, channel or screen plus its tests would make four. Placement: **C1, C2.2–C2.6 and C3 are new capabilities and wait for P2.53** like Phase 5; **C2.1, C2.7 and C3.3 fix existing states** and could join Phase 3 (the owner decides when the plan is adopted).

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
| C3.1 | The switch in the Vault step, default on, saved on Continue through `vault.setGovernmentSignIn` (the existing confirmation copy) | `screens/setup/VaultStep.tsx`, `screens/setup/useVaultStep.ts` (new), its test | OD-28 |
| C3.2 | Idle lock paused while the wizard is open (`setup.status` not finished); resumes at `setup.finish` | `src/main/references/vault.ts`, `src/main/ipc/auth.ts`, `tests/main/references/vault.test.ts` | — |
| C3.3 | Copy: the import step's point and the passwords panel's first line (§17.2, 3) | `screens/setup/ImportStep.tsx`, `screens/import/PasswordsPanel.tsx`, `tests/renderer/import/screens.test.tsx` | P3.111a |

### C4. HMRC in Settings (§18) — see Part C

The HMRC tasks are C7–C13 in §33. Settings → HMRC is C7.16–C7.17. The deadline corrections that the owner's second question uncovered are C6.

### C5. Documents

| Id | Task |
|---|---|
| C5.1 | `01_PRD.md`: US-SYS (data folder) and US-INT (watch screen, check notice) stories; §7 row for the shared folder reworded per OD-25; GAP-16 (red flags have no list), GAP-17 (no confirmation after a check), GAP-18 (the two gates at first run) |
| C5.2 | `02_AppFlow.md`: §3 step 2 (pointer, lease, `#/in-use`), §5 step 0, §10/§11 `companiesHouseWatch`, §12 Backups block and Vault step switch, §13 relocate and take-over dialogs |
| C5.3 | `04_TRD.md`: the lease and WAL rule; `05_Schema.md` §2.1 (network roots), §6.11 `last_run` fields; `ADMIN-GUIDE.md` §10a; `PASSES.md` entries as the tasks land |

**Counts:** C1 9 tasks, C2 10, C3 3, C5 3 — 25 (the HMRC plan's tasks are counted in §33). Migrations needed: **none** (every new thing is a file beside the database, a settings value, a notification or a view over existing tables).

## 21. Sources for Part B

`src/main/app/paths.ts`, `src/main/index.ts:40-112`, `src/main/startup/database.ts`, `src/main/db/connection.ts:60-120, 269`, `src/main/ipc/backup.ts:255-270`, `src/shared/contracts/backup.ts:148-160`, `src/renderer/src/components/recovery/RestoreOffer.tsx`; `src/main/integrations/companies-house/{watch,service,settings,client}.ts`, `src/shared/contracts/integrations.ts:314-440, 618-653`, `src/renderer/src/screens/settings/CompaniesHouseSection.tsx`, `screens/activity/TodayTab.tsx:150-180`, `screens/companies-house/ClientCompaniesHouseTab.tsx`, `screens/risk/RiskScreen.tsx`, `src/main/access/notify.ts`; `src/main/references/{vault,workbook}.ts`, `src/shared/domain/reference-types.ts:30-74, 197-199, 271, 310, 358-392`, `src/renderer/src/screens/setup/{steps.ts,VaultStep.tsx,ImportStep.tsx}`, `screens/settings/{VaultSection.tsx,sections.ts}`, `screens/import/PasswordsPanel.tsx`; `docs/01_PRD.md` §4.6, §7, §8, `docs/02_AppFlow.md` §3, §5, §12, `docs/04_TRD.md` §10, `docs/05_Schema.md` §2.1, §6.1.6–6.1.7, `docs/ADMIN-GUIDE.md` §7, §10; the owner's screenshot of Settings → Companies House (28 Oct 2026, counts only).

---

# Part C — HMRC integration, and current and next periods (owner request, 31 Oct 2026)

**Status:** **target**, except where a line is marked *current*. Nothing here is in `06_Plan.md` yet. Its tasks (§33) are numbered C6–C14 so they do not collide with Part B's C1–C5. Every HMRC task waits for P2.53 and for the owner decisions it names (§32). The deadline corrections in C6 fix behaviour that exists today, so the owner may choose to run them earlier (OD-29).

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
| Why does the old data show historic VAT due but not the latest or next period? | It is not lost data. Four things in the code combine. (1) The workbook's VAT periods text is read with patterns that miss common spellings, such as "Jan/Apr/Jul/Oct". When it misses, or when the client has no VAT service ticked, the rules have nothing to work from and make **no** VAT deadlines. (2) The periods between the workbook's last row and a month ago are never created. (3) Imported open rows from the past are never reconciled, so they stay "overdue". (4) The Deadlines screen opens on the next 30 days with every overdue row added first, so even the deadlines that were made can be pushed out of view. Accounts, Corporation Tax and Self Assessment for the year in progress are absent by design: rows are created only when they fall due within a year. | §23 |
| Can it be fixed without HMRC? | Yes, for every kind of deadline. Read the stagger properly and infer it from the workbook's own period ends. Derive the services from the evidence. Fill the gap as history. Reconcile the imported rows. Show "coming up" for each client. Then a re-import heals the existing records. | §24, C6 |
| What can HMRC's APIs add for the latest and next period? | **VAT:** the open obligations, which are the period now due and the period already running, with HMRC's own dates; filed periods with the date HMRC received them; liabilities, payments, penalty points and interest. **MTD Income Tax:** the whole tax year's quarterly updates and tax return obligation from April; the client's MTD status for this year and next; the account balance and payments on account (main agent only). **Not available from HMRC's REST APIs:** Corporation Tax, PAYE/RTI, CIS returns and pre-MTD Self Assessment obligations. These stay rule-based, and accounts and confirmation statements come from Companies House. HMRC never returns a period that has not started, so the next periods are always projected by the rules and replaced when HMRC creates them. | §25.2 |
| Integrate every possible feature | 32 catalogue entries were reviewed (every API in the bundle that touches tax-agent work, grouped): 4 for release 1, 6 for release 2 (Income Tax, read-only), 6 sandbox test tools, 13 later, 3 not for this product. | §25.1 |
| Failproof | Single writer of deadlines; HMRC fed in as facts; per-connection token lock; one paced queue; resumable runs; a ledger of every run; an idempotent sync; 26 failure modes, each with detection, handling and a test. | §26–§28 |
| How do we know the database works and is being updated? | A deadline health check (counts only) before and after; a sync ledger; a reconciliation report; "as at" on every HMRC figure; a run-finished notification; staleness alarms; a sandbox scenario matrix in the tests; a manual acceptance script. | §29 |
| The final correction build plan | Stage 0 is the owner's actions now, including one with a January deadline. Then diagnose, fix the deadlines, re-import and recheck. Then the gate (P2.53). Then Part A, Part B and HMRC VAT in the sandbox. Then production approval, then Income Tax. | §34 |

**One date the owner must act on.** HMRC deletes a sandbox application that has made no API call for 6 months (KB §A6, §B16). The sandbox application last called on 11 Jul 2026, so it needs at least one sandbox call **before about 11 Jan 2027**, or it and its subscriptions, redirect URI and credentials are lost (§34, Stage 0, action A1).

---

## 23. Why imported clients show history but not the current or next period (*current*)

### 23.1 How deadlines are made today

One writer makes every generated deadline: `applyFacts` (`src/main/records/compliance/deadlines.ts:447-552`). It reads the client's facts and calls the pure rules `deadlineOccurrences(facts, range)` (`src/shared/domain/deadlines.ts`). It inserts a new row only when the row's **due date** falls between today − 31 days and today + 365 days (`CREATE_LOOKBACK_DAYS`, `CREATE_HORIZON_DAYS`, `deadlines.ts:74-77`, `:493-503`). It updates or removes only rows with `origin = 'generated'` that are still open (`:455`). It runs after an import commit for the clients the commit touched (`src/main/import/pipeline.ts:75-82`), on any change to a client's deadline facts (`listeners.ts`), and in the background a minute after start and every six hours (`src/main/ipc/compliance.ts:43-44`).

VAT returns come from the rules only when the client has an **active `vat` service and a `vat_stagger`** (`src/shared/domain/deadlines.ts:533-534`). The import supplies both from the workbook. Rows the import brings in keep `origin = 'imported'` and are never touched by the rules again.

### 23.2 Root causes

| Id | Cause | Kinds | Evidence | How shown |
|---|---|---|---|---|
| **DC-1** | **VAT periods text the importer cannot read becomes no stagger, so no VAT deadline is ever made.** The text is matched by a list of patterns that only accepts months in the stagger's own order (`mar.*jun.*sep.*dec`, `apr.*jul.*oct.*jan`, `may.*aug.*nov.*feb`). Calendar order ("Jan/Apr/Jul/Oct", "Feb/May/Aug/Nov"), "Jun/Sep/Dec/Mar", "Q1"–"Q3", "Quarterly - Mar" and a single month all fail. The text goes only into the client's notes ("VAT periods in the workbook: …"), and no finding is raised, so the preview is silent. | VAT | `src/main/import/adapters/master-workbook.ts:479`; `src/main/import/core/project.ts:126-139`, `:251`, `:255`; `src/shared/domain/deadlines.ts:533-534`; fixture covers only "Stagger 1 (Mar/Jun/Sep/Dec)" and "Monthly" (`tests/fixtures/workbook.ts:112-114`) | *Confirmed.* Of 51 realistic spellings, 22 mapped correctly, 24 were missed, 5 were wrong. In the pipeline, clients with "Jan/Apr/Jul/Oct", "Feb/May/Aug/Nov" or "Quarterly - Mar" ended with no stagger and no VAT deadline, and the Deadlines screen showed only the imported 2025 overdue row. |
| **DC-2** | **Wrong quarters from some spellings.** `\b1\b`, `\b2\b` and `\b3\b` match month numbers inside lists: "3,6,9,12" becomes stagger 3 (it is 1), "1,4,7,10" becomes 1 (it is 2), "2,5,8,11" becomes 2 (it is 3). `/annual/` is tested first, so "Stagger 1 – annual review" becomes annual. The rules then make returns for the wrong months, and the imported history (right months) never meets them, so both show. | VAT | `project.ts:126-132` | *Confirmed* (5 wrong cases; pipeline client "3,6,9,12" made Aug/Nov/Feb/May returns beside Mar/Jun history) |
| **DC-3** | **A VAT client with no active VAT service gets no VAT deadlines, and nothing says so.** Services come only from the `SVC_*` columns, and only for Y/YES/TRUE/1/X. "Yes - MTD", a tick or "Active" is ignored. A VAT number or a sheet of VAT periods never switches the service on. The rules' "cannot work out" note and the onboarding gaps check only clients that already have the service, so the client looks complete. | VAT | `master-workbook.ts:220-229`; `src/main/import/core/normalise.ts:88-95`; `master-workbook.vocab.ts:130-153`; `src/main/records/compliance/facts.ts:166`; `src/shared/domain/deadlines.ts:743-746`; `src/main/records/compliance/onboarding.ts:47`, `:144-145` | *Confirmed* (pipeline: stagger set, service blank or "Yes - MTD" → no VAT deadline, empty "cannot work out" box) |
| **DC-4** | **The stagger is never inferred from the workbook's own period ends, and contradictions are not flagged.** The VAT sheet's `PERIOD_END` dates show the quarter months exactly. They are imported as periods but never used to set or check the stagger. A blank or "TBC" first `STAGGER` cell wins (`??=`). | VAT | `master-workbook.ts:476-489` | *Confirmed* (blank stagger, period ends 31 Mar and 30 Jun → no stagger, no deadline) |
| **DC-5** | **The periods between the workbook's last row and a month ago never exist.** A generated row is made only when due within today − 31 days. A workbook last kept up, say, in mid-2025 leaves every quarter from then to September 2026 neither imported nor generated, and nothing fills them later: the window moves forward with today. The client shows its last historic row as overdue, then jumps to the current cycle. Whether those returns were filed is unknown to the app. | VAT, accounts, CT, CS, SA, payroll, re-declaration, CIS | `deadlines.ts:74-77`, `:455-458`, `:493-503` | *Confirmed* (workbook to 30 Jun 2025, imported 31 Oct 2026: quarters Sep 2025 – Jun 2026 missing) |
| **DC-6** | **Imported open history is never reconciled, and a calendar row still listed is imported open however old it is.** Only generated rows are updated or removed. The import archives only the calendar-driven kinds missing from `Deadline_Calendar`, and SA returns more than 365 days old. Everything else with no filing date comes in open. This is the "historic VAT due and others" the owner sees, and it never goes away. Part A's historic flag and sweep (§6, P5.2, P5.15) are the planned remedy. | all | `deadlines.ts:455`; `master-workbook.ts:672`, `:744-745`; `project.ts:216-219`; §1, §6, §9 (343 open imported rows past due in the real preview) | *Confirmed* |
| **DC-7** | **The default views hide the next period behind history.** Deadlines opens on "Next 30 days", but every overdue row is added to every window and sorted first. On 31 Oct 2026 a stagger-2 client's next return (quarter to 31 Oct, due 7 Dec) is 37 days away and a stagger-3 client's is 68 days away, so neither shows. Home's priorities (top 12, due within 7 days, overdue first) fill with history. The header, summary and overdue facet count history as overdue. | all | `src/renderer/src/screens/compliance/deadlinesState.ts:20`; `deadlines.ts:298-303`, `:322`, `:338`, `:378`; `src/shared/contracts/compliance.ts:44-48`, `:129`; `src/main/records/insights/home.ts:23-24`, `:75-114` | *Confirmed* (stagger 1: 4 made, 1 visible; stagger 2: 4 made, 0 visible; stagger 3: 5 made, 1 visible) |
| **DC-8** | **The year in progress is not made at all.** Rows are created only when **due** within 365 days. For a 31 March year end on 31 Oct 2026, the year ending 31 Mar 2027 has accounts due 31 Dec 2027, CT payment 1 Jan 2028 and CT600 31 Mar 2028, so none exists. SA 2026-27 (due 31 Jan 2028) likewise. This is by design (`01_PRD.md` §4.6, "a month back to a year ahead"), but it is what the owner reads as "not calculating the upcoming period". | accounts, CT, SA, P11D, payroll YE | `deadlines.ts:458`, `:494`, `:503` | *Confirmed* |
| **DC-9** | **Confirmation statements follow the incorporation anniversary, not the last made-up-to date.** The workbook's `LAST_STATEMENT_DATE` is read but never stored, and Companies House's `cs_last_made_up_to` / `cs_next_due` (stored by the daily check) are not facts. A company whose date moved gets the real imported CS and a generated one on the wrong date. Its next cycle is then wrong too. | CS | `src/shared/domain/deadlines.ts:509-530`; `master-workbook.ts:373`, `:395`; `src/main/db/migrations/1200_integrations/1201_companies_house.ts:35-37`; `facts.ts:40-42`, `:184-197` | *Confirmed* (fixture: 3 companies with an off-cycle generated CS) |
| **DC-10** | **The import never sets the services some kinds need, so they never recur.** There are no `SVC_*` columns for P11D, partnership return, trust return, CIS or MTD for Income Tax. The calendar's rows come in once and next year's are never made. | P11D, SA800, SA900, CIS, MTD | `master-workbook.vocab.ts:130-138`; `deadlines.ts:596-613`, `:639-649`, `:667-669` | *Confirmed* (fixture: P11D 2025-26 imported, no 2026-27) |
| **DC-11** | **Open CT payment and re-declaration calendar rows are dropped "for the rules" even when the rules cannot make them** (no CT service or year end; no duties start date). The import report says the rules will handle them. | CT payment, re-declaration | `master-workbook.ts:714-718`, `:829`; `deadlines.ts:475-476`, `:691-692` | *Confirmed* |
| **DC-12** | **One obligation shows twice when the rules key it to a register row.** Generated payroll year ends carry source `payroll:<scheme>` and re-declarations `pension:<scheme>`. Imported rows carry source `''`, so the unique key does not see them as the same deadline. | payroll YE, re-declaration | `deadlines.ts:441`, `:460`, `:502`; `src/shared/domain/deadlines.ts:619`, `:705`; `project.ts:325`; `0501_compliance.ts:79` | *Confirmed* |
| **DC-13** | A year end written without a year ("31 March", "31/03") is refused, which blocks accounts, CT, CT payment and annual VAT. The Companies House accounting reference date is not used as a fallback. | accounts, CT, VAT annual | `normalise.ts:49-80`; `master-workbook.ts:239`, `:417-421`; §9.1 (28 "something the rules need is missing") | *Likely* |
| **DC-14** | Working a period end back from a due date is a month out when the due date is not the 7th (a Direct Debit date, a typo). Accounts lose the month end (30 Sep due → 30 Dec, not 31 Dec). Such rows never meet the generated ones. | VAT, accounts | `master-workbook.ts:88`, `:91-112`, `:484-487`, `:719` | *Possible* (depends on the workbook's DUE_DATE habits) |
| **DC-15** | Self Assessment without the SA service ticked needs the register route "own agent". Only the exact words in `OWN_PRACTICE_WORDS` give it; any other spelling of the practice's name becomes "other agent". | SA | `src/shared/domain/deadlines.ts:577-579`; `master-workbook.vocab.ts:16`, `:155-162` | *Likely* |
| **DC-16** | A PAYE scheme with a blank RTI status is "unknown", which gives no payroll year end or CIS without `SVC_PAYROLL`. | payroll YE, CIS | `master-workbook.ts:525`, `:534-546`; `deadlines.ts:616-618`, `:649` | *Possible* |

**Most likely explanation of the owner's symptom, in order:** DC-1, DC-3 or DC-4 (no stagger or no service, so no VAT deadline is made at all); DC-7 (the next return exists but is out of view); DC-5 (the latest periods were never made); DC-6 (the history never clears). DC-8 explains why next year's accounts and CT are missing.

### 23.3 Ruled out

- **The Companies House check** cannot stop a live client's deadlines. It writes only `company_status`, and only "dissolved" makes a client no longer a client (`src/main/integrations/companies-house/watch.ts:363-383`; `src/shared/domain/client-status.ts:105-110`). Housekeeping: `companyStatus` is not in `DEADLINE_FIELDS` (`listeners.ts:18`), so a change waits for the six-hourly run.
- **The rules not running.** The commit runs them in the same transaction, and the background job runs every six hours (`pipeline.ts:75-82`, `ipc/compliance.ts:42-44`). A re-import that changes only services or registers waits for the job, because "touched" covers only client rows (`engine.ts:447-512`).
- **Imported and generated VAT rows clashing for the same period.** Both use source `''`, so the key matches and only one row exists (`tests/main/import/workbook.test.ts:175`). Duplicates arise only through DC-2 and DC-14.

### 23.4 Counting it on the practice's own database (owner, read-only)

The figures above come from scratch data. The real counts settle which causes matter and size the re-import. The database is SQLCipher-encrypted, so the owner runs these on a **restored backup copy**, never the live file, with a SQLCipher-capable tool and the key from the recovery sheet. Every query returns counts or the workbook's own stagger text, never a name. C6.18 builds the same checks into the app as a read-only *Deadline health check*, so this step is optional. `date('now')` is UTC; the app uses London time, so a count can differ near midnight. "Live client" below means `c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'`.

```sql
-- H1 (DC-1): live clients whose workbook VAT periods text could not be read, and the spellings
SELECT CASE WHEN instr(rest, ' · ') > 0 THEN substr(rest, 1, instr(rest, ' · ') - 1) ELSE rest END AS stagger_text, count(*) AS n
FROM (SELECT substr(c.notes, instr(c.notes, 'VAT periods in the workbook: ') + 29) AS rest
      FROM clients c WHERE c.vat_stagger IS NULL AND instr(c.notes, 'VAT periods in the workbook: ') > 0)
GROUP BY 1 ORDER BY 2 DESC;

-- H2 (DC-3): VAT number, stagger or VAT history on file, but no active VAT service
SELECT count(*) AS n FROM clients c
WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'
  AND (c.vat_number IS NOT NULL OR c.vat_stagger IS NOT NULL
       OR EXISTS (SELECT 1 FROM deadlines d WHERE d.client_id = c.id AND d.kind = 'vat_return' AND d.origin = 'imported'))
  AND NOT EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = 'vat' AND s.active = 1);

-- H3 (DC-4): no stagger, but the client's own VAT period ends settle it
SELECT count(*) AS n FROM (
  SELECT c.id, count(DISTINCT CAST(substr(d.period_end, 6, 2) AS INTEGER) % 3) AS residues, count(*) AS periods
  FROM clients c JOIN deadlines d ON d.client_id = c.id AND d.kind = 'vat_return'
  WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved' AND c.vat_stagger IS NULL
  GROUP BY c.id) WHERE residues = 1 AND periods >= 2;

-- H4 (DC-2): a stagger that contradicts the months of the imported VAT periods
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

-- H8 (DC-12, DC-14): two open rows for one obligation
SELECT a.kind, count(*) AS pairs FROM deadlines a
JOIN deadlines b ON b.client_id = a.client_id AND b.kind = a.kind AND b.id > a.id AND a.status = 'open' AND b.status = 'open'
 AND ((a.period_end = b.period_end AND a.source <> b.source) OR (a.period_end <> b.period_end AND abs(julianday(a.period_end) - julianday(b.period_end)) < 20))
JOIN clients c ON c.id = a.client_id
WHERE c.status NOT IN ('former_client','ceased','dissolved') AND lower(trim(coalesce(c.company_status,''))) <> 'dissolved'
GROUP BY a.kind;
```

Twenty further checks (year end missing, confirmation statement off the Companies House cycle, SA-registered people with no route, PAYE schemes that give nothing, CT evidence with no CT service, period ends worked back from a due date not on the 7th, and so on) are specified with C6.18. The record of a run goes to `PASSES.md` as counts only.

---

## 24. Making the current and next period appear without HMRC (target)

These fixes make every kind of deadline right from the workbook alone. HMRC (§27) then confirms VAT and Income Tax and replaces what it knows better. Each fix names the cause it closes and its task in C6.

1. **One stagger reader, in one place** (DC-1, DC-2; C6.1). A pure `parseVatStagger(text)` in `src/shared/domain/` reads every month name or number in any order and maps the set by month mod 3 (0 → stagger 1, 1 → 2, 2 → 3). It accepts "stagger N" and a bare N. It treats "Qn" and a single month as ambiguous unless the period ends agree (point 2). It matches "monthly" and "annual" only when no months are present. The importer, the paste import and the client form all use it. Text it cannot read raises a warning finding `vat_stagger_unreadable` on field `STAGGER`, so it shows in the preview and the data-issues register.
2. **The stagger from the client's own period ends** (DC-4; C6.2). After the VAT sheet and the calendar are read, the months of the client's VAT period ends settle the stagger: one residue across at least two periods gives that stagger; consecutive months give monthly; a single period end with the next 12 months later gives annual. Precedence, highest first: HMRC's obligations once connected (§27.3), then the period-end evidence, then the text. Where the text and the period ends disagree, the period ends win and a warning finding `vat_stagger_conflict` is raised.
3. **Services from evidence, not only from ticks** (DC-3, DC-10, DC-16; C6.3, C6.11). The `vat` service is running when the VAT sheet has a VAT number, a period ending in the last 15 months, or an open calendar VAT row, unless `SVC_VAT` is explicitly N or the client is no longer a client. Calendar P11D rows give `p11d`. A partnership or LLP with SA or partnership-return rows gives `partnership_return`; a trust likewise gives `trust_return`. A running scheme with CIS subcontractors gives `cis`. A scheme with employees in its latest year counts as running. `mtd_income_tax` comes from HMRC's MTD status once connected (§25.2), never guessed. Each derived service is an info finding, so the partner sees it in the preview. An `SVC_*` value the vocabulary does not know becomes an `unknown_value` finding instead of being dropped.
4. **Say what is missing** (DC-3; C6.4). The rules' "cannot work out" note gains "VAT number or VAT history on file but no VAT service (fix: services)". The onboarding gaps gain the same. Today both are silent unless the service is already on.
5. **Keep a calendar row unless the rules really make it** (DC-11; C6.5). An open CT-payment or re-declaration calendar row is dropped only when the rules will produce the same key: same service active, year end or duties date present, same period end. Otherwise it is imported, with a warning finding naming what to add.
6. **One row per obligation** (DC-12; C6.6). Before inserting a register-keyed row (`payroll:n`, `pension:n`), `applyFacts` adopts a stored row of the same kind and period end with source `''` when the client has exactly one such scheme. It sets that row's source rather than adding a second row.
7. **Confirmation statements from the last made-up-to date** (DC-9; C6.7). In order: Companies House `cs_last_made_up_to`, then the latest filed CS row's period end, then the workbook's `LAST_STATEMENT_DATE`, then incorporation. It reaches the rules as a new fact `csMadeUpTo` read from `ch_company_state` and `deadlines`, with no schema change. Accounts gain the same cross-check against Companies House's `accounts_next_due`.
8. **A year end needs no year** (DC-13; C6.8). `YEAR_END` accepts day and month alone. A company client with none falls back to the Companies House accounting reference date (`profile_json`), and the finding names the services it unblocks.
9. **Period ends worked back from a due date snap to the stagger or the year end** (DC-14; C6.9). Unknown stagger means a finding, not a guess.
10. **The practice's own name for "own agent"** (DC-15; C6.10). Taken from Firm details, matched by name key. A recent `SA_Returns` row (last two tax years) counts as evidence for the SA service.
11. **Fill the gap as history, not as work** (DC-5; C6.12, after P5.2). At the import commit, and from the deadline check, every period of a running service between the last imported period of that kind and today − 31 days is created **historic**: open, `historic = 1`, basis "Not in the workbook; outcome unknown". It is visible on the client file and dealt with by Part A's sweep (§6.4) or, for VAT and Income Tax, closed by HMRC's obligations (§27.3). Depends on OD-21 (b), the historic flag.
12. **Old open imported rows become history at import** (DC-6; C6.13). An open imported row due more than N days before the import day is imported historic. N is the owner's choice (OD-41), recommended 90. This extends P5.5.
13. **Show what is next, not what is old** (DC-7, DC-8; C6.14–C6.16).
    - *Deadlines*: Overdue becomes its own chip and its own section, never added into every window. Historic rows are excluded (P5.10). The default window becomes "Next 90 days".
    - *Client file*: a **Coming up** card projects the client's next 24 months from the rules (`deadlineOccurrences(facts, { from: today, to: today + 24 months })`). It is computed on the fly and never stored, so no count, overdue figure or notification changes. Every row is labelled *projected*, and *confirmed by HMRC* once §27 is live.
    - *Clients list*: a **Next deadline** column (the soonest open or projected row per client).
    - *Home*: priorities exclude history and keep slots for the next 7 days.
14. **Rerun the rules when a status changes** (§23.3 housekeeping; C6.17). Add `companyStatus` to `DEADLINE_FIELDS`. Add every client whose child rows a commit wrote to the touched set.
15. **The deadline health check** (§23.4; C6.18). A read-only channel and a panel (Compliance → Deadlines → *Health check*, managers) that run the H-checks of §23.4 and the twenty more, and give counts with a link to the filtered list. It runs before and after a re-import and every sync (§29).

**Healing the existing records.** The import engine's three-way merge fills a field that is blank in the app and replaces one whose value still equals the last import's snapshot (`src/main/import/core/engine.ts`, merge rules; `tests/main/import/workbook.test.ts:189-193`). So after C6.1–C6.5, **running the import again with the same workbook** sets the missing staggers and services, corrects wrong staggers nobody has edited by hand, and the rules then make the current and next periods. A value a person edited in the app is never overwritten; it shows in the preview as a conflict to choose.


---

## 25. What HMRC offers the practice

### 25.1 The catalogue, tiered

Release 1 is what HMRC will approve for production now, and what answers the owner's question about the latest and next VAT period. Release 2 is built and tested in the sandbox alongside release 1, and switched on in production only after HMRC's Software Developer Support Team (SDST) confirms access (§25.3, OD-31). "Later" waits for HMRC's availability or a separate decision. All are user-restricted with the practice's agent services account token unless marked **app** (application-restricted, client credentials) or **open**. Versions are the ones to pin in the `Accept` header (`application/vnd.hmrc.<v>+json`).

| Tier | API (version) | Powers in the CRM | Notes |
|---|---|---|---|
| **R1** | Agent Authorisation (2.0) | Relationship status per client and service (MTD VAT; MTD Income Tax main or supporting) with "checked at"; the *Request authorisation* wizard (creates the request, gives the client's link and a 21-day countdown); the request tracker (the CRM keeps its own history, because HMRC lists only 30 days); cancel; de-authorise; **a check of the identifiers held**: HMRC refuses a wrong VRN, VAT registration date, NINO or postcode with a named error | Not 1.0 (no de-authorise). Agent type is found by checking with `agentType=main`, then `supporting` (the response has no body). HMRC says fraud headers are not required here; send them anyway (KB §C1). REF agent-authorisation-api 2.0; KB §D2 |
| **R1** | VAT (MTD) (1.0) | **Open obligations** (the period now due to file and the period already running, with HMRC's start, end and due dates); filed periods with HMRC's **received** date (on-time or late); file a return (9 boxes, declaration, receipt); view a filed return (4 years, MTD era); liabilities and payments; penalty points, late-payment penalties and interest; customer information (effective registration date, Flat Rate Scheme) | Mandatory for approval: obligations and submit. Period keys are never shown. Ranges are at most 366 days. HMRC creates an obligation on the first day of its period. Fulfilment shows by the next morning (Tuesday or Wednesday after a Friday-evening filing). Sandbox data is canned for 2017–2019. REF vat-api 1.0; KB §E3 |
| **R1** | Check a UK VAT number (2.0) **app** | Check each client's VAT number at onboarding and periodically. A 404 means not registered or deregistered. The name and postcode returned are compared with the record and Companies House. Optional proof of the check (`consultationNumber`) with the practice's own VAT number as requester | The REF lists only a production server; whether it works in the sandbox is unverified. Accepts 9- or 12-digit numbers. KB §E8 |
| **R1** | Initiate payment (1.0) **app** | **Pay now** on a VAT liability or a Self Assessment balance: HMRC's own payment page opens in the browser with the amount filled in; the CRM tracks *started*, *completed* or *failed* until HMRC's ledger catches up | No money is handled. Whether an agent may start a client's payment this way is unverified (KB §E4 says agents pay VAT through the unauthenticated pay-online route); ask SDST. KB §G3 |
| **R2** | Self Assessment Individual Details (2.0) | MTD for Income Tax status per client for this year and **next** (`futureYears=true`): Mandated, Voluntary, Annual, Exempt, Dormant, with the reason; "not signed up" badge on `CLIENT_NOT_MTD_ENROLLED`; drives whether quarterly updates are expected and switches the `mtd_income_tax` service | Supporting agents: allowed. KB §F2 |
| **R2** | Business Details (2.0, reads) | Each self-employment and property business with its `businessId`, trading name, start and end dates, quarterly reporting type, latency ("reporting annually until …"; never the word *latent*), cash or accruals | Writes are later. Supporting agents: most reads. KB §F3 |
| **R2** | Obligations (3.0) | **The whole tax year's quarterly updates per business** and the tax return obligation, with HMRC's due dates and received dates; replaces the rule-made `mtd_update` rows | Due on the 7th from 2026-27 (the guide is inconsistent; HMRC's `dueDate` is the authority). Ranges at most 366 days. Fulfilment up to an hour after filing. KB §F3 |
| **R2** | Individual Calculations (8.0, read and in-year) | In-year estimate of Income Tax and NIC with the disclaimer; the calculation viewer; detecting HMRC corrections (a new `confirm-amendment` calculation) | **Main agent only.** 9.0 is sandbox-only "[test only]" and breaking (December 2026, TBC). KB §F6 |
| **R2** | Self Assessment Accounts (4.0, reads) | Balance: overdue, payable now, pending (the next payments on account) with due dates; payments and how HMRC used them; charge history; Income Tax penalties; coding-out status | **Main agent only.** Data since MTD sign-up only. KB §F7 |
| **R2** | Business Income Source Summary (3.0) | Year-to-date profit or loss per business, the only in-year profit figure a supporting agent may see | KB §F5 |
| Test | Hello World (1.0), Create Test User (1.0), Test Fraud Prevention Headers (1.0), Agent Authorisation Test Support (1.0, **open**), Self Assessment Test Support (1.0), legacy test stubs | *Test connection* in Settings; sandbox tools (development builds only); the fraud-header self-check and its CI gate; simulated client acceptance; repeatable Income Tax sandbox state | Never reachable in a packaged build or in production |
| Later | Income Tax filing: Self Employment Business 5.0, Property Business 6.0, BSAS 7.0, Individual Losses 7.0, Tax Liability Adjustments 1.0, CIS Deductions 3.0, the "Individuals …" additional-information family, Calculations final declaration and amendments | Quarterly updates, year-end adjustments, losses and the tax return through the CRM | Only if the practice files Income Tax through this product, and only after SDST confirms the market window (§25.3). Needs HMRC's minimum functionality standards in full (KB §F9) |
| Later | Self Assessment Assist (1.0), VAT Assist (from April 2027) | HMRC's messages on a draft, shown word for word and in order, then acknowledged | VAT Assist is alpha |
| Later | View Self Assessment Account (1.0) | **The only UTR-keyed Self Assessment account for non-MTD clients**: overdue, payable, pending (with dates), interest, payment history, up to 6 + 1 years | Sandbox-only today. Supporting agents refused. Add when HMRC moves it to production (KB §G2) |
| Later | Legacy SA pre-population: Individual Tax 1.1, Employment 1.2, Income 1.2, Benefits 2.1, National Insurance 1.1, Marriage Allowance 2.0 | "HMRC data to help complete the return" for non-MTD clients | Needs the SA-for-agents enrolment; whether an agent services account token works is unverified (KB §G1) |
| No | Push Pull Notifications; Individual Losses 6.0; customs, transit, excise, ISA, Relief at Source, IRR, Pillar 2, SDES and the rest | — | No in-scope API uses notification boxes, so sync must poll. **Unsubscribe the two sandbox-only Customs Declarations 2.0 subscriptions**: they block production credentials (KB §A6) |

### 25.2 The latest and the next period: what HMRC can and cannot give

| Obligation | Latest (now due, or just filed) | Next (already running) | After that | Source of truth |
|---|---|---|---|---|
| **VAT return** | HMRC: open obligation with start, end and due; or fulfilled with the received date | HMRC: created on the first day of its period, so present as an open obligation | Not at HMRC yet: **projected** from the stagger, replaced by HMRC's obligation on the first day of the period | HMRC for periods it holds; rules beyond |
| **VAT owed or paid** | HMRC liabilities and payments, after filing, next morning | Before filing, only the CRM's own draft 9-box figure | — | HMRC |
| **MTD Income Tax quarterly updates and tax return** | HMRC Obligations: the year's four quarters and the tax return obligation, from the start of April | Same (the whole year exists) | Next tax year: status from Individual Details `futureYears`; obligations appear in April | HMRC, with the rules as fallback before connection |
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
| Request every scope up front | One connection asks for the union of the release's scopes | KB §B7 |
| `Accept: application/vnd.hmrc.<version>+json` on every call; log `Deprecation`, `Sunset` and `Link` | Pinned per API; deprecation surfaced in Settings → HMRC | KB §B9, §B10 |
| **3 requests per second per application**, across every installation of every firm | Paced queue, back-off on 429; see §26.7 | KB §B12 |
| Fraud-prevention headers on every VAT and Income Tax call, by law; no placeholder values; an uncollectable value only after HMRC agrees | §26.4 | KB §C1–§C6 |
| Error format `{code, message, errors[]}`; evidence that errors are handled to the specification | One mapper from every documented code to a plain sentence and an action | KB §B11 |
| TLS 1.2+, no certificate pinning, no CORS (no call from the renderer) | Calls only from the main process, through `net.fetch` (follows the OS proxy) | KB §B1, §B14 |
| Encrypt tokens and personal data at rest; separate customers' data; role-based access; export and delete; **"You should not store customers' HMRC sign-in details"**; 72-hour breach reporting to HMRC and the ICO | §26.6; the vault conflict in §31 | KB §B18 |
| Period keys never shown to users | Stored, hidden in the data explorer, never in any channel's result | KB §E3 |
| HMRC's Income Tax wording ("Making Tax Digital for Income Tax", "quarterly update", "tax return"; never "crystallisation", "EOPS", "latent") | UI copy | KB §F13 |
| One production application per vendor, named after the organisation, with a privacy policy and terms URLs | Owner actions A5–A7 | KB §B15, §B17, §B19 |
| Sandbox application deleted after 6 months with no call; test users after 90 days unused | A1; a weekly sandbox regression (C13.6) keeps both alive | KB §A6, §B16 |
| **Income Tax market window**: "HMRC is no longer accepting production credential access requests for new 2026–27 quarterly update products, as the market window for these products has now closed." The banner also appears on the read-only Income Tax APIs | Release 2 is built in the sandbox; production waits for SDST's answer on read-only agent access and on 2027-28 (A4) | KB §F1; REF landing pages |

### 25.4 Mandatory texts (verbatim; held as constants in `src/shared/contracts/hmrc.ts`)

- **VAT return, agent** (shown before submission; `finalised: true` only after confirmation): "I confirm that my client has received a copy of the information contained in this return and approved the information as being correct and complete to the best of their knowledge and belief."
- **VAT return, business**: "When you submit this VAT information you are making a legal declaration that the information is true and complete. A false declaration can result in prosecution."
- **Income Tax tax return, agent** (later tier): "I confirm that my client has received a copy of all the information being filed and approved the information as being correct and complete to the best of their knowledge and belief. My client understands that they may have to pay financial penalties and face prosecution if they give false information."
- **Income Tax tax return, individual** (later tier; with HMRC's lead-in): "Before you can submit the information displayed here in response to your notice to file from HM Revenue & Customs, you must read and agree to the following statement by [the confirmation mechanism] I declare that the information and tax return I have submitted are (taken together) correct and complete to the best of my knowledge. I understand that I may have to pay financial penalties and face prosecution if I give false information."
- **In-year calculation disclaimer** (a disclaimer is mandatory; this is HMRC's suggested wording): "This calculation is only based on information HMRC have received about your income and expenses to {date}. This may change as we receive further information about you during the tax year."
- **Connect screen** (HMRC's requirement, the CRM's words): "Sign in with your agent services account user ID, not an old Government Gateway agent ID. HMRC asks you to use your agent services account to authorise software."
- **HMRC Assist** (later): messages shown word for word, in HMRC's order, then acknowledged; filing is never blocked.

---

## 26. Architecture (target)

### 26.1 Where it lives

The codebase's conventions win over the build brief's wherever they differ (the brief assumes `src/main/hmrc/`, an `IElectronAPI` type, zod, renderer stores, two-dot channel names and migrations with rollback; none of these exists or is allowed here).

- **Main process:** `src/main/integrations/hmrc/**`, owned by the integrations domain (`docs/DOMAINS.md`). `config.ts`, `settings.ts`, `platform.ts`, `oauth/{pkce,loopback,authorize,client-credentials,refresh}.ts`, `connections.ts`, `fph/{collect,encode,headers}.ts`, `http/{limiter,client,errors}.ts`, `api-log.ts`, `apis/*.ts` (one hand-written client per API, written against the REF, versions pinned), `relationships.ts`, `vat-return.ts`, `sync/{service,store,ledger}.ts`, `risk.ts`, `index.ts` (what other domains may call). Handlers in `src/main/ipc/hmrc.ts`, called from `registerIntegrationsHandlers()`, so `register-all.ts` is untouched.
- **Pure rules:** `src/shared/domain/hmrc/{identifiers,vat-return,hints,errors}.ts`: the 9-digit VRN for VAT (MTD) paths, box arithmetic in whole pence, the KB §E6 prompts, error code to sentence and action. Unit-tested without a network.
- **Contract:** `src/shared/contracts/hmrc.ts` (`HmrcContract`, `hmrcChannels … satisfies ChannelTable`), spread into the integrations contract, so `src/shared/ipc/contract.ts` and the preload are untouched. Channel names have one dot (`tests/contract.test.ts:51`): `hmrc.*`, `hmrcAgent.*`, `hmrcVat.*`, `hmrcItsa.*`, `hmrcPay.*`, `hmrcLog.*`, `hmrcSync.*`, `hmrcSandbox.*`. Inputs are checked with `src/main/ipc/input.ts`; no new dependency. Events in the integrations block of `src/shared/ipc/events.ts`: `hmrc.connectionChanged`, `hmrc.syncProgressed`, `hmrc.changed`.
- **Renderer:** `src/renderer/src/screens/hmrc/**` in the target layers from the first commit: a `use<Screen>.ts` hook, a `*View.tsx` presenter and a thin container (`CLAUDE.md`, *State Separation*). The Companies House screens are not copied, because they fetch inside the component.
- **Compliance stays the only writer of deadlines.** HMRC data reaches it through a registered fact source (§27.2), not through a second writer.
- **References stay the owner of authorisation records.** An exported `applyHmrcRelationship()` maps HMRC's request and relationship states onto `agent_authorisations` (method `asa_request`).
- **The vault is never imported by the HMRC module.** A boundary test enforces it (C7.19).

### 26.2 Connecting the practice's agent services account

1. A partner presses **Connect to HMRC** in Settings → HMRC and re-enters their password (`requireRecentReauth`, `src/main/auth/reauth.ts:68-75`).
2. Main builds the authorise URL (PKCE S256 verifier and challenge, a random `state`, the union of scopes, the registered redirect URI). It starts a one-shot listener on `127.0.0.1` and `::1`, port 8095, path `/hmrc-callback`, and opens the **system browser** at HMRC (`HmrcPlatform.openBrowser`, which opens only HMRC's two authorise URLs and a checked payment redirect). The structure copies the Microsoft 365 sign-in (`src/main/email/microsoft.ts:63-81`, `:148-229`). The differences: a fixed port and path, a 10-minute wait instead of 5, a client secret in the token request, and fallback ports 8096–8099 tried in order **if** the owner registers them on the hub (A3). A busy port gives "Port 8095 is in use by another program".
3. On the callback: check `state`; `error=access_denied` gives a friendly page and "HMRC sign-in was cancelled" in the app; otherwise exchange the code (with the verifier and secret) at once. The friendly page says "You can close this window and return to AETERNA CRM."
4. Store: the **refresh token sealed** with `field-crypto` (context `hmrc_connections.refresh_token`) on `hmrc_connections`, with the ARN, environment, the granted `scope` string, the grant's start (for the 18-month countdown) and the status. The **access token stays in memory only**. Tokens sealed under the database key open on any PC that holds the same key, which is what Part B's shared folder needs (§15.3, OD-26 (a)). Electron `safeStorage` would tie them to one Windows profile and force a reconnect after every move or restore, so it is not used.
5. Application-restricted calls (Check a VAT number, Initiate payment, test APIs) use a client-credentials token kept in memory for its 4 hours, with no refresh token.
6. **Several agent services accounts.** A practice with clients spread over two sign-ins holds two connections; each client's relationship records which connection is authorised. Using the wrong token gives 401, which the client treats as "check the relationship" (KB §B5).

### 26.3 Every call, in one pipeline (`HmrcClient`)

limiter (wait for a token) → token (memory, or refresh under the lock) → fraud headers for the call's connection method → `Accept` for the API → `AbortSignal` timeout (30 s) → send through `net.fetch` → map the result:

| Result | Handling |
|---|---|
| 2xx | Parse; capture `Deprecation`, `Sunset`, `Link`; write `hmrc_api_log` |
| 401 `INVALID_CREDENTIALS` | Refresh once under the lock, retry once; a second 401 means *Reconnect* |
| 400 `invalid_grant` on refresh | Connection `needs_reconnect`; notify partners and managers (`hmrc.reconnect`); stop the run |
| 403 `CLIENT_OR_AGENT_NOT_AUTHORISED` / `FORBIDDEN` | Re-check the relationship; mark the client *authorisation lost*; skip it |
| 403 `RESOURCE_FORBIDDEN` / `INVALID_SCOPE` | Configuration problem: stop the run, tell the partner (subscription or scope missing) |
| 404 `NOT_FOUND` / `MATCHING_RESOURCE_NOT_FOUND` | Often "no data": recorded per endpoint as *nothing held*, never as an error |
| 429 `MESSAGE_THROTTLED_OUT` | Exponential back-off with jitter (1 s, 2 s, 4 s … to 60 s); after five in a row, stop the run (resumable) |
| 500, 503 `SERVER_ERROR` / `SCHEDULED_MAINTENANCE`, 504 | Retry twice with back-off for reads only; never retry a **POST** blindly (§28: duplicate submission); then stop the run |
| Network error or timeout | As 503 for reads. For a submission, the outcome is *unknown* until obligations are re-read (§28) |

The API log keeps time, person, client, API, method, path template (no identifiers), status, error code, HMRC's correlation header if present, duration and deprecation. It never keeps a token, a body, a VRN or a NINO. It is read by managers and partners and exported like the audit log.

### 26.4 Fraud-prevention headers

| Connection method | When | Headers |
|---|---|---|
| `DESKTOP_APP_DIRECT` | Anything a person starts: connect, refresh now, request authorisation, file, pay | The 14 of KB §C3 |
| `BATCH_PROCESS_DIRECT` | The background sync (no person started it) | The batch set (no Multi-Factor, Screens or Window-Size) |

Which CRM user goes in `Gov-Client-User-IDs` for a batch call (the person who connected is proposed) is unverified: ask SDST (A4). If the product ever routes calls through a vendor server (OD-32 (b)), the method becomes `DESKTOP_APP_VIA_SERVER` and four more headers apply.

| Header | Collected from | Gap and what is done |
|---|---|---|
| `Gov-Client-Device-ID` | A UUID made once **per PC** and kept outside the data folder (Windows: `HKCU\Software\Bitopi\AETERNA CRM`, as the licence store does, `src/main/licence/store.ts:197-205`; elsewhere an outside file, `:232-236`) | Not the database's `install_id`: that moves with backups and the shared folder |
| `Gov-Client-Local-IPs`, `-Local-IPs-Timestamp`, `-MAC-Addresses` | `os.networkInterfaces()` immediately before each request | Virtual adapters included as HMRC asks; percent-encoded |
| `Gov-Client-Screens`, `-Window-Size` | Electron `screen` and the main window | — |
| `Gov-Client-Timezone` | The system offset (`UTC+00:00` / `UTC+01:00`) | — |
| `Gov-Client-User-Agent` | `os` plus the maker and model (Windows: `reg.exe`, as the licence code reads the registry; macOS: `sysctl hw.model`) | No new dependency |
| `Gov-Client-User-IDs` | `os=<OS user>&aeterna-crm=<CRM user id>` | — |
| `Gov-Client-Multi-Factor` | **Nothing today**: the CRM signs in with a password only (`01_PRD.md` GAP-06) | Omitted and logged, and HMRC's written agreement obtained through the missing-data procedure, **or** optional TOTP built first (OD-33) |
| `Gov-Vendor-License-IDs` | SHA-256 of the canonical active licence key (a new licence-domain export `currentLicenceHash()`) | On the trial there is no key: omitted and logged; production connection needs an entered licence (OD-37) |
| `Gov-Vendor-Product-Name`, `-Version` | `PRODUCT_NAME` (`src/shared/product.ts`) and the runtime version, percent-encoded | Never hard-coded |

Encoding follows KB §C5: US-ASCII, values percent-encoded and separators not, timestamps `yyyy-MM-ddThh:mm:ss.sssZ`. **A value that cannot be collected is omitted and the reason logged; nothing is ever sent as `null`, `undefined` or empty** (KB §C6). Settings → HMRC → *Diagnostics* calls the Test Fraud Prevention Headers API (`/validate`, and `validation-feedback` for `vat-mtd` and each Income Tax API) and shows each header's result. CI runs the same validation on every sandbox run (C13.6).

### 26.5 Environments

Sandbox and production are two separate profiles: base URLs, credentials, connections and the data they bring. **Every HMRC table has an `environment` column**, every query filters on the current one, and switching (partner, re-auth) never shows sandbox data as real. Every HMRC screen shows the environment badge and the connected agent account. Test tools exist only in development builds and only against the sandbox (the `dev.firstUser` pattern, `src/main/ipc/auth.ts:58-59`).

### 26.6 Data protection

- Tokens and the client secret are sealed with `field-crypto`, inside a SQLCipher database (KB §B18: "encrypt access tokens … at rest").
- The renderer never receives a token, the secret (only its last four characters), a period key or a raw HMRC body.
- Per-firm separation is by installation (one database per practice). Role checks are in main (§30.7).
- Export and delete: HMRC data is part of the client's record for export, and is deleted with the client (`ON DELETE CASCADE`), except filed-return receipts, which, like `hmrc_submission_log`, stop a client being deleted.
- The HMRC module never reads the vault (§31, item 4).
- A security incident process (HMRC ticket within 72 hours, ICO within 72 hours) goes in `docs/RELEASING.md` and the admin guide (C13.4).

### 26.7 The rate limit, honestly

HMRC allows **3 requests per second per application**, and one production application serves every installation of the product at every firm (KB §B12, §B15). A limiter in one desktop process can only pace that process.

1. Each installation paces itself at about **1 request per second sustained**, with bursts of at most 3 for a person's own action. A 300-client VAT practice with 5 reads per client needs about 25 minutes for a full sync, run in the background.
2. Each installation's first daily run is jittered across the morning.
3. Any 429 backs off for that installation.
4. Before the product is sold to more than a handful of firms, the owner asks HMRC to raise the application's limit (A4). If HMRC declines, a small vendor token-and-pacing service becomes necessary (OD-32 (b)).

This is recorded as a known limitation, not hidden.


---

## 27. Synchronisation and reconciliation (target)

### 27.1 The flow, and the one rule that keeps it safe

```
HMRC ─► hmrc_snapshots (exactly what HMRC returned, content hash, accepted / held / rejected)
      ─► circuit breaker (holds a mass change for a manager)
      ─► normalised rows (vat_obligations, itsa_obligations, …; never deleted, gone_since instead)
      ─► registerDeadlineFactSource()           ← a compliance registry, like registerOnboardingEvidence
      ─► DeadlineFacts.hmrc                      ← facts, read in one batch (no N+1)
      ─► deadlineOccurrences()   pure: HMRC-confirmed periods up to HMRC's horizon, rule-projected beyond it
      ─► planDeadlineChanges()   pure: match each occurrence to a stored row by slot; steps insert / update / rekey / close / supersede / remove / flag
      ─► applyFacts()            the single writer of deadlines, unchanged in role
      ─► audit_log ("Worked out … again"), data_issues (flags), notifications
```

**The rule:** `applyFacts` stays the only automatic writer of `deadlines`, whatever starts it: the sync, the six-hourly check, a client change, an import. HMRC data is a **fact**, like the year end or the pension register. So the six-hourly check and the sync always reach the same answer. Nothing HMRC returns can bypass the rules' tests, and turning HMRC off returns every deadline to the rules on the next check.

**No new origin value.** HMRC-confirmed rows are told apart by their rule, `vat.hmrc@<version>`, `mtd.hmrc@…` or `sa.hmrc@…`, not by a new `origin`. The `origin` CHECK (`0501_compliance.ts:67`) therefore never needs a table rebuild. A row HMRC creates is `generated`. An imported or manual row HMRC confirms keeps its origin and its key, so a re-import still finds it (`project.ts:342-345`). Bringing in the HMRC rules bumps `DEADLINE_RULES_VERSION` once; every open generated row's `rule` string is rewritten in one recheck, which is expected.

**Confirmed and projected periods side by side.** Up to the latest period end HMRC returned (its *horizon*), inside the window fetched in full, HMRC is the authority and the rule is not used. Beyond the horizon the rules project at the stagger, or at the stagger inferred from HMRC's periods when the record is blank or contradicts them. On the first day of each new period HMRC creates the obligation, and the projected row is adopted in place under the same key. For staggers 1, 2, 3 and monthly the keys are identical (month-end period ends, due = 1 month and 7 days; checked with the real rules). In the usual case, connecting HMRC therefore changes only the rule and the basis sentence of the rows the practice already sees.

**Slots.** A slot is the same client and kind, with the nearest period end within ±10 days, exact key first, matched one to one. For Self Assessment the slot is the tax year. VAT quarter ends are at least 89 days apart and month ends at least 28, so a match can never jump to the neighbouring period. Non-month-end periods (4-4-5 calendars) and calendar-quarter Income Tax periods are matched by slot, keyed by HMRC's end.

**What the engine is given** (`DeadlineFacts.hmrc`, pure, no timestamps, no period keys): per service a *feed* with a state (`ok`, `stale`, `not_authorised`, `insolvent`, `not_found`, `not_enrolled`, `no_obligations`), the window fetched in full in one accepted run (`complete`; null means *never remove anything*), and the obligations (start, end, due, open or fulfilled, received). The fact source returns only accepted rows of the active environment whose `identifier_fp` matches the client's current VRN or NINO, and only while the setting `hmrc.feedsDeadlines` is on. Off is **shadow mode** (§29.4). Sandbox rows never feed a packaged build.

### 27.2 Tables (integrations range 1210–1249, each *proposed*)

1201 and 1202 are taken and 1203 is reserved by P1.34, so HMRC starts at 1210. Every table is STRICT, carries `environment` with a CHECK (`sandbox`, `production`), and is described in `05_Schema.md` and the import dictionary in the same task (`CLAUDE.md`). Integrations tables may reference clients, users and deadlines; compliance never references integrations.

| Id | Table | Holds | Notes |
|---|---|---|---|
| 1210 | `hmrc_connections` | The agent services account grant: ARN, granted scopes, **sealed refresh token**, granted at, grant expires at (+18 months), last refreshed, status `connected` / `needs_reconnect` / `disconnected`, who connected, the refresh lease (owner, started) | The access token is never stored. One row per account; several accounts allowed (§26.2) |
| 1211 | `hmrc_api_log` | One row per HTTP attempt: time, environment, run, connection, user (null for batch), client, API and version, method, path **template**, status, error code, correlation id, duration, attempt, connection method, omitted headers, `Deprecation` / `Sunset`, test scenario | Never a token, body, period key, VRN or NINO. Dictionary: managers. Kept 24 months |
| 1212 | `hmrc_sync_runs` | The run ledger: trigger (`startup`, `daily`, `manual_all`, `manual_client`, `after_filing`, `reconnect`, `backfill`), PC name, started, heartbeat (every 30 s), finished, outcome (`running`, `completed`, `stopped`, `interrupted`, `held`, `shadow`), why it stopped, clients due and done, calls, throttled, server errors, added, closed, moved, superseded, removed, flagged, held, rules version, app version | Written at the start, finished in `finally`. A stale heartbeat is marked `interrupted` at the next start. Kept 400 days |
| 1213 | `hmrc_sync_client_results` | Per run, per client and service: outcome, error code, calls, obligations seen, the counts, and a **diff** (kind, period end, change, due and status before and after) | For the reconciliation report and shadow mode. Never holds period keys |
| 1214 | `hmrc_relationships` | What HMRC last said per client and service (`MTD-VAT`, `MTD-IT`): identifier fingerprint (a keyed HMAC, not a plain hash: a 9-digit VRN could be brute-forced), agent type, state (`unknown`, `ok`, `not_authorised`, `not_enrolled`, `insolvent`, `not_found`, `invalid_identifier`, `missing_identifier`, `no_obligations`), since, last attempt, last good, next check after, failures in a row, last error code | Changes are passed to the references domain (`agent_authorisations`) |
| 1215 | `hmrc_invitations` | Authorisation requests: HMRC's id, client, service, agent type, status, the client's link, expires on, created, updated | The CRM keeps the history; HMRC lists only 30 days |
| 1216 | `hmrc_snapshots` | The raw response per client, endpoint and window, with its content hash, parser version and state (`accepted`, `held`, `rejected`, `superseded`) | Unchanged responses write nothing. After a parser upgrade the stored bodies are parsed again without calling HMRC. Dictionary: never (holds period keys). Kept: latest accepted, latest held and the two before |
| 1217 | `vat_obligations` | Start, end, due, open or fulfilled, received on, **period key (hidden)**, first seen, last seen, gone since | Never deleted. Used to submit or view a return; the key is never in a DTO, basis, audit entry, notification or log |
| 1218 | `vat_liabilities` | Period from and to, charge type, original and outstanding (pence), due, seen dates | Never changes a deadline. Feeds the KB §E6 prompts, risk reasons and the *payment outstanding* badge |
| 1219 | `vat_payments` | Amount (pence), received on | HMRC does not link payments to liabilities |
| 1220 | `vat_penalties` | Active and inactive points, threshold, charges, late-payment penalties posted and estimated, details | Points at stake on open VAT rows; risk reasons |
| 1221 | `vat_customer_info` | Effective registration date, Flat Rate Scheme category and start | Previewed suggestions only (§27.3) |
| 1222 | `vat_returns` | Returns filed through the CRM: the obligation row, the 9 boxes (pence), payload SHA-256, the declaration text version and who confirmed it, processing date, form bundle number, payment indicator, charge reference | A receipt is kept like `hmrc_submission_log` (a client with one cannot be deleted) |
| 1223 | `hmrc_payment_journeys` | Initiate payment journeys: regime, reference kind, amount, journey id, status, started by, at | No card or bank data ever |
| 1224 | `itsa_status` | Status per tax year (Mandated, Voluntary, Annual, Exempt, Digitally Exempt, Dormant, No Status), reason, submitted on, qualifying income | — |
| 1225 | `itsa_businesses` | `businessId`, type, trading name, start and end, quarterly period type, latency | — |
| 1226 | `itsa_obligations` | Quarterly (per business) and tax return obligations: tax year, start, end, due, open or fulfilled, received | — |
| 1227 | `itsa_calculations` | Calculation id, type, tax year, triggered by, retrieved summary | Main agent only |
| 1228 | `sa_account_snapshots` | Balance and transactions, payments and allocations (summary plus details) | Main agent only |
| 1229 | `sa_penalties` | Income Tax penalty points and late-payment penalties | Main agent only |

Outside the range: compliance **0503 `deadline_historic`** (P5.2, Part A) is needed by the gap fill and the reconciliation, and clients **0413 `vat_registration_date`** if the owner chooses it (OD-35). There is no token table and no device table: the refresh token is a column on `hmrc_connections`, and the device id lives per PC (§26.4).

### 27.3 What maps where

| HMRC field | Goes to | Rule |
|---|---|---|
| VAT obligation `end` | `deadlines.period_end` (kind `vat_return`, source `''`) | The key. Standard periods equal the rule's key exactly; others match by slot |
| `start` | `period_start` | Stored as the civil date given, never through `Date` |
| `due` | `due_date` | **HMRC's date wins.** Rule `vat.hmrc`. Basis "VAT return for 1 Jul 2026 to 30 Sep 2026: due 7 Nov 2026 (HMRC's record)"; when it differs from the usual date, the basis adds "; the usual 1 month and 7 days gives …". Built only from HMRC's fields, never from sync times, so a repeat sync writes nothing |
| `status` F and `received` | `status = 'filed'`, `done_on = received`, note "HMRC shows this return received on {date}." | Closes an open row in the slot, clears `historic`, completes its reminders. Status O never reopens a filed or not-needed row; it raises a flag instead |
| `periodKey` | `vat_obligations.period_key` only | `#` percent-encoded as `%23`. `9999` (ceasing to trade) is a real final return. `0000` (transactions outside a period) is not a deadline (unverified) |
| The periods' lengths and end months | A suggested `clients.vat_stagger`, and the projection cadence | Two or more ~3-month periods sharing one end-month residue give stagger 1, 2 or 3. ~1-month periods give monthly. One ~12-month period gives annual, with the VAT year end taken from HMRC (not the accounts year end the rule assumes). Irregular periods give no value and no projection. Blank record: offer to fill it (previewed, audited). Disagreement: plan problem `vat_stagger_conflict` with **Set VAT periods to stagger n** (previewed). Never written automatically (OD-40) |
| `/information` effective registration date | Suggested `clients.vat_registered_on` (if 0413) and the VAT service's start | Previewed and applied by a person. A mismatch with a stored date is a warning, because it is the invitation's known fact |
| `/information` Flat Rate Scheme | Suggested `vat_scheme = 'flat_rate'` | Only when the scheme is blank or standard; otherwise flagged. Shows the first-year 1% discount reminder |
| Obligations returned at all | Suggested `clients.mtd_vat = 1`; VAT service check | If the VAT service is off: plan problem "HMRC has VAT returns for this client but the VAT service is off", with **Add the VAT service**. Not added automatically |
| Liabilities, payments, penalties | Their tables | Never change a deadline's status |
| Income Tax status per year | `itsa_status`; suggested `mtd_income_tax` service | Mandated or Voluntary: HMRC quarterly obligations expected, service suggested on from 6 April. Otherwise: no quarterly updates that year; suggestion to switch the service off. `CLIENT_NOT_MTD_ENROLLED`: state `not_enrolled` |
| Income Tax quarterly obligations (per business) | One `mtd_update` row per quarter slot: start = the earliest start, end = the latest end, due = the earliest open due | The slot is fulfilled only when every business in it is, with `done_on` = the latest received date. Basis "MTD quarterly update for 6 Apr 2026 to 5 Jul 2026 (2026-27): due 7 Aug 2026 (HMRC's record, 2 businesses, 1 received)". **Never pass a calendar-quarter end to `mtdUpdateDue()`**: it gives 7 Jul for 30 Jun, while HMRC keeps 7 Aug (KB §F3). Projections stay on the standard quarters |
| Income Tax tax return obligation | `self_assessment`, period end 5 April, keyed by tax year | Rule `sa.hmrc`; same key as the rule `sa.31jan`; only for years with status Mandated or Voluntary |
| Agent type | `hmrc_relationships.agent_type` | Supporting agent: obligations and status are fed; Calculations and SA Accounts are not called; the SA row says "filed by the client's main agent" |
| A VRN or NINO | The request path only | VRN: `checkVatNumber`, strip `GB`, send 9 digits. XI, 12-digit and GD/HA forms are not sent (state `invalid_identifier`, unverified behaviour). NINO opened only in main. Neither is ever logged |

### 27.4 Reconciliation rules

| Situation | Outcome | What the person sees |
|---|---|---|
| HMRC open; no local row in the slot | Insert open, rule `vat.hmrc`, HMRC's dates, the client's assignee, **whatever its due date** (HMRC says it is outstanding, so the 31-day lookback does not apply) | A new row with an **HMRC** chip and "as at {time}"; overdue if HMRC's due date has passed |
| HMRC open; local open row with the same key | Adopt it: due, basis, rule and start from HMRC where they differ (one "moved" line). Origin, assignee, notes and reminders kept | The same row, now with the HMRC chip |
| HMRC open; local open **generated** row in the slot, different period end | Rekey in place, keeping the id and assignee | Period dates change to HMRC's; the audit says "moved" |
| HMRC open; local open **imported or manual** row in the slot, different period end (e.g. DC-14) | Close the imported row as not needed, "Replaced by HMRC's record of this period ({start}–{end})", and insert HMRC's. An imported key is never changed, so a re-import still matches it | One live row; the workbook row in Done with the reason |
| HMRC fulfilled; local **open** row in the slot (generated, imported or historic) | Close it: filed, `done_on` = received, by nobody, note "HMRC shows this return received on {date}.", historic cleared, reminders completed | **This clears the stale history the owner sees (DC-6) for every connected VAT client.** Home, overdue and header counts go down |
| HMRC fulfilled; no local row; period end on or after the history start (default today − 24 months, OD-40) | Insert as filed | **This fills the gap (DC-5) with known outcomes** |
| HMRC fulfilled; local row filed | Nothing | "Filed 3 Nov · HMRC received 5 Nov", marked late when received is after due |
| HMRC open; local row filed, past due, filed at least 4 days ago (VAT latency; 1 day for Income Tax) | Never reopened. Warning `hmrc_still_open`, the assignee told; resolved when HMRC shows it received | "Marked filed here on 2 Nov, but HMRC still shows this return outstanding (as at 9 Nov). Check the submission." |
| HMRC open; local row not needed | Nothing; error `hmrc_open_not_needed` | "HMRC expects this return" |
| Local open row; **no HMRC obligation** in its slot, inside the window fetched in full | Generated row removed (as the rules already do when a basis goes), audit "HMRC has no VAT period ending …". Imported or manual row kept, warning `hmrc_no_obligation` | "HMRC has no return for this period: mark it not needed, or check the VAT number." |
| Local open row older than the fetched window | Unchanged; a candidate for the historic sweep | — |
| Stagger on the record contradicts HMRC | HMRC wins to its horizon; projection beyond at HMRC's cadence; plan problem with the previewed fix | "HMRC's VAT periods end Jan, Apr, Jul, Oct; the client record says Mar, Jun, Sep, Dec." |
| Stagger blank (DC-1, DC-4) | Projection at the inferred stagger; offer to fill | Current and next periods appear at once; "Save stagger 2 to the record?" |
| Irregular periods | Keyed by HMRC's end; no projection | "Next period: HMRC adds it on {end + 1 day}" |
| Annual accounting | HMRC's row and due date; projection on HMRC's VAT year end | A note when the VAT year differs from the accounts year |
| 403 `RULE_INSOLVENT_TRADER` | Snapshot not replaced; state `insolvent`; last accepted obligations still used, nothing removed; managers told; next check in 30 days | Red "HMRC: insolvent trader"; deadlines stay, noting the insolvency practitioner may now file |
| 403 `CLIENT_OR_AGENT_NOT_AUTHORISED` / `FORBIDDEN` | State `not_authorised`; no snapshot change, no removals; feed `stale`; earlier closures stay; retry in 7 days or when a request is accepted; references updated | "Not authorised at HMRC for VAT since 2 Nov. **Request authorisation**"; chips read "as at {last good sync}" |
| 404 for VAT obligations | State `not_found`; data issue; optionally Check a UK VAT number to tell deregistration from a wrong number; a previewed suggestion to end the VAT service at HMRC's last period end; nothing removed | "HMRC has no VAT record for this VAT number. Deregistered, or a wrong number?" |
| VRN missing or invalid; 400 `VRN_INVALID` | No call; state recorded; retried when the number changes | The onboarding gap "VAT number"; coverage reason "No valid VAT number" |
| HMRC has VAT obligations; VAT service off | No VAT deadlines (only active services count); plan problem | **Add the VAT service** |
| Income Tax: not signed up, or Annual / Exempt / Dormant | No HMRC quarterly feed; if `mtd_income_tax` is on, the rule projection stays with a plan problem; SA from the rule | "Not signed up for Making Tax Digital for Income Tax (HMRC, as at …)" |
| Income Tax: supporting agent | Obligations fed; no Calculations or SA Accounts | "Supporting agent" chip |
| Income Tax: every business reporting annually (404 `NO_OBLIGATIONS_FOUND`) | Feed `no_obligations` for the year; projections suppressed | "Reporting annually until {date}" (never *latent*) |
| Two open rows for one obligation (DC-12, DC-14) | Once HMRC confirms the slot, one survives; the others superseded (imported) or removed (generated). Without HMRC: flag only | One live row per period |
| HMRC stops listing an obligation it listed before (complete, accepted fetch) | `gone_since` set; the open local row kept and flagged `hmrc_obligation_withdrawn`; never deleted automatically | "HMRC no longer lists this period (since 8 Nov). Check before filing." |

All flags are data issues raised and resolved inside `applyFacts` with the dedupe prefix `hmrc:<clientId>:` (`raiseIssue` / `resolveIssuesNotIn`, `src/main/access/issues.ts:41`, `:91`), so every trigger agrees and a flag clears itself when the cause goes.

### 27.5 When it runs, and how fast

The job `integrations.hmrcSync` is registered from `registerHmrcHandlers()` (`src/main/jobs.ts`; runs never overlap). Its first look is 3 minutes plus 0–10 minutes of jitter after start, then once an hour, each look taking the clients that are due.

| Trigger | What | Connection method |
|---|---|---|
| **Refresh from HMRC** on a client file (staff, own clients) | That client now; at most once every 5 minutes per client; the diff is returned and shown | `DESKTOP_APP_DIRECT` |
| **Daily**, in the background | Every connected client whose last good sync is over 20 hours old | `BATCH_PROCESS_DIRECT` |
| **After filing** | When a VAT, quarterly-update or SA row is marked filed for a connected client (or the CRM files it): check again the next working day at 07:30 (VAT) or 65 minutes later (Income Tax), daily until HMRC shows it received or 5 working days pass (then `hmrc_still_open`) | Batch |
| **Catch-up at start** | If the last completed run is over 20 hours old or was interrupted, the first look takes everything due | Batch |
| **Sync every client now** (managers) | Everything due | Person-started |
| **History at first connection** | Four 366-day fulfilled windows per VAT client (4 years), lowest priority, at most 50 clients a day | Batch |

Calls per client:

- **VAT, daily:** obligations `status=O` (every open obligation; dates optional) and obligations for today − 365 to today (fulfilment).
- **VAT, weekly:** customer information.
- **VAT liabilities and payments:** daily while an obligation fell due in the last 45 days or a liability is outstanding; otherwise weekly.
- **VAT penalties:** weekly, or daily while points are above 0 or a late-payment penalty is accruing.
- **Income Tax (R2):**
  - status for this year and next: weekly, and daily from 6 to 30 April;
  - businesses: weekly;
  - this year's quarterly obligations: daily;
  - the tax return obligation: weekly, and daily through January.

**Order:** clients with an HMRC-kind row due within 14 days or past due at HMRC; then those waiting for confirmation after filing; then never-synced; then the oldest last good sync. **Limits:** a run stops at 600 calls or 60 minutes, and the rest stays due; at most 8 calls per client per day. Background pacing is one request every 1.1 s through the shared waiting bucket, which always keeps one token for a person's own action. **Per client:** all calls first, then **one short transaction**: store snapshots, run the breaker, upsert the normalised rows, `regenerateDeadlines(db, clientId, { actor: HMRC_ACTOR })`, write the client's result row. Nothing is held across an `await`.

**Nothing runs** while the licence is read-only (except storing a rotated refresh token, without which the 18-month grant is lost), without the lease on a shared folder (C1.2), while the connection needs reconnecting, or when the database health gate fails (§29.1).

---

## 28. Failproofing: what can go wrong, and what the product does

| Failure | Detection | Handling | Test |
|---|---|---|---|
| **Refresh race** (refresh tokens are single-use; parallel refreshes fail) | 400 "Refresh operation is already in progress", or `invalid_grant` straight after another refresh | One async lock per connection: every caller shares one refresh promise. Refresh 5 minutes before expiry. The new refresh token is sealed and written synchronously as soon as it arrives, before the new access token is used. "Already in progress": wait 2 s, read the row again. (The Microsoft 365 code has no lock, `email/service.ts:349-366`; it is not copied as is.) | 20 concurrent calls with an expired token make exactly one token request; the stored token is the last issued |
| Crash after HMRC issued a new refresh token but before it was saved | Next refresh gives `invalid_grant` | Window minimised by the synchronous write; connection `needs_reconnect`; `hmrc.reconnect` to partners and managers; sync stops; cached rows and deadlines stay, labelled "as at" | Fake token endpoint rotates and the save throws: next start shows *needs reconnect*, deadlines unchanged, no error dialog |
| The 18-month grant expires | `grant_expires_at`; `invalid_grant` | Warnings at 60, 30 and 7 days; then *Reconnect* (partner, password, HMRC 2SV) | Injected clock at +17 and +18 months |
| Authority revoked; scope missing; application not subscribed | 401 after a fresh refresh; 403 `INVALID_SCOPE`; 403 `RESOURCE_FORBIDDEN` | Reconnect; reconnect with the union of scopes; stop all sync and tell the vendor. **None of these ever marks a client "not authorised"** | One fixture per code: the run stops, no relationship row changes |
| **429 throttling** (3 rps per application, shared by every firm) | Counted per call and per run | Expected, not an error. Full-jitter back-off (2 s base, 120 s cap, 5 tries); then the client stays due, not failed. Over 20 in a run: stop and reschedule 30–90 minutes later. Daily start offset by a stable hash of the device id. Capacity (estimate): about 86,400 calls in an 8-hour day for all firms; a 300-VAT, 100-ITSA practice needs about 1,000 a day, so contention starts at roughly 80 such firms: the limit must be raised with HMRC before a wide release (A4) or a vendor relay built (OD-32) | Fake clock: never more than 3 calls in a second. Fake HMRC answering 429 to half the calls: run completes, every client synced or still due, no deadline touched for a client put off |
| 5xx and maintenance | Status and code | `SCHEDULED_MAINTENANCE`: stop, retry in 60 minutes. 500/502/504: retry twice (reads only), then mark the client *error* and move on. Five failures in a row stop the run. Snapshots and deadlines never change on these | Fixture sequences; deadlines checksum unchanged |
| Network, proxy or TLS loss mid-run | `net.fetch` rejects; 30 s timeout | A client's results commit only after all its calls answer, so nothing is half-written; the rest stay due | Fake fetch throws at client 7 of 20: 1–6 committed, 7–20 due, the next run resumes at 7 |
| The app quits mid-run | Stopping flag; a run with no finish and an old heartbeat | Commits per client; the due list ordered by last good sync is the resumable cursor; the old run is marked *interrupted*, not reported as a problem | Stop during client 5: next start marks it interrupted; nothing half-written |
| Clock skew, time zone, the clocks changing | HMRC's `Date` header against the local clock | Over 5 minutes: warning; over 24 hours: no sync. All comparisons on London civil dates; token expiry on a monotonic clock; liabilities "to" = today in London, retried with yesterday on `DATE_TO_INVALID` | 29 Mar and 25 Oct at 00:30 UTC; a clock 2 days fast refuses |
| Partial or malformed data | A hand-written parser per endpoint | Snapshot *rejected*, previous accepted kept. Obligations use only a complete pair (open plus the fulfilled window) from one run; a missing half means no removals. A liabilities failure never blocks obligations | One obligation missing `due`: snapshot rejected, deadlines unchanged, issue raised |
| **HMRC is slow to show a filing** (next morning; Tuesday or Wednesday after a Friday-evening filing; Income Tax up to an hour) | Local filed date against HMRC's open | Grace: 4 days for VAT, 1 for Income Tax, before `hmrc_still_open`. A filed row is never reopened | Filed Friday, still open Saturday–Monday: no issue; still open Thursday: issue |
| **A submission's outcome is unknown** (timeout after POST /returns) | No response, or 5xx after sending | Never re-posted automatically. The row shows *Submission outcome unknown*; obligations are re-read at once and hourly; `DUPLICATE_SUBMISSION` on a manual retry is read as *already filed* and the receipt is fetched with View return | Fake POST times out after HMRC "accepted": no second POST; next read shows fulfilled; receipt stored |
| Two PCs sync one database (Part B's shared folder) | Another PC's running run with a fresh heartbeat; the lease file | Production HMRC on a shared folder needs the C1.2 lease: only the lease holder syncs and refreshes tokens; a second run refuses to start | Two sync instances on one file: the second refuses, exactly one refresh |
| Database locked or busy | `SQLITE_BUSY` | Short per-client transactions; on busy the client is put off to the next run | A second connection holds a write lock: client put off, run continues |
| Rules or parser version changes | `DEADLINE_RULES_VERSION`; `parser_version` | A rules bump rewrites `rule` on open generated rows in one recheck (one audit entry per client). A parser bump re-parses stored bodies without calling HMRC | Bump in a test: only `rule` changes; the second run changes nothing |
| An HMRC API version is deprecated | `Deprecation` / `Sunset` / `Link` captured | Partners told once per API version; Settings → HMRC diagnostics shows the date; the weekly sandbox regression catches breaking changes | A fixture with the headers gives one notification |
| Sandbox and production mixed up | `environment` on every table, with a CHECK | Every read filters on the active environment; sandbox never feeds a packaged build (its canned 2017–2019 data would otherwise add or close real deadlines); switching shows a dry run of how many deadlines would return to the rules | Sandbox rows present, production active: facts empty |
| A fraud header cannot be collected | Each collector returns a value or a reason | Omitted, never a placeholder; listed in the API log and diagnostics; the call goes ahead; validated in CI | A collector throws: header omitted and logged, call made |
| A client's VRN or NINO is corrected | Fingerprint no longer matches | Old rows stop feeding; the client is checked again; any mass return to the rules goes through the breaker | Change the VAT number: old obligations stop feeding |
| A backup is restored, or the folder moved | `invalid_grant` on the first refresh; old snapshots | *Needs reconnect* is an expected state, not an error; the next sync refreshes; the device id is per PC | After a restore: needs reconnect, no error dialog, deadlines unchanged |
| **A mass change** (an HMRC outage returns 404 or empty lists for many clients; wrong environment; a bug) | Before applying, the pure planner counts destructive steps (close, supersede, remove) per client and per run | **Circuit breaker.** A client whose plan would remove or supersede more than 3 rows and more than half of its open rows of the synced kinds is held. So is a run with more than 100 destructive steps or more than 20% of open synced rows. The snapshot stays *held*; nothing changes; managers get `hmrc.changesHeld` with the diff to accept or reject. Removals can only happen inside a window fetched in full | 30 of 40 clients return 404: nothing applied; outcome *held* |
| The workbook is imported again after a sync | An imported row lands in a slot HMRC already holds | Imported rows keep their key, so the import still matches; a row for a period whose key HMRC changed comes in new and the next check supersedes or flags it | Import, sync, import: one live row per period |
| Licence read-only | `writeRefusal()` before and after each call | Nothing written, except the rotated refresh token | Read-only: no snapshot rows, token saved |
| The loopback port is in use, or a firewall blocks it | `EADDRINUSE`; no callback within 10 minutes | Try the registered fallback ports in order (A3); else "Port 8095 is in use by another program"; a timeout says what to check | Port held by a test server: next port tried; none free: the message |
| HMRC's sign-in is cancelled or refused (`error=access_denied`) | The callback's `error` | A friendly page and "HMRC sign-in was cancelled"; nothing stored | Callback with `error=access_denied`: no connection row |
| The wrong agent services account for a client (agencies with several sign-ins) | 401 or 403 for that client only | Check the relationship under each connection; record which one is authorised | Two connections, client on the second: first gives 403, the second is used |

---

## 29. Proving the database works and is being updated (verification)

### 29.1 Before every run: the database health gate

`PRAGMA quick_check` before every run. `PRAGMA integrity_check` (as restore does, `src/main/backup/restore.ts:138`) before the first production sync and weekly. `PRAGMA foreign_key_check`. The applied migrations (`src/main/db/migrate.ts:60-63`) equal the shipped list exactly: at the head, none unknown. The journal mode is WAL on a local folder and DELETE on a network root (§15.3). **Pass:** all "ok", no rows, lists equal, mode as expected. Otherwise the sync does not start, the status says "The database check failed: …" and partners are told.

### 29.2 The deadline engine works today, without HMRC

- `tests/shared/compliance/deadlines.test.ts` (35/35 pass at `644cfa6`) and `tests/main/compliance/deadlines.test.ts` (21/21 pass under the Electron runtime), including "changes nothing, and writes nothing to the audit log".
- On the real database: a partner runs **Recheck all**; the counts are recorded; a second Recheck returns 0 added, 0 removed, 0 updated.
- The audit log shows a `deadlines.regenerate` pass at least every six hours while the app is open.
- The query "VAT service and stagger present but no open VAT return due from today" returns 0.
- After a rules change: no open generated row carries an older rules version.

### 29.3 Data readiness, before sync is switched on (counts only)

The §23.4 checks plus:

- live clients with the VAT service and no valid VRN;
- `mtd_income_tax` on with no NINO;
- VAT clients with no VAT registration date (if 0413 is chosen);
- postcodes missing where Income Tax requests will need them.

Recorded as a pass in `PASSES.md`. **Pass:** every blocking count is fixed, or accepted by the owner in writing, before `hmrc.feedsDeadlines` is turned on.

### 29.4 Shadow mode: HMRC compared before it may change anything

With `hmrc.feedsDeadlines` off, every sync runs the planner with and without the HMRC facts and stores the difference (outcome `shadow`). Settings → HMRC shows **What HMRC would change**, client by client. The owner compares at least 20 clients with the agent services account (client list, VAT periods, due and received dates). **Pass:** every planned close, supersede and remove has a reason, and the owner signs off. Only then is the flag turned on (OD-42).

### 29.5 After each run: the reconciliation report

- The run's counts: added, closed as received, moved, superseded, removed, flagged, held.
- The per-client diffs.
- An **invariant** check: every accepted, current production VAT obligation ending on or after the history start has exactly one `vat_return` deadline in its slot whose status agrees (open with open; fulfilled with filed and a filed date), or an open data issue explaining why.

**Pass:** 0 violations; the run totals equal the sum of the client rows; clients done plus clients still due equal clients due.

### 29.6 A second run changes nothing (idempotency)

Run the sync again on identical responses (in production: the next run when HMRC has not changed), then a full Recheck. Compare a checksum over the deadlines (SHA-256 of `id|kind|period_end|due_date|status|basis|rule|done_on` in id order). **Pass:** every client *unchanged* (same content hash), 0 deadline writes, 0 new regenerate audit rows, Recheck all zeros, the same checksum.

### 29.7 Coverage: every client has its latest and next period, or a reason

`deadlineCoverage(db, now)` (read-only, compliance) runs over every live client and every kind its services and registers produce. *Latest* is the most recent period ending on or before today, any status, history excluded. *Next* is the first open period ending after today, stored or projected (§24, item 13). Each is labelled **HMRC**, **rule**, **import** or **manual**; a missing one carries the reason from the plan problems or the HMRC state. It is a tile in Settings → HMRC and a panel in the deadline health check. **Pass:** 0 clients with neither latest nor next nor a stated reason. For every connected VAT client, latest and next are HMRC-confirmed, or the next is "projected beyond HMRC's latest period".

### 29.8 People can see it

- Every HMRC-sourced value on screen carries **"as at {time}"**. HMRC-confirmed rows have the HMRC chip; projected rows say *Projected*.
- The Settings → HMRC status line: "Synced 312 of 318 clients at 07:42; 14 added, 9 closed as received, 2 moved, 3 need a look".
- A run-finished notification, `hmrc.syncFinished`, goes to managers, deduped on the finish time. Its severity is info when nothing changed, warning with flags, and danger when the run stopped or held changes (the §16.3 pattern). A toast shows when progress ends.
- Staleness alarms:
  - a client is amber when connected and its last good sync is over 72 hours old;
  - managers get `hmrc.stale` when the last completed run is over 36 hours old, more than 10% of clients are stale, or the connection needs reconnecting;
  - grant-expiry warnings at 60, 30 and 7 days.
  - Each alarm completes itself after the next good run.

### 29.9 Tests that prove the sync, with no network

- **Scenario matrix.** Fixtures are recorded once from the sandbox for each VAT obligations scenario and replayed through the sync into a migrated test database. The clock is set inside the sandbox's canned 2017–2019 data. Half the cases give the record the opposite cadence.

  | Scenario | Expected |
  |---|---|
  | `QUARTERLY_NONE_MET` | 4 open HMRC rows, the next period projected |
  | `QUARTERLY_ONE_MET` … `FOUR_MET` | n filed with the received date, 4 − n open |
  | `MONTHLY_*_MET` | Likewise, with `vat_stagger_conflict` when the record says quarterly |
  | `MONTHLY_OBS_nn_OPEN` | Earlier months filed, month nn open |
  | `*_OBS_*_FULFILLED` | All filed; only the projection open |
  | `MULTIPLE_OPEN_*` | 2 open |
  | `OBS_SPANS_MULTIPLE_YEARS` | Keyed by HMRC's end, no projection |
  | `INSOLVENT_TRADER` | 0 writes, an issue |
  | `NOT_FOUND` | 0 writes, an issue |

  Synthetic 401, 403 (another test user's VRN), 429 and 503 are added. Every scenario runs twice; the second run must be *unchanged*. Exact counts are written against the recorded fixtures.
- **Fault injection.** Each row of §28 has its test in CI, with a fake HTTP layer and an injected clock.
- **No leaks.** A test scans the audit log, API log, notifications, data issues and the app log for tokens, the secret, the sandbox's known period keys, VRNs and NINOs, and must find none.
- **The weekly live sandbox regression** (KB §B10, §B15), as a scheduled CI job that never touches production. It connects as a test agent with an organisation test user and reads obligations, information and liabilities. It validates the fraud headers (`/validate` and `validation-feedback` for `vat-mtd`) and expects VALID_HEADERS or only the agreed omissions. It also keeps the sandbox application and its test users alive (§25.3).

### 29.10 Manual acceptance script (sandbox), recorded as a pass

1. Settings → HMRC: Sandbox; connect as a test agent (also try **Do not grant**).
2. Create an organisation test user with `mtd-vat`; request authorisation; accept through Agent Authorisation Test Support.
3. Give a client the VAT service and that VRN, with no stagger.
4. **Refresh from HMRC** with each scenario from the development picker; check Deadlines, the chips, the HMRC tab and the coverage tile.
5. Mark a period filed: no "still open" issue within the grace period.
6. Revoke the grant on HMRC's applications page: the next call prompts *Reconnect*; reconnect.
7. Switch environment: the dry-run warning appears.
8. Close the app mid-run, reopen: the run resumes.

### 29.11 Production pilot

Shadow mode on 5 real clients, then apply on 5, then on 25, then everyone. At each step, compare open and received periods and due dates with the agent services account. **Pass:** a 100% match, or every difference explained, before the next step.


---

## 30. Screens (target)

### 30.1 Settings → HMRC (section `hmrc`, managers and partners; the `02_AppFlow.md` §12 form)

| Aspect | Detail |
|---|---|
| Header | The environment badge (**Sandbox** amber, **Production** green), the connected agent account, "as at" of the last run |
| Connection card | Status (*Connected*, *Needs reconnecting*, *Not connected*), the agent reference number, scopes granted, "Authority ends on {date}" (18 months), who connected and when. **Connect to HMRC** / **Reconnect** (partner, password re-entry; the agent services account notice of §25.4 above the button). **Disconnect** forgets the tokens here and says "To withdraw the authority at HMRC as well, use HMRC's *Manage authority* page", with the link (KB §B5) |
| Credentials | Client ID; client secret as "ends …1234" with **Replace…** (partner, re-auth); the environment switch (partner, re-auth, with the dry-run count of §28) |
| Sync | The status line (§29.8); **Sync every client now**; **HMRC may update deadlines** (the `hmrc.feedsDeadlines` switch: off is shadow mode, partner); **What HMRC would change** (shadow diff); **Held changes** (accept or reject, partner) |
| Coverage | The tile of §29.7, with a link to the clients missing a latest or next period |
| Diagnostics | **Test connection** (open, application and user checks with Hello World); **Check the fraud-prevention headers** (each header's result from HMRC's test API); deprecation notices with their dates; requests and 429s today |
| API log | Filterable list (date, API, status, error code, client); export (allowed while read-only) |
| Loading / empty / error | "Reading the HMRC connection…"; "Not connected to HMRC" with what connecting gives and what it needs (an agent services account, a partner); `LoadProblem` "The HMRC settings couldn't be read" with Try again |

### 30.2 Client file → HMRC tab (`clientFile { tab: 'hmrc' }`; staff for their own clients)

- **Header:** environment badge, connected agent, "HMRC as at {time}", **Refresh from HMRC** (at most every 5 minutes).
- **Authorisation:** one row per service (VAT; Income Tax main or supporting) with HMRC's status and "checked {time}". **Request authorisation…**, **Cancel request**, **De-authorise** (partner, re-auth).
- **VAT:**
  - the obligations timeline: open and filed periods with start, end and due; *Received by HMRC {date}*; *Late*; *Projected* beyond HMRC; **never a period key**;
  - liabilities and payments, with **Pay now**;
  - penalty points ("2 of 4 points; a £200 penalty at 4") and late-payment penalties with HMRC's prompts (KB §E6);
  - customer information with any suggestion to apply (registration date, Flat Rate Scheme, VAT periods);
  - **Prepare VAT return…** on an open, ended period.
- **Income Tax (R2):**
  - the status for this year and next;
  - the businesses;
  - the quarterly updates and tax return obligation;
  - the in-year estimate with the disclaimer (main agent);
  - the account balance, payments on account and penalties (main agent);
  - a *Supporting agent* chip where it applies.
- **States:**
  - *Not connected* says how to connect (managers see a button to Settings);
  - *Not authorised* offers **Request authorisation**;
  - *No VAT number* links to the record;
  - errors give the plain sentence of §26.3.

### 30.3 The VAT return dialog (the `02_AppFlow.md` §13 form)

| State | Behaviour |
|---|---|
| Choose the period | Open obligations whose end has passed, shown by dates. `TAX_PERIOD_NOT_ENDED` is prevented, not just reported |
| Enter | Boxes 1–9 with live checks: box 3 = 1 + 2, box 5 = \|3 − 4\|, ranges, whole pounds for 6–9. A draft is saved locally (never sent) |
| Review | All nine boxes and the period |
| Declaration | The agent text of §25.4, verbatim, with a tick. **Submit** is enabled only when ticked |
| Confirm it's you | Password re-entry (manager or partner, OD-36) |
| Submitting | "Sending the return to HMRC…"; cannot be cancelled once sent |
| Receipt | Processing date, form bundle number, how to pay (Direct Debit or bank) and the charge reference; **Pay now**; the deadline is marked filed and logged in the HMRC log (reference = form bundle number) |
| Refused | HMRC's code as a sentence (`VAT_TOTAL_VALUE`, `DUPLICATE_SUBMISSION`, `NOT_FINALISED`, `RULE_INSOLVENT_TRADER`, …) with what to do |
| Outcome unknown | "We didn't hear back from HMRC. We're checking whether the return arrived." Obligations are re-read; no automatic resend (§28) |
| Amending | No API: the dialog explains VAT Notice 700/45 (correct on the next return, or tell HMRC in writing) (KB §E4) |

### 30.4 The Request authorisation dialog

| Step | Behaviour |
|---|---|
| Choose the service | VAT, or Income Tax (main or supporting agent) |
| Known facts | VAT: the VRN and the VAT registration date (from the record; editable). Income Tax: the NINO and the postcode **as HMRC holds it**, with a confirm step, because the record's address may differ (`POSTCODE_DOES_NOT_MATCH`) |
| Result | The client's link, **Copy**, **Email it to the client** (a comms template), "Expires on {date}" (21 days) |
| Refused | `ALREADY_AUTHORISED`, `DUPLICATE_AUTHORISATION_REQUEST` (the existing request is recovered), `CLIENT_REGISTRATION_NOT_FOUND`, `VAT_REG_DATE_DOES_NOT_MATCH` and the rest, each as a sentence; a mismatch raises a data issue on the record |

### 30.5 Changes to existing screens

- **Deadlines:** the HMRC chip; *Projected* rows (only in *Coming up*, never in counts); Overdue as its own chip and section; the default window "Next 90 days"; **Health check** (managers).
- **Client file → Deadlines:** the **Coming up** card; the Historic periods card (P5.12).
- **Clients list:** **Next deadline** column.
- **Home:** priorities keep slots for the next 7 days.
- **Compliance → HMRC & AML:** API-filed returns appear in the HMRC log with the form bundle number.
- **Risk:** HMRC reasons (penalty points at or near the threshold, late-payment penalties accruing, overdue liabilities, authorisation lost).

### 30.6 Notifications (kinds, *proposed*)

| Kind | Who | When |
|---|---|---|
| `hmrc.reconnect` | Partners and managers | Needs reconnecting; grant ends in 60, 30 or 7 days |
| `hmrc.syncFinished` | Managers | Each finished run (deduped on its finish time) |
| `hmrc.changesHeld` | Partners | The breaker held a run's changes |
| `hmrc.stale` | Managers | §29.8 thresholds |
| `hmrc.authorisationChanged` | The client's assignee | A request accepted, rejected or expired; authorisation lost |
| `hmrc.vatPrompt` | The client's assignee | KB §E6: return due with points at stake; payment 3, 15 and 30 days late |
| `hmrc.stillOpen` | The client's assignee | §27.4 |
| `hmrc.deprecation` | Partners | Once per API version |

### 30.7 Who may do what (enforced in main; OD-36)

| Action | Staff | Manager | Partner |
|---|---|---|---|
| See HMRC data for a client | Own clients | All | All |
| Refresh from HMRC (one client) | Own | All | All |
| Sync every client now | — | Yes | Yes |
| Request, cancel or check authorisation | Own | All | All |
| De-authorise a client | — | — | Yes, re-auth |
| Prepare a VAT return | Own | All | All |
| File a VAT return | — | Yes, re-auth | Yes, re-auth |
| Pay now (hand-off) | Own | All | All |
| Settings → HMRC (view) | — | Yes | Yes |
| Connect, reconnect, disconnect; secret; environment; *HMRC may update deadlines*; held changes | — | — | Yes, re-auth |
| API log (read, export) | — | Yes | Yes |
| Sandbox tools | Development builds only | | Partner |

While the licence is read-only, every HMRC write is refused except **Disconnect** and the API log export (OD-37).

---

## 31. Rules this product must change, or answer honestly

1. **The non-goal.** `01_PRD.md` §7 lists "HMRC filing or MTD submission through HMRC APIs" as a non-goal, and §4.6 says "the app makes no HMRC API call". Both must be lifted before any HMRC code (OD-30). §8 "no internet needed" becomes "works offline; HMRC and Companies House are optional connections".
2. **Payments.** The §7 non-goal "online payments, payment links" is reworded: the app may start HMRC's own payment journey in the browser and read its status, but never takes card or bank details or moves money (OD-38).
3. **The feature freeze.** `CLAUDE.md` forbids new features until Phases 1 and 2 are done (3 of 375 tasks are ticked). Planning and documents are allowed now; no HMRC code before P2.53. The C6 corrections are fixes, not features (OD-29).
4. **Stored HMRC sign-ins.** HMRC's terms of use say software "should not store customers' HMRC sign-in details" (KB §B18). The vault stores clients' government sign-ins under each client's permission, and Part B recommends switching that on at first run (OD-28 (b), default on).
   - With an HMRC integration the production questionnaire asks this directly.
   - Recommended (OD-34): the HMRC module never reads the vault (boundary test C7.19), and OAuth replaces stored sign-ins for MTD VAT and Income Tax.
   - OD-28 is revisited to "asked in the Vault step, **default off**".
   - The questionnaire is answered truthfully: sign-ins are held only where a client has given written permission, kept separately and never used by the software.
5. **No second factor.** `Gov-Client-Multi-Factor` cannot be sent truthfully while the CRM signs in with a password only (GAP-06). Either HMRC agrees the omission in writing, or optional TOTP is built first (OD-33).
6. **The client secret in a desktop app.** HMRC allows one production application per vendor, and its secret goes in every token request, so it ships to every firm and "may be discoverable" (KB §B3). Options (OD-32): (a) delivered with the licence, sealed at rest, rotated on a schedule, with the risk recorded; (b) a small vendor service holding the secret and the shared pacing. (b) changes the connection method to `DESKTOP_APP_VIA_SERVER` and lifts the "no cloud service" rule (`ARCHITECTURE.md`).
7. **The shared rate limit** (§26.7): a known limitation until HMRC raises it or (b) above exists.
8. **The Income Tax market window** (§25.3): release 2 is built in the sandbox; production waits for SDST.
9. **The VAT registration date** is the known fact for VAT authorisation requests, and the CRM has no column for it (OD-35).
10. **The device ID** must be per PC, not in the database, because the database moves (Part B) and is restored from backups.
11. **The shared folder.** Production HMRC on a shared data folder needs Part B's lease (C1.2), so that one PC syncs and refreshes tokens (OD-43).
12. **The build brief's conventions.** Its folder, types, validation library, stores, channel names and migration rollback do not match this codebase; the codebase's rules win (§26.1). Migrations are forward-only: undoing one is a new migration or a backup restore.
13. **Supporting agents.** Individual Calculations and Self Assessment Accounts are main-agent only; the build brief's Phase 4 list would call them for every client. They are gated by the agent type (§27.3).
14. **Release tooling.** The weekly sandbox regression needs CI with network access to HMRC's sandbox and the sandbox secret as a CI secret. CI is not running today (OD-18, GAP-TRD-21).

---

## 32. Owner decisions this part needs

Numbered after OD-28. To be copied into `06_Plan.md` with Part C's tasks.

| Id | Decision | Recommended |
|---|---|---|
| OD-29 | The deadline corrections C6.1–C6.11, C6.17 and C6.19 (fixes of today's behaviour, no new capability): (a) may run before P2.53 as fixes; (b) wait for P2.53 like everything else | (a): the practice is using the app with this data |
| OD-30 | Lift the PRD §7 non-goal "HMRC filing or MTD submission through HMRC APIs" and the §4.6 sentence; reword §8 | Lift it, for the tiers of OD-31 |
| OD-31 | Release scope: R1 = Agent Authorisation, VAT (MTD), Check a UK VAT number, Initiate payment, sync and verification; R2 = Income Tax read-only, sandbox now, production after SDST confirms; filing and the rest later | As stated |
| OD-32 | The client secret and the connection method: (a) vendor secret delivered with the licence, sealed, rotated, `DESKTOP_APP_DIRECT`; (b) a vendor token and pacing service, `DESKTOP_APP_VIA_SERVER` | (a) for R1 and the pilot; (b) evaluated before selling to many firms |
| OD-33 | `Gov-Client-Multi-Factor`: (a) omitted with HMRC's written agreement; (b) optional TOTP sign-in first (closes GAP-06) | (b) before production; (a) is fine in the sandbox |
| OD-34 | Stored sign-ins and HMRC's terms: keep the vault separate from the HMRC module, revisit OD-28 to default **off**, answer the questionnaire as §31 item 4 | Yes |
| OD-35 | The VAT registration date: (a) clients migration 0413 `vat_registered_on`, with an onboarding gap when the VAT service is on; (b) inside an integrations table | (a) |
| OD-36 | Roles as §30.7 (connect partner; file manager; staff prepare) | As §30.7 |
| OD-37 | Licence: a production HMRC connection needs an entered licence (the trial uses the sandbox only); while read-only, only Disconnect and the log export stay open | Yes |
| OD-38 | Reword the payments non-goal for the Initiate payment hand-off | Yes |
| OD-39 | The background sync sends `BATCH_PROCESS_DIRECT` headers; person-started calls send `DESKTOP_APP_DIRECT` (confirm with SDST, A4) | Yes |
| OD-40 | HMRC's authority:<br>• HMRC's due date wins.<br>• HMRC's *received* closes open generated, imported and historic rows (manual rows only on the exact key).<br>• Filed HMRC periods are inserted as filed history for 24 months.<br>• Stagger, registration date, Flat Rate Scheme, `mtd_vat` and the VAT service change only after a person applies a preview.<br>• HMRC never adds a service by itself. | As stated |
| OD-41 | At import, open imported rows due more than N days before the import day come in as history (with OD-21 (b)) | N = 90 |
| OD-42 | Shadow mode and the breaker:<br>• Shadow mode runs for at least 2 weeks, plus a 20-client comparison with the agent services account; the owner signs off before *HMRC may update deadlines* is turned on.<br>• Breaker thresholds as §28.<br>• **Partners** accept held changes. | As stated |
| OD-43 | Production HMRC on a shared data folder only after C1.2 (the lease) | Yes |
| OD-44 | Retention: API log 24 months, sync runs 400 days, raw responses the latest accepted plus 2 | As stated |
| OD-45 | Income Tax rows:<br>• One `mtd_update` per quarter combining the client's businesses.<br>• A supporting agent keeps the SA row marked "filed by the client's main agent".<br>• `mtd_income_tax` on but HMRC says not signed up: keep the projection with a plan problem. | As stated |

**Owner actions now (no decision needed; Stage 0 of §34):**

- **A1.** Make one sandbox API call **before about 11 Jan 2027**, and at least every 6 months until the weekly regression (C13.6) runs. For example, a client-credentials token and `GET /create-test-user/services`, from the owner's own PC with the sandbox secret. Never paste the secret into the repository or a chat.
- **A2.** Prune the sandbox subscriptions: unsubscribe Customs Declarations 2.0 and Customs Declarations Information 2.0 (sandbox-only; they block production credentials) and the customs, transit, excise, ISA, Relief at Source, IRR, SDES and Pillar 2 APIs; subscribe Hello World 1.0; keep Agent Authorisation at 2.0.
- **A3.** Register up to four fallback redirect URIs: `http://localhost:8096/hmrc-callback` to `:8099`.
- **A4.** Write to SDST and ask about:
  - (a) production access for a read-only agent view of MTD Income Tax, and for 2027-28 products, given the market-window banner;
  - (b) the per-application rate limit for a desktop product sold to many firms;
  - (c) `Gov-Client-User-IDs` for background calls;
  - (d) the Multi-Factor omission, if OD-33 (a);
  - (e) whether an agent may use Initiate payment for a client;
  - (f) `Gov-Vendor-License-IDs` during a trial.
- **A5.** Decide the production application's name: the organisation's, not "Aeterna-CRM", and without "HMRC".
- **A6.** Publish a product-specific privacy policy and terms on bitopi.co.uk.
- **A7.** Name the responsible individual and have the registration evidence ready (KB §B18).
- **A8.** Keep the research bundle outside the repository. When development starts, generate a fresh sandbox secret, switch to it and delete the old one (KB §B3).
- **A9 (optional).** Run the §23.4 counts on a restored copy and send the counts.

---

## 33. Candidate task map (not in `06_Plan.md` yet)

The same form as §20. Each task is at most three code files; documents do not count. A lettered task carries the tests or the dictionary where they would make four. One table per migration task, with its dictionary entry and `05_Schema.md` text in the lettered task on the same branch, ticked before the next pair (the P5.1/P5.1a precedent). File paths under `screens/` are in `src/renderer/src/`. **Every C7–C13 code task depends on P2.53 and OD-30.**

### C6. Deadline corrections (§23–§24) — fixes; OD-29 decides when

| Id | Task | Files | Depends on |
|---|---|---|---|
| C6.1 | `parseVatStagger()` and its spelling table; the importer uses it | `src/shared/domain/vat-stagger.ts` (new), `tests/shared/compliance/vat-stagger.test.ts` (new), `src/main/import/core/project.ts` | — |
| C6.1a | The paste import uses it | `src/main/records/clients/paste-import.ts`, its test | C6.1 |
| C6.2 | The stagger from the workbook's period ends; findings `vat_stagger_unreadable` and `vat_stagger_conflict` | `src/main/import/adapters/master-workbook.ts`, `src/main/import/core/project.ts`, `tests/main/import/workbook.test.ts` | C6.1 |
| C6.3 | Services from evidence (VAT, P11D, partnership and trust returns, CIS); unknown `SVC_*` values become findings | `master-workbook.ts`, `master-workbook.vocab.ts`, `tests/main/import/workbook.test.ts` | C6.2 |
| C6.4 | Plan problem and onboarding gap: VAT evidence with no VAT service | `src/shared/domain/deadlines.ts`, `src/main/records/compliance/onboarding.ts`, `tests/shared/compliance/deadlines.test.ts` | — |
| C6.5 | Keep calendar CT-payment and re-declaration rows unless the rules make the same key | `master-workbook.ts`, `project.ts`, `tests/main/import/workbook.test.ts` | C6.3 |
| C6.6 | One row per obligation: register-keyed occurrences adopt a `''`-source row | `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts` | — |
| C6.7 | Confirmation statements from the last made-up-to date (`csMadeUpTo`) | `src/shared/domain/deadlines.ts`, `src/main/records/compliance/facts.ts`, `tests/shared/compliance/deadlines.test.ts` | — |
| C6.8 | A year end without a year; the Companies House accounting reference date as fallback | `src/main/import/core/normalise.ts`, `master-workbook.ts`, `tests/main/import/normalise.test.ts` | — |
| C6.9 | Period ends worked back from a due date snap to the stagger or the year end | `master-workbook.ts`, `tests/main/import/workbook.test.ts` | C6.2 |
| C6.10 | "Own agent" from the practice's name; a recent SA return counts as SA evidence | `master-workbook.vocab.ts`, `master-workbook.ts`, `tests/main/import/workbook.test.ts` | — |
| C6.11 | A PAYE scheme with employees counts as running | `master-workbook.ts`, `tests/main/import/workbook.test.ts` | — |
| C6.12 | Fill the gap as history (historic rows for the missing periods) | `src/main/records/compliance/deadlines.ts`, `src/main/import/pipeline.ts`, `tests/main/compliance/deadlines.test.ts` | P5.2a |
| C6.13 | Old open imported rows come in as history (cut-off N days) | `src/main/import/core/project.ts`, `master-workbook.ts`, `tests/main/import/workbook.test.ts` | P5.5, OD-41 |
| C6.14 | Overdue as its own chip and section; default "Next 90 days" | `src/main/records/compliance/deadlines.ts`, `src/shared/contracts/compliance.ts`, `screens/compliance/deadlinesState.ts` | P5.10 |
| C6.14a | Its tests | `tests/main/compliance/deadlines.test.ts`, `tests/renderer/compliance/screens.test.tsx` | C6.14 |
| C6.15 | *Coming up*: the 24-month projection in `deadlines.forClient` (not stored) | `deadlines.ts`, `contracts/compliance.ts`, `tests/main/compliance/deadlines.test.ts` | — |
| C6.15a | The Coming up card | `screens/compliance/ClientDeadlinesTab.tsx` (or its presenter after §3H), `tests/renderer/compliance/screens.test.tsx` | C6.15 |
| C6.15b | The Next deadline column on the clients list | `src/main/records/clients/list.ts`, `src/shared/contracts/clients.ts`, its test | C6.15 |
| C6.16 | Home priorities keep slots for the next 7 days | `src/main/records/insights/home.ts`, its test | P5.10 |
| C6.17 | `companyStatus` reruns the rules; the commit's touched set includes child rows | `src/main/records/compliance/listeners.ts`, `src/main/import/core/engine.ts`, `tests/main/import/engine.test.ts` | — |
| C6.18 | `deadlines.health`: the read-only counts of §23.4 and the twenty more | `src/main/records/compliance/health.ts` (new), `contracts/compliance.ts`, `src/main/ipc/compliance.ts` | — |
| C6.18a | Its tests (each check against a seeded database) | `tests/main/compliance/health.test.ts` (new) | C6.18 |
| C6.18b | The Health check panel (Deadlines, managers) | `screens/compliance/health/useDeadlineHealth.ts` (new), `DeadlineHealthView.tsx` (new), `screens/compliance/DeadlinesScreen.tsx` | C6.18a |
| C6.18c | Its tests and smoke | `tests/renderer/compliance/health.test.tsx` (new), `e2e/smoke.mjs` | C6.18b |
| C6.19 | A stale-workbook fixture and the workbook test at a later today | `tests/fixtures/workbook.ts`, `tests/main/import/workbook.test.ts` | C6.1–C6.5 |
| C6.20 | `deadlineCoverage()` (latest and next per client and kind, with the reason), in the health check | `health.ts`, `contracts/compliance.ts`, `tests/main/compliance/health.test.ts` | C6.18, C6.15 |

After C6.1–C6.5: **re-import the workbook** (§24, *Healing*), then run the health check, and record both as a pass.

### C7. HMRC foundation, in the sandbox (§26)

| Id | Task | Files | Depends on |
|---|---|---|---|
| C7.1 | Environments, pinned versions, scopes, flags; the settings group with the sealed secret | `src/main/integrations/hmrc/config.ts`, `settings.ts`, `tests/main/integrations/hmrc/settings.test.ts` | OD-32 |
| C7.2 | `HmrcPlatform` (fetch, browser allow-list, displays, OS facts, the per-PC device id) | `hmrc/platform.ts`, `tests/main/integrations/hmrc/platform.test.ts` | — |
| C7.3 | PKCE and the loopback listener (8095, fallbacks, 10 minutes, `access_denied`) | `hmrc/oauth/pkce.ts`, `hmrc/oauth/loopback.ts`, `tests/…/oauth.test.ts` | — |
| C7.4 | Authorise URL, code exchange; client credentials | `hmrc/oauth/authorize.ts`, `hmrc/oauth/client-credentials.ts`, `tests/…/oauth.test.ts` | C7.3 |
| C7.5 | Migration 1210 `hmrc_connections` | `migrations/1200_integrations/1210_hmrc_connections.ts` (new), its `index.ts`, `schema.generated.ts` | P1.28 |
| C7.5a | Its dictionary entry and `05_Schema` text | `src/shared/contracts/import-dictionary.ts`, `tests/main/import/explorer.test.ts` | C7.5 |
| C7.6 | Connections and refresh (the lock, single-use rotation, `invalid_grant`) | `hmrc/connections.ts`, `hmrc/oauth/refresh.ts`, `tests/…/refresh.test.ts` | C7.5a |
| C7.7 | The waiting limiter; `HmrcError` and the code mapper | `hmrc/http/limiter.ts`, `hmrc/http/errors.ts`, `src/shared/domain/hmrc/errors.ts` (new) | — |
| C7.7a | Their tests | `tests/…/limiter.test.ts`, `tests/shared/hmrc/errors.test.ts` | C7.7 |
| C7.8 | Fraud headers: encoding and collectors | `hmrc/fph/encode.ts`, `hmrc/fph/collect.ts`, `tests/…/fph.test.ts` | C7.2 |
| C7.9 | Header sets by connection method; `currentLicenceHash()` | `hmrc/fph/headers.ts`, `src/main/licence/gate.ts`, `tests/…/fph.test.ts` | C7.8, OD-39 |
| C7.10 | Migration 1211 `hmrc_api_log` | migration, `index.ts`, `schema.generated.ts` | C7.5a |
| C7.10a | Its dictionary entry and `05_Schema` text | `import-dictionary.ts`, `explorer.test.ts` | C7.10 |
| C7.11 | `HmrcClient` (the pipeline of §26.3) and the API log writer | `hmrc/http/client.ts`, `hmrc/api-log.ts`, `tests/…/client.test.ts` | C7.6, C7.7a, C7.9, C7.10a |
| C7.12 | Hello World and Test Fraud Prevention Headers clients | `hmrc/apis/hello.ts`, `hmrc/apis/test-fph.ts`, `tests/…/apis.test.ts` | C7.11 |
| C7.13 | The contract: `hmrc.settings`, `saveSettings`, `status`, `connect`, `disconnect`, `testConnection`, `testHeaders` | `src/shared/contracts/hmrc.ts` (new), `src/shared/contracts/integrations.ts`, `tests/contract.test.ts` | — |
| C7.14 | Handlers (partner and re-auth on connect) | `src/main/ipc/hmrc.ts` (new), `src/main/ipc/integrations.ts`, `tests/main/integrations/hmrc/handlers.test.ts` | C7.12, C7.13 |
| C7.15 | Events `hmrc.connectionChanged`, `hmrc.syncProgressed`, `hmrc.changed` (integrator) | `src/shared/ipc/events.ts`, its test | C7.13 |
| C7.16 | Settings → HMRC: hook, presenter, container | `screens/hmrc/settings/useHmrcSettings.ts`, `HmrcSettingsView.tsx`, `screens/settings/HmrcSection.tsx` (all new) | C7.14 |
| C7.16a | The section in the list (integrator), its test and smoke | `screens/settings/sections.ts`, `tests/renderer/hmrc/settings.test.tsx` (new), `e2e/smoke.mjs` | C7.16 |
| C7.17 | Diagnostics and API log views | `screens/hmrc/settings/DiagnosticsView.tsx`, `ApiLogView.tsx` (new), their test | C7.16a |
| C7.18 | Sandbox tools (development builds only): Create Test User, Agent Authorisation Test Support, the scenario picker | `hmrc/apis/test-user.ts`, `hmrc/apis/agent-test-support.ts`, `src/main/ipc/hmrc.ts` | C7.14 |
| C7.18a | The sandbox tools view and its test | `screens/hmrc/sandbox/SandboxToolsView.tsx` (new), its test | C7.18 |
| C7.19 | Boundary tests: the HMRC module never imports the vault; no channel result carries a token, the secret or a period key; the renderer has no HMRC host | `tests/main/integrations/hmrc/boundary.test.ts` (new) | C7.14 |
| C7.20 | HMRC's four hosts in the egress register (P2.7) and `04_TRD.md` §10.1 | `src/main/app/egress.ts` (integrator) | P2.7 |

### C8. Agent authorisation (§25.1, §30.4)

| Id | Task | Files | Depends on |
|---|---|---|---|
| C8.1 | Migration 1214 `hmrc_relationships` (+ C8.1a dictionary) | migration, `index.ts`, `schema.generated.ts` | C7.10a |
| C8.2 | Migration 1215 `hmrc_invitations` (+ C8.2a) | same | C8.1a |
| C8.3 | Clients migration 0413 `vat_registered_on` (+ C8.3a dictionary and the onboarding gap) | `migrations/0400_clients/0413_vat_registration_date.ts`, `index.ts`, `schema.generated.ts` | OD-35 |
| C8.4 | Agent Authorisation 2.0 client (fixtures) | `hmrc/apis/agent-authorisation.ts`, `tests/…/agent-authorisation.test.ts` | C7.11 |
| C8.5 | Requests, list, get, cancel, check (agent-type probe), de-authorise; the CRM's own history | `hmrc/relationships.ts`, `tests/…/relationships.test.ts` | C8.2a, C8.4 |
| C8.6 | `applyHmrcRelationship()` in references (status mapping) | `src/main/references/authorisations.ts`, `src/main/references/index.ts`, its test | C8.5 |
| C8.7 | Contract `hmrcAgent.*` and handlers | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `handlers.test.ts` | C8.6 |
| C8.8 | Client file → HMRC tab: container, tab registration (clients domain), authorisation presenter | `screens/hmrc/ClientHmrcTab.tsx` (new), `screens/clients/clientFileTabs.ts`, `screens/hmrc/client/AuthorisationView.tsx` (new) | C8.7 |
| C8.9 | Request authorisation dialog and hook | `screens/hmrc/client/RequestAuthorisationDialog.tsx`, `useRequestAuthorisation.ts`, `useClientHmrc.ts` (new) | C8.8 |
| C8.9a | Their tests and smoke | `tests/renderer/hmrc/client.test.tsx` (new), `e2e/smoke.mjs` | C8.9 |

### C9. VAT (MTD) (§25.1, §30.2–§30.3)

| Id | Task | Files | Depends on |
|---|---|---|---|
| C9.1–C9.6 | Migrations 1217 `vat_obligations`, 1218 `vat_liabilities`, 1219 `vat_payments`, 1220 `vat_penalties`, 1221 `vat_customer_info`, 1222 `vat_returns`, each with its lettered dictionary task (C9.1a–C9.6a) | per pair | in order, from C8.2a |
| C9.7 | Pure: the 9-digit VRN; box arithmetic in pence | `src/shared/domain/hmrc/identifiers.ts`, `vat-return.ts` (new), `tests/shared/hmrc/vat.test.ts` (new) | — |
| C9.8 | VAT (MTD) client, 8 endpoints, both error-name sets | `hmrc/apis/vat.ts`, `tests/…/vat.test.ts` | C7.11 |
| C9.9 | Check a UK VAT number and Initiate payment clients | `hmrc/apis/vat-check.ts`, `hmrc/apis/payments.ts`, `tests/…/apis.test.ts` | C7.11 |
| C9.10 | `recordApiSubmission()` in compliance (marks the deadline filed, logs the form bundle number) | `src/main/records/compliance/hmrc.ts`, `compliance/index.ts`, `tests/main/compliance/hmrc.test.ts` | — |
| C9.11 | The submit flow: draft by obligation row id, checks, declaration version, re-auth, POST, receipt, unknown outcome | `hmrc/vat-return.ts`, `tests/…/vat-return.test.ts` | C9.6a, C9.8, C9.10 |
| C9.12 | Contract `hmrcVat.*`, `hmrcPay.*` and handlers | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `handlers.test.ts` | C9.11 |
| C9.13 | VAT section: obligations, liabilities and payments presenters and the hook | `screens/hmrc/vat/useClientVat.ts`, `ObligationsView.tsx`, `LiabilitiesPaymentsView.tsx` (new) | C9.12 |
| C9.14 | Penalties and HMRC's prompts (pure hints) | `src/shared/domain/hmrc/hints.ts` (new), `screens/hmrc/vat/PenaltiesView.tsx` (new), `tests/shared/hmrc/hints.test.ts` (new) | C9.13 |
| C9.15 | The VAT return dialog: hook, form, declaration | `screens/hmrc/vat/useVatReturn.ts`, `VatReturnDialog.tsx`, `VatReturnView.tsx` (new) | C9.12 |
| C9.15a | The receipt view, tests and smoke | `screens/hmrc/vat/ReceiptView.tsx` (new), `tests/renderer/hmrc/vat.test.tsx` (new), `e2e/smoke.mjs` | C9.15 |
| C9.16 | Migration 1223 `hmrc_payment_journeys` (+ C9.16a) | migration, `index.ts`, `schema.generated.ts` | C9.6a |
| C9.17 | Pay now: start, open HMRC's page, poll the status, show it | `hmrc/payments-flow.ts`, `ipc/hmrc.ts`, its test | C9.16a, C9.9 |
| C9.18 | Check the VAT number at onboarding and periodically; a data issue on a mismatch | `hmrc/vat-check-run.ts`, `ipc/hmrc.ts`, its test | C9.9 |

### C10. Synchronisation, reconciliation and verification (§27–§29) — the part that answers "latest and next"

| Id | Task | Files | Depends on |
|---|---|---|---|
| C10.1–C10.3 | Migrations 1212 `hmrc_sync_runs`, 1213 `hmrc_sync_client_results`, 1216 `hmrc_snapshots`, each with its lettered dictionary task | per pair | C7.10a |
| C10.4 | Pure: `DeadlineFacts.hmrc`; HMRC-confirmed occurrences and projection beyond the horizon; the rules version bump | `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts` | — |
| C10.5 | Pure: `planDeadlineChanges()` (slots, steps, breaker counts) | `src/shared/domain/deadline-plan.ts` (new), `tests/shared/compliance/deadline-plan.test.ts` (new) | C10.4 |
| C10.6 | `applyFacts` executes the plan; `registerDeadlineFactSource()`; `loadFacts` reads the sources | `src/main/records/compliance/deadlines.ts`, `facts.ts`, `index.ts` | C10.5, P5.2a |
| C10.6a | Its tests (every row of §27.4) | `tests/main/compliance/deadlines.test.ts`, `tests/main/compliance/hmrc-facts.test.ts` (new) | C10.6 |
| C10.7 | The store: snapshots, parsers, normalised rows, `gone_since`, the breaker | `hmrc/sync/store.ts`, `tests/…/store.test.ts` | C10.3a, C9.6a |
| C10.8 | The sync service: due list, order, pacing, stop rules, heartbeat, resume, lease, health gate | `hmrc/sync/service.ts`, `hmrc/sync/ledger.ts`, `tests/…/sync.test.ts` | C10.7, C10.2a |
| C10.9 | The fact source and the HMRC actor (what compliance reads) | `hmrc/index.ts`, `hmrc/sync/facts.ts`, `tests/…/facts.test.ts` | C10.6a, C10.7 |
| C10.10 | The job, after-filing re-checks, the start-up catch-up, staleness alarms | `ipc/hmrc.ts`, `hmrc/sync/schedule.ts`, `tests/…/schedule.test.ts` | C10.8 |
| C10.11 | Notifications (`syncFinished`, `changesHeld`, `stale`, `reconnect`, `stillOpen`) and the finish toast | `hmrc/sync/notices.ts`, `screens/hmrc/settings/useHmrcSettings.ts`, its test | C10.10 |
| C10.12 | Previewed record updates from HMRC (stagger, registration date, Flat Rate Scheme, `mtd_vat`, the VAT service) | `hmrc/preview.ts`, `contracts/hmrc.ts`, `ipc/hmrc.ts` | C10.9, OD-40 |
| C10.12a | Its tests and the client-file preview presenter | `tests/…/preview.test.ts`, `screens/hmrc/client/SuggestionsView.tsx` (new) | C10.12 |
| C10.13 | Shadow mode, *What HMRC would change*, held changes (accept or reject) | `hmrc/sync/shadow.ts`, `screens/hmrc/settings/ShadowView.tsx` (new), its test | C10.8, OD-42 |
| C10.14 | The reconciliation report and the coverage tile | `hmrc/sync/report.ts`, `screens/hmrc/settings/ReportView.tsx` (new), its test | C10.8, C6.20 |
| C10.15 | Recorded sandbox fixtures and the scenario matrix (§29.9) | `tests/fixtures/hmrc/*.json` (new), `tests/main/integrations/hmrc/matrix.test.ts` (new) | C10.9 |
| C10.15a | Fault injection: every row of §28 | `tests/main/integrations/hmrc/faults.test.ts` (new) | C10.15 |
| C10.15b | Idempotency, the invariant query and the leak scan | `tests/main/integrations/hmrc/verify.test.ts` (new) | C10.15 |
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
| C11.12 | Contract `hmrcItsa.*` and handlers | `contracts/hmrc.ts`, `ipc/hmrc.ts`, `handlers.test.ts` | C11.11 |
| C11.13 | The Income Tax section (status, businesses, obligations, estimate with the disclaimer, account) | `screens/hmrc/itsa/useIncomeTax.ts`, `IncomeTaxView.tsx` (new), `tests/renderer/hmrc/itsa.test.tsx` (new) | C11.12 |

### C12. Later (each needs its own design pass before tasks)

- Income Tax filing to HMRC's minimum functionality standards: quarterly updates, annual submissions, BSAS, losses, tax liability adjustments, the final declaration and amendments, HMRC corrections. Only if SDST confirms a market window and the practice files through the CRM.
- Self Assessment Assist; VAT Assist from April 2027.
- View Self Assessment Account when it reaches production. It is the only UTR-keyed balance for non-MTD clients.
- Legacy SA pre-population.
- Individual Calculations 9.0 and Other Income 3.0, when HMRC promotes them.

### C13. Production readiness

| Id | Task | Who |
|---|---|---|
| C13.1 | The production application, named after the organisation and subscribed only to the APIs in use (A2, A5) | Owner |
| C13.2 | Privacy policy, terms, responsible individual, registration evidence (A6, A7); `docs/legal/` drafts updated for HMRC data | Owner, docs |
| C13.3 | The terms-of-use evidence pack in `docs/HMRC.md`: error handling to the specification, encryption, roles, export and delete, the accessibility statement, the honest sign-in answer (§31.4) | Docs |
| C13.4 | The incident process (HMRC ticket within 72 hours, ICO within 72 hours) in `RELEASING.md` and `ADMIN-GUIDE.md` | Docs |
| C13.5 | Optional TOTP sign-in, if OD-33 (b): auth migration (0100 range) with C13.5a dictionary, service and channels C13.5b, setup and sign-in screens C13.5c, tests C13.5d | Code |
| C13.6 | The weekly sandbox regression and fraud-header validation as a scheduled CI job (also keeps the sandbox application and test users alive) | `ci(hmrc)`, after OD-18 |
| C13.7 | VAT approval: sandbox evidence; tell SDST within 2 weeks; the two questionnaires; accept the terms | Owner |
| C13.8 | The monthly fraud-prevention status: who watches the Developer Hub page, and what is done on *Missing* / *Invalid* | Docs |
| C13.9 | Income Tax approval, after SDST's answer | Owner |
| C13.10 | The production pilot of §29.11, recorded in `PASSES.md` | Owner, code |

### C14. Documents

| Id | Task |
|---|---|
| C14.1 | `01_PRD.md`: §7 and §4.6 per OD-30 and OD-38; §8 wording; US-HMRC stories under §4.14; §3.2 rows (§30.7); gaps GAP-19 (no current-period deadlines from the workbook: DC-1 to DC-8), GAP-20 (no HMRC data), GAP-21 (no second factor for HMRC, linking GAP-06); KL rows for the rate limit and the market window |
| C14.2 | `02_AppFlow.md`: Settings → HMRC, the client file's HMRC tab, the two dialogs, the health check; §3.4 the job |
| C14.3 | `03_UI_Spec.md`: the HMRC chip, *Projected*, the environment badge, the declaration step |
| C14.4 | `04_TRD.md`: §10 egress, OAuth and the loopback, the token lock, fraud headers, the limiter, the API log; `05_Schema.md`: every table of §27.2, 0413, 0503 |
| C14.5 | `docs/HMRC.md` (new): admin and user guide, the owner actions, and the evidence pack of C13.3; `ADMIN-GUIDE.md` and `USER-GUIDE.md` pointers |
| C14.6 | `06_Plan.md`: adopt Parts B and C as phases with full task entries; owner decisions OD-25 to OD-45; `PASSES.md` entries as tasks land |

**Counts:** 27 tasks in C6, 25 in C7, 13 in C8, 26 in C9, 23 in C10, 19 in C11, 13 in C13 (C13.5 counted as four) and 6 in C14: 152 before C12, counting each migration pair as two. Migrations: 20 integrations tables (1210–1229), one clients migration (0413, if OD-35 (a)), one auth migration (if OD-33 (b)), and Part A's 0503.

---

## 34. The final correction build plan

This is one order for everything in this document: Part A (Phase 5), Part B (C1–C5) and Part C (C6–C14). The gates are the existing ones: `CLAUDE.md`, P2.53, and the review after every five ticks.

| Stage | What | Entry | Exit (recorded in `PASSES.md`) |
|---|---|---|---|
| **0. Now: owner actions, no code** | A1 (a sandbox call **before about 11 Jan 2027**), A2–A8; record OD-19 to OD-45 | — | The ODs are recorded; the sandbox application is alive; the SDST letter is sent |
| **1. Diagnose (read-only)** | A9: the §23.4 counts on a restored copy, or wait for C6.18 | — | Counts recorded (no names): unreadable staggers, VAT without the service, the gap, open history, duplicates |
| **2. Deadline corrections** | C6.1–C6.11, C6.17, C6.19, then **re-import the workbook** and run Recheck all | OD-29 (a) (otherwise after P2.53) | H1–H8 show the causes gone; every VAT client with a stagger and the service has its next return. The latest-period gap and the old history remain until Stage 4 |
| **3. Foundation** | Phases 1 and 2 of `06_Plan.md` to P2.53 (includes P1.28 generated row types and P2.7 the egress register) | — | P2.53 ticked |
| **4. Make what the practice sees right** | Part A's history first: P5.2, P5.5, P5.10–P5.15 (the historic flag, the sweep). Then C6.12–C6.16, C6.18, C6.20 (gap as history, the views, Coming up, the health check and coverage). Then the rest of Phase 5 and Part B's C1–C3 (C1.2 the lease is needed before HMRC on a shared folder). Phase 3 and 4 tasks interleave as `06_Plan.md` orders them | P2.53; OD-21, OD-41 | The health check and coverage give no client without a latest and a next period, or a stated reason; the overdue count is real work only |
| **5. HMRC VAT in the sandbox** | C7 (foundation), C8 (authorisation), C9 (VAT), C10 (sync, reconciliation, verification), C13.6 (weekly regression) | P2.53; OD-30–OD-40, OD-42–OD-44 | The §29.9 matrix, fault and idempotency suites pass; fraud headers VALID; the §29.10 acceptance script is passed |
| **6. VAT live** | C13.1–C13.4, C13.7 (approval; C13.5 first if OD-33 (b)); then shadow mode in production (§29.4) and the pilot (§29.11) | HMRC production credentials; OD-33 settled | Shadow sign-off; pilot 100% match or explained; *HMRC may update deadlines* turned on; VAT latest and next from HMRC for every authorised client |
| **7. Income Tax** | C11 in the sandbox alongside Stage 5; production after SDST's answer (C13.9); the same shadow mode and pilot | SDST confirms (A4) | Income Tax quarterly updates and tax return from HMRC for authorised clients |
| **8. Later** | C12, each with its own design pass | HMRC availability; owner decisions | — |

**What the owner gets, stage by stage:**

- After **Stage 2**, the current and next VAT periods appear for every client whose workbook had the information, which is most of them.
- After **Stage 4**, nothing old pretends to be overdue, and every client shows its latest and next period or says why not.
- After **Stage 6**, VAT is HMRC-confirmed, with received dates, liabilities, points and filing from the CRM.
- **Stage 7** does the same for MTD Income Tax.
- Corporation Tax, PAYE, CIS and non-MTD Self Assessment stay rule-based, because HMRC offers no REST API for them. Accounts and confirmation statements keep coming from Companies House.

---

## 35. Sources for Part C

**Code** (at `644cfa6`):

- *Compliance and deadline rules:* `src/shared/domain/deadlines.ts`, `src/main/records/compliance/{deadlines,facts,listeners,onboarding,hmrc}.ts`, `src/main/ipc/compliance.ts`, `src/main/db/migrations/0500_compliance/0501_compliance.ts`.
- *Import:* `src/main/import/adapters/{master-workbook,master-workbook.vocab}.ts`, `src/main/import/core/{project,normalise,engine}.ts`, `src/main/import/pipeline.ts`.
- *Screens and contracts:* `src/renderer/src/screens/compliance/deadlinesState.ts`, `src/main/records/insights/home.ts`, `src/shared/contracts/{compliance,clients,integrations}.ts`.
- *Companies House:* `src/main/integrations/companies-house/{client,http,service,settings,watch,preview}.ts`, `src/main/db/migrations/1200_integrations/1201_companies_house.ts`.
- *Precedents and shared helpers:* `src/main/email/{microsoft,service}.ts`, `src/main/security/field-crypto.ts`, `src/main/references/{vault,authorisations}.ts`, `src/main/licence/{store,service}.ts`, `src/main/auth/reauth.ts`, `src/main/app/external-links.ts`, `src/main/jobs.ts`, `src/main/access/{notify,issues,audit}.ts`, `src/shared/domain/references.ts`, `src/shared/ipc/events.ts`, `src/main/db/migrations/index.ts`.
- *Tests and fixtures:* `tests/contract.test.ts`, `tests/fixtures/workbook.ts`, `tests/main/import/workbook.test.ts`, `tests/shared/compliance/deadlines.test.ts`, `tests/main/compliance/deadlines.test.ts`.

**Documents:** `docs/01_PRD.md` §3.2, §4.6, §7, §8, §10; `docs/06_Plan.md` (progress, OD-1 to OD-24, Phase 5); `docs/DOMAINS.md`; `docs/ARCHITECTURE.md`; this document §1, §6, §9, §15–§20.

**The owner's research bundle** (31 Oct 2026, outside the repository):

- the knowledge book Parts A–I and Appendix 3;
- the CORE endpoint reference;
- the build brief;
- the raw guides (`guides-core`, `fraud-prevention`, `guide-vat-mtd`, `guide-itsa`, `roadmap-itsa`, `guide-sa`, `guide-sa-liability`) and the resolved OpenAPI files of the APIs in §25.1.

**Experiments** (scratch, outside the repository; none of the bundle's scripts were run):

- the stagger reader against 51 spellings;
- the real rules with today set to 31 Oct 2026;
- the import pipeline on a stale scratch workbook, with the fixture and duplicate cases;
- every §23.4 query against three scratch databases;
- the existing suites `tests/shared/compliance/deadlines.test.ts` (35/35), `tests/main/compliance/deadlines.test.ts` (21/21) and `tests/contract.test.ts` (5/5), which pass.
