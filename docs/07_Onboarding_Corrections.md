# 07 — Import corrections (the onboarding correction area)

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 · **Status:** **target** — a new capability. Nothing in this document exists in the code yet except where a line is marked *current*. Its tasks are Phase 5 of `docs/06_Plan.md` and may not start before P2.53 is ticked (`CLAUDE.md`). Three small corrections to today's screens are scheduled in Phase 3 (P3.94a, P3.111a, P3.111b) because they fix existing states rather than add a capability.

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
