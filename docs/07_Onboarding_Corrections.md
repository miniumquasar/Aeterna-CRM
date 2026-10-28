# 07 — Import corrections and onboarding additions (the onboarding correction area)

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 · **Status:** **target** — a new capability. Nothing in this document exists in the code yet except where a line is marked *current*. Its tasks are Phase 5 of `docs/06_Plan.md` and may not start before P2.53 is ticked (`CLAUDE.md`). Three small corrections to today's screens are scheduled in Phase 3 (P3.94a, P3.111a, P3.111b) because they fix existing states rather than add a capability. **Part B (§15–§21)** holds the owner's second request of the same day — the data folder at first run and on a shared folder, the Companies House red-flags page and the check's confirmation, the vault ready for the workbook's logins, and HMRC in Settings — as a design and a candidate task list that is **not yet in `06_Plan.md`**.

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

### 18.1 Awaiting the owner's plan

*(to be written from the owner's description)*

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

### C4. HMRC in Settings (§18) — awaiting the owner's plan

No tasks until §18.1 is written.

### C5. Documents

| Id | Task |
|---|---|
| C5.1 | `01_PRD.md`: US-SYS (data folder) and US-INT (watch screen, check notice) stories; §7 row for the shared folder reworded per OD-25; GAP-16 (red flags have no list), GAP-17 (no confirmation after a check), GAP-18 (the two gates at first run) |
| C5.2 | `02_AppFlow.md`: §3 step 2 (pointer, lease, `#/in-use`), §5 step 0, §10/§11 `companiesHouseWatch`, §12 Backups block and Vault step switch, §13 relocate and take-over dialogs |
| C5.3 | `04_TRD.md`: the lease and WAL rule; `05_Schema.md` §2.1 (network roots), §6.11 `last_run` fields; `ADMIN-GUIDE.md` §10a; `PASSES.md` entries as the tasks land |

**Counts:** C1 9 tasks, C2 10, C3 3, C5 3 — 25, before the HMRC plan. Migrations needed: **none** (every new thing is a file beside the database, a settings value, a notification or a view over existing tables).

## 21. Sources for Part B

`src/main/app/paths.ts`, `src/main/index.ts:40-112`, `src/main/startup/database.ts`, `src/main/db/connection.ts:60-120, 269`, `src/main/ipc/backup.ts:255-270`, `src/shared/contracts/backup.ts:148-160`, `src/renderer/src/components/recovery/RestoreOffer.tsx`; `src/main/integrations/companies-house/{watch,service,settings,client}.ts`, `src/shared/contracts/integrations.ts:314-440, 618-653`, `src/renderer/src/screens/settings/CompaniesHouseSection.tsx`, `screens/activity/TodayTab.tsx:150-180`, `screens/companies-house/ClientCompaniesHouseTab.tsx`, `screens/risk/RiskScreen.tsx`, `src/main/access/notify.ts`; `src/main/references/{vault,workbook}.ts`, `src/shared/domain/reference-types.ts:30-74, 197-199, 271, 310, 358-392`, `src/renderer/src/screens/setup/{steps.ts,VaultStep.tsx,ImportStep.tsx}`, `screens/settings/{VaultSection.tsx,sections.ts}`, `screens/import/PasswordsPanel.tsx`; `docs/01_PRD.md` §4.6, §7, §8, `docs/02_AppFlow.md` §3, §5, §12, `docs/04_TRD.md` §10, `docs/05_Schema.md` §2.1, §6.1.6–6.1.7, `docs/ADMIN-GUIDE.md` §7, §10; the owner's screenshot of Settings → Companies House (28 Oct 2026, counts only).
