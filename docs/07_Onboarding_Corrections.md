# 07 — Import corrections, onboarding additions and HMRC (the onboarding correction area)

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 (Part C: 31 Oct 2026) · **Status:** **built in part** — Phases 1 to 8 of `docs/06_Plan.md` carry Parts A, B and C; the owner's rulings of 2 November 2026 (OD-64, OD-65) built the HMRC integration, the Companies House watch and the deadline corrections ahead of Phases 1 and 2, and the clean-slate review of pass 142 checked that build, so most of this document now exists in the code. Lines marked *current* were true when written; where a section says *proposed* or *target*, read the code and `06_Plan.md` for what was built. Part A's tasks are Phase 5 of `docs/06_Plan.md` and may not start before P2.53 is ticked (`CLAUDE.md`); Part C's deadline corrections in OD-29's set may run earlier if the owner chooses OD-29 (a) and `CLAUDE.md` is amended first (C14.7). Part A's Import corrections area is built (Phase 5 to P5.37da, recorded by P5.38 at `29df3f2`): §4's tables are *current*, with the files named in `02_AppFlow.md` §11.26. Three small corrections to today's screens are in Phase 3 because they fix existing states rather than add a capability: P3.94a is done, with its follow-up P3.94b (the commit held to the report's file), and P3.111a and P3.111b are scheduled. **Part B (§15–§21)** holds the owner's second request of the same day — the data folder at first run and on a shared folder, the Companies House red-flags page and the check's confirmation, the vault ready for the workbook's logins, and HMRC in Settings — as a design and task list, now Phases 6–8 of `06_Plan.md` with Part C (P8.106, `bd9dd29`; C14.6 done). **Part C (§22–§36)** answers the owner's third request (31 Oct 2026). It covers why the imported data shows history but not the current and next periods, with the corrections. It also covers the HMRC integration from the owner's research bundle, the sync that keeps the deadlines current, how to prove the database is being updated, and the final correction build plan across Parts A, B and C (§34). It is likewise in Phases 6–8 of `06_Plan.md` (P8.106, `bd9dd29`).

> **What this answers.** The import preview of the practice's master workbook listed four things under *Not imported, and why*: passwords, login IDs, unattributed email addresses and historic periods, and well over a thousand data issues to work through. The owner asked for a way to keep that data reachable behind password authentication, and for a correction area where the practice can put things right, leave things out of an import on purpose, and be sure it can bring the data in later. This document is the design and the development plan for that, read against the code as it is.

---

## 1. What happens to each of the four today

| Held back | What the code does today (*current*) | Can it be recovered later today? |
|---|---|---|
| Passwords | Counted in `bundle.excluded` and carried only in `bundle.logins`, never into the plan, report or database (`src/main/import/adapters/master-workbook.ts:749-776`, `src/main/import/pipeline.ts:106-119`). A separate loader puts them in the vault: preview → permission → unlock → load (`src/main/references/workbook.ts:77-200`, `src/renderer/src/screens/import/PasswordsPanel.tsx`). | **Yes, on the Import screen** (*current* since P3.94a): `PasswordsPanel` shows after a commit and, once an import is in place, under the report of a recognised workbook before Import (not while Import runs), while the file token lives (`ImportFlow.tsx:184-201`; `IMPORT_TOKEN_MINUTES`, 30 minutes from its last use). The setup step still shows it only after its own commit. Before P3.94a it showed only in the render after a commit, and the only way back was to choose the workbook and press Import again. The report's wording — "Never part of the import" — says the opposite of what the panel does. |
| Login IDs | Same path as the passwords: a row with a user ID and no password is loaded "flagged, not refused" (`workbook.ts:102-105`). The preview table shows the user ID in clear (`PasswordsPanel.tsx:46`). | Same as passwords. |
| Unattributed email addresses | An `Email_Directory` row whose `MATCH_STATUS` does not start with "matched", or whose `CLIENT_ID` is blank or unknown, is counted and dropped; nothing of the row is kept (`master-workbook.ts:808-819`). | **No.** Not in any table, link or journal. |
| Historic periods | A register period the workbook's calendar no longer lists as live (`archived`), still `open`, is dropped before any intent exists (`src/main/import/core/project.ts:216-219`); archived periods that are *filed* or *not needed* are imported. PRD KL-19. | **No.** Not in any table, link or journal. A credentials row whose `CLIENT_ID` matches no client is also dropped before it reaches the vault loader (`master-workbook.ts:756`, an `orphan_row` finding), so its password can never be loaded. |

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

A new route, `importCorrections` — **Import corrections** — with no sidebar entry, reached from the Import screen, Settings → Import, the import's done panel, the report, Home's *Data issues* status line and *Go to…*. A client-file tab was rejected because held emails have no client yet; a Settings section was rejected because the smoke run and the section registry suit configuration, not a work screen.

---

## 4. The Import corrections screen (current)

### 4.1 Route

| Route id | Title | Group | Min role | Params read | Screen |
|---|---|---|---|---|---|
| `importCorrections` | Import corrections | — | partner (manager if OD-4 chooses (a)) | `tab` (`emails` default \| `history` \| `logins` \| `issues` \| `leftOut`) | `screens/import/CorrectionsScreen.tsx` (current; route `src/renderer/src/navigation/routes.ts:137`) |

### 4.2 Screen spec (the `02_AppFlow.md` §11 form)

Current at `29df3f2`: the screen is `src/renderer/src/screens/import/CorrectionsScreen.tsx` with its hook `useCorrections.ts` (the tiles, the assurance copy at `useCorrections.ts:58`); the tabs are `HeldEmailsTab.tsx` (`useHeldEmails.ts`, `useAttachHeld.ts`, `AttachHeldDialog.tsx`), `HistoryTab.tsx` (`useHistoryTab.ts`, `useSweep.ts`, `SweepDialog.tsx`), `LoginsTab.tsx` (`useLoginsTab.ts`), `IssuesTab.tsx` and `LeftOutTab.tsx`; the held-row channels are in `src/shared/contracts/import.ts:509-525` and `src/main/import/held.ts`.

| Aspect | Detail | Status |
|---|---|---|
| Channels | `import.heldSummary`, `import.heldList`, `import.revealHeld` (re-auth), `import.attributeHeld`, `import.discardHeld` (allowed read-only); history tab `deadlines.forClient`, `deadlines.setHistoric`, `deadlines.markFiled`, `deadlines.markNotNeeded`, `deadlines.sweep`; logins tab `import.chooseFile`, `import.previewPasswords`, `import.loadPasswords`, `vault.status`, `vault.unlock`, `vault.recordConsents`; issues tab `issues.summary`; left-out tab `import.status` | current |
| Tiles | **Email addresses held** (count; "deleted on {date}"), **Historic periods** (count, clients), **Logins waiting** (needs permission · no client · switch off), **Data issues** (open · need fixing) | current |
| Actions | *Emails*: search, tick rows, **Show** (one row; re-auth), **Attach to a client…** (client picker; creates the contact), **Discard** (confirm, tone danger), **Discard all unreviewed**. *History*: by client, **Mark filed…**, **Not needed…**, **Treat as live work**, **Sweep…** (§6.4). *Logins*: **Choose the workbook…** (previews the Credentials sheet only), then the existing passwords panel; orphan rows: **Attach to a client…**. *Issues*: counts by kind with **Open the register** filtered. *Left out*: what each import left out on purpose, with **Import again** (opens Import). | current |
| Transitions | `clientFile { clientId, tab }`; `issues { source, kind }`; `import`; `settings { section: 'vault' }` | current |
| Loading | "Reading what the import held back…" | current |
| Empty | "Nothing is waiting" — "Every email address has been attached or discarded, every historic period dealt with, and the workbook's logins are in the vault." Per tab: "No email addresses are held", "No historic periods", "No logins waiting", "No imports yet" | current |
| Error | `LoadProblem` "What the import held back couldn’t be read" with Try again | current |
| Assurance copy (shown under the tiles and in the import's done panel) | "Nothing is lost. Passwords and login IDs are loaded into the vault from here, from the workbook, whenever you choose. Email addresses are held here until {date}, to attach to a client or discard. Historic periods are on each client’s file as history, hidden from the worklist. Anything you left out of an import comes in when you run the import again without it: only what is missing is added." | current |

### 4.3 Entry points

- The import's done panel (`ImportFlow.tsx:170-182`) gains **Open Import corrections** and the assurance copy.
- The report's *Not imported, and why* fold is split into **Held for later** and **Left out**, each line saying where it is dealt with (P3.111a/b; no action inside the fold, which stays visual — the host passes a callback).
- Settings → Import's button "Import again, or load the passwords" becomes two: **Import again** and **Open Import corrections**.
- Home's *Data issues* status line (`screens/home/HomeScreen.tsx:370-377`) links to the register (current since P3.94f), which gains the kind facet (§6).

### 4.4 The re-authentication dialog for a reveal (the `02_AppFlow.md` §13 form)

Current: `useHeldEmails.ts:129` calls `import.revealHeld` through `withReauth`; the handler is `src/main/ipc/import.ts:88`.

| State | Behaviour | Status |
|---|---|---|
| Show pressed, no recent proof | `import.revealHeld` refuses `forbidden`, field `reauth`; the renderer's `withReauth` opens "Enter your password again" — "To show a held email address, confirm it’s you." | current |
| Confirmed | The row expands to the address, the name on record and the workbook's notes for that row; a toast "This look is recorded in the audit log". The value is never copied to the clipboard by the app. | current |
| Cancelled | `ReauthCancelled`; nothing shown, nothing recorded. | current |
| Proof alive (≤ 5 min, `REAUTH_MINUTES`, `src/shared/domain/auth.ts:99`) | Further Shows in the same window do not ask again (`REAUTH_MINUTES`). | current |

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
| `import.heldSummary` | read | partner (OD-19) | Counts by kind and status, next expiry date, logins-waiting counts from the last passwords preview if any, and the open periods kept as history across the practice with how many clients they belong to (§4.2's *Historic periods* tile; P5.24a) |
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

The register already has what the PRD asks (four statuses, bulk by ticked rows, notes, waived stays waived). What well over a thousand issues need is the next layer:

| Need | Today (*current*) | Target |
|---|---|---|
| See the issues by kind | `kind` is raw text with no label, filter or facet; only the import preview groups by kind (`src/main/records/aml/issues.ts:211-222`, `src/main/import/core/report.ts:19-45`) | A `kind` facet with counts and a shared label map (`KIND_LABELS` moves to `src/shared/contracts/aml.ts`); a *Kind* select and column |
| Act on a whole kind | `issues.setStatus` takes explicit ids, ≤ 1,000; select-all ticks the 500 shown (`issues.ts:254-256`, `:186`) | `issues.setStatus` also accepts the current query (`view`, `severity`, `source`, `kind`, `clientId`, `search`) with a cap of 5,000 and a count-first confirm ("Waive 110 issues of this kind?") |
| Go to the record, not just the tab | The target is a route plus client-file tab; import findings carry the workbook row id (`issues.ts:105-115`, `project.ts:437`) | `issueTarget` resolves the workbook id through `import_links` to the CRM row and passes `recordId` so the tab opens the record |
| Work through them | The dialog closes after every status change (`IssueDialog.tsx:31`) | **Next issue** keeps the dialog open and moves down the list |
| Fix a value in place | "Two different values for one field" and "due date differs from the statutory rule" name the other value only in the text | A `params_json` column on `data_issues` (aml migration `0704_issue_params`, *current* since P5.37; the proposed 0703 went to the instant triggers) carries the two values; the dialog offers **Use the workbook's value** / **Use the rule's date** as one click |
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

Phase 3 corrections (existing states): P3.94a, with its follow-up P3.94b (done, `93e9d33`), P3.111a, P3.111b. Phase 5 (after P2.53), 59 tasks in `docs/06_Plan.md`: 5A schema (P5.1–P5.2a), 5B the pipeline, history and omission (P5.3–P5.9), 5C history in compliance (P5.10–P5.15b), 5D held rows: service and channels (P5.16–P5.23), 5E the screen (P5.24–P5.32), 5F the data-issues workbench (P5.33–P5.37d), 5G documents and passes (P5.38–P5.40). Every task is at most three code files and leaves the full `npm test` passing (P1.16f): a migration task describes its table or column in the data dictionary and `05_Schema.md` in the same task, the regenerated `schema.generated.ts` not counted (OD-60); a channel is classified in the task that declares and handles it, a client-scoped one by its access fixture (P1.47a); a service comes before its channel, and where tests would make a fourth file they are a lettered task of their own.

## 13. Out of scope

A second store for passwords; per-row omission; extending a held row's retention; a client portal for the practice's clients to confirm their own details; changing what the workbook's own issue log says (it is carried over as written).

## 14. Sources

Read for this document: `src/main/import/**`, `src/main/references/workbook.ts`, `vault.ts`, `src/main/records/aml/issues.ts`, `src/main/access/issues.ts`, `src/main/records/compliance/deadlines.ts`, `src/main/db/migrations/0500_compliance/0501_compliance.ts`, `1000_import/1001_import.ts`, `src/main/auth/reauth.ts`, `src/main/security/field-crypto.ts`, `src/main/access/audit.ts`, `src/renderer/src/screens/import/**`, `screens/data/**`, `screens/aml/Issue*.tsx`, `navigation/routes.ts`, `tests/main/import/*.test.ts`, `tests/contract.test.ts`, `e2e/smoke.mjs`, and `docs/01_PRD.md` §3.2, §4.6, §4.8, §4.10, §4.11, §6.3, §9; `docs/02_AppFlow.md` §6.4, §11.18–11.20, §13.4; `docs/05_Schema.md` §3, §4, §6.3.1, §6.10, §7, §8.3, §9; `docs/DOMAINS.md`; `docs/legal/PRIVACY-NOTICE.md`.

---

# Part B — Onboarding and settings additions (owner request, 28 Oct 2026)

**Status:** **planned and built** in `docs/06_Plan.md` as part of Phases 6–8 (P8.106, `bd9dd29`; OD-64, OD-65), as the section headings and *current* marks say. This part answers the owner's second request of 28 Oct 2026 (the data folder at first run, a page for the Companies House red flags, confirmation after a check, the vault ready for the workbook's logins, and HMRC in Settings). Its tasks have plan numbers; what is built was last checked by pass 142 (the clean-slate review since pass 46). Lines marked *current* were read from the code at `fe3c92b`.

## 15. Where the practice's data lives

### 15.1 Today (*current*)

- Everything is one folder, `<appData>\AETERNA CRM\`: `aeterna.db` (with `-wal` and `-shm`), `database-key.json`, `documents\`, `backups\`, `logs\` (`src/main/app/paths.ts:1-11`). Start-up step 2 resolves it as `app.getPath('appData')` + the product's folder name, or `AETERNA_DATA_DIR` for tests and smoke runs; there is no other way to choose it (`src/main/app/paths.ts:33-37`; `src/main/index.ts:80-97`).
- The database runs in WAL mode (`src/main/db/connection.ts:63-65`); the one caller that opens without WAL is the backup snapshot (`:269`).
- The key file sits beside the database and is readable by anyone signed in to that Windows account (`docs/01_PRD.md` §8). The recovery sheet lets another PC open a copy (US-BAK-01); the unlock window at `#/unlock` asks for it when the key file is missing or wrong (`src/main/startup/database.ts`).
- Backups can already live elsewhere: Settings → Backups → *Choose a folder for backups, ideally on another drive* (`backup.chooseFolder`, `src/main/ipc/backup.ts:273-277` (*(13 Dec 2026, pass 357, review 5, A5-RA5-R1)* Was: `src/main/ipc/backup.ts:261-265`); `SaveBackupSettingsInput.folder`, `src/shared/contracts/backup.ts:160` (*(13 Dec 2026, pass 357, review 5, A5-RA5-R1)* Was: `src/shared/contracts/backup.ts:154`)).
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

With the first-run question on (§41; `02_AppFlow.md` §5.1), step 0 follows the *new practice* choice, not before the question.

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

**Decided by the owner on 2 Nov 2026** (`06_Plan.md`): OD-25, lift the non-goal to one PC at a time on a shared folder, enforced by a lease, with the copy saying so; OD-26 (a), the key file never goes on the share; OD-27 (a), the daily check changes only the company status, the rest through *Update from Companies House*. OD-66 sets the check's schedule: at each start, whatever was last checked over an hour ago, then whatever was checked over four hours ago. OD-28 was decided by the owner on 22 Nov 2026 (`06_Plan.md`): (b), asked in the Vault step, default on; P6.21 builds it, with the default held in one constant in `useVaultStep.ts`.

## 20. Candidate task map (not in `06_Plan.md` yet)

Numbered **C-n** so they do not collide with plan numbers; each is at most three code files (`CLAUDE.md`), documentation does not count, and a lettered task carries tests where a table, channel or screen plus its tests would make four. Placement: **C1, C2.2–C2.6 and C3 are new capabilities and wait for P2.53** like Phase 5; **C2.1, C2.7 and C3.3 fix existing states** and could join Phase 3 (the owner decides when the plan is adopted). A channel's declaration and its handler must land in the same commit (`tests/contract.test.ts:27-35`), and after P1.42 its access classification too, so C1.4 with C1.5 and C2.2 with C2.2a are each built on one branch and ticked together; Part C's §33 shows the split that keeps every task green, which C14.6 applied to these when P8.106 (`bd9dd29`) adopted Parts B and C as Phases 6–8.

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

`src/main/app/paths.ts`, `src/main/index.ts:40-112`, `src/main/startup/database.ts`, `src/main/db/connection.ts:60-120, 269`, `src/main/ipc/backup.ts:267-282` (*(13 Dec 2026, pass 357, review 5, A5-RA5-R1)* Was: `src/main/ipc/backup.ts:255-270`), `src/shared/contracts/backup.ts:154-166` (*(13 Dec 2026, pass 357, review 5, A5-RA5-R1)* Was: `src/shared/contracts/backup.ts:148-160`), `src/renderer/src/components/recovery/RestoreOffer.tsx`; `src/main/integrations/companies-house/{watch,service,settings,client}.ts`, `src/shared/contracts/integrations.ts:314-440, 618-653`, `src/renderer/src/screens/settings/CompaniesHouseSection.tsx`, `screens/activity/TodayTab.tsx:150-180`, `screens/companies-house/ClientCompaniesHouseTab.tsx`, `screens/risk/RiskScreen.tsx`, `src/main/access/notify.ts`; `src/main/references/{vault,workbook}.ts`, `src/shared/domain/reference-types.ts:30-74, 197-199, 271, 310, 358-392`, `src/renderer/src/screens/setup/{steps.ts,VaultStep.tsx,ImportStep.tsx}`, `screens/settings/{VaultSection.tsx,sections.ts}`, `screens/import/PasswordsPanel.tsx`; `docs/01_PRD.md` §4.6, §7, §8, `docs/02_AppFlow.md` §3, §5, §12, `docs/04_TRD.md` §10, `docs/05_Schema.md` §2.1, §6.1.6–6.1.7, `docs/ADMIN-GUIDE.md` §7, §10; the owner's screenshot of Settings → Companies House (28 Oct 2026, counts only).

---

# Part C — HMRC integration, and current and next periods (owner request, 31 Oct 2026)

**Status:** **planned and mostly built**, except where a line is marked *current* or *proposed*. Its tasks (§33) are numbered C6–C15 so they do not collide with Part B's C1–C5, and each has a plan task in Phases 6–8 of `06_Plan.md` (P8.106, `bd9dd29`; C14.6 done). The owner's rulings of 2 November 2026 (OD-64, OD-65) lifted the freeze for the HMRC integration, the Companies House watch and the deadline corrections, so they were built ahead of Phases 1 and 2; pass 142 reviewed that build. The Income Tax and second-factor parts follow the same plan.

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
| **DC-15** | Self Assessment without the SA service ticked needs the register route "own agent". The generic words in `OWN_PRACTICE_WORDS` give it, and, since P7.10b and P7.10f, so does the firm's own name or trading name from Firm details, with or without Ltd, Limited, LLP or plc (`filingRouteFor`); any other name becomes "other agent". (Corrected 7 Dec 2026, pass 336. Was: "Only the exact words in `OWN_PRACTICE_WORDS` give it; any other spelling of the practice's name becomes "other agent"", citing `deadlines.ts:577-579` and `master-workbook.vocab.ts:16`, `:155-162`.) | SA | `src/shared/domain/deadlines.ts:1413`; `master-workbook.vocab.ts:17` (`OWN_PRACTICE_WORDS`), `:216` (`filingRouteFor`) | *Likely* |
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
10. **The practice's own name for "own agent"** (DC-15; C6.10, C6.10a). Taken from Firm details, its Firm name or its Trading name, and passed to the adapter in `AdapterContext.firmName` and `AdapterContext.firmTradingName` (`canonical.ts:254`, `:260`, read in `pipeline.ts`), each matched by name key with a trailing legal form (Ltd, LLP, plc) left out, so "Smith & Co" is the practice for "Smith and Company Limited"; a blank Trading name adds nothing. The vocabulary names no practice: `OWN_PRACTICE_WORDS` holds only the words any practice uses for itself ("own agent", "our agent", "us", "the practice", "practice"), and a practice's own name gives "own agent" only when it is the Firm name or Trading name of the firm that imports (P7.10b, P7.10f, P7.10g). A recent `SA_Returns` row (last two tax years) counts as evidence for the SA service.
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
| `Gov-Client-User-Agent` | `os` plus the maker and model (Windows: `os.type()` and `os.release()`, and `reg.exe`, as the licence code reads the registry; macOS: `os-family=macOS`, `os-version` from Electron's `process.getSystemVersion()` (the kernel's `os.release()` only when that is empty), and the model from `/usr/sbin/sysctl hw.model` by its absolute path, maker `Apple`, no model table; P9.63, OD-132) *(9 Dec 2026)* Was: "`os` plus the maker and model (Windows: `reg.exe`, as the licence code reads the registry; macOS: `sysctl hw.model`)" | No new dependency. HMRC's expected `os-family` for a Mac is checked in P9.69 with the Test Fraud Prevention Headers API if the sandbox secrets are set |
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
| Local open row; **no HMRC obligation** in its slot; its whole period inside the window fetched in full (§27.1) | A rule-made row (`vat.*`, not `*.hmrc`) is removed, as the rules already do when a basis goes; audit "HMRC has no VAT period ending …". A row whose rule is `*.hmrc@*` is handled by the *stops listing* row below. Imported or manual row kept, warning `hmrc_no_obligation` (`vat_period_from_due_date`, given meanwhile to an imported VAT row due after the 7th, was retired once C6.9 snapped such period ends to the stagger: P7.9a; DC-14) | "HMRC has no return for this period: mark it not needed, or check the VAT number." |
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

Numbered after OD-28. Copied into `06_Plan.md` with Part C's tasks when P8.106 (`bd9dd29`) adopted Parts B and C as Phases 6–8 (C14.6, done).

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
| OD-54 | Sign-off of the statutory readings the rules will use: CA 2006 s442(3) (a first period over 12 months, including one extended or shortened), s442(4) (a shortened period: 3 months from the notice), s390(3) (the 7-day rule), s391(5) (only the first period as set at incorporation) and s392 (shortening has no minimum; extensions capped at 18 months by s392(5) and once in 5 years by s392(3), both errors with their listed exceptions; no change to a previous period after its filing deadline, s392(4)), s853A (the next confirmation statement runs from the date actually used), FA 1998 Sch 18 para 14(1) (the CT600 date of a split period), CTA 2009 s10(1)(a) (CT periods of at most 12 months) and s10(1)(c) and s12 (a CT period ends when trading stops or winding up begins, never on dissolution) | **Decided (owner, 23 Nov 2026): signed off by the owner, a qualified person** (`docs/OD-54_SIGN-OFF.md`; the signed copy is kept offline by the owner). Every row is agreed as written except three corrections: the 30-month example's CT600s are 30 Sep 2028, 31 Mar 2029 and 30 Sep 2029 (the second is 31 Mar 2029, not 30 Sep 2028); para 14(1) gains its (d) limb, a CT600 never due before 3 months after HMRC's notice to file was served, used when that date is recorded on the accounting period (P7.46b, P7.46c); and the final CT period cites CTA 2009 s10(1)(c), not s10(1)(d). Each basis cites its section, and any date can be changed by hand |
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
- **Smoke.** `npm run smoke` visits a new settings section or client-file tab by itself (it reads `SETTINGS_SECTIONS` and `CLIENT_FILE_TABS`, `e2e/smoke.mjs:63-64`), so `e2e/smoke.mjs` is not edited for those.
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
| C14.6 | `06_Plan.md`: adopt Parts B and C as phases with full task entries; owner decisions OD-25 to OD-56; OD-29's set first (Stage 0), the rest before Stage 3's exit; `PASSES.md` entries as tasks land. **Done:** P8.106 (`bd9dd29`) adopted Parts B and C as Phases 6–8 |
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
| C15.25 | Compliance migration 0505 `accounting_periods` (0504 went to the instant triggers) | `src/main/db/migrations/0500_compliance/0505_accounting_periods.ts` (new), `0500_compliance/index.ts`, `src/main/db/schema.generated.ts` | P2.53, P1.28 |
| C15.25a | The import dictionary entry and `05_Schema` text (one unit with C15.25) | `src/shared/contracts/import-dictionary.ts` | C15.25 |
| C15.26 | Rules with recorded periods: the ordered accounts rule (s442(2)–(4), s390(3)); CT periods of at most 12 months (s10(1)(a)), CT600 per para 14(1); `checkAccountingPeriod()` with the s392 errors and the paid-CT-payment guard; bump the version | `src/shared/domain/accounting-periods.ts`, `src/shared/domain/deadlines.ts`, `tests/shared/compliance/accounting-periods.test.ts` | C15.6, C15.7, C15.25a, OD-54 |
| C15.26a | Due-date tests for those periods (the §36.7 examples, a 30-month period, extended and shortened first periods) | `tests/shared/compliance/deadlines.test.ts` | C15.26 |
| C15.27 | `loadFacts` reads `accounting_periods` in one batch | `src/main/records/compliance/facts.ts`, `tests/main/compliance/facts.test.ts` | C15.26 |
| C15.28 | Period service: list, preview (with the breaker count), save (including a change of reference date through the clients domain's update) and remove | `src/main/records/compliance/periods.ts` (new), `tests/main/compliance/periods.test.ts` (new) | C15.27, C15.19 |
| C15.29 | Channels `accountingPeriods.list`, `.preview`, `.save`, `.remove` | `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts` | C15.28, P1.42 |
| C15.29a | Their handler tests | `tests/main/compliance/periods-handlers.test.ts` (new) | C15.29 |
| C15.30 | Periods card and Change dialog: hook and two presenters; the `period_change_assumed` actions | `screens/compliance/periods/useAccountingPeriods.ts` (new), `AccountingPeriodsView.tsx` (new), `ChangePeriodView.tsx` (new) | C15.29a |
| C15.30a | Wiring; the client edit dialog's year-end hint and its *Stop deadlines…* offer on Ceased or Dissolved (the Stop dialog opening on arrival, route `stop: 'facts'`); renderer tests | the ClientDeadlinesTab container from P3.126, `screens/clients/useClientEditDialog.ts` and `ClientEditDialogView.tsx` (after P3.72), `screens/compliance/stop/useStopDeadlines.ts`, `tests/renderer/compliance/periods.test.tsx` (new); P7.50a and P7.50b | C15.30, C15.24, P3.126, P3.72 |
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
| **0. Now: owner actions, no code** | A1 (a sandbox call **before about 11 Jan 2027**, as steps), A2–A8; record OD-19 to OD-56; C14.6 for OD-29's set and the decisions (done: P8.106, `bd9dd29`, adopted Parts B and C as Phases 6–8); C14.7 if OD-29 (a) | — | The decisions are recorded; the sandbox application is alive; the SDST letter is sent; OD-29's set is in `06_Plan.md` |
| **1. Diagnose (read-only)** | A9: the §23.4 counts on a copy of the database file; or C6.18 and C6.18a run first in Stage 2, before the re-import | — | Counts recorded (no names): unreadable staggers, VAT without the service, deregistered VAT (H2b), the gap, open history, duplicates |
| **2. Deadline corrections (OD-29's set)** | C6.1–C6.11 (without C6.1a and C6.3b), C6.14–C6.14b, C6.17, C6.18, C6.18a, C6.18d, C6.19, and C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 if OD-55; then the health check, **re-import the workbook** (with the deleted-rows check of §24), *Recheck all clients*, and the health check again | OD-29 (a) and C14.7 (otherwise after P2.53) | H1–H4, H7 and H8 at zero, or each remaining client explained; H5 and H6 recorded as the baseline Stage 4 must clear; every VAT client with a stagger and the service has its next return in the 90-day default view |
| **3. Foundation** | Phases 1 and 2 of `06_Plan.md` to P2.53 (includes P1.28 generated row types, P1.40 (migration 0413), P1.42 and P1.55 (the access and read-only lists), P2.7 the egress register and P2.8 the transport rule); C14.6 for the rest of Parts B and C (done: P8.106, `bd9dd29`) | — | P2.53 ticked; Parts B and C adopted in `06_Plan.md` |
| **4. Make what the practice sees right** | Part A's history first: P5.2, P5.5, P5.10–P5.15 (the historic flag, the sweep; for VAT rows of clients who will be connected, *Treat as history* only, OD-52). Then C6.12, C6.12a, C6.13, C6.16, C6.18b, C6.18c, C6.1a and C6.3b. Then C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 unless already done in Stage 2, then **C15.8 onward** (OD-46: the year in progress, roll-forward, stopping deadlines, deadlines by hand, accounting periods) and C6.20, with a rollout pass: the health check before and after C15.8 on a copy of the database. Then a **second re-import** after P5.5 and C6.13, so old open imported rows become history, recorded as a pass. Then the rest of Phase 5 and Part B's C1–C3 with C5 (C1.2 the lease is needed before HMRC on a shared folder). Phase 3 and 4 tasks interleave as `06_Plan.md` orders them | P2.53; OD-19 to OD-28, OD-41, OD-46 (decided), OD-52 to OD-54, OD-56 | The health check and coverage give no client without a latest and a next period, or a stated reason; every live client has its period in progress stored and, after each filing, the next one (H16, H17); the overdue count is real work only |
| **5. HMRC VAT in the sandbox** | C7 (foundation), C8 (authorisation), C9 (VAT), C10 (sync, reconciliation, verification), C13.6 (weekly regression), with C14.2–C14.5 and C14.8 alongside the tasks they describe. It runs alongside Phases 3 and 4 once its entry is met, unless the owner decides otherwise (C14.6 is done: P8.106, `bd9dd29`, adopted Parts B and C as Phases 6–8) | P2.53; C14.1 done (non-goals lifted); C15.3 done (C10.5 extends its planner); OD-30 to OD-40, OD-42 to OD-45, OD-47 to OD-51 | The §29.9 matrix, fault and idempotency suites pass; fraud headers VALID in the sandbox; the §29.10 acceptance script is passed |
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
- **Home**: the figures are unchanged; the chart caption becomes "Open deadlines due in the next 12 months, by month" (`HomeScreen.tsx:501`; the current wording is already inexact, because rows due in months 13–24 are left out).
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
- **The final CT period** ends when trading stops (CTA 2009 s10(1)(c)), or the day before winding up begins (s12), **never on a strike-off or dissolution date**. *Stop deadlines…* proposes it by default when `trading_ceased_on` is given (CT scope, from the start of the running CT period to the trading stop, change `final`, origin `stop`); a person may decline it with a reason. If it is declined, or a trading stop exists without one, the plan problem `ct_period_ends_on_stop` shows the earlier payment date with a one-click fix. The open CT rows move onto it in place. Its CT600 date comes from §36.7's para 14(1) rule, not a flat 12 months; its payment is 9 months and 1 day after it ends (TMA 1970 s59D). Examples: year end 31 Mar, trading stopped 31 Dec 2026, accounts to 31 Mar 2027 still required: payment 1 Oct 2027, CT600 31 Mar 2028; the CT600 is due 31 Dec 2027 only if the period of account is also shortened to 31 Dec 2026 (recorded separately as `shortened`, §36.7). Trading stopped 30 Jun 2026, dissolved 31 Dec 2026, year end 31 Dec: final CT period 1 Jan – 30 Jun 2026, payment 1 Apr 2027, CT600 31 Dec 2027. Sign-off: OD-54.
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

**The model.** A compliance table `accounting_periods` (migration 0505; 0504 went to the instant triggers): client, scope (`accounts`, a period of account, or `ct`, a Corporation Tax period only), starts on, ends on, change (`shortened`, `extended`, `one_off`, `first`, `final`, `correction`), the accounting reference date when the directors made the period up to a date within 7 days of it (CA 2006 s390(3)), the AA01 notice date (required for a person's `shortened` or `extended` change), a required reason, evidence, origin (`person`, `companies_house`, `stop`), a limit exception (`over_18_months`, `align_group`, `administration`, `secretary_of_state`) with its reason, timestamps and who. The client's year end stays as the pattern after the last fixed period.

**The generator** (pure, `src/shared/domain/accounting-periods.ts`) replaces the year-end stepping for accounts and CT. Its inputs are the recorded periods, **anchors** (the period ends of ended accounts rows that are filed, or generated and not retired; imported rows anchor only after C6.9), the year end and incorporation. Fixed periods are kept exactly; before the earliest fixed period it steps back 12 months at a time; after the latest, the period runs to the next year-end anniversary; a derived period never overlaps a fixed one. So **a bare year-end edit never invents an overdue phantom period and never deletes a real ended CT row** (DC-17): an ambiguous new end is taken as *shortened*, with the plan problem `period_change_assumed` (until C15.30 lands, a plan note counted in the health check; from C15.30 it offers *Confirm as shortened* and *It was extended*, each opening the Change dialog prefilled), and "the year end was recorded wrongly" (change `correction`, managers) re-derives every unfiled period behind a preview.

**Due dates.**

- **Accounts** (CA 2006 s442), worked out in this order. (1) The base date: if the period is the company's first and is longer than 12 months, whether set at incorporation, extended or shortened, the later of 9 months from the first anniversary of incorporation and 3 months after the period end (s442(3)); otherwise 9 months after the period end (s442(2)). The period end is the reference date when the period was made up within 7 days of it (s390(3)). (2) Shortened by a notice under s392: the later of the base date and 3 months from the notice date (s442(4)). (3) Extended: the base date. Examples: an extended period that is not the first, 1 Apr 2026 – 30 Jun 2027, gives 31 Mar 2028; an extended first period, incorporated 1 Jan 2026, to 30 Jun 2027, gives 1 Oct 2027; a first period (incorporated 15 Apr 2026, reference date 30 Apr 2027, s391(4)) shortened to 31 Mar 2027 by notice on 1 Sep 2027 gives 31 Dec 2027 (the shortened period is not over 12 months, so its base date is 9 months after its end, later than 3 months from the notice), and by notice on 1 Dec 2027 gives 1 Mar 2028 (both notices come before the unshortened period's deadline, 15 Jan 2028, s392(4)); shortened 1 Apr – 31 Dec 2026 with notice on 15 Oct 2026 gives 30 Sep 2027.
- **Corporation Tax.** Every period of account over 12 months splits into consecutive CT periods of 12 months from its start, the last taking the remainder (CTA 2009 s10(1)(a)), so a period over 24 months gives three or more. CT600 for each: the latest of 12 months after the CT period ends; 12 months after the period of account ends, if that is 18 months or less; or 30 months from its start, if longer; and 3 months after HMRC's notice to file, when its served date is recorded (FA 1998 Sch 18 para 14(1)(a) to (d); OD-54). CT payment: 9 months and 1 day after each CT period. CT-scope periods replace the derived ones. Examples: extended 1 Apr 2026 – 30 Jun 2027 gives both CT600s 30 Jun 2028 and payments 1 Jan 2028 and 1 Apr 2028; administration-extended 1 Apr 2026 – 30 Sep 2028 (30 months) gives CT periods ending 31 Mar 2027, 31 Mar 2028 and 30 Sep 2028, CT600s 30 Sep 2028, 31 Mar 2029 and 30 Sep 2029, payments 1 Jan 2028, 1 Jan 2029 and 1 Jul 2029, accounts 30 Jun 2029.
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

---

# Part D — Several PCs at once through a cloud folder (owner request, 15 Nov 2026)

**Status:** **proposed; nothing in this part is built.** Lines marked *current* were read from the code at `1a8e865`. Names, files, numbers and thresholds marked *proposed* do not exist yet. The decisions in §49 (OD-81 to OD-92) were taken on the owner's instruction of 15 November 2026, "Use your best judgement and take necessary actions without breaking the app"; §49 says which of them he may want to overturn. The tasks in §50 become Phase 9 of `docs/06_Plan.md` when P9.1 records them; that phase does not exist there yet.

> **What this answers.** The owner asked, on 15 November 2026: *"Local database will be on OneDrive or iCloud Drive, so that all kinds of user from different PCs (Mac, Windows) can have access simultaneously with their user level."* This part says what can and cannot be had from a OneDrive or iCloud Drive folder, gives a staged design that delivers as much of the request as is safe, and lists the first stage as tasks that protect the practice's data and leave today's app working.

**How this part was made.** Three designs were drawn: a host PC with live clients, a hand-over with one editor at a time, and a merge of change logs. They were judged against the code, and a staged combination was chosen. Three reviews then attacked it, one for data loss, one for security and roles, one for feasibility. They found 33 points, 9 of them blockers. Each is either fixed in this text or stated as a limit, with what the person sees; §50.5 lists the few not acted on. The facts about OneDrive, iCloud Drive, Dropbox and Google Drive come from those products' documentation and general knowledge. **None of them was tested here on a real synced folder.** The first proof is the Installer pass in P9.10.

---

## 37. What the owner asked for, and the short answers

| Question | Short answer |
|---|---|
| Can the live database sit in OneDrive or iCloud Drive and be opened from several PCs? | No. It would lose or damage the practice's data, and the app must refuse it (§38). |
| Can several PCs, Windows and Mac, use one practice's data through that folder? | Yes, by another route: the live database stays on each PC's own disk, and the cloud folder carries only encrypted files that are written once and never changed (§39). |
| At the same moment? | Everyone can **open and look** at the same moment. **One PC at a time changes things**, and the others see the changes a few minutes later. Two people typing at the same moment needs a host PC, which a cloud folder cannot be (§39.5). |
| With their user level? | The app applies each person's role on every PC. That is a rule of the app, not a lock: a PC that holds the practice's data and its key can be read with other tools by whoever owns that PC (§43). |
| What is built first? | Stage 1 (§40, §50): the app refuses a live database in a cloud folder and offers a checked way out, the first screen asks whether the practice already uses the app, and two defects that already affect a second PC today are fixed. |
| What is safe today, with no new code? | Settings → Backups → *Choose a folder for backups*, with a folder inside OneDrive. Backups are encrypted, written once and checked on restore. Give each PC its own backup folder (§40.6). |

---

## 38. The honest answer about a live database in OneDrive or iCloud Drive

### 38.1 What these programs are

OneDrive and iCloud Drive are file-sync programs, not shared disks.

- Each PC has its own copy of every file. A change is uploaded seconds or minutes after it is written, and reaches the other PCs later still.
- There are no locks between PCs. When two PCs change the same file, one change is lost or a "conflicted copy" appears beside it.
- A file can be uploaded half-way through a write.
- A file can be an "online-only" placeholder (Files On-Demand, Optimise Mac Storage) that is fetched or evicted at any time.

SQLite's own documentation says a live database must never be kept in such a folder (§52). SQLite's safety depends on locks and on several files changing together, and a sync program gives neither.

### 38.2 What this app would do in such a folder today (*current*)

| What happens | Evidence |
|---|---|
| A sync folder counts as `local`: no code names OneDrive, iCloud Drive, Dropbox or Google Drive. The database therefore opens there in WAL mode, as three files (`aeterna.db`, `-wal`, `-shm`) that are uploaded separately | `src/main/app/paths.ts:144-149`; `src/main/startup/database.ts:79` |
| A database that arrives half-synced fails its check, is renamed aside, and **a new, empty database is started in its place**. The sync program then uploads the empty one to every PC | `src/main/db/connection.ts:275-295` |
| A PC that finds a key file it can read and no database yet (the database has not arrived) also starts a new, empty practice | `src/main/db/key-file.ts:258-269` *(10 Dec 2026, pass 350, R1)* Was: `src/main/db/key-file.ts:248-259`, before lane B of 9G moved the lines. |
| The key file is in the data folder and is wrapped for one Windows account on one PC. A second PC cannot read it, asks for the recovery sheet, renames the first PC's key file aside and writes its own. The first PC then does the same, at every change of PC | `src/main/app/paths.ts:157`; `src/main/backup/unlock.ts:59-66` |
| The lease that keeps a network share to one PC at a time is an ordinary file. In a sync folder it arrives late, "own" means "the same computer name", and a PC that finds its lease taken only writes a line in the log and stays open | `src/main/app/lease.ts:105`, `:111-121`, `:220-229` |
| Every background job starts on every PC that opens the app, so two PCs would both call HMRC and both spend its single-use refresh token | `src/main/index.ts:255-258`; `src/main/integrations/hmrc/oauth/refresh.ts:5-7` |

So two PCs on one live database in a cloud folder **will** lose data. One PC alone in such a folder is less dangerous but still wrong: the copy in the cloud is not a backup that can be trusted, and the next PC to be added turns it into the case above.

### 38.3 How a practice could be in that state today

Nothing in the app writes the data-location pointer yet (no file but `src/main/app/paths.ts` names it), and no screen chooses a data folder. A live database reaches a cloud folder today only by hand: a hand-written `data-location.json`, or a link (a junction) from the data folder into OneDrive. The protection in §40 must land **before** P6.5, P6.10 or any screen that chooses a folder.

---

## 39. The design, stage by stage

### 39.1 The principle, and the options

**The live database stays on each PC's own disk. The cloud folder carries only encrypted files that are written once and never changed, and no file in it has two writers.** A sync program handles such files well: there is nothing to lock and nothing to merge.

| Option | For | Against |
|---|---|---|
| A. A host PC with live clients | One writer and one audit log. People can type at the same moment. It alone truly enforces roles, because a staff PC holds no data | Every PC must reach the host: one office network, or a VPN. One PC must stay on. About 60 tasks, and it rewrites state that assumes one person (one event target, one vault key, about 80 module-level variables). OneDrive would carry only backups |
| **B. Hand-over through the cloud folder, one editor at a time** | Uses the owner's cloud folder. Works between an office and a home with no server and no network set-up. Changes no table. Reuses the backup and restore checks | One PC edits at a time. A PC that was out of touch can lose the minutes of work it typed (it is told, and the work is listed). Roles cannot be enforced against the owner of a PC that holds the data. About 58 tasks for stages 2 to 4 once the reviews' findings are counted, not the 38 first estimated |
| C. Merging change logs from several PCs | The only way to type at the same moment through a cloud folder | It must translate ids across about 150 foreign keys with no `AUTOINCREMENT`, split a gapless audit chain, and put a trigger on every one of 77 tables. It can produce a record nobody typed. **Rejected** |

**Chosen: a staged combination.** Stage 1 protects. Stage 2 is useful whichever way the practice goes. Stages 3 and 4 are option B. Option A stays as the one route to typing at the same moment (stage 7). The choice between B and A is made at the gate in §39.5, on two facts only the owner knows.

### 39.2 The stages

| Stage | What the practice gets | What a PC writes to the cloud folder | Size |
|---|---|---|---|
| **1 Protect** | A live database in a cloud folder is refused, with a checked way out. The first screen asks whether the practice already uses the app. A second PC no longer raises a false alarm about the audit log | Nothing. Each PC uses its own data folder, as today | 21 tasks (§50.1) |
| **2 Snapshots** | The one working PC publishes a verified, encrypted copy of the practice to the cloud folder as it works. The real size and delay are measured. Every backup names the PC that made it | The working PC only: snapshots and stored documents, each written once | about 12 |
| **Gate** | The owner's answers to two questions, a fortnight of clean checks on a second PC, and the cloud account confirmed (§39.5) | | |
| **3 Join and look** | Every approved PC opens the practice read-only: "data as of 10:42". A partner approves and removes PCs. The practice's key can be changed | Each PC: its own seat file and its own notes | about 24 |
| **4 The pen** | **Ask to edit**: one PC at a time holds the pen and changes things | Each PC: its own claims | about 22 |
| **5 Mac** | A signed Mac build. It can be done at any time after stage 1 | | about 8 |
| **6 Optional** | Readers' time entries and notes sent as requests that the editing PC applies | Each PC: its own requests | about 10 |
| **7 Instead of 3, 4 and 6** | A host PC with live clients: people type at the same moment | The host: backups only | about 60 |

Stages 1 to 5 come to about 87 tasks. That is no smaller than stage 1, the host and the Mac build together (about 89). The cloud-folder route is chosen for where it works, not because it is less to build.

### 39.3 The shared folder (*proposed*, stages 2 to 4)

`<cloud>/AETERNA CRM shared <key fingerprint>/`. Everything in it is encrypted under a key derived from the database key, so the cloud provider holds nothing it can read, not even who is working when.

| Path | Written by | Rule |
|---|---|---|
| `snapshots/<generation>-<digest>-<pc>.aeterna` | The editing PC | Written once. Today's backup file, plus a first block any version can read: generation, the parent's digest, schema, the publishing PC, `final`, and that PC's signature |
| `documents/ab/<name>` | The editing PC | Written once: the existing store of encrypted documents (`src/main/backup/store.ts:29`). **Never deleted automatically** |
| `devices/<pc>-<n>.json` | An approving PC | Written once: a partner's approval or removal of a PC, signed |
| `seats/<pc>.json` | That PC only | Rewritten by its one owner, through a temporary name: app version, a heartbeat counter, the newest snapshot that has fully arrived, the counters it has seen from the other PCs |
| `pen/<generation>-claim-<pc>.json` | That PC only | Written once, signed |
| `notes/<pc>/<n>.json` | That PC only | Written once, signed: what a reader did that the practice's audit log should hold (§44) |

Never in the cloud folder: a live `aeterna.db`, `-wal`, `-shm`, `database-key.json`, `audit-key.json`, the lease, licence files, device keys.

Each PC keeps a small local file, `sharing.json`, that a partner creates when the PC joins. Without it no code path differs from today's.

### 39.4 The rules that make it safe (added after the reviews)

1. **A snapshot has arrived only when all of it has.** A PC treats a snapshot as arrived when its database passes the restore checks **and every document it lists is present and decrypts**. A PC may take the pen only from a snapshot that has fully arrived. Until then it shows "Waiting for 14 documents from the practice's folder".
2. **A snapshot's document list comes from the database, not from the PC's folder.** It is built from the `documents` table and the parent snapshot's list. *Current:* a backup lists the files it finds on that PC (`src/main/backup/create.ts:243`) and a tidy removes stored documents no backup lists after a day (`src/main/backup/maintain.ts:59-65`), so a PC that never received some documents would delete them for everyone. In the shared folder nothing removes a stored document automatically.
3. **"Newest" is decided by headers, and an unreadable newer file blocks.** A file whose name shows a newer generation but which this PC cannot read (a placeholder not downloaded, an iCloud stub, a newer version's schema, damage) stops this PC taking the pen and is shown: "A newer copy exists that this PC can't read yet", with the reason.
4. **Every snapshot is signed by the PC that published it**, and each PC accepts snapshots only from PCs a partner has approved (§42). Snapshot keys derived from the database key cannot do this: every PC holds that key (`src/main/backup/crypto.ts:56-68`).
5. **Each PC remembers the newest generation and audit head it has accepted**, in a local file. A folder that has gone back to an older snapshot is refused: "This PC has seen newer data than the folder now holds." A PC that has just joined cannot know, which is a stated limit.
6. **A cloned PC is caught.** Every name and parent reference carries a digest of the content. If the folder shows a higher counter for this PC's id than the PC itself remembers, the PC was cloned or restored from an image: it takes a new id, becomes a reader and asks a partner to approve it again.
7. **Taking the pen.** A PC writes a claim, then waits until every seat that is alive has shown it has seen the claim. Two claims that cross are both seen by both PCs before either edits; the lower PC id wins and the other withdraws. A claim that no live seat answers within two minutes proceeds, and rule 9 bounds the damage.
8. **In touch, or working alone.** A PC is *in touch* while another seat shows its recent heartbeat. After a start, a wake from sleep or ten minutes without that, editing waits two minutes, and for the folder to be quiet for one minute, so that a laptop that was away sees what arrived while it was away before it edits. After that it may edit under an amber banner: "No other PC has been heard from since 09:12. If someone else has edited since, the work typed here will have to be typed again."
9. **A superseded PC loses alone.** A PC that finds the practice has moved on without it (a newer snapshot that does not descend from its own) goes read-only **by itself**. The other PCs are never frozen. Its unpublished work is set aside and listed from its own audit entries for retyping. Nothing is merged, with the one exception in §45.
10. **Publishing.** The editing PC publishes on a timer while there are changes (ten minutes *proposed*; stage 2 measures what the database's size allows), at the last sign-out, and at once after anything the outside world keeps (§45). Quitting shows "Publishing. Keep this PC on and connected" until the snapshot is written and, for up to a minute, until another seat has seen it.
11. **A silent holder.** A partner or a manager may take the pen from a PC that has shown no heartbeat for 15 minutes. The app says honestly that it cannot tell whether that PC is off or this PC's own sync is down. If the old holder was only offline, rule 9 applies to it when it returns.

### 39.5 The gate before stage 3, and the honest size

Stages 3 and 4 do not start until all three of these are recorded in `06_Plan.md`:

1. **The owner's answer to two questions.** *Must two people ever change things at the same moment?* and *Are the PCs in one office, or in different places?* If two people must type at once, the practice goes from stage 2 to stage 7 (the host), and stages 3, 4 and 6 are not built. If the PCs are in different places and one editor at a time is enough, stages 3 and 4 are the right route: a host would need a VPN.
2. **A fortnight of clean checks on a second PC.** A person on a second PC tests the newest snapshot each week with the existing trial restore, which changes nothing (`src/main/backup/restore.ts`, *test*). The working PC's own nightly check reads the header and the database only. It cannot be the gate, because it reads its own local file and would pass with OneDrive paused or full.
3. **The cloud account confirmed** as one the practice may keep client data in (§43.3).

If stage 4 is built and a PC is superseded more than about once a month in real use, that is the signal to move to the host.

---

## 40. What is built first to protect data (stage 1)

Stage 1 adds no shared file and no new holder of the key. It has four parts: recognise the folders, stop before opening one, offer a checked way out, and fix two defects that a second PC meets today.

### 40.1 Recognising a folder kept by a sync program (*proposed*)

`syncFolderOf(path)` in `src/main/app/sync-folders.ts` names the program that keeps a folder, or returns nothing. It compares real paths (links resolved, from the deepest part of the path that exists, so a folder not yet created is still judged), ignoring case on Windows and macOS.

| Program | Recognised by what it reports | Recognised by name |
|---|---|---|
| OneDrive (Windows) | The `OneDrive`, `OneDriveCommercial` and `OneDriveConsumer` environment variables. For a path that is not the standard data folder, also the sync roots OneDrive registers in the registry, which is how a SharePoint or Teams library synced outside the OneDrive folder is found | `OneDrive` and `OneDrive - <name>` under the home folder |
| OneDrive, Dropbox, Google Drive, Box (macOS) | | `~/Library/CloudStorage/<Program>-<account>` |
| iCloud Drive | | `~/Library/Mobile Documents` on a Mac; `iCloudDrive` under the home folder on Windows. On a Mac, `~/Desktop` and `~/Documents` are always treated as iCloud folders, because the app cannot cheaply tell whether "Desktop & Documents Folders" is switched on |
| Dropbox | The roots in Dropbox's own `info.json` | `Dropbox` under the home folder |
| Google Drive (Windows) | | A drive that holds `My Drive`; `My Drive` under the home folder |

Limits, stated plainly. A folder kept by a program not in this table (Nextcloud, Synology Drive, pCloud) is not recognised. A renamed folder is recognised only if its program reports it. The registry read and the SharePoint case are from Windows knowledge and are not checked here; the Installer pass in P9.10 proves or corrects them. The guide must say "any folder a sync program keeps", not a list of names.

### 40.2 Refusing to choose one

Every screen that will choose a folder for the live database (P6.5, P6.10, the first-run screen's later choices) calls `syncFolderOf` and refuses such a folder, saying why and offering it for backups instead. None of those screens exists yet, so this is a rule recorded now and applied when they are built.

### 40.3 The stop at start-up (*proposed*)

The check runs first in start-up step 2, before any folder, log or lease is created (`src/main/index.ts:121-149`). **If the check itself fails for any reason, start-up carries on as today** and the failure is logged: a fault in the guard must never stop a healthy PC.

| What start-up finds | What it does | What the person sees |
|---|---|---|
| The standard data folder, reached without a link, not in a sync folder | Carries on. The only new work is one path look-up; no program is run and the registry is not read | Nothing new |
| The standard data folder inside a recognised sync folder, with no link and no sign of a second PC | Carries on | A warning at each start: "This PC's data folder is inside OneDrive. Keep AETERNA CRM to this one PC until it is moved." |
| The same, with a sign of a second PC: a lease naming another PC, a key file this PC cannot read, a conflict copy of the database | Stops | As the last two rows |
| The data folder is a link into a sync folder | Stops | "AETERNA CRM's data folder on this PC is a link into OneDrive (`<folder>`). Two PCs using it would damage the practice's data." **Copy it to this PC**, **Use this PC's own folder**, **Quit** |
| The pointer names a sync folder that holds no database | Stops. Nothing is created there | "The data folder is set to `<folder>`, which OneDrive keeps. AETERNA CRM does not keep its working data in a synced folder." **Use this PC's own folder**, **Quit** |
| The pointer names a sync folder that holds a practice | Stops. Nothing is changed there | The same, with the PC and time of the last use if a lease shows them. **Copy it to this PC**, **Use this PC's own folder**, **Quit** |

**How the decision reads the folder** (`guardDataRoot` in `src/main/startup/sync-guard.ts`, P9.4; it decides only, and P9.6 acts). "The pointer names" covers any folder that is not the standard one, AETERNA_DATA_DIR's included. A link is judged before the folder's contents, so a link into a sync folder stops whatever the folder holds, and the decision says whether the link is the data folder itself or a folder above it. The signs of a second PC, read only when the folder is in a sync folder: a lease naming another PC, fresh or stale; a key file this PC's key store cannot open, or cannot read at all; a copy a sync program kept of `aeterna.db` (with its `-wal` and `-shm`), `database-key.json`, `audit-key.json` or `data-lease.json` (`aeterna-PC-B.db`, `aeterna (1).db`, `aeterna 2.db`, `aeterna (PC-B's conflicted copy …).db`), but not start-up's own `aeterna-pre-upgrade-<stamp>.db`; and another PC's note `AETERNA CRM copied to <PC>.txt` (§40.4; no version writes one since OD-104, and the name is fixed so a later copy and the guard agree). A key store that cannot open the key file is an answer, not a fault. In a copy run from source, `AETERNA_SYNC_ROOTS` (separated as `PATH` is) names extra folders to treat as kept by OneDrive, for tests; an installed copy ignores it and logs that it did, as it does `AETERNA_DATA_DIR`. The copy's buttons in the table are gone (OD-104): every stop offers **Use this PC's own folder** and **Quit**, except where there is no other folder of this PC's own to use, which offers **Quit** with the steps by hand (below).

**How start-up acts on it** (`runSyncGuard` in the same file, P9.6, the first call in step 2; `src/main/index.ts`). `proceed` carries on; `warn` adds a start-up notice and carries on; `stop` asks in a plain message box, **Quit** last and the default, and nothing is created in the stopped folder.

| The stop | What it offers |
|---|---|
| A folder the pointer names, for any reason (rows 4 to 6), the folder holding a practice or not (OD-104) | **Use this PC's own folder**: the pointer is renamed to `data-location.json.set-aside-<stamp>` (the next free name, `-2` on), then a restart. **Quit** |
| This PC's standard folder that is itself a link (row 4) | **Use this PC's own folder**: the link is removed with a call that refuses a folder (`unlink` after `lstat` shows a link), never what it points at, then a restart. **Quit** |
| A link higher up (row 4: `AppData`, the profile, or a folder above the one the pointer names) | **Quit**, naming the highest folder that is a link and the steps to undo it by hand |
| This PC's standard folder reached without a link, with a sign of a second PC (row 3) | **Quit**, with the steps by hand: that folder is this PC's own, so there is no other to use |
| A folder the pointer names that holds this PC's standard folder too | **Quit**, with the same steps |
| A folder `AETERNA_DATA_DIR` names (a copy run from source) | **Quit**: the variable decides, and the message says to clear it |

After **Use this PC's own folder** the PC opens its own folder: an existing practice if one is there, or the first-run screen (§41). The cloud folder is left exactly as it was. **Quit** changes nothing. A throw anywhere in `runSyncGuard` (the question, the rename, the restart) gives `proceed` and a line in the start-up log.

Every stop therefore has a way to a working app on this PC, and none of them touches the practice's data. When the stopped folder is not the standard one, the start-up log is written to the standard folder so the error window can point to it.

**Where a stop is logged** (P9.10b; found in A11's step 4 on 23 Nov 2026, where a link from the data folder into OneDrive was stopped correctly but no line reached any `startup.log`: the data folder's own `logs/` is reached through the link, so it is in OneDrive). A stop leaves its record on this PC's own disk, never where a link leads or a sync program keeps (`stopLog` in `src/main/startup/sync-guard.ts`):

| The stop | Where its log goes |
|---|---|
| Outside this PC's standard folder, and the standard folder is an ordinary folder that no sync program keeps | `logs/startup.log` in the standard folder, as before |
| The standard folder is itself the link, or a folder above it is (`AppData\Roaming`) | This PC's local folder: `%LOCALAPPDATA%\AETERNA CRM\logs\startup.log` on Windows (`~/Library/Logs/AETERNA CRM/logs/` on a Mac; `$XDG_STATE_HOME` or `~/.local/state` elsewhere) |
| The standard folder is inside the sync folder: the stop for a sign of a second PC, a pointer to a folder that holds the standard folder, or a pointer to another folder in the same sync folder | The same local folder |
| A pointer, read from a standard folder that is a link | The same local folder |
| Neither folder will do (the whole profile is a link into the sync folder, so the local folder is behind it too) | Nowhere: nothing is written |

A folder is used only when it is outside the stopped folder and its sync folder, no link is on its path and no sync program keeps it; a network folder counts as one no sync program keeps, as it does for the decision. The log is attached before the stop is written, so the stop line, the choice made (**Use this PC's own folder** or **Quit**) and what came of it are all there. A fault while looking for the place passes that folder over, and a local log that cannot be made is noted and left: neither turns the stop into a start. A log that cannot be attached in the standard folder gives `proceed`, as it did before.

**A link higher up the path** (the whole `AppData` folder, or the profile) is not the app's to remove. That stop offers **Quit** and the steps to undo the link by hand.

**The waiver** (*dropped*, OD-104; kept for the record). Support can write `sync-guard-waiver.json` in `<appData>/AETERNA CRM support/` naming one PC, one folder and an end date at most 30 days ahead. Under it the stop becomes a red notice at every start. It never applies when there is a sign of a second PC. It exists so that a wrong match, or a fault in the guard, can be lived with for days without a new installer on every PC. The stop's own message does not mention it.

### 40.4 Bringing the practice onto this PC: a checked copy, never a move (*proposed*)

The first draft moved the data and renamed the old database. The reviews showed that the rename would sync to the other PC and take its database away, and that an older version there would then start an empty practice in the shared folder. **The app therefore never renames, changes or deletes anything in the cloud folder.** It adds one file there, a plain note.

| Step | Rule |
|---|---|
| Offered only when | This PC can read the folder's key file (so the copy can be checked, and the PC that last used the practice is the one that copies it); no lease shows another PC inside the last 3 minutes; no note shows that another PC has already copied the practice; no restore is waiting in that folder. Otherwise the message says which of these it is and what to do |
| Copy | To a new, empty folder beside the standard one, `<appData>/AETERNA CRM data` (*proposed*), never one inside a sync folder: `aeterna.db`, its `-wal` if there is one (never `-shm`), `database-key.json`, `audit-key.json`, `licence-state.json`, `documents/` and `backups/`. Logs, the lease, set-aside files and a staged restore are left behind and listed |
| Each file | Read twice; if the two readings differ, the sync program is still writing it, and the copy stops: "OneDrive is still changing `<file>`. Wait until it shows 'Up to date', then try again." A file that cannot be read (a placeholder, and the PC offline) stops it the same way |
| Check | The copied database is opened with the key and must pass SQLite's full integrity check and foreign-key check; the audit head it records must be its newest audit entry; its schema must not be newer than this version |
| Conflict copies | If the sync program has kept more than one copy of the database (`aeterna-<PC>.db` and the like), each one that passes the checks is offered by name with the time of its last change, and the person chooses. The others are kept beside the copy, untouched |
| Confirm | "412 clients; last change 15/11/2026 at 17:02. Use this copy on this PC?" **Use it** or **Leave everything as it was** (the example figures are invented) |
| Then, and only then | The pointer is written in one rename and the app restarts. A note is added to the cloud folder: "This practice was copied to `<PC>` on `<date>`. That copy is the working one." The next start records the copy in the audit log |
| If any step fails | The new folder is removed, the pointer is as it was, and the cloud folder has had nothing added, changed or removed |

A second PC whose pointer names the same cloud folder is stopped by its own guard, reads the note and is told where the practice went: "Make a backup on `<PC>`, then choose *Use this PC's own folder* here and bring the practice in from that backup."

**Limits.** An older version on another PC does not have the guard and will keep opening the cloud copy; nothing in this version can stop an older one. The message says: "Do this when AETERNA CRM is closed on every other PC, and update those PCs before they are used again. Changes made there after this copy will not be in it." The old folder stays in the cloud with a full copy of the practice until a partner deletes it; the message and the guide say so.

### 40.5 The audit log after a restore on another PC (*current* defect, fixed in stage 1)

Restoring a backup on a second PC is offered today ("Moving to a new PC?", `src/renderer/src/components/recovery/RestoreOffer.tsx:17-19`). The restore never touches `audit-key.json` (nothing under `src/main/backup/` names it), so the new PC checks the practice's audit log with its own key and reports "Audit entry *n* was changed outside the app" for entries nobody changed (`src/main/access/audit-key.ts:143-158`; `src/main/access/audit.ts:338-339`). A scratch test of the audit module reproduced it. §44 gives the fix, and it lands before the first-run screen makes this path its first choice. *(10 Dec 2026, pass 350, R1)* Was: `src/main/access/audit-key.ts:142-157`, before lane B of 9G moved the lines.

### 40.6 Backups in a cloud folder (safe today, with two rules)

Backups are encrypted, written under a temporary name and renamed, never changed afterwards, and checked on restore (`src/main/backup/create.ts:258-281`). A backup folder inside OneDrive is therefore safe today.

- **Each PC has its own backup folder.** Two PCs that hold the same practice and back up into one folder mix two histories under one name, because a backup does not yet say which PC made it. Stage 2 adds the PC's name to the file and the list. Until then the guide says: one backup folder per PC.
- **No tidying in a sync folder** (P9.9). The tidy that removes stored documents no backup lists could remove ones that another PC's backup, not yet arrived, still needs. In a recognised sync folder the tidy leaves them, and says so. The folder grows a little. *Built* as `tidyStoredDocuments` in `src/main/backup/service.ts`, behind `syncFolderGuard` (off until P9.10): both tidies of stored documents (after the daily backup, and after a backup is deleted) ask `syncFolderOf` first, with the deep look at OneDrive's registered roots for a folder the person chose and not for the app's own. A folder a sync program keeps, or one the recogniser can't judge (as with a backup that can't be read, the tidy then keeps everything), keeps every stored document, and the result's reason names the program and its folder. Automatic backups beyond the newest 14 are still removed as before: each is a file this PC's own list names, and the first rule keeps another PC's backups out of the folder.

A restore reads every file, so a backup folder set to "online-only" needs the PC to be online; a file that cannot be fetched is reported by the existing checks as not in the folder.

### 40.7 The network-share lease is a separate job

OD-25's shared folder is a real network share, one PC at a time. Before P6.5 lets anyone choose one, the lease must name a PC by an id kept on that PC, not its computer name; judge silence by a counter watched on its own clock; and make a PC that loses the lease go read-only. The key file must also sit outside a network root, which OD-26 (a) requires and `src/main/app/paths.ts:157` does not yet do. These are P6.2b to P6.2d (*proposed*). They are not part of stage 1, because the guard already keeps a sync folder out altogether and the lease runs on every start, so changing it is not a protective step.

---

## 41. The first-run order

Shown only while nobody can sign in and no firm has been saved: **"Does your practice already use AETERNA CRM?"**

| Choice | What happens | Stage |
|---|---|---|
| **Yes: bring it onto this PC from a backup** | The existing restore dialog (`RestoreDialog mode="setup"`): choose the backup file, type the recovery key if this PC's key does not open it, restore and restart, sign in. The line under it reads: "For replacing a PC, or for a second PC that only needs to look. Work done on this PC afterwards stays on this PC. It does not go back to the other one." | 1 |
| **No: set up a new practice** | The wizard as today, from Firm details | 1 |
| *Bring data in from the master workbook* | A line, not a button: "That is step 6 of setting up a new practice." An import needs a partner's session, so it cannot come first | 1 |
| Yes: from the practice's shared folder | Choose the cloud folder, type the recovery key, ask a partner to approve this PC (§42) | 3. **Absent until then, not shown disabled** |
| Yes: from a network share | P6.10, after P6.3 to P6.5 and §40.7, one PC at a time | Later. Absent until then |

- A PC that already holds a practice never sees the question (`src/renderer/src/App.tsx:84`). Once the firm is saved, or after a restart part-way through the wizard, it does not return.
- Start-up still makes an empty database and key in the standard folder before the question (`src/main/index.ts:158-189`). A restore keeps them as its safety copy and never merges them.
- P6.6's step 0, "Where the data lives", follows the *new practice* choice. It no longer comes before the question.
- The question is not a wizard step, so the step list, "Step n of 7" and the resume rule are untouched.

---

## 42. Keys and joining a PC, including a Mac

### 42.1 What each PC holds

| Thing | Where it lives | Does it travel? |
|---|---|---|
| The database key | `database-key.json` in the PC's own data folder, wrapped by Windows DPAPI or the Mac Keychain for one account on one PC (`src/main/app/key-store.ts`) (*current*) | Never as a file. A partner types it once on each PC from the recovery sheet. **No key file is ever written to the cloud folder**, and no backup or snapshot holds the key |
| The recovery sheet | Paper, locked away | Whoever holds it can read every backup and snapshot of that key |
| The vault passphrase | People's heads; never stored (`src/main/references/vault.ts`) (*current*) | Typed where the vault is opened: on the editing PC only, from stage 3 |
| The audit key | `audit-key.json`, sealed for one PC (*current*) | Never. Each PC keys the entries it writes (§44) |
| The PC's own key pair (*proposed*, stage 3) | Made on that PC, sealed by its key store. One half signs what the PC publishes; the other half receives what a partner sends it | The public halves, inside the approval files |
| The outside key (*proposed*, stage 3) | On editing PCs only | Given at approval, wrapped for that one PC |
| The licence state | Sealed to one machine (*current*) | Never (§46) |

Because every PC's live data folder is local, OD-26 (a) holds for the cloud-folder design with nothing to build: each PC's key file is in its own folder.

### 42.2 Bringing a second PC in at stage 1

By backup and restore, with the recovery sheet, as today. The second PC then holds its own copy, which changes only on that PC. This is the honest meaning of stage 1 for a second PC, and the first-run screen says it.

### 42.3 Joining from stage 3 (*proposed*)

1. Install, and choose *Yes: from the practice's shared folder*.
2. Choose the cloud folder. A partner types the recovery key. That lets the PC read the snapshots.
3. The PC makes its own key pair and shows a short code.
4. On a PC that is already approved, a partner opens Settings → PCs → *Approve a PC*, types the code after entering their password again, and chooses **can look** or **can edit**. The approval is a signed file in the folder. A PC that can edit is also given the outside key.
5. The new PC checks the approval back to the practice's first PC, brings in the newest snapshot that has fully arrived, and the person signs in with their own username and password.

The recovery key alone lets a PC *read*: nothing can prevent that for someone who holds the sheet and can reach the folder. Approval decides whose snapshots and claims the other PCs *believe*. A PC that only looks never holds the pen: **staff PCs are approved as "can look"**.

**Removing a PC** (a leaver, a sold PC, a lost laptop) is a partner's action on an approved PC. That PC's later files are ignored by every PC. What it already holds cannot be taken back by any design. To stop it reading what comes later, the practice takes away its access to the cloud folder and, where the PC or the sheet may be in the wrong hands, uses **Change the practice's key**: a new key, a new recovery sheet and a new shared folder, and every PC joins again. The code has no such routine today. It ships with stage 3 (OD-91), because without it "remove a PC" would be a promise the app cannot keep.

**A copy goes stale.** A PC that has not heard from the practice's folder for 14 days (*proposed*) opens only to say so, until it has. This limits how long a disabled account stays usable on a PC that has stopped syncing. It is a rule of the app, and §43.2 applies to it.

### 42.4 A Mac (stage 5)

- The Mac build is configured in `electron-builder.yml`'s `mac:` section; the workflow's Mac job is switched off; the database module is native and built per processor. *(9 Dec 2026, OD-132)* Block 9G builds it now, for Apple silicon (arm64) only, signed ad hoc for the owner's own Mac: on a Mac with `npm run dist:mac` (P9.62), or built unsigned here with `npm run dist:mac:linux` (P9.62b) and signed by the owner with Apple's own `codesign`. Was: "The Mac build is configured, not built (`electron-builder.yml:109-129`)"; the `mac:` section has since moved (lines 149 to 170 at `dec03bc`), so it is cited by name.
- The Keychain ties what it wraps to the app's signature. An unsigned build is signed afresh each time it is built, so after an update the Keychain may ask for the Mac's password or refuse, and the recovery sheet would be needed again. **A signed and notarised build with the owner's Apple Developer ID is a condition of stage 5.** *(11 Dec 2026, OD-136)* The owner decided the Mac app ships signed ad hoc only and A13 is not bought, so this condition no longer holds: buyers get the ad hoc build and run the `xattr` and `codesign` lines after each install and update, and the Keychain risk above is theirs too. Was: the condition, as stated. This is from Apple's documentation and is not tested here. *(9 Dec 2026, OD-132)* The condition stands for buyers: no buyer gets the Mac app until it is signed and notarised (A13). 9G's ad hoc build is for the owner's own Mac; after each update the Keychain may ask again, and the recovery sheet is the way back. P9.69's Mac Installer pass records what the Keychain does after a rebuild. *(10 Dec 2026, P9.64)* When the Keychain refuses, the unlock window now says so in the Mac's words (the last item below).
- The standard data folder, `~/Library/Application Support/AETERNA CRM`, is not synced by iCloud. `~/Desktop` and `~/Documents` are refused for a live database (§40.1).
- "Optimise Mac Storage" replaces files with stubs. The app must treat a stub as "not arrived yet" and ask the person to keep the practice's folder downloaded.
- OneDrive on a Mac lives under `~/Library/CloudStorage` and behaves like OneDrive on Windows. **Where Windows and Mac are mixed, OneDrive is the folder to use.**
- Small things: the unlock message says "Windows account" (`lockedKeyMessage()`, `src/main/db/key-file.ts:129-135`); stored documents' names must be valid on both systems. *(10 Dec 2026, P9.64, OD-132)* On a Mac the unlock message now reads: "The database key file (…) was protected by another Mac user account or another computer, or the Mac’s Keychain didn’t let this copy of the app read it, so it can’t be opened here. It has not been changed. Unlock the database with its recovery sheet." (`lockedKeyMessage()` in `src/main/db/key-file.ts`, its words from `src/main/app/os-words.ts`). Windows keeps its sentence, "another Windows account or another computer", byte for byte (`tests/main/app/os-words.test.ts`). The audit key's notice for the same refusal follows in P9.64a. *(10 Dec 2026, pass 350, R1)* Was: (`src/main/db/key-file.ts:125`), before lane B of 9G moved the lines.

---

## 43. Roles, and what they can honestly promise

### 43.1 What a role means in each arrangement

| Arrangement | Who may change things | How far the role holds |
|---|---|---|
| Today: one PC | Whoever is signed in, by role and client scope, checked in each service (`src/main/access/policy.ts`) (*current*) | Against people using the app. The key file is readable by anyone signed in to that Windows account (`docs/ADMIN-GUIDE.md` §8) |
| Stage 3: a PC that looks | Nobody on that PC. Every write channel is refused except a short named list (signing in and out, and the channels that join and refresh) | The same, on a PC that now holds a full copy of the practice |
| Stage 4: the PC holding the pen | Whoever is signed in there, by role | The same |
| Stage 7: a host | Each person, from their own PC, by role | **Truly enforced.** A staff PC holds no data and no key; the host decides every request |

### 43.2 What the app cannot promise on a PC that holds the data

The database key on a PC is wrapped for the Windows or Mac account, not for the app. A person who owns that account can unwrap it and open the database with other tools. On their own PC a member of staff could therefore read every client, colleagues' password hashes and second-factor secrets, and the vault's contents in a form they could try passphrases against. This is true of today's single PC as well; several PCs give more people such a PC.

The design does what it can:

- **The practice's outside keys never reach a PC that only looks.** HMRC's client secret and refresh tokens, the Companies House key and the email passwords are sealed today under a key derived from the database key (`src/main/integrations/hmrc/connections.ts:54`), so every PC with the database could act as the practice at HMRC. From stage 3 they are sealed under a second key that only editing PCs hold (§42.1). A PC that looks shows "Connected on the editing PC". This matters for HMRC's terms, which ask for access by role (§25.3).
- **Staff PCs never hold the pen** (§42.3).
- **Vault reveals are refused on a PC that looks.** Otherwise the record of who revealed what would be lost at the next refresh.
- **The screens and the guide say it.** The first-run screen, Settings → PCs and `ADMIN-GUIDE.md` say that a PC which holds the practice's data is as trusted as the person who owns it, and that a practice which cannot accept that needs the host.

The reader's gate is its own list. The licence's read-only gate cannot be reused: it lets 64 write channels through (`allowWhenReadOnly`), among them `people.remove`, `vault.changePassphrase` and `vault.reveal`, and a change made through one on a PC that looks would be silently undone by the next snapshot. A test names every write channel and pins the list.

### 43.3 The cloud provider and the firm's duties

The draft privacy notice says "Everything stays on the firm's own computer" (`docs/legal/PRIVACY-NOTICE.md:9`). That stops being true the day a backup folder is put in OneDrive, which is possible today.

- The provider then holds the firm's client data, encrypted. It is the firm's processor, and the firm needs an account with a data-processing agreement: a business account. A personal OneDrive, a consumer iCloud account or an account that belongs to a member of staff should not hold client data until the firm's adviser has confirmed it. **This needs a solicitor's confirmation; it is not legal advice.**
- Snapshots are written once, so an erased client stays in older snapshots, in safety copies and in the provider's version history and recycle bin. Stage 2 adds a retention rule: the editing PC, and only it, removes snapshots older than the period the practice sets, never the newest three, and the guide tells the firm to set the provider's own retention to match.
- P9.2 rewrites the notice and `ADMIN-GUIDE.md` §8 and §10 accordingly.

---

## 44. The audit log

### 44.1 Today (*current*)

The audit log is one chain: ids with no gap, each entry's hash over the one before, the head kept in `app_meta` (`src/main/access/audit.ts:235-264`). From a switch-over entry on, each hash is keyed with the audit key, which is sealed for one PC and never in the database (OD-12; `src/main/access/audit-key.ts`). A backup's header records the audit head, and a restore checks it (`src/main/backup/file.ts:88-94`).

### 44.2 Stage 1: a new stretch after a restore from another PC (*proposed*)

The log becomes a chain of **stretches**, each keyed by the PC that wrote it.

- When a restore brings in a database from another installation (the restore changed the database key, `src/main/backup/restore.ts:520`), the old `audit-key.json` is set aside beside the safety copy it belongs to, and the next start makes a new audit key and records a new switch-over entry: "The audit log is keyed on this PC from this entry on."
- The check then verifies every link in the whole chain, the content of every entry written before any key, and the content of every entry in this PC's own stretch. The entries of the earlier stretch were checked against the backup's audit head when the backup was restored. They cannot be rechecked on this PC, and the check says so rather than calling them changed.
- A PC that has never restored from another PC takes exactly today's path. Its existing tests pass unedited.
- **As built (P9.8a).** The restore leaves a marker, `audit-key.after-restore.json`, before it renames `audit-key.json` to `audit-key.json.before-restore-<stamp>`, so a start cut off between the two, or a rename that fails, still ends in a new stretch: with the marker, start-up sets aside any key file it finds (as `audit-key.json.set-aside-<stamp>`) rather than write over it. The new stretch's switch-over id is kept in `audit-key.json` with `"keyedElsewhereBefore": true`. A database older than this PC's stretch, restored later under the same key, gets a new stretch again, since any keyed entries in it are the other PC's. On a PC with no key store the marker is removed and the restored log is left as it is (its keyed part reads "can't be checked here"). The proxy for "from another PC" is a changed database key: a restore that keeps the key takes today's path, so a later backup of the other PC's, restored once this PC already holds its database key, is checked with this PC's audit key as today (a limit while one PC at a time holds the practice, §42.2).

**What the person sees:** one notice at the start after the restore: "The audit log was keyed on another PC up to entry 1,204. From entry 1,205 it is keyed on this PC." The Security tile still says the log is in order. From then on that means "in order from the restore on, and linked without a gap before it".

**Limit.** Someone who can stage a restore on the PC itself, with the database key, can replace history; the screen then shows a stretch "keyed on another PC" where a PC that never restored would expect none. That is visible, but it is weaker than "changed". OD-12 never protected against a person with full control of the PC's files.

Leaving the log unkeyed after such a restore would be a smaller change. It was rejected: every practice that changes PC would lose the keyed log for good.

### 44.3 Stages 3 and 4 (*proposed*)

- **There is no shared audit key.** The first draft sealed one under the database key; every PC holds that key, so it would prove nothing.
- At each hand-over of the pen, the new holder starts a stretch under its own audit key. Each PC checks the links of the whole chain and the content of its own stretches, and shows the others as "written on `<PC>`; checked there".
- A signed snapshot ties the audit head to the PC that published it, and a PC accepts a snapshot only if the head it last accepted is still in the chain. Together these let any PC see that nothing it has already seen was removed or reordered, without holding another PC's key.
- **A PC that looks writes no audit entries of the practice's.** What it does that the practice should be able to see later (signing in and out, failed sign-ins, exports and prints) goes into signed notes that the editing PC records in the one audit log at its next publish, as "on `<PC>`: …". Until then they exist only on that PC and in its notes. A PC that never syncs never reports, which is a stated limit.

---

## 45. Things that happen once

Some things must be done by one PC only, or are kept by the outside world and cannot be undone by choosing another snapshot.

| Thing | Today (*current*) | Rule from stage 3 (*proposed*) |
|---|---|---|
| The fifteen background jobs | All start on every PC that opens the app (`src/main/index.ts:255-258`) | Only the PC holding the pen starts them. A PC that looks starts none |
| HMRC's refresh token | Single use: spending it issues a new one and kills the old (`src/main/integrations/hmrc/oauth/refresh.ts:5-7`) | Only the editing PC holds it (§43.2). It publishes at once after each rotation. After a forced take-over the connection is marked *check first*: one refresh is tried, and if HMRC refuses it, a partner connects again |
| A VAT return sent to HMRC | Start-up marks a return left `sending` as `unknown` and never re-posts it (`src/main/integrations/hmrc/vat-return.ts:267`) | Publish at once after each submission. After a take-over, the sync fetches HMRC's obligations before anyone is asked to file |
| Invoice and credit-note numbers; client codes | The later of the setting and the highest used, plus one (`src/main/records/work/settings.ts:164-172`) | Publish at once after each issue. After a forced take-over the new holder skips 100 numbers and records the gap, so a number the old holder gave a client while out of touch is never given twice |
| Email | Sent only when a person sends it | Publish at once after each send |
| Filing, sending and invoicing after a forced take-over | | Held until the old holder's seat shows it has seen the take-over, or a partner removes that PC (§42.3) |
| The recovery sheet, the vault passphrase, the licence key, the HMRC connection, the first-run wizard, the workbook import | Once per installation | Once per practice, on the editing PC. A joining PC never runs the wizard |
| Schema migrations | Run when the database is opened | The editing PC runs them on the practice's data; a PC that looks runs them on its own copy (§47) |
| Closing sessions the last run left open; idle sign-out | Ends every open session, whichever PC wrote it (`src/main/ipc/context.ts:110-112`; `src/main/auth/sessions.ts:138-152`) | Unchanged in effect: a PC's sessions are in its own copy, and the holder's are ended when the pen moves |

**The one thing that is carried across.** When a PC is superseded (§39.4 rule 9), its records of what the outside world already holds are brought into the practice's data, not listed for retyping: accepted VAT returns with HMRC's receipt, the submissions log, emails sent and invoices issued. They are matched by the client's code and HMRC's period key, and the invoice numbers fall inside the gap that was skipped. Anything that cannot be matched is listed for a partner. Everything else typed on the superseded PC is listed for retyping.

Sending email and filing with HMRC need the PC to be in touch with the folder (they need the internet in any case). An invoice can be issued out of touch.

---

## 46. The licence

*Current.* The licence state is kept in four sealed copies, and the seal is keyed from the machine's id (`src/main/licence/store.ts:51-63`). On another PC the copy in the database fails its seal and is ignored; keys count wherever they are found, each by its signature; a key bound to one machine is refused elsewhere (`src/main/licence/service.ts:348`); a PC's trial starts from its own valid copies, so each new PC would start a trial of its own (`src/main/licence/store.ts:110-137`).

| Point | Decision (*proposed*) |
|---|---|
| Stage 1 | Nothing changes. A second PC restored from a backup behaves as today |
| Licence keys | A shared practice needs a key that is not bound to one machine, or one per PC. Keys in the database travel in the snapshot and are checked by signature on each PC |
| The licence state row | Never travels: it is left out of every snapshot, so no PC sees another's as tampered |
| The trial | Its start travels in the snapshot's header, and each PC takes the earlier of its own and the practice's. Adding a PC no longer restarts it |
| A limit on the number of PCs per key | Not designed. It is the vendor's commercial decision |

---

## 47. Mixed versions

Each release is a full installer (`src/shared/product.ts`), so PCs will run different versions for days.

| Case | Rule | What the person sees |
|---|---|---|
| Stage 1: one PC has the guard and another has an older version | The older version opens a cloud folder as before. Nothing in the new version can stop it (§40.4) | The guide and the stop's message say: update every PC |
| The shared folder's format is newer than this PC knows | The PC goes read-only | "Update AETERNA CRM on this PC to carry on" |
| A snapshot's schema is newer than this PC's version | The PC cannot open it (`src/main/backup/database-copy.ts:78-85`, *current*). It stays on the newest snapshot it can read and cannot take the pen (§39.4 rule 3) | "This PC needs version 5.3 or later to see the practice's newest data. It is showing data as of 14/11/2026." (the example figures are invented) |
| This PC's version is newer than the practice's schema | A PC that looks brings its own copy up to date; that copy is disposable | Nothing |
| A newer PC wants the pen | Its next snapshot would have a schema the older PCs cannot read. Each seat says which schemas it can read; the pen is given when every live seat can, or when a partner confirms the others will be updated | "Two PCs have an older version and will stop seeing new data until they are updated: `<names>`." |

Update the PCs that look first and the editing PC last.

---

## 48. Failure modes, and what the person sees

Rows marked *1* are stage 1. The others are designed here and built with their stage.

| # | Stage | What goes wrong | What the app does | What the person sees |
|---|---|---|---|---|
| 1 | 1 | The pointer names a cloud folder with no database | Stops; creates nothing there | The reason, with **Use this PC's own folder** and **Quit** |
| 2 | 1 | The pointer names a cloud folder that holds the practice | Stops; changes nothing there | The reason, the last PC and time if known, with **Copy it to this PC**, **Use this PC's own folder**, **Quit** |
| 3 | 1 | The data folder is a link into a cloud folder | Stops | As row 2; for a link higher up, **Quit** and the steps |
| 4 | 1 | The standard folder is inside a sync folder with no link | Carries on; stops only on a sign of a second PC | A warning at each start |
| 5 | 1 | The guard itself fails | Carries on as today; logs it | Nothing |
| 6 | 1 | During the copy a file is still being synced, or cannot be fetched | Stops the copy; removes the new folder | "OneDrive is still changing `<file>`. Wait until it shows 'Up to date'." |
| 7 | 1 | The copied database fails its checks | Stops; the cloud folder is as it was | "The copy of the database didn't pass its checks, so nothing was changed. Restore your latest backup on this PC, or contact support." |
| 8 | 1 | Another PC has the folder open, or has already copied the practice | No copy is offered | Which PC, since when, and what to do there |
| 9 | 1 | The sync program kept two copies of the database | Each good one is offered by name | A choice, with the time of each one's last change |
| 10 | 1 | Another PC still runs an older version on the cloud copy | Nothing can be done from here (limit) | The warning before the copy; the note in the folder |
| 11 | 1 | A practice is restored on a second PC | A new stretch of the audit log (§44.2) | One notice; no "changed outside the app" |
| 12 | 1 | Two PCs back up into one cloud folder | The tidy leaves stored documents alone | "Left alone: this folder is kept by OneDrive." The guide: one folder per PC |
| 13 | Today | The recovery sheet is lost | Unchanged: no backup or snapshot can be read without it | As today |
| 14 | 2–4 | The sync is paused, or the cloud is full | Nothing this PC publishes is seen by anyone | "The practice's folder has confirmed nothing from this PC since 09:12." |
| 15 | 3 | A snapshot has not fully arrived | The PC stays on the one before | "Waiting for 14 documents from the practice's folder" |
| 16 | 3 | A newer snapshot cannot be read here | Blocks the pen on this PC | The reason: not downloaded, a newer version, or damaged |
| 17 | 3 | The folder has gone back to older data | The PC refuses it | "This PC has seen newer data than the folder now holds." |
| 18 | 3 | A PC was cloned or restored from an image | It becomes a reader under a new id | "This PC needs a partner's approval again." |
| 19 | 3 | A file comes from a PC that is not approved | Ignored | A line in Settings → PCs |
| 20 | 3 | Someone tries to change something on a PC that looks | Refused | "This PC is showing the practice's data as of 10:42. Changes are made on `<PC>`." |
| 21 | 3 | Newer data is ready on a PC that looks | Brought in at a restart | "Newer data is ready. Refresh now" restarts the app, and the person signs in again |
| 22 | 3 | The PC has been out of touch for 14 days | Opens only to say so | "This PC hasn't heard from the practice's folder since 01/11/2026." |
| 23 | 3 | A laptop is lost, or someone leaves | A partner removes the PC; for a lost PC or sheet, changes the practice's key | Settings → PCs; the guide's incident steps |
| 24 | 4 | Two PCs ask for the pen together | The lower id wins before either edits | "`<PC>` is editing now." |
| 25 | 4 | The holder's lid is closed and a partner takes over | The laptop is superseded when it returns, alone | On the laptop: "The practice carried on without this PC at 14:05. These 6 changes were not included", with the list |
| 26 | 4 | A PC edits while out of touch | Allowed, under the amber banner | The banner of §39.4 rule 8 |
| 27 | 4 | A take-over, then HMRC | Filing is held; the connection is checked first | "Filing is held until `<PC>` has been heard from, or a partner removes it." |
| 28 | 4 | The app is closed while publishing | Quitting waits | "Publishing. Keep this PC on and connected." |
| 29 | 5 | iCloud has evicted the practice's files on a Mac | Treated as not arrived | "Waiting for iCloud to download the practice's folder." |

---

## 49. Decisions

Decided on the owner's instruction of 15 November 2026 ("use your best judgement"), each as recommended. OD-81 is the next free number (`06_Plan.md` ends at OD-80).

| Id | Decided | Replaces or changes | Owner may want to overturn |
|---|---|---|---|
| OD-81 | The staged design of §39: protect, snapshots, the gate, then join and look, the pen, the Mac build | `01_PRD.md` §7 "Cloud storage or sync of any kind" is reworded: no cloud service of the app's own; a synced folder may hold backups and snapshots, never a live database | |
| OD-82 | A live database is refused in a folder a sync program keeps: the stop of §40.3, a checked copy and never a move (§40.4), the standard folder stopped only for a link or a sign of a second PC, and a 30-day waiver that support writes | Narrows OD-25: a shared folder is a real network share, one PC at a time | The waiver, yes: drop it and a wrong match needs a new installer |
| OD-83 | Through a cloud folder, one PC at a time edits. Nothing is merged, except the records of §45 that the outside world already holds | `01_PRD.md` §7 "multi-PC shared database" becomes "several PCs, one editor at a time" | **Yes.** If two people must type at the same moment, go from stage 2 to stage 7. His answer is the gate before stage 3 |
| OD-84 | Typing at the same moment means a host PC: later, optional, never a merge | Would reverse `01_PRD.md` §7 "server mode" | **Yes** |
| OD-85 | Each PC is given the database key once, from the recovery sheet, by a partner. No key file is ever in the cloud folder. From stage 3 a PC also needs a partner's approval, and only editing PCs hold the outside key | OD-26 (a) stands and now covers cloud folders. The first draft's "joining by approval" moves from stage 6 to stage 3 | Yes: a partner types the sheet on each PC |
| OD-86 | The audit log is keyed per PC, in stretches; snapshots are signed by the PC that published them; there is no shared audit key. A restore from another PC starts a new stretch, in stage 1 | Refines OD-12: "keyed by the PC that wrote the entry". Replaces the first draft's shared key | Yes |
| OD-87 | A shared practice needs a licence key not bound to one machine. The licence state never travels; the trial's start does, earliest wins. No limit on PCs per key is designed | 07 §15.3 item 6 | Yes: it is the vendor's commercial decision |
| OD-88 | The cloud folder must be on a business account with a data-processing agreement, confirmed by the firm's adviser. OneDrive is the folder to use where Windows and Mac are mixed. The Mac build needs the owner's Apple Developer ID. *(9 Dec 2026, OD-132; pass 347, R7)* Superseded for an ad hoc build: block 9G builds the Mac app now, signed ad hoc; a signed, notarised release still needs A13 | `01_PRD.md` §7 "macOS release", at stage 5 | Yes |
| OD-89 | The first-run order of §41 | 07 §15.5: step 0 follows the question | |
| OD-90 | Stage 1 is built now, as a third exception in `CLAUDE.md`. The guard, the copy and the audit fix stop data loss in an app that is already in use, on the ground OD-29 (a) used; the first screen is the owner's own request. Later stages wait for P1.5 and P2.53 | `CLAUDE.md`, *Core Workflow Constraints* | **Yes, and it needs his own yes first.** `CLAUDE.md` is the owner's rule file and says "forbidden". P9.1 does not start until he has confirmed the wording |
| OD-91 | Stage 3 is not switched on without: approval of PCs, removing a PC, changing the practice's key, the 14-day rule, and the outside key kept off PCs that look | The first draft left revoking a PC to stage 6 | Yes: he may accept "take away the folder" as enough, and save about 8 tasks |
| OD-92 | The privacy notice and the guide stop saying that everything stays on the firm's own computer, and say what a cloud provider then holds; a retention rule for snapshots | `docs/legal/PRIVACY-NOTICE.md` §2; `docs/ADMIN-GUIDE.md` §8, §10 | No, but a solicitor confirms the wording |

**Owner actions** (*proposed*, after A9 in the *Build order*): **A10**, confirm OD-90's wording; **A11**, the Installer pass of P9.10 on two Windows PCs that share one OneDrive folder; **A12**, answer the two questions of §39.5 and confirm the cloud account; **A13**, an Apple Developer ID, before stage 5.

---

## 50. Tasks

### 50.1 Stage 1 (Phase 9A, and P6.9 in Phase 6A)

Two switches, `syncFolderGuard` and `firstRunChoice`, live in `src/shared/several-pcs.ts` (*proposed*). Both are off until P9.10. Every function takes its switch as a parameter, so tests cover both settings. Stage 1 has no migration, no new channel, no new dependency and no Electron change.

Every task runs `npm run typecheck`, `npm run lint` and the tests it names; the full `npm test` and `npx electron-vite build` run in the *Full check* at each branch's merge (`CLAUDE.md`, the ruling of 10 November 2026).

- [ ] **P9.1 Record the owner's request, OD-81 to OD-92 and Phase 9**
  - Why: the owner's request of 15 Nov 2026; 07 §37–§52
  - Files: `.cursorrules` (the one code file). Documents: `CLAUDE.md` (the third exception, naming P9.1 to P9.10 and P6.9a to P6.9h), `docs/06_Plan.md` (the OD table, Phase 9, the progress table, owner actions A10 to A13), `docs/01_PRD.md` (§7 reworded; GAP-22 "a live database in a sync folder is opened"; GAP-23 "a restore on another PC reports the audit log as changed"), `docs/GAP_ANALYSIS.md`, `docs/07_Onboarding_Corrections.md` (this part)
  - Depends on: A10, the owner's own confirmation of OD-90's wording
  - Acceptance: `git diff --name-only` shows only `docs/**`, `*.md` and `.cursorrules`; `CLAUDE.md` and `.cursorrules` name the same tasks; `grep -c "OD-9[0-2]\|OD-8[1-9]" docs/06_Plan.md` is at least 12
  - Verify: `git diff --name-only`; `npm run typecheck`; `npm run lint`; a *Full check* at the merge, because `.cursorrules` changes
  - Branch: `docs/several-pcs`
  - Commit: `docs(plan): record the several-PC decisions and Phase 9`

- [ ] **P9.2 Say what a cloud folder holds, in the privacy notice and the guide**
  - Why: 07 §43.3; OD-92. A backup folder in OneDrive is possible today, so the notice is already wrong
  - Files: `docs/legal/PRIVACY-NOTICE.md`, `docs/ADMIN-GUIDE.md` (§8, §10) — documents only
  - Depends on: P9.1
  - Acceptance: `grep -c "Everything stays on the firm's own computer" docs/legal/PRIVACY-NOTICE.md` is 0; the notice says that backups the firm puts in a cloud folder are held there encrypted, and that the provider is then the firm's processor; the guide says one backup folder per PC and that the working data never goes in a synced folder; `git diff --name-only` shows only `docs/**`
  - Verify: `git diff --name-only`
  - Branch: `docs/several-pcs`
  - Commit: `docs(legal): say what a cloud backup folder holds`

- [ ] **P9.3 Recognise a folder kept by a sync program**
  - Why: 07 §40.1; GAP-22
  - Files: `src/main/app/sync-folders.ts` (new), `src/shared/several-pcs.ts` (new), `tests/main/app/sync-folders.test.ts` (new)
  - Depends on: P9.1
  - Acceptance: `syncFolderOf(path, probe)` names the program for `C:\Users\a\OneDrive - Firm\x`; a path under each OneDrive environment root; a SharePoint library the probe's registry reader returns; `C:\Users\a\iCloudDrive\x`; a root from Dropbox's `info.json`; `G:\My Drive\x` when the probe finds `G:\My Drive`; `~/Library/Mobile Documents/x`, `~/Library/CloudStorage/OneDrive-Firm/x`, `~/Desktop/x` and `~/Documents/x` on a Mac; a link into any of them; and a path whose last two parts do not exist yet. It returns nothing for `C:\Users\a\AppData\Roaming\AETERNA CRM`, `/Users/a/Library/Application Support/AETERNA CRM`, `C:\Users\OneDriveFan\AppData\Roaming\AETERNA CRM`, `D:\Data\x` and a UNC path. Case is ignored on Windows and macOS. The registry reader is called only when asked for the deep check. With each probe function made to throw in turn, the result is "not recognised" with the error returned, never thrown. `grep -rn "sync-folders" src` shows only the file itself
  - Verify: `npm test -- tests/main/app/sync-folders.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/sync-folder-guard`
  - Commit: `feat(system): recognise folders kept by a sync program`

- [ ] **P9.4 Decide what start-up may do with the data folder**
  - Why: 07 §40.3
  - Files: `src/main/startup/sync-guard.ts` (new), `tests/main/startup-sync-guard.test.ts` (new)
  - Depends on: P9.3
  - Acceptance: `guardDataRoot(input, deps)` returns `proceed`, `warn` or `stop` with its reason and facts, one test per row of §40.3's table. With the switch off it returns `proceed` and calls no dependency. For the standard folder reached without a link it calls no registry reader. A sign of a second PC (a lease naming another PC, a key file the fake key store cannot open, a conflict copy's name, another PC's note) turns the warning into a stop. A waiver that names this PC and this folder, with an end date not past and no more than 30 days after the file was written, turns a stop into `warn` unless there is a sign of a second PC. With each dependency made to throw in turn the result is `proceed` and the error is in `problems`. The fake file system records no write
  - Verify: `npm test -- tests/main/startup-sync-guard.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/sync-folder-guard`
  - Commit: `feat(system): decide whether start-up may open the data folder`

- ~~**P9.5 Copy a practice out of a cloud folder onto this PC, checked**~~ *Dropped (OD-104, 16 Nov 2026): no practice uses the app yet, so there is no data to copy out of a cloud folder (§60.1).*
  - Why: 07 §40.4
  - Files: `src/main/app/copy-practice.ts` (new), `tests/main/app/copy-practice.test.ts` (new)
  - Depends on: P9.3
  - Acceptance: every row of §40.4's table has a test. The copy is refused, with the reason, when the key file cannot be opened here, a lease shows another PC inside 3 minutes, another PC's note is there, a restore is staged there, the target exists and is not empty, or the target is in a sync folder. A file whose two readings differ, or that cannot be read, stops the copy and names the file. The copied database must pass `integrity_check` and `foreign_key_check`, its audit head must be its newest audit row, and `schemaProblem` must be null. `finish()` writes the pointer by one rename, and only after the caller's confirmation. With each step made to fail in turn, the source folder's listing and file hashes are identical before and after, the pointer's text is unchanged and the target is gone. The record of file-system calls shows no rename, removal or write under the source except the one new note
  - Verify: `npm test -- tests/main/app/copy-practice.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/sync-folder-guard`
  - Commit: `feat(system): copy a practice from a cloud folder to this PC, checked`

- [ ] **P9.6 Stop at start-up before opening a data folder a sync program keeps**
  - Why: 07 §40.3; GAP-22
  - Files: `src/main/index.ts`, `src/main/startup/sync-guard.ts`, `tests/main/startup-sync-guard.test.ts`
  - Depends on: P9.4
  - Acceptance: `runSyncGuard(deps)` is the first call in step 2, before `ensureDataFolders`, with the question, the restart and the pointer functions passed in. With the switch off it returns at once and the smoke run passes unchanged. A stop with no database offers **Use this PC's own folder** and **Quit**; the first renames `data-location.json` to `data-location.json.set-aside-<stamp>` and asks for a restart; **Quit** changes nothing. For a link that is the data folder itself, **Use this PC's own folder** removes the link with a call that fails on a folder holding files. For a link higher up, only **Quit**. In every stop the fake file system shows nothing created in the stopped folder, and the start-up log is attached to the standard folder when that is not the stopped one. `warn` adds a start-up notice and proceeds. A throw anywhere inside `runSyncGuard` gives `proceed` and a log line. `AETERNA_SYNC_ROOTS`, ignored in an installed copy as `AETERNA_DATA_DIR` is, names extra sync roots for tests
  - Verify: `npm test -- tests/main/startup-sync-guard.test.ts tests/main/app.test.ts`, `npm run typecheck`, `npm run lint`, `npm run smoke`
  - Branch: `feat/sync-folder-guard`
  - Commit: `feat(system): stop before opening a data folder kept by a sync program`

- ~~**P9.7 Offer the checked copy from the stop**~~ *Dropped (OD-104, 16 Nov 2026): no practice uses the app yet, so there is no data to copy out of a cloud folder (§60.1).*
  - Why: 07 §40.3, §40.4
  - Files: `src/main/startup/sync-guard.ts`, `src/main/startup/wait-window.ts` (new), `tests/main/startup-sync-guard.test.ts`
  - Depends on: P9.5, P9.6
  - Acceptance: when the stopped folder holds a practice and P9.5's conditions hold, the question also offers **Copy it to this PC**. While the copy runs, a plain window with no script says "Copying the practice to this PC. Keep this PC on." The summary question names the clients and the time of the last change; **Use it** calls `finish()` and asks for a restart; **Leave everything as it was** removes the new folder. Each conflict copy that passes the checks is offered by name with the time of its last change. When the copy is refused, the message carries P9.5's reason. With the switch off, none of this is reachable
  - Verify: `npm test -- tests/main/startup-sync-guard.test.ts`, `npm run typecheck`, `npm run lint`, `npm run smoke`
  - Branch: `feat/sync-folder-guard`
  - Commit: `feat(system): offer a checked copy when the data folder is in a cloud folder`

- ~~**P9.7a Record the copy in the audit log at the next start**~~ *Dropped (OD-104, 16 Nov 2026): no practice uses the app yet, so there is no data to copy out of a cloud folder (§60.1).*
  - Why: 07 §15.7 (moving the data folder is audited), §40.4
  - Files: `src/main/index.ts`, `src/main/startup/sync-guard.ts`, `tests/main/startup-sync-guard.test.ts`
  - Depends on: P9.7
  - Acceptance: at the first start after a copy, once step 3 has opened the database, one `dataFolder.copied` entry by the system is recorded with from, to and when, and no secret; the copy's note is marked as recorded and a second start records nothing; a failure to record is logged and does not stop start-up; with no note, no query is run
  - Verify: `npm test -- tests/main/startup-sync-guard.test.ts tests/main/audit.test.ts`, `npm run typecheck`, `npm run lint`, `npm run smoke`
  - Branch: `feat/sync-folder-guard`
  - Commit: `feat(system): record a copied data folder in the audit log`

- [ ] **P9.8 Check an audit log whose earlier part was keyed on another PC**
  - Why: 07 §40.5, §44.2; GAP-23; OD-86
  - Files: `src/main/access/audit.ts`, `tests/main/audit.test.ts`
  - Depends on: P9.1
  - Acceptance: `useAuditKey` takes a flag "the entries before my switch-over were keyed elsewhere". With the flag unset, every existing test in `tests/main/audit.test.ts` passes unedited. With it set, on a chain keyed by key A to entry 5 and by key B from a switch-over at entry 6: `verifyAuditChain` is `ok` and reports entries 3 to 5 as keyed elsewhere; changing entry 7 gives `changed` at 7; removing entry 4 gives `missing_before`; breaking the link between 5 and 6 gives `reordered`; changing entry 2, written before any key, gives `changed` at 2. `startNewKeyedStretch` appends one switch-over entry even when the chain already holds one
  - Verify: `npm test -- tests/main/audit.test.ts tests/main/audit-key.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/audit-after-restore`
  - Commit: `fix(audit): check a log whose earlier part was keyed on another PC`

- [ ] **P9.8a Key the audit log afresh after a restore from another PC**
  - Why: 07 §44.2; GAP-23. One unit with P9.8b
  - Files: `src/main/access/audit-key.ts`, `src/main/backup/restore.ts`, `tests/main/audit-key.test.ts`
  - Depends on: P9.8
  - Acceptance: when a restore that changed the database key has been applied and its database has opened, `audit-key.json` is renamed to `audit-key.json.before-restore-<stamp>` and a marker is left; a restore that fails and is put back leaves `audit-key.json` untouched. With the marker, `startAuditKey` makes a new key, records a new switch-over, writes its id with the flag of P9.8, shows one notice and removes the marker. A restore that keeps the key leaves no marker and changes nothing. With no marker, every existing test in `tests/main/audit-key.test.ts` passes unedited. The reproduced case (PC A's database, PC B's key file, after a restore) verifies `ok`
  - Verify: `npm test -- tests/main/audit-key.test.ts tests/main/audit.test.ts tests/main/backup`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/audit-after-restore`
  - Commit: `fix(audit): start a new keyed stretch after a restore from another PC`

- [ ] **P9.8b Test the audit log through a whole restore on a second PC**
  - Why: 07 §44.2. One unit with P9.8a, ticked together
  - Files: `tests/main/backup/startup-and-system.test.ts`
  - Depends on: P9.8a
  - Acceptance: a practice with a keyed audit log is backed up under one fake key store; restored into a second data folder under another, with the key from the sheet; started; and `verifyAuditChain` is `ok` there, both before and after the second PC writes an entry
  - Verify: `npm test -- tests/main/backup/startup-and-system.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/audit-after-restore`
  - Commit: `test(audit): cover the audit log through a restore on a second PC`

- [ ] **P9.9 Leave stored documents alone in a backup folder a sync program keeps**
  - Why: 07 §40.6
  - Files: `src/main/backup/service.ts`, `tests/main/backup/engine.test.ts`
  - Depends on: P9.3
  - Acceptance: with the switch on and the backup folder inside a recognised sync folder, the tidy removes nothing and its result says the folder is kept by that program; in any other folder, and with the switch off, the existing tidy tests pass unedited
  - Verify: `npm test -- tests/main/backup`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/sync-folder-guard`
  - Commit: `fix(backup): leave stored documents alone in a synced backup folder`

- [ ] **P6.9a Ask first whether the practice already uses the app**
  - Why: the owner's request of 15 Nov 2026; 07 §41; OD-89
  - Files: `src/renderer/src/screens/setup/FirstRunChoice.tsx` (new, visual only), `src/renderer/src/screens/setup/SetupWizard.tsx`, `e2e/smoke.mjs`
  - Depends on: P9.3 (the switch file)
  - Acceptance: with `firstRunChoice` on, `setupNeeded` true and no firm saved, the wizard's frame shows the question with the two choices and the workbook line, in §41's words; *No: set up a new practice* (`data-testid="first-run-new"`) shows Firm details; *Yes* opens the existing restore dialog; the choices for a shared folder and a network share are absent from the page; `RestoreOffer` and its `restore-offer` id stay. With the switch off the wizard renders exactly as today. `FirstRunChoice.tsx` calls no API. The smoke run waits for whichever of `first-run-new` and `setup-firm-name` appears first, so it passes with the switch either way
  - Verify: `npm run typecheck`, `npm run lint`, `npm run smoke`
  - Branch: `feat/first-run-order`
  - Commit: `feat(setup): ask first whether the practice already uses the app`

- [ ] **P6.9b Test the first-run question**
  - Why: 07 §41. One unit with P6.9a
  - Files: `tests/renderer/auth/first-run.test.tsx` (new)
  - Depends on: P6.9a
  - Acceptance: with a fake bridge: the question renders with the switch on and not with it off; *No* shows Firm details; *Yes* opens the restore dialog; the workbook line has no button; no question when a firm is saved or when `setupNeeded` is false; no element for a shared folder or a network share
  - Verify: `npm test -- tests/renderer/auth/first-run.test.tsx tests/renderer/slots.test.tsx`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/first-run-order`
  - Commit: `test(setup): cover the first-run question`

- [ ] **P6.9c to P6.9g Choose "set up a new practice" in the screenshot scripts** (five tasks)
  - Why: 14 `tests/renderer/*/screenshots.mjs` fill `setup-firm-name` at a first start. They are run by hand and are not gates, but they would stop at the question
  - Files: three scripts a task: P6.9c `aml`, `analytics`, `auth`; P6.9d `backup`, `clients`, `comms`; P6.9e `compliance`, `import`, `insights`; P6.9f `integrations`, `licence`, `references`; P6.9g `release`, `work`
  - Depends on: P6.9a
  - Acceptance: each script waits for whichever of `first-run-new` and `setup-firm-name` appears first and clicks the first when it is there; `grep -L "first-run-new" tests/renderer/*/screenshots.mjs` prints nothing after P6.9g
  - Verify: `npm run lint`; one script of each task run by hand
  - Branch: `feat/first-run-order`
  - Commit: `test(setup): choose "set up a new practice" in the screenshot scripts`

- [ ] **P6.9h Describe the first-run question**
  - Why: 07 §41
  - Files: `docs/02_AppFlow.md` (§4, §5), `docs/07_Onboarding_Corrections.md` (§15.5), `docs/USER-GUIDE.md` — documents only
  - Depends on: P6.9b
  - Acceptance: the question, its choices and the line about a second PC are in `02_AppFlow.md`; `git diff --name-only` shows only `docs/**`
  - Verify: `git diff --name-only`
  - Branch: `feat/first-run-order`
  - Commit: `docs(setup): describe the first-run question`

- [ ] **P9.10 Switch stage 1 on**
  - Why: 07 §40, §41
  - Files: `src/shared/several-pcs.ts`. Documents: `docs/ADMIN-GUIDE.md` (where backups may go, where the data may not, and how to undo a hand-made link), `docs/PASSES.md`
  - Depends on: every task above, merged; A11
  - Acceptance: both switches are true; the full `npm test`, `npx electron-vite build` and `npm run smoke` pass; an *Installer* pass on two real Windows PCs that share one OneDrive folder is recorded with these results: a standard installation starts as before on both; a pointer into OneDrive with no database gives the question, and **Use this PC's own folder** works; a pointer into a OneDrive folder that holds a test practice gives **Copy it to this PC**, the copy opens, and the cloud folder's listing and hashes are unchanged but for the note; the second PC is told where the practice went; a link from the data folder into OneDrive is stopped; a SharePoint library synced by OneDrive is recognised
  - Verify: `npm run build`, `npm run smoke`, `npm run dist:win:linux`; *Installer pass*
  - Branch: `feat/several-pcs-stage-1-on`
  - Commit: `feat(system): switch on the sync-folder guard and the first-run question`

### 50.2 Risk of breaking today's app, honestly

| Tasks | What they touch | Risk |
|---|---|---|
| P9.1, P9.2, P6.9h | Documents and `.cursorrules` | None to the app |
| P9.3, P9.4, P9.5 | New files that nothing calls | None until they are wired in |
| **P9.6** | Step 2 of `src/main/index.ts`, which every start runs | **Low to medium.** It is the one place in stage 1 that could stop the app starting. Held by: the switch being off until P9.10; fail-open; a standard installation only ever getting "carry on" or a warning; the smoke run. The question itself is a native dialog that no automated test can click: its decisions are unit-tested, and its wiring is proved only by the Installer pass |
| P9.7, P9.7a | Reached only from a stop; P9.7a adds one guarded call in step 3 | Low; P9.7a low to medium, because step 3 runs on every start |
| **P9.8, P9.8a, P9.8b** | The audit log's check and its key at start-up | **Medium.** This is the core of the audit log, and step 3 runs it on every start. Held by: a PC that has never restored from another PC taking exactly today's path, with the existing tests unedited. The new path replaces a certain false alarm |
| P9.9 | The backup tidy | Low. Its only effect is that fewer files are removed |
| P6.9a to P6.9g | The first-run wizard and scripts | Low. A practice that already has a user never reaches the wizard. A mistake would show on a new PC's first screen; the test and the smoke run cover it |
| P9.10 | Turns the guard and the question on | Low to medium: this is when the guard first acts on real PCs. Hence the Installer pass on two PCs first |

Two things stage 1 cannot do. It cannot recognise every sync program (§40.1). And it protects only PCs that have this version (§40.4).

### 50.3 Later stages, in outline

| Stage | What its tasks cover | About |
|---|---|---|
| Before P6.5 | P6.2b to P6.2d: the lease by a PC's own id, silence by a counter, read-only when the lease is lost; the key file outside a network root. P6.4 to P6.8 are then re-cut: the chooser refuses a sync folder, and the move is P9.5's checked copy | 6 |
| 2 Snapshots | Publishing split from `makeBackup`, so that a publish adds no `backups` row and no audit entry (`src/main/backup/create.ts:284-317`); the first block any version can read; the document list from the database and the parent; no automatic removal of stored documents; the retention rule; the PC's name in every backup and in the list; the nightly check of header and database; the partner's "shared folder" block; size and delay recorded; a fake sync folder for tests | 12 |
| 3 Join and look | Each PC's key pair; approvals and removals; signed snapshots; the local record of what was accepted; the reader's own way of bringing a snapshot in (not the restore's swap at start-up, which keeps a safety copy each time and writes a restore entry); the reader's gate and its pinned list; jobs only on the editing PC; readers' notes into the audit log; the licence state left out and the trial's start carried; the outside key; the 14-day rule; changing the practice's key; seats; the mixed-version rules; the first-run choice; Settings → PCs; the guide and the incident steps; a smoke run with two copies of the app | 24 |
| 4 The pen | Claims and the wait for seats; publishing on a timer and at once after outside effects; quitting held while publishing; taking over a silent holder; the superseded state and its list; the hold on filing and sending after a take-over; skipped number blocks; HMRC checked first; the carry-over of §45; audit stretches at each hand-over; the version rule for the pen; **Ask to edit** and the banners | 22 |
| 5 Mac | The Developer ID; a signed and notarised disk image; the Mac job in the workflow; the Keychain across updates; document names valid on both systems; iCloud stubs; an Installer pass on a Mac | 8 |
| 6 Optional | Readers' time entries and notes as requests, each carrying the row's id **and** its `created_at`, because without `AUTOINCREMENT` a deleted highest id is reused | 10 |
| 7 Instead of 3, 4 and 6 | The host with live clients | 60 |

### 50.4 How stages 2 to 4 are tested

The database, the paths, the field key and the audit key are globals of one process, and the machine id has no override, so two PCs cannot be imitated inside one test process. Three layers are used instead.

1. **The pen's logic is pure**, with the folder passed in: claims, seats, "in touch", superseded.
2. **A fake sync** in tests: one mirror folder per PC, never one shared folder, with delay, reordering, half-written files, conflict copies and placeholders.
3. **A smoke run with two copies of the app**, each with its own data folder, using source-only switches for the sync roots and the PC's id, ignored in an installed copy.

### 50.5 Review findings not acted on, and why

| Finding | Why not |
|---|---|
| Rename the old database after the move, so no PC can open it again (the first draft) | Reversed. The rename syncs to the other PC and takes its database away (§40.4). The cost is a stated limit: an older version elsewhere keeps opening the cloud copy |
| Refuse the copy whenever a `-wal` file is present | Not as stated. A `-wal` is also left by this PC's own crash. It is copied with the database and the copy must pass the checks; the copy is refused when a lease shows another PC inside 3 minutes |
| Editing waits until another seat has answered, always | Not as stated. A practice whose other PCs are switched off could never edit. Editing waits two minutes and for a quiet folder, then proceeds under the banner, and a superseded PC loses alone |
| Keep sign-in secrets (second-factor secrets, password hashes) off PCs that look | Not possible: a person signs in on that PC against its own copy. Stated as a limit (§43.2). The outside keys are kept off |
| A limit on the number of PCs per licence key | The vendor's commercial decision; not designed (§46) |
| A `synced` kind in `dataPathsFor` (the first draft's P9.3) | Dropped. The guard asks `syncFolderOf` itself, so `src/main/app/paths.ts`, which every start runs and which two other modules read, is not changed in stage 1 |
| One shared audit key (one review asked for it; another showed it proves nothing) | Replaced by stretches keyed per PC and signed snapshots (§44) |

---

## 51. What it will not do

- Let two people change things at the same moment through OneDrive or iCloud Drive, or merge work done apart, beyond the records of §45.
- Open a live database in a folder a sync program keeps. The one exception is the 30-day waiver of §40.3, on one PC with no sign of a second.
- Recognise every sync program. A folder kept by one it does not know is opened as today.
- Stop an older version of the app, on another PC, from opening a cloud folder.
- Make roles a security boundary on a PC that holds the practice's data and its key. Only the host does that.
- Take back what a lost or removed PC already holds. Changing the practice's key protects what comes after.
- Know that the sync program has uploaded a file. It shows what other PCs have confirmed.
- Keep an erased client out of old snapshots, or out of the provider's version history, before the retention period ends.
- Need an Electron upgrade, a new native module or a new dependency. Stage 1 needs no migration either.

---

## 52. Sources for Part D

**Code, read at `1a8e865`:** `src/main/app/{paths,lease,key-store}.ts`; `src/main/index.ts`; `src/main/startup/{database,steps,error-window}.ts`; `src/main/db/{connection,key-file}.ts`; `src/main/access/{audit,audit-key}.ts`; `src/main/backup/{create,crypto,file,store,maintain,restore,unlock,startup,database-copy,service}.ts`; `src/main/ipc/{registry,context,hmrc}.ts`; `src/main/licence/{store,service,machine}.ts`; `src/main/records/work/settings.ts`; `src/main/integrations/hmrc/oauth/refresh.ts`; `src/main/auth/sessions.ts`; `src/shared/product.ts`; `src/shared/contracts/` (64 channels flagged `allowWhenReadOnly`; 194 write and 145 read channels); `src/main/db/migrations/` (144 `REFERENCES`, no `AUTOINCREMENT`); `src/renderer/src/App.tsx`, `screens/setup/SetupWizard.tsx`, `components/recovery/RestoreOffer.tsx`; `e2e/smoke.mjs`; `electron-builder.yml`; `tests/main/{audit,audit-key,app,startup-database}.test.ts`, `tests/main/app/`, `tests/main/backup/`.

**Documents:** `docs/01_PRD.md` §7, §8; `docs/06_Plan.md` (the rules, the progress table, P1.5, P2.53, P6.1 to P6.8); this document §15, §19; `docs/ADMIN-GUIDE.md` §8, §10; `docs/legal/PRIVACY-NOTICE.md` §2; `CLAUDE.md`.

**Reproduced:** the false audit alarm on a second PC, by a scratch test of the audit module run outside the repository. The repository was not changed, and no real client data was seen.

**Outside sources, by name (none tested here):** SQLite's documentation, "How To Corrupt An SQLite Database File" and "SQLite Over a Network, Caveats and Considerations"; Microsoft's documentation of OneDrive Files On-Demand and of syncing SharePoint libraries; Apple's documentation of iCloud Drive, "Desktop & Documents Folders" and "Optimise Mac Storage"; Dropbox's and Google Drive's documentation of their desktop folders; HMRC's terms of use for software (§25.3 of this document).

---

# Part E — The database closes after the last sign-out (owner request, 15 Nov 2026)

## 53. The database closes after the last sign-out, and locks in a later stage (owner request, 15 Nov 2026)

**Status:** proposed; nothing here is built. Lines marked *current* were read from the code at `1a8e865`. Names marked *proposed* (files, functions, task and decision numbers) don't exist yet. Part D (§37 to §52) is the several-PC design; this section is written to fit it.

Three things were tried in a scratch copy of the sources, never in the repository (§53.18): the vault change of §53.4 with its test, the forwarding handle of §53.11 under every main-process test, and the handle on a real encrypted file.

### 53.1 What the owner asked for

"Database should be locked after all sign out." And: "Use your best judgement and take necessary actions without breaking the app."

A past upgrade crashed the whole app for the owner. So the change must be the smallest that honestly does what he asked, nothing that works today may stop working, and the risks are stated plainly. The practice's data is also to be used from several PCs through a OneDrive or iCloud Drive folder (Part D (§37 to §52)): each PC keeps its working database on its own disk, and a new PC has to be given the database key.

Read against the code, the request splits into three, and only the first two can be built safely now:

| Step | What the person gets | When |
|---|---|---|
| **0. The vault locks at every session end** | The next person to sign in never finds the client logins already unlocked | Now. A correction, safe by itself (§53.4) |
| **1. Closed** | After the last sign-out the app stops its background work, closes the practice's data file and forgets the keys it holds. One whole, encrypted file is left on the disk. Signing in opens it again | Now, in small tasks that change nothing until the last one (§53.5–§53.14) |
| **2. Locked** | Nothing on the PC can open the practice's data until a person types their password: the password is what brings the key | Later, with the several-PC key work, after the decisions of §53.16 |

The word matters. After stage 1 the data is **closed**, not locked: the PC still keeps the key in `database-key.json`, which opens for the Windows or Mac account without a password. Every screen, guide and decision uses "closed" until stage 2 is built (OD-94, *proposed*).

### 53.2 What "locked" means, threat by threat

Each cell says how much protection there is: **Real**, **Partly** or **Not at all**.

| Threat | Today (*current*) | After step 0 and stage 1 (closed) | After stage 2 (locked) |
|---|---|---|---|
| The next person to sign in on this PC | **Not at all** for the vault: its key stays in memory after sign-out (`src/main/references/vault.ts:119`), so a manager who signs in after a partner can show stored passwords without the passphrase, for up to 15 minutes. **Real** for everything else (the session is gone) | **Real**: the vault key is wiped at every session end; the passphrase is never on disk | Real |
| A copy of the data folder made while the app sits signed out (a backup program, a sync program, a USB stick) | **Partly**: the copy is encrypted but can be torn, because the newest changes are in `aeterna.db-wal`, a separate file | **Real**: one complete, encrypted `aeterna.db` and no `-wal` (measured, §53.18). The key file is still beside it, sealed to the Windows or Mac account | Real |
| HMRC and Companies House being called, and the practice's records changing, with nobody signed in | **Not at all**: fifteen background jobs run from start-up to quit, whoever is or isn't signed in (`src/main/index.ts:255-258`) | **Real**: nothing calls out and nothing writes while closed. Only the backup check opens the file (§53.9) | Real |
| Someone at the unlocked Windows or Mac account (a colleague, a visitor, IT support) | **Not at all**: the key file opens for that account without a password, and the running app holds the key | **Not at all** for the practice database: a short script can still unseal the key file. **Real** for the vault's secrets | **Real, with limits**: a person's password is needed. A keylogger, an altered copy of the app, an old copy of the key file or a saved recovery sheet still defeat it |
| A stolen laptop, switched off | **Partly**: the Windows password and disk encryption guard the key file | **Partly**, unchanged. Disk encryption and the Windows password remain the guard, and `ADMIN-GUIDE.md` says so | **Partly**, a little better: a password must also be guessed, offline, once the account's seal is beaten |
| Malware running as the person | **Not at all** | **Not at all** | **Partly**: only while someone is signed in, or by capturing a password |
| Memory read from outside (a crash dump, the page file, hibernation) | **Not at all**: the keys are in memory for the whole run | **Partly**: SQLCipher's key and the field keys are gone while closed. JavaScript strings, the page file and a dump written earlier can't be wiped, and the audit key stays (§53.6) | **Partly**, with the same limits |

What stage 1 will not do must be said where the owner will read it: it does not keep out someone who can use the unlocked Windows or Mac account. Until stage 2, a screen lock on the PC and disk encryption are what protect the data from a person at the keyboard.

### 53.3 The two designs, and the choice

| Option | For | Against |
|---|---|---|
| A. Close and forget: close the file after the last sign-out; the key stays in the key file | No change to how the key is kept, so no new way to be locked out. One stable handle means the fifteen jobs, the licence service, HMRC and Companies House need no re-pointing | It is not a lock (§53.2). As first drawn it reopened by itself for the sign-in screen, could lose the HMRC connection, and ran production through a handle no test used |
| B. Passwords hold the key: the key exists only in key slots, one per person, wrapped by that person's password | The only design that earns the word "locked" | Old key files and saved recovery sheets still open today's database, because the key never changes. Slots sealed per PC break password changes across several PCs. Migrations move behind the first sign-in. A lost slot or a forgotten password is a lock-out unless recovery is built first |
| **C. Staged: step 0 now, A's closed state as stage 1, B as stage 2 with the several-PC key work** | Each stage is honest about what it gives. Stage 1 cannot lock anyone out, and its handle, holds and channel rules are exactly what stage 2 needs | The owner's word is not fully met until stage 2 |

**Chosen: C** (OD-93, *proposed*). Stage 1 takes A's stable handle, and takes from B and from the two reviews: the vault task fired from `endSession` only; routine sign-in screen calls answered without opening the file; a way back to today's behaviour that is read before anything is built; never closing while no person exists; a hold for every background run so a close can't cut an HMRC token refresh in half. §53.15 lists every objection raised and what became of it.

### 53.4 Step 0: the vault locks at every session end

**Today (*current*).**

- The vault key is one module variable (`src/main/references/vault.ts:119`). It is wiped when the handlers register (`src/main/ipc/references.ts:65`), on **Lock**, at exit, and lazily after 15 minutes without use (`vault.ts:171-174`).
- Signing out clears only the password re-entry proof (`src/main/auth/sessions.ts:57-61`). So a partner unlocks, signs out, a manager signs in, and `vault.reveal` works without the passphrase.
- The passphrase just chosen is kept in memory for the print window (`vault.ts:291-297`), and that outlives the session too.
- After start-up every session end goes through `endSession` (`src/main/ipc/context.ts:97-99`): sign-out, idle, access off, a reset, removal, the wrong-password lock, a second sign-in on the window (`src/main/ipc/auth.ts:37-44`) and a closed window (`context.ts:102-107`). Nothing is told when it happens.

**Proposed.**

- `endSession` tells keyed listeners when its `UPDATE` changed a row (`onSessionEnd(id, listener)`, *proposed*). A listener that throws is logged and never undoes the session's end.
- The vault registers one listener when its module loads, so `src/main/ipc/references.ts` is not touched. It wipes the key at once, forgets the passphrase waiting to be printed, keeps the pause after five wrong passphrases, and writes `vault.lock` to the audit log as the system's, only when the vault was open.
- A passphrase still being checked when a session ends does not unlock the vault afterwards. Unlocking derives its key off the main thread for about half a second (`vault.ts:372-384`), and a sign-out can land inside that.
- The listener is on `endSession` only, never on `bindSession`: the test helpers re-bind a session per role with the vault open (`tests/main/references/helpers.ts:53-57`), and a new person can only arrive through `bindNewSession`, which ends the previous session first.

What the person sees: after signing in, the vault is always locked and asks for its passphrase. Nothing else changes.

### 53.5 Stage 1: two states, and what moves between them

There are two states. **Open** is today's. **Closed** means the file is shut, the keys of §53.6 are forgotten and no job runs. The controller hears that a session has ended through step 0's `onSessionEnd`.

| From | What happens | To | What the app does |
|---|---|---|---|
| Open | The last open session ends, by any route | Open, closing considered | A 3-second timer starts (`CLOSE_AFTER_MS`, *proposed*). Nothing runs inside the call that ended the session |
| Open, closing considered | The timer fires and everything in the rules below holds | Closed | The closing steps of §53.6: the copy is taken first, then everything else in one turn of the event loop |
| Open, closing considered | Something still uses the data (a call, a job run, a backup, a download) | The same | Waits for it to finish, however long, then closes. The log says what it is waiting for |
| Open, closing considered | Someone signs in | Open | The timer is dropped. Nothing was stopped |
| Closed | A person does something at the sign-in screen that needs the data: a sign-in attempt, an invitation code, the Day and Night switch (§53.8) | Open | The opening steps of §53.7, then the call. A session afterwards starts the jobs; none starts the timer again |
| Closed | The backup check finds a backup due (§53.9) | Open, then Closed | Opens, runs today's daily backup step, closes |
| Closed | Any other call | Closed | Answered from the copy taken at closing, or refused with today's "Sign in to carry on." (§53.8) |
| Closed | Opening fails | Closed | A plain message; nothing is created, set aside or migrated (§53.7) |
| Either | Quit | — | Today's quit steps (`src/main/index.ts:281-287`); a close that was being considered is dropped |

Rules for closing, all checked when the timer fires and again in the turn that closes:

1. **A person exists.** While nobody can sign in (a new installation, the restore offer, a damaged database set aside) the app never closes, and the jobs start at step 9 as today.
2. **No session is open**: `sessions WHERE ended_at IS NULL` is empty. This is right at once, where the window's binding can lag (`context.ts:88-94`).
3. **Nothing holds the database** (§53.11). An HMRC look that is refreshing its single-use token is never cut off.
4. **Not quitting**, and the way back (`keep-open`, §53.11) is not in force.

Start-up is unchanged through step 8: the database is opened, checked and migrated as today (`index.ts:158-189`). With a person on record and nobody signed in, step 9 then starts the timer instead of the jobs, so the app is closed a few seconds after it starts and the jobs begin at the first sign-in.

Sign-in never waits behind closing. Taking the copy changes nothing, and a sign-in that arrives meanwhile simply fails rule 2, so the close is dropped. What follows is one synchronous step that takes milliseconds (§53.18); there is nothing to cancel half way.

### 53.6 What is cleared and released at closing, and what is kept

In this order. Step 1 is taken first and thrown away if anyone signs in meanwhile. Steps 2 to 6 then run in one turn of the event loop. Steps 2 and 3 can still be abandoned (§53.11, *Standing down*); step 4 is the point of no return, and nothing after it can fail the close.

| # | Step | Detail |
|---|---|---|
| 1 | Take the copy | The signed-out answers of `auth.status`, `appearance.get`, `licence.status` and (unpackaged builds) `dev.firstUser`, by running today's handlers once; the newest migration's id; and the time the next automatic backup is due |
| 2 | Stop the jobs | `stopJobs`, keeping only `appearance.osTheme`. The stop functions write first, as at quit: HMRC notes the time open (`src/main/integrations/hmrc/sync/schedule.ts:533-541`), Companies House saves its place and closes its stream (`src/main/integrations/companies-house/service.ts:131-139`) |
| 3 | Checkpoint | `wal_checkpoint(TRUNCATE)` on a local folder |
| 4 | Close the connection | SQLCipher's copy of the key goes with it. `aeterna.db` is then the only database file on disk |
| 5 | Remember the file | Its size and modified time, in memory, for the check at opening |
| 6 | Forget | See the table below. Each line is tried by itself; a failure is logged and never reopens anything |

| Cleared at closing | Where it lives (*current*) | How it comes back |
|---|---|---|
| The connection and SQLCipher's key | the native handle | The opening steps (§53.7) |
| The field keys | `src/main/security/field-crypto.ts:86` | `initFieldCrypto` with the key that has just opened the file, so it can't disagree with it |
| The backup key map | `src/main/backup/environment.ts:34`; `forgetBackupKeys()` exists and has no caller | Read again by the next backup |
| The vault key and the passphrase sheet | `vault.ts:119` | Step 0 has already wiped them; the passphrase is typed again |
| Password re-entry proofs | `src/main/auth/reauth.ts` | Already cleared with each session (`sessions.ts:59`) |
| The window's session binding | `context.ts:41` | A sign-in binds a new one |
| HMRC access tokens | `src/main/integrations/hmrc/oauth/refresh.ts:107` | The next call refreshes, under the per-connection lock. The holder itself is kept, so two refreshes can never run at once |
| The Companies House key in its client | `service.ts:105` | Read again from its sealed setting at the next start |
| The Microsoft 365 access token | `src/main/email/service.ts:302`; `resetEmailAccess()` exists | The next send refreshes |
| Opened copies of documents in the temporary folder | `src/main/records/comms/documents.ts:162`; `removeOpenedCopies()` exists | Opening a document makes a new copy |

| Kept, on purpose | Why |
|---|---|
| `database-key.json` | It is what opens the data again in stage 1. This is exactly why stage 1 is "closed" and not "locked" |
| The audit log's key (`src/main/access/audit.ts:160`) | It opens no data. Loading it again at every opening would add a moment where a hiccup of the key store writes an unkeyed entry into a keyed chain (`audit.ts:200-206, 255`), which the check would read as tampering for good. Stage 2 decides it (§53.16) |
| The data folder's lease and its heartbeat (`src/main/app/lease.ts:217-241`) | Released at closing only once the lease is made safe (§40.7). Today it has no compare-and-swap, and giving it up at every sign-out would widen the gap in which two PCs both think they hold a shared folder. No practice can choose a shared folder yet, so nobody loses anything (OD-96, *proposed*) |
| The licence state, the log, crash reports | Not secrets; files only |

### 53.7 Opening again

Opening is synchronous and takes about a millisecond (§53.18). It does only this:

1. reads the key file through the same key store as start-up (`readDatabaseKey`, `src/main/db/key-file.ts:96`); *(10 Dec 2026, pass 350, R1)* Was: `src/main/db/key-file.ts:95`, before lane B of 9G moved the lines.
2. checks the file is the one that was closed: the same size and modified time, and no new `-wal` beside it;
3. opens it with `fileMustExist`, applies the key and the connection settings, registers the SQL functions (`reopenDatabase`, *proposed*, beside `openReadWrite` at `src/main/db/connection.ts:218-229`);
4. checks the newest migration is the one remembered at closing;
5. loads the field keys from the same key.

It never creates a database, never sets one aside, never migrates and never asks a question. Those belong to start-up, which has the windows for them.

**No lock-out.** Every way opening can fail is a way the next start-up would have failed today, met earlier. The message always ends with the cure, and the cure is start-up's own recovery, unchanged:

| Cause | What the person sees, in the sign-in form's own message line (`src/renderer/src/screens/auth/SignInScreen.tsx:108`) | What cures it |
|---|---|---|
| The key file can't be read just now (the key store hiccuped, a virus scanner has the file) | "The practice's data couldn't be opened: the database key file can't be read just now. Try again in a moment. If it keeps happening, close AETERNA CRM and start it again; if the key is missing, start-up asks for the recovery sheet." | Trying again; or a restart, which opens the unlock window when it is needed (`src/main/startup/database.ts:56-76`) |
| Another program has the database file (a virus scanner, a backup or sync program) | "…another program is using the file. Try again in a moment. If it keeps happening, close AETERNA CRM and start it again." | Trying again |
| The file was changed, replaced or moved while it was closed | "The practice's data file was changed or moved while it was closed, so it hasn't been opened. Close AETERNA CRM and start it again: start-up checks the file and says what it finds." | A restart: start-up runs the integrity check, the migrations and its own messages as today |

A failed opening leaves the app closed and exactly as it was. The password box is cleared, as after any failed sign-in; nothing else is lost.

### 53.8 Calls while closed

`dispatch` asks for the database before every channel, public ones too (`src/main/ipc/registry.ts:121-127`). With the gate installed it asks the gate first. The contract has 22 public channels today; each has a rule, and a channel added later falls under the last, safe rule.

| Rule while closed | Channels | Why |
|---|---|---|
| Answered from the copy taken at closing; the file stays closed | `auth.status`, `appearance.get`, `licence.status`, `dev.firstUser`; `auth.signOut` (nobody is signed in, so it answers as `auth.status` does) | The sign-in screen needs the firm's name and the appearance. The copy is in memory, taken by the app itself in the moment before it closed, so it can't be missing, stale or edited. Nothing changes the data while it is closed |
| Run as today; the handler never reads the database | `system.ping`, `system.info`, `system.reportRendererError`, `unlock.status`, `unlock.submit`, `unlock.quit` | Checked in `src/main/ipc/system.ts:129-145, 166-170` and `src/main/ipc/backup.ts:455-461` (*(13 Dec 2026, pass 357, review 5, A5-RA5-R1)* Was: `src/main/ipc/backup.ts:443-449`) |
| The database is opened for the call | Every other public channel: `auth.signIn`, `auth.completePasswordChange`, `auth.checkInvite`, `auth.acceptInvite`, `appearance.set`, and `setup.*` and the restore offer's three, which only do anything while no person exists | A person at the keyboard did something that needs the data. A wrong password is still checked against the database and counted towards the wrong-password lock, exactly as today |
| Refused with `unauthenticated`, "Sign in to carry on." | Every channel that isn't public | Today's answer for a window with no session, without touching the file |

So with nobody signed in the file is opened only by something a person does at the sign-in screen, and by the backup check.

### 53.9 Background jobs while closed, and how backups keep running

Signed out now behaves like the app being shut, with one exception: the automatic backup.

| Job (*current* first run / every) | While closed | When it runs again |
|---|---|---|
| `auth.idleSignOut` (30 s / 30 s) | Stopped; nobody is signed in | 30 s after sign-in |
| `insights.notifications` (5 s / 5 min) | Stopped | 5 s after sign-in |
| `licence.clock`, `licence.reminder` (20 s, 90 s) | Stopped, as when the app is shut | 20 s and 90 s after sign-in |
| `system.health` (30 s / 60 s) | Stopped | 30 s after sign-in |
| `backup.daily` (60 s / 5 min) | Stopped; **the backup check takes its place** | 60 s after sign-in |
| `compliance.deadlines` (60 s / 6 h) | Stopped | 60 s after sign-in |
| `comms.followUps`, `aml.reviews`, `references.reminders`, `work.creditNotes` | Stopped | 90 s to 3 min after sign-in |
| `comms.startup` (once, at 5 s) | Stopped | 5 s after each sign-in that follows a close. Both its steps are safe to repeat (`src/main/ipc/comms.ts:74-97`) |
| `integrations.companiesHouse` (2 min / 60 min, and the stream) | Stopped; the stream is closed and its place saved | 2 min after sign-in, from the saved place |
| `integrations.hmrcSync` (2 to 12 min / 60 min) | Stopped; HMRC is not called | 2 to 12 min after sign-in; a catch-up look when the last one is over an hour old (`schedule.ts:164-169`) |
| `appearance.osTheme` | **Keeps running**, from the copy, so the sign-in screen still follows Windows from light to dark | — |
| The lease heartbeat, crash reports | Keep running; files only | — |

**The backup check.** While closed, a check runs 60 seconds after closing and then every 5 minutes, the daily job's own rhythm (`src/main/ipc/backup.ts:220` (*(13 Dec 2026, pass 357, review 5, A5-RA5-R1)* Was: `src/main/ipc/backup.ts:208`)). It compares the clock with the due time remembered at closing and touches nothing until a backup is due. When one is, it opens the database, runs today's daily step unchanged (`dailyTick`, `ipc/backup.ts:165-200` (*(13 Dec 2026, pass 357, review 5, A5-RA5-R1)* Was: `ipc/backup.ts:153-188`): the backup, the tidy-up, the desktop notice and the managers' notification on failure) and lets the app close again. It opens the file at most once an hour.

- A PC left on and signed out over the backup time still makes its backup. So does one left signed out for a weekend.
- A backup missed because the PC was off or asleep is made at the next check, as today's is at the next start.
- If the database can't be opened for it, the same desktop notice appears ("The automatic backup didn't work", with the reason), the log records it, and it is tried again in an hour. The sign-in screen's line turns to a warning after a day (§53.10), so a failure is seen even with desktop notices off.
- Someone signing in during the backup signs in normally; the daily job then finds the backup made or running and does not start a second one (`src/main/backup/service.ts:466-467`).

**What changes for the practice, plainly.** A practice that leaves the app open and signed out overnight has today had its HMRC and Companies House checks, deadlines and notifications kept fresh through the night. After stage 1 they are brought up to date in the first minutes after the morning sign-in, as they are today for a practice that shuts the app at night (OD-95, *proposed*).

### 53.10 What the sign-in screen shows

Everything it shows today, from the copy: the firm's name, the two boxes, **Forgotten your password?**, **I have an invitation code**, and the notice that says why the last person was signed out. The Day and Night switch works.

One quiet line is added under the form while the data is closed (*proposed* copy):

| State | Line | Tone |
|---|---|---|
| Closed | "The practice's data is closed on this PC. It opens when someone signs in. Last automatic backup: 14 Nov 2026, 12:30." (the last sentence only once one has been made) | Information |
| Closed, automatic backups off | "The practice's data is closed on this PC. It opens when someone signs in." | Information |
| Closed, the automatic backup over a day late | "The automatic backup is overdue: the last one was made on 12 Nov 2026. Sign in and look at Settings → Backups." ("none has been made yet" before the first) | Warning |
| Open (the three seconds after a sign-out, or `keep-open`) | No line: the screen is today's | — |

No padlock and no "locked" until stage 2. `AuthStatus` gains one optional field for the line, `practiceData: { automaticBackup: 'on' | 'off' | 'overdue', lastAutomaticBackupAt }` (*current* since P9.30, `src/shared/contracts/auth.ts`; nothing sends it until P9.31): the main process judges "over a day late" when it answers, and the screen only words what it is given. Without it the screen renders exactly as today. Dates follow the app's style (`03_UI_Spec.md`, *Dates*).

### 53.11 How nothing that works today breaks

**One handle for the life of the app.** `getDb()` keeps returning one object. While a connection is attached the handle passes everything to it; a measured 0.11 microseconds a call. So the fifteen jobs' contexts (`src/main/jobs.ts:83`), the licence service (`src/main/licence/service.ts:225`), HMRC's `runtimes` map (`src/main/ipc/hmrc.ts:425`), Companies House's `handlerDb` (`src/main/ipc/integrations.ts:162-167`) and every handler that awaits with `ctx.db` in hand keep working across a close and an opening with no change. No statement or transaction is kept between calls anywhere in `src/main` (checked by search), which is what would not survive.

**Every main-process test runs through the handle** (P9.22), from the task after the handle exists, so production never runs on something the tests don't use. Tried: all 143 test files under `tests/main` and the contract test, 2,787 tests, pass through it.

**Holds.** Anything that reads or writes across an `await` holds the database until it has finished: every call in `dispatch`, every job run, every HMRC look and journey check, every Companies House check, the comms start-up step, and the assistant's model download, which writes its audit entry when it ends (`ipc/integrations.ts:127-135`). That covers the eleven interval jobs, the three other jobs that use the database (HMRC, Companies House and the comms start-up step) and the one piece of work a handler leaves running. The fifteenth job, the theme listener, is P9.27's. Closing waits for the count to reach zero. A hold that is never released means the app stays open, which is today's behaviour: the failure is on the safe side.

**An unexpected use while closed opens the file, and is logged.** If anything this design has missed touches the handle while closed, the handle opens the database for it, logs a warning naming the caller, and the app closes again three seconds later. Reading a plain value (`open`, `name`, `inTransaction`, `then`) never opens anything. The alternative, refusing, would put Electron's "error in the main process" box in front of the owner for a mistake of ours, because only a monitor is installed for uncaught errors (`src/main/system/crash-reports.ts:65-74`). The tests and the smoke run assert that no such line is logged. Stage 2 cannot open without a password, so it refuses; stage 1's logs from real use are how the list is proved empty first.

**The way back.** An empty file named `keep-open` (*proposed*) in the data folder, read once at start-up before the gate is built, puts the app on today's path exactly: the raw connection in `setDb`, no gate in `dispatch`, the jobs at step 9. `ADMIN-GUIDE.md` says how.

**Standing down.** If a closing step fails before the connection is closed, the app stays open, the jobs are started again, the log says why, and closing is not tried again in that run. After the connection is closed nothing is undone: the state is closed, and §53.7 applies.

**Until the last task, the app is exactly as it is.** Every earlier task adds something nothing calls, or something that only counts. `src/main/index.ts` is touched once, by the last task.

### 53.12 Every place in today's code that changes

| File (*current* lines) | Change | Task |
|---|---|---|
| `src/main/ipc/context.ts:97-99` | `endSession` tells keyed listeners when a session really ended | P2.50a |
| `src/main/references/vault.ts:119, 159-169, 300-384, 431-500` | The session-end lock; the sheet forgotten, the pause kept; a passphrase checked across a session end doesn't unlock | P2.50a |
| `src/main/db/connection.ts:218-229` | `reopenDatabase`, for an existing file only. `setDb`, `getDb` and `closeDb` (`:306-321`) are not changed | P9.21 |
| `src/main/db/gate.ts` (new) | The handle and the holds | P9.21 |
| `tests/helpers/db.ts:39-41` | Test databases are reached through the handle | P9.22 |
| `src/main/jobs.ts:53-63, 93-102` | A run holds the database; `stopJobs` can keep a job | P9.23 |
| `src/main/integrations/hmrc/sync/schedule.ts:565-583, 617-629` | A look and a journey check hold the database | P9.24 |
| `src/main/integrations/companies-house/service.ts:131-139, 193-296` | A check holds the database; `stop()` drops the client and its key | P9.25 |
| `src/main/ipc/integrations.ts:110-136` | A model download holds the database | P9.25 |
| `src/main/ipc/comms.ts:74-97` | The start-up step holds the database | P9.25a |
| `src/main/security/field-crypto.ts:86-96` | `clearFieldCrypto()` | P9.26 |
| `src/main/ipc/hmrc.ts:409-446` | `forgetHmrcAccessTokens(db)`, keeping the holder | P9.26a |
| `src/main/ipc/appearance.ts:37-48` | The theme job works from a remembered copy when the database can't be read | P9.27 |
| `src/main/ipc/registry.ts:56-64, 117-152` | An optional gate is asked before each call | P9.28 |
| `src/main/app/auto-close.ts` (new) | The controller: when to close and open, the channel rules, the backup check | P9.29, P9.29a |
| `src/shared/contracts/auth.ts:20-30`, `src/renderer/src/screens/auth/SignInScreen.tsx` | The optional `practiceData` and the line | P9.30 |
| `src/main/backup/service.ts:259-277` | `automaticBackupDue(db, now)`: the due time the overview already works out | P9.31 |
| `src/main/startup/auto-close.ts` (new) | The controller built from the app's real parts; the `keep-open` file | P9.31 |
| `src/main/index.ts:158-189, 203-208, 255-258, 281-287` | Step 3 ends by installing the handle; step 6 passes the gate; step 9 asks the controller; quit tells it first | P9.32 |
| `e2e/smoke.mjs:99-116` | Proves the file closes and opens | P9.32 |

Left alone on purpose: `src/main/app/lease.ts`, `src/main/access/audit-key.ts`, `src/main/startup/database.ts`, `src/main/db/key-file.ts`, `src/main/licence/**`, `src/main/auth/**`, the backup and restore code, every migration and `05_Schema.md`. No table, column, channel or dependency is added.

### 53.13 Decisions this design needs

Decided on the owner's instruction of 15 Nov 2026 ("use your best judgement"), each as recommended. OD-93 is the next free number: Part D takes OD-81 to OD-92.

| Id | Decided | Why | Owner may well overturn |
|---|---|---|---|
| OD-93 | Staged: the vault now, closed as stage 1, locked as stage 2 with the several-PC key work | §53.3 | Yes: if "closed" is not worth having without "locked", stop after step 0 and wait for stage 2 |
| OD-94 | The word on screen and in the guides is "closed" until stage 2 | Calling stage 1 "locked" would claim a protection it doesn't give (§53.2) | Yes |
| OD-95 | While closed nothing runs but the backup check; HMRC, Companies House, deadlines and notifications wait for a sign-in | "Locked" with the app still calling HMRC under the practice's credentials would not be what was asked | **Yes.** If overnight checks matter more, the alternative is an hourly opening for them, which makes "closed" weaker |
| OD-96 | The lease is kept while closed in stage 1 | §53.6 | Yes, once the lease is made safe (§40.7) |
| OD-97 | On for everyone, with the `keep-open` file as the way back; no switch in Settings yet | The owner asked for the behaviour, not an option; a file works even when the app can't be used | Yes |
| OD-98 | Stage 1 is built now, as a further exception in `CLAUDE.md` to the freeze on new features; the switch-on is followed by an Installer pass on a real Windows PC before any release | It is the owner's request; every task before the last leaves the app as it is | Yes |

Step 0 needs no decision: it corrects today's behaviour and is a `fix`.

### 53.14 Tasks for step 0 and stage 1

Every task changes at most three code files, tests counted (plan rule 2). *Verify* always includes `npm run gate` (typecheck, lint and the related tests); the full `npm test` and `npx electron-vite build` run at each branch's Full check. Ids are *proposed*: P2.50a sits in 2F beside the vault behaviour P2.50 recorded; the rest are a new Phase 9B, after Part D’s P9.1 to P9.6.

**Step 0, safe to build now**

- [ ] **P2.50a Lock the vault when a session ends**
  - Why: §53.4. Found on 15 Nov 2026; the first part of the owner's request, and a correction of today's behaviour.
  - Files: `src/main/ipc/context.ts`, `src/main/references/vault.ts`, `tests/main/references/vault-session.test.ts` (new)
  - Depends on: nothing
  - Acceptance: a partner unlocks the vault and signs out, a manager signs in, and `vault.reveal` is refused `locked` and `vault.status` says locked; the same after the idle check ends the session, after a person's sessions are ended (access off, a reset, removal), after the window closes, and when someone else signs in on the same window; `vault.lock` is in the audit log once, as the system's, and not at all when the vault was already locked; the passphrase sheet waiting to be printed is gone for the next session; five wrong passphrases still pause unlocking across a sign-out; an unlock whose session ends while the passphrase is being checked is refused and leaves the vault locked with no `vault.unlock` entry; while the same session carries on the vault stays open; the wizard's vault step and every existing test pass unchanged.
  - Verify: `npm run gate`; `npm test -- tests/main/references tests/main/auth tests/main/access tests/main/import tests/main/registry.test.ts`. No screen changes, so no smoke.
  - Branch: `fix/vault-locks-with-session`
  - Commit: `fix(references): lock the vault when a session ends`
  - Documents in the same commit: `04_TRD.md` §9.16 (the vault row), `01_PRD.md` §4.10, `ADMIN-GUIDE.md`.
  - Risk: low. Tried in a scratch copy with the test above: all 215 test files pass, with type-check and lint (§53.18).

**Record**

- [ ] **P9.20 Record OD-93 to OD-98, this section and the exception**
  - Files: `.cursorrules` (a code file under rule 2); documents: `CLAUDE.md`, `06_Plan.md`, `07_Onboarding_Corrections.md` (§53), `01_PRD.md` §8 and §9
  - Depends on: the owner's instruction of 15 Nov 2026; P9.1 where Part D (§37 to §52) is recorded first, because both edit `CLAUDE.md` and `.cursorrules`
  - Acceptance: the decisions are in the plan's table with their date and "may overturn" notes; `CLAUDE.md` names P9.21 to P9.32 as built now and `.cursorrules` repeats it; the tasks below are filed; `git diff --name-only` shows only documents and `.cursorrules`.
  - Verify: a Full check at the merge (the rules files changed)
  - Branch: `docs/database-close-decisions`
  - Commit: `docs(plan): record the database closing after the last sign-out (OD-93 to OD-98)`

**Groundwork: nothing here changes what the app does**

- [ ] **P9.21 The gate: one handle, the holds, and reopening an existing file (unused)**
  - Files: `src/main/db/gate.ts` (new), `src/main/db/connection.ts`, `tests/main/db/gate.test.ts` (new)
  - Depends on: P9.20
  - Acceptance, on a real encrypted file in a temporary folder: with a connection attached, `prepare`, `exec`, `pragma`, `transaction` (nested and immediate), `iterate`, the SQL function and a test's `vi.spyOn(handle, 'prepare')` behave as on the connection itself; after `wal_checkpoint(TRUNCATE)`, detach and close, the folder holds the `.db` file alone, `handle.open` is false, each method throws `DatabaseClosedError`, and `then`, symbols, `name`, `inTransaction` and `readonly` answer without throwing or opening; a closed touch calls the registered opener once and uses the connection it attaches, and throws when there is none; `reopenDatabase` reads rows written before, registers the SQL functions again, refuses a wrong key, and for a missing file throws and creates nothing; `heldWhile` releases after a resolve and after a reject, and the idle listener fires when the count reaches zero; `getDb()` still returns the very object `setDb` was given; `src/main/index.ts` is not in the diff.
  - Verify: `npm run gate`; `npm test -- tests/main/db tests/main/connection.test.ts tests/main/connection-set-aside.test.ts tests/main/startup-database.test.ts`
  - Branch: `refactor/database-gate`
  - Commit: `feat(db): add the database gate, unused`
  - Risk: low; nothing imports it.

- [ ] **P9.22 Run every main-process test through the gate's handle**
  - Files: `tests/helpers/db.ts`
  - Depends on: P9.21
  - Acceptance: `createTestDb()` hands out the handle over its in-memory database; the full `npm test` passes with no other test file changed; a test that fails is put right in the gate, never by handing that test the raw connection.
  - Verify: `npm run gate`; the full `npm test`
  - Branch: `refactor/database-gate`
  - Commit: `test(db): run the main-process tests through the gate's handle`
  - Risk: low; tests only. Tried: 144 test files, 2,787 tests, pass. Three tests that spy on `db.prepare` failed until the handle passed property definitions through to the connection, which P9.21's acceptance now names.

- [ ] **P9.23 A job run holds the database; `stopJobs` can keep a job**
  - Files: `src/main/jobs.ts`, `tests/main/jobs.test.ts` (new)
  - Depends on: P9.21
  - Acceptance: each run of an `intervalJob` is inside a hold named after the job, released when the run resolves or rejects, with today's "failed; it will run again" log line unchanged; a tick during a run still does nothing; `stopJobs()` with no argument behaves as today and a later `startJobs` starts every job again; `stopJobs(keep)` leaves the named jobs running and `startJobs` doesn't start them twice; `tests/contract.test.ts` and the HMRC handlers' start-and-stop test pass unchanged.
  - Verify: `npm run gate`; `npm test -- tests/main/jobs.test.ts tests/contract.test.ts tests/main/integrations/hmrc/handlers.test.ts`
  - Branch: `refactor/database-gate`
  - Commit: `refactor(jobs): hold the database for each run, and let a stop keep a job`
  - Risk: low; the count has no listener yet.

- [ ] **P9.24 An HMRC look holds the database**
  - Files: `src/main/integrations/hmrc/sync/schedule.ts`, `tests/main/integrations/hmrc/schedule.test.ts`
  - Depends on: P9.21
  - Acceptance: `run()` (scheduled looks, after-filing checks, *Refresh from HMRC*, *Sync every client now*) and `lookAtJourneys()` are each inside a hold from before the first read until after the notices, a refused or failed look included; the count is zero again after each; no other line of the schedule changes and its existing tests pass unchanged.
  - Verify: `npm run gate`; `npm test -- tests/main/integrations/hmrc/schedule.test.ts tests/main/integrations/hmrc/sync.test.ts tests/main/integrations/hmrc/refresh.test.ts`
  - Branch: `refactor/database-gate`
  - Commit: `refactor(hmrc): hold the database for each look`
  - Risk: low.

- [ ] **P9.25 A Companies House check and a model download hold the database; stopping forgets the Companies House key**
  - Files: `src/main/integrations/companies-house/service.ts`, `src/main/ipc/integrations.ts`, `tests/main/integrations/service.test.ts`
  - Depends on: P9.21
  - Acceptance: `runCheck()` is inside a hold until its last write; a model download holds from its start until its audit entry is written, or it fails or is cancelled; `stop()` saves the place as today and then drops the REST client, and the next `restClient()` or `start()` reads the saved key again; the integrations handlers' tests pass unchanged.
  - Verify: `npm run gate`; `npm test -- tests/main/integrations/service.test.ts tests/main/integrations/watch.test.ts tests/main/integrations/handlers.test.ts tests/main/integrations/assistant.test.ts`
  - Branch: `refactor/database-gate`
  - Commit: `refactor(integrations): hold the database for a check and a download`
  - Risk: low to medium: `stop()` runs at every quit today; the client is rebuilt on demand (`service.ts:142-150`).

- [ ] **P9.25a The comms start-up step holds the database**
  - Files: `src/main/ipc/comms.ts`, `tests/main/comms/documents.test.ts`
  - Depends on: P9.21
  - Acceptance: the step that adds the built-in templates and brings documents in from an earlier folder (`ipc/comms.ts:74-97`) runs inside one hold, from its first read to its last write or its failure; a stop before its 5 seconds still cancels it; what it does and logs is today's. It is one of the four jobs that are not interval jobs, so P9.23 does not cover it.
  - Verify: `npm run gate`; `npm test -- tests/main/comms`
  - Branch: `refactor/database-gate`
  - Commit: `refactor(comms): hold the database for the start-up step`
  - Risk: low.

- [ ] **P9.26 Forget the field keys on request**
  - Files: `src/main/security/field-crypto.ts`, `tests/main/field-crypto.test.ts`
  - Depends on: P9.20
  - Acceptance: `clearFieldCrypto()` makes `fieldCrypto()` refuse with today's "Sealing isn't ready" until `initFieldCrypto` is called again; a value sealed before opens after; nothing calls it yet.
  - Verify: `npm run gate`; `npm test -- tests/main/field-crypto.test.ts`
  - Branch: `refactor/database-gate`
  - Commit: `feat(security): forget the field keys on request`
  - Risk: low.

- [ ] **P9.26a Forget HMRC access tokens on request**
  - Files: `src/main/ipc/hmrc.ts`, `tests/main/integrations/hmrc/handlers.test.ts`
  - Depends on: P9.20
  - Acceptance: `forgetHmrcAccessTokens(db)` drops the user and application access tokens held for that database and keeps the token holder and its clients; the next call refreshes once, under the per-connection lock; with a refresh in flight the next call shares it; nothing calls it yet.
  - Verify: `npm run gate`; `npm test -- tests/main/integrations/hmrc/handlers.test.ts tests/main/integrations/hmrc/refresh.test.ts`
  - Branch: `refactor/database-gate`
  - Commit: `feat(hmrc): forget the access tokens on request`
  - Risk: low.

- [ ] **P9.27 The theme job follows the operating system without the database**
  - Files: `src/main/ipc/appearance.ts`, `tests/main/design/appearance.test.ts`
  - Depends on: P9.21
  - Acceptance: `appearance.get`, `appearance.set` and each change of the system's theme remember the appearance last read; a change while the database can't be read still emits `appearance.osChanged` and recolours the window from the remembered copy, and logs no error; with the database readable the behaviour is today's.
  - Verify: `npm run gate`; `npm test -- tests/main/design`
  - Branch: `refactor/database-gate`
  - Commit: `refactor(design): follow the system's theme from a remembered copy`
  - Risk: low.

- [ ] **P9.28 The gate in `dispatch`**
  - Files: `src/main/ipc/registry.ts`, `tests/main/registry.test.ts`
  - Depends on: P9.21
  - Acceptance: `RegistryDeps.gate` is optional; without one `dispatch` is today's and every existing test passes unchanged. With one: it is asked before the database is fetched; an answer from it is returned with no handler run and no database touched; otherwise the call runs as today and the gate's `leave` is called exactly once, after a result, a refusal, a `UserFacingError` and an unexpected throw alike; a gate that throws answers `internal`, as any failure does today.
  - Verify: `npm run gate`; `npm test -- tests/main/registry.test.ts tests/main/access-matrix.test.ts tests/main/malformed-input.test.ts`
  - Branch: `refactor/database-gate` (its last task: merge with a Full check; the app is unchanged)
  - Commit: `refactor(ipc): let a gate answer or hold each call`
  - Risk: medium: every call passes this function. Guard: no gate is installed until P9.32.

**The behaviour, built unused and then switched on**

- [ ] **P9.29 The controller that closes and opens (unused)**
  - Files: `src/main/app/auto-close.ts` (new), `tests/main/app/auto-close.test.ts` (new)
  - Depends on: P9.22, P9.23, P9.28, P2.50a
  - Acceptance, with a real encrypted file, pretend timers and stand-in jobs: after the last session ends and three seconds pass, the connection is closed, the `.db` file is alone on disk, the jobs are stopped except the kept one, and the forgetting of §53.6 was asked for only after the close; a hold delays the close until it is released; a sign-in inside the three seconds cancels it; with no person on record it never closes; while closed, the five copied channels answer without an opening, the six that need no database run, any channel that isn't public is refused `unauthenticated`, and a wrong password opens the file once and closes it again; a sign-in opens it, starts the jobs and reads a row written before; each failure of §53.7 answers `unavailable` with its message, creates no file and leaves the state closed, and the next attempt succeeds once the cause is gone; an unexpected touch opens, logs the caller and closes again, but a touch during the closing turn itself is refused, not opened; a closing step that fails before the close leaves the app open with its jobs running and stops further tries; quitting drops a pending close; a pretend day spent closed has no opening, no throw and no log line; the two short channel lists name only public channels that exist.
  - Verify: `npm run gate`; `npm test -- tests/main/app/auto-close.test.ts`
  - Branch: `feat/database-close`
  - Commit: `feat(app): add the controller that closes and opens the database, unused`
  - Risk: low; nothing imports it.

- [ ] **P9.29a The backup check while closed (unused)**
  - Files: `src/main/app/auto-close.ts`, `tests/main/app/auto-close.test.ts`
  - Depends on: P9.29
  - Acceptance: closed with a backup due at 12:30, the check opens the database once at the first check after 12:30, runs the daily step and the app closes again; not due, nothing opens in a pretend 24 hours; with automatic backups off nothing opens; an opening that fails shows the desktop notice once, is logged and is tried again an hour later; the file is never opened for backups more than once an hour; a sign-in during the backup signs in at once and no second backup starts.
  - Verify: `npm run gate`; `npm test -- tests/main/app/auto-close.test.ts tests/main/backup`
  - Branch: `feat/database-close`
  - Commit: `feat(app): keep the automatic backup while the database is closed, unused`
  - Risk: low; nothing imports it.

- [ ] **P9.30 The sign-in screen says the data is closed, and when it was last backed up**
  - Files: `src/shared/contracts/auth.ts`, `src/renderer/src/screens/auth/SignInScreen.tsx`, `tests/renderer/auth/sign-in.test.tsx`
  - Depends on: P9.20
  - Acceptance: `AuthStatus` gains the optional `practiceData`; without it the screen renders exactly as today and its existing tests and screenshot are unchanged; with it, the three lines of §53.10 in their tones; the component only shows what it is given.
  - Verify: `npm run gate`; `npm test -- tests/renderer/auth`; `npm run smoke`
  - Branch: `feat/database-close`
  - Commit: `feat(auth): say on the sign-in screen that the practice's data is closed`
  - Risk: low; nothing sends the field yet.

- [ ] **P9.31 The controller built from the app's real parts, and the `keep-open` file (unused)**
  - Files: `src/main/startup/auto-close.ts` (new), `src/main/backup/service.ts`, `tests/main/startup-auto-close.test.ts` (new)
  - Depends on: P9.24, P9.25, P9.25a, P9.26, P9.26a, P9.27, P9.29a, P9.30
  - Acceptance: with `keep-open` in the data folder the builder returns nothing and logs one line; otherwise it returns the handle and the controller, wired to: the copy, taken through `dispatch` with a sender no window has; `startJobs` and `stopJobs` keeping `appearance.osTheme`; the forgetting of §53.6; the opening of §53.7 with the folder's journal choice; and `automaticBackupDue(db, now)` (new: the due time `backupOverview` already shows, and the last automatic backup's time) with `dailyTick`. On a real encrypted file with the real handlers registered: sign in through `auth.signIn`, sign out, and three seconds on the file is closed and `auth.status` still names the firm and carries `practiceData`; a wrong password opens and closes it and is counted; the right one reads a client made before; nothing imports the module yet.
  - Verify: `npm run gate`; `npm test -- tests/main/startup-auto-close.test.ts tests/main/backup tests/main/auth`
  - Branch: `feat/database-close`
  - Commit: `feat(app): wire the closing controller to the app's parts, unused`
  - Risk: low; nothing imports it.

- [ ] **P9.32 Switch it on**
  - Files: `src/main/index.ts`, `e2e/smoke.mjs`
  - Depends on: P9.31, and the Full check of `refactor/database-gate`
  - Acceptance: step 3 ends by asking the builder. With `keep-open` present the path is today's exactly: the raw connection in `setDb`, no gate in `installIpc`, the jobs at step 9. Otherwise `setDb` is given the handle, `installIpc` the gate, step 9 asks the controller (jobs as today while no person exists, otherwise at the first sign-in), and `will-quit` tells the controller first and then runs today's four lines. `tests/main/integrations/hmrc/vat-return.test.ts` passes unchanged (it pins step 3's order, `:433-476`). Smoke: after **Sign out**, `aeterna.db-wal` is gone from the data folder within 15 seconds and the sign-in page still shows the firm's name; the invitation page, the wrong password and the sign-in that follow work as before; at the end `logs/app.log` has no "opened with nobody signed in" line; the run also passes with `keep-open` written first.
  - Verify: `npm run gate`; the full `npm test`; `npx electron-vite build`; `npm run smoke` both ways; then an **Installer pass on a real Windows PC** (the owner's action) before any release: sign in and out ten times with the virus scanner on; leave the app signed out across the backup time and find the backup in Settings → Backups; read the log for unexpected openings; write `keep-open`, restart, and see the `-wal` file stay while signed out.
  - Branch: `feat/database-close`
  - Commit: `feat(app): close the database after the last sign-out`
  - Documents in the same commit: `04_TRD.md` (start-up step 9, quit, §9), `02_AppFlow.md` and `03_UI_Spec.md` (the sign-in screen's line), `01_PRD.md` §9 (a known limitation: closed is not locked), `ADMIN-GUIDE.md` (what closed means, backups while signed out, `keep-open`), `ARCHITECTURE.md`.
  - Risk: **high**: the one task that changes what the app does. Guards: everything before it is tested unused; the handle is under every main-process test; `keep-open`; standing down; the smoke both ways; the Installer pass.

### 53.15 What was raised against the two designs, and what became of it

| Raised | Outcome |
|---|---|
| A close could cut an HMRC token refresh in half and lose the connection (`refresh.ts:148-205`; the same owner may retake the refresh lease, `src/main/integrations/hmrc/connections.ts:176-187`) | **Fixed.** Looks hold the database (P9.24); closing waits; the token holder is kept and only access tokens are forgotten (P9.26a) |
| The vault task fired on `bindSession` and broke the vault's own tests | **Fixed.** `endSession` only (P2.50a); tried against the whole suite |
| Forgetting the audit key could write unkeyed entries into a keyed chain | **Fixed.** The audit key is not forgotten in stage 1; the file is closed before anything is forgotten; nothing stands down after the close |
| Jobs restarted after a quick sign-out and sign-in could overlap their old runs | **Fixed.** Jobs stop only at the close, which waits for every run. One claim was wrong: a second automatic backup is not reported as a failure, because `runAutomaticIfDue` returns early while one runs (`backup/service.ts:466-467`) |
| The file reopened by itself: for `auth.status`, for any probe of the handle | **Fixed.** The sign-in screen is answered from the copy; plain values never open. An unexpected method call still opens, deliberately, and is logged (§53.11) |
| Production would run on a handle no unit test uses | **Fixed.** P9.22 |
| A raw handle swapped at every opening would throw in timers | **Avoided.** One stable handle |
| Deadlines, HMRC and Companies House wait for a sign-in | **A stated limit** (§53.9, OD-95). The person sees the figures brought up to date in the first minutes after signing in |
| The claim: it closes, it does not lock | **Fixed in the words.** "Closed" everywhere (OD-94), and §53.2 |
| An unattended PC taking the lease; a stale lease that can't ask its question | **Not in stage 1.** The lease is untouched (OD-96) |
| The file can change while closed | **Fixed for stage 1.** Size, time and schema are checked at opening; a mismatch sends the person to start-up's checks (§53.7). A counter kept outside the file is stage 2's |
| A failed reopening is a lock-out | **Fixed.** Every failure ends with a restart, which is today's start-up and its recovery; `keep-open` is read before the gate exists |
| The sign-in card chooses between the wizard and sign-in, and could be missing, stale or edited | **Avoided.** No file in stage 1: the copy is in memory, and the app never closes while no person exists |
| Sign-in waits behind closing; quit races the close | **Fixed.** After the copy, closing is one synchronous step; a sign-in or a quit before it simply drops it |
| Weekend backups stop | **Fixed.** The backup check (§53.9) |
| Key slots, old key files, slots per PC, the recovery sheet turning the lock off, a lost seal looking like a wrong password | **Stage 2.** Each is a decision in §53.16 |

One correction to the first design: Companies House's `stop()` does not drop its client today (`service.ts:131-139`); P9.25 makes it.

### 53.16 Stage 2 in outline: locked, when a person's password brings the key

Not designed in full here and not to be started before its decisions. It belongs with the several-PC key work (§39.2 and §42.3: joining by a partner's approval and a short code; a new key after a lost laptop).

**The shape.** The database key is kept in key slots, one per person, each wrapped by that person's password and then by the Windows or Mac key store. Typing the password opens the slot; today's password check, wrong-password lock, second factor and roles follow unchanged, as app checks. At the last sign-out the key is wiped and nothing on the PC can open the data. Start-up no longer opens the database; the sign-in screen is drawn from a small plain card.

**What stage 1 has already built for it:** the one handle, the holds, the channel rules, the copy, closing at the last sign-out, and a log from real use showing that nothing touches the data while closed. Stage 2 makes the handle refuse where stage 1 opens.

**Where the several-PC work plugs in.** The controller's "closed" moment is where Part D’s last sign-out publishes its final snapshot and frees the pen, and where a shared folder's lease is released once it is safe (§40.7). At opening, only a sign-in attempt takes the lease or the pen, the backup check skips when another PC holds it, and the take-over question is asked at sign-in.

**Decisions it needs first.**

1. **Old copies of the key.** The key never changes, because the field keys, document keys and backup keys are all made from it. An old `database-key.json` in File History or Time Machine, a set-aside `.damaged-*` copy, or a recovery sheet saved as a PDF still opens the data. Either the key is changed (large: everything is sealed again) or the promise is narrower and said so.
2. **Slots and several PCs.** A slot sealed on PC A is useless on PC B, and a password changed on A leaves B's slot on the old one. No locked stage for a several-PC practice until slots travel safely.
3. **Recovery.** A partner reset authorised by the recovery sheet; what happens when a sole partner forgets their password; a recovery sheet used on a PC must not silently turn the lock off.
4. **Telling a lost seal from a wrong password** (a Windows password reset by an administrator, a moved profile), so the person is sent to the unlock window and not told their password is wrong.
5. **Migrations at the first sign-in** after an upgrade, with their own screen state; today they run at start-up with the start-up window's messages.
6. **Backups with nobody signed in.** With no key there can be none: the rule becomes a backup at the last sign-out when anything changed, and the sign-in screen's line.
7. **Password strength.** The weakest password is then the whole key; the slot's cost and generated temporary passwords follow from that.
8. **The audit key while locked**, and whether the app also locks when the PC sleeps or its screen locks.
9. **Going back to an older build**, and the restore and backup code that reads the key file (`src/main/backup/restore.ts:505-529`).

**Size, roughly:** about 30 tasks in five steps: slots written in shadow, nothing opening from them (6); recovery and seal detection (6); starting locked, with migrations at sign-in and the handle refusing (10); the switch in Settings → Security with its checks and its way back (6); locking on sleep and screen lock (3).

### 53.17 What it will not do

- Keep out someone using the unlocked Windows or Mac account, before stage 2. A screen lock and disk encryption do that.
- Protect a stolen laptop any better than today, before stage 2.
- Stop malware that runs as the person, at any stage.
- Wipe what is already in the page file, a hibernation file or an earlier crash dump.
- Run HMRC, Companies House, deadline or notification checks while nobody is signed in.
- Close while anyone is signed in, while a backup, an import or an HMRC look is running, or before the first person exists.
- Release the data folder's lease, publish a snapshot or free the pen at closing. Those arrive with Part D’s stages.
- Add a table, a migration, a channel, a dependency or an Electron upgrade.

### 53.18 What was checked, and how

- **Code read at `1a8e865`:** every file and line cited above.
- **The vault change (P2.50a), tried in a scratch copy:** the two source files changed as §53.4 says and the new test written. All 215 test files pass (about 4,240 tests); the main-process type-check and lint on the three files pass. Two release tests failed at first only because the scratch copy lacked three packaging files, and passed once those were copied.
- **The handle (P9.21, P9.22), tried in the same copy:** `createTestDb()` handing out the handle; all 143 test files under `tests/main` and the contract test, 2,787 tests, pass. The first try failed three tests that spy on `db.prepare`; the handle now passes property definitions through to the connection. The sketch type-checks.
- **The handle on a real encrypted file,** with the app's driver and settings: transactions, nested and immediate, the SQL function and `iterate` work through it; closing a small file took 1.7 ms and left the `.db` alone (an earlier measurement closed a 57 MB file in 37 ms); a closed touch throws the typed error; reopening took 0.3 ms; a replaced file is noticed by its time; a missing file creates nothing; the handle costs 0.11 microseconds a call.
- **Not run:** `npm run smoke` and a packaged build, which need the built app and belong to P9.30 and P9.32; anything on real Windows or a Mac. On a Mac the key store's behaviour at each opening (a Keychain question after an update) is for the Installer pass to see.
- The trial files are in the scratch folder beside this document: `vault-session-trial.patch`, `gate-trial.patch`, `gate-probe/gate-probe.cjs`. They are sketches for the tasks, not finished code.

---

# Part F — Four ways to keep the practice's data (owner request, 16 Nov 2026)

**Status:** **proposed; nothing in this part is built.** Lines marked *current* were read from the code at `730e34b`. Names, files, numbers and thresholds marked *proposed* do not exist yet. The decisions in §63 (OD-100 to OD-114) were taken on the owner's instruction to "use your best judgement and take necessary actions without breaking the app"; §63 says which of them he may want to overturn, and OD-113 needs his own yes before any code is written. Part F builds on Part D (§37 to §52), Part E (§53) and §15, and §60 says what it keeps, renumbers and drops of each.

**How this part was made.** An architect's design for the four ways and a design for the practice's host were attacked by two reviews: one for security and data protection, one for feasibility against the code. Between them they raised 22 points, 5 of them blockers. Every disputed fact was checked against the code at `730e34b`. Each point is either fixed in this text or stated as a limit, with what the buyer sees; §66 lists them. **Nothing was tested on a real NAS, a real OneDrive or iCloud Drive folder, a Mac or a second PC.** The first proofs are the Installer passes that end each stage.

---

## 54. What the owner asked for, and the short answers

### 54.1 In his words

On 16 November 2026: *"we have not yet started using AETERNA CRM, what we want from it is buyers' preferred method and it should support their need and preference. Some AETERNA buyers prefer a full offline one-PC solution, some buyers would use a NAS, some would use OneDrive and iCloud, some buyers want multi-user access at once. For these kinds of versatile need we need to build something that can serve everyone and their needs and preference."* The same day he chose the order: *"the cloud folder now, the host later"*.

On 15 November he asked that the database be locked after everyone signs out (Part E); that the first run ask first for an existing database and otherwise offer to create one or import (§41); and that the app work on Windows and Mac. He said: *"use your best judgement and take necessary actions without breaking the app"*. A past Electron upgrade crashed the app for him, so every step here is small, switched off until its stage is proved, and has a way back.

### 54.2 What "not yet in use" changes

- **No practice's data has to be rescued or carried across.** Part D's checked copy out of a cloud folder (§40.4; P9.5, P9.7, P9.7a) and the support waiver (§40.3) are dropped (OD-104). The stop itself stays: a live database in a synced folder is still refused.
- **The developer's own installs keep working**, and so do the `AETERNA_DATA_DIR` runs, the smoke run, the tests and the Windows release. Nothing here changes a file that an older build reads into a form that build would reject (§57.2).
- **The plan's build order rests on "the practice already uses the app"** (`06_Plan.md`, *Why this order*), and so do OD-29 (a), OD-55 (a), OD-90, OD-98 and steps S2 to S4. That premise is now wrong. This part does not re-decide those; P9.40 files a review of them (OD-114).

### 54.3 The short answers

| Question | Short answer |
|---|---|
| Can one app serve all four kinds of buyer? | Yes. One installer, one code base, one set of screens. How a PC keeps the data is a small file on that PC, read once at start-up (§57) |
| Fully offline on one PC? | Yes, as today. HMRC, Companies House and email go online only when they are used |
| On a NAS? | Yes, **one PC at a time**. A live database on a share can't safely be written by two PCs at once, so the app holds a lease and the second PC waits (§58) |
| OneDrive or iCloud Drive? | Yes, as Part D designed: each PC keeps its live database on its own disk, and the cloud folder carries encrypted snapshots. Everyone can look at once; one PC at a time edits. iCloud Drive only once the firm's adviser has approved the account (§56.9) |
| Several people at once? | Yes, through an office PC that acts as the practice's host (§59). The other PCs keep no data. The host must be on and reachable, and it comes last, as the owner chose |
| Closed and locked after the last sign-out? | Closed in every way (Part E stage 1, block 9B). Truly locked by people's passwords later (9H) |
| Windows and Mac? | Windows first. The Mac in 9G, built now for Apple silicon and signed ad hoc for the owner's own Mac (OD-132); a buyer gets it once the Apple Developer ID exists and it is signed and notarised (A13). *(9 Dec 2026)* Was: "The Mac in 9G, once the Apple Developer ID exists (A13)" |
| What is built first? | 9A: the guard against a live database in a synced folder, the first run in the owner's order, the audit fix after a restore on another PC, and the PC's own mode file and identity, unused. Then 9B (closed) and 9C (snapshots) |
| Does anything need an Electron upgrade? | Not ways 1 to 3. The host's network listener is not switched on for any buyer until Electron is back inside its support window (OD-99, OD-110) |

---

## 55. The four ways, in a buyer's words

### 55.1 What each way gives

| The buyer says | Way | How many at once | It gives | It does not give | The buyer needs |
|---|---|---|---|---|---|
| "Just this PC, offline" | **1. This PC only** | One person, on one PC | Today's app. Backups to any folder: another drive, a NAS or OneDrive | A second PC, except by backup and restore | Nothing |
| "Our data on the office NAS" | **2. A shared network folder** | One PC at a time | The practice's data on the NAS. Any office PC opens it once the PC before has signed out | Two PCs at once. A PC that loses its connection in the middle of a save can damage the file | A NAS or file server (SMB), wired PCs, nightly backups to another disk |
| "OneDrive or iCloud Drive, office and home" | **3. A cloud folder** | Everyone can look; one PC edits ("the pen") | Office and home with no server, on Windows and Mac. Each PC keeps a live copy; the folder holds encrypted, signed snapshots | Two people changing things at once. Other PCs see changes minutes later. A PC that edited out of touch may have to retype | A business cloud account with a data-processing agreement; the recovery sheet; a partner's approval for each PC |
| "Everyone working at once" | **4. The practice's host** | Everyone | One live database on an always-on office PC. Other PCs keep no data and no key, so a staff PC can't be read for the practice's data | Any work while the host can't be reached. Use from home without the firm's VPN or Tailscale. HMRC filing from other PCs until HMRC confirms the arrangement (§59.4) | An always-on PC with disk encryption, a UPS, and someone to sign in to Windows on it after a restart (until 9H) |

### 55.2 The honest limits, and what the buyer sees

**Way 1.** The PC is the practice. A lost or broken PC is recovered from the newest backup and the recovery sheet, as today. Until 9H, anyone who can use the unlocked Windows or Mac account can open the data with other tools (§53.2).

**Way 2.**
- *One PC at a time, in those words.* A second PC shows: "In use on *PC-NAME* (Jane) since 09:12. One PC at a time can use the practice's data. Try again when it has signed out there." After 9B, a PC lets the folder go a few seconds after its last person signs out, so "finished" means "signed out", not "closed the app".
- *A connection lost in the middle of a save can damage the file.* SQLite on a share depends on the share's locks and on its promise that a write has reached the disk. A Wi-Fi drop or a NAS power cut breaks that promise. The guide asks for wired PCs, a UPS for the NAS and nightly backups to another disk. A PC that loses the share closes the practice's data at once and says: "The connection to the practice's folder on *NAS* was lost. Nothing more was saved. Close AETERNA CRM and start it again once the folder is back."
- *Slower than a local disk.* Every change waits for the NAS (no WAL, `synchronous = FULL`). Fine for a small office; a busy one wants way 4.
- *The NAS's administrator, and anything that can write to the share, can replace the file.* Each PC remembers the newest data it has seen and refuses an older file (§58.3). Beyond that it can't tell.
- *A sync program running on the NAS itself* (Synology Drive, Cloud Sync) that copies the live folder can't be seen from a PC. The guide forbids it.

**Way 3.** As Part D says (§39, §43): everyone looks, one PC edits; others see changes minutes later; a PC superseded while out of touch loses its unpublished work alone, and is shown the list; on a PC that holds the data, roles are rules of the app, not a lock against that PC's owner.

**Way 4.**
- *Nothing works on a PC that can't reach the host*, and nothing is kept there to merge later: "Can't reach the practice's host, *Office PC*, since 10:42. Nothing has been saved on this PC since then."
- *The host is guarded as today's one PC is*: by its Windows password, its screen lock and its disk encryption. Roles hold against every other PC, because those hold no data and no key. They don't hold against someone who can use the host's own Windows account.
- *After a restart the host waits for a person to sign in to Windows on it.* There is no automatic sign-in (OD-110). The other PCs show: "The practice's host, *Office PC*, has restarted and is waiting for someone to sign in to Windows on it." 9H later lets a host start locked and be unlocked by a partner from another PC.
- *HMRC actions a person starts are made at the host's own screen* until HMRC's Software Developer Support Team confirms the arrangement in writing (A4). Other PCs show: "File this at the host PC, *Office PC*, for now." A host with no screen (headless) can't make them at all until then. The background HMRC check runs as today.
- *Two people editing one record.* The five kinds of record most often edited by two people refuse a save made from an out-of-date copy; elsewhere the last save wins (OD-111).

### 55.3 Combinations

| Combination | Verdict | Why |
|---|---|---|
| Any way, with backups to a folder on a NAS or in OneDrive | **Sensible; safe today** | Backups are encrypted, written once and checked on restore (§40.6). One backup folder per PC |
| Way 1 or 2, with snapshots published to OneDrive (9C) | **Sensible** | A verified copy off the premises, with no second PC needed |
| Way 4, with the host's backups on another disk and its snapshots in OneDrive | **Recommended for way 4** | The host is a single point of failure; the copy off the premises is what replaces it |
| Way 4 with the host running on the NAS itself (H6) | **Later; gated** | The NAS is on anyway, but it needs 9H and a Linux build (§59.1) |
| Way 2 with backups in `backups\` on the same NAS volume | **Allowed, with a warning** | A failed NAS takes both. The screen says "Your backups are on the same disk as the practice's data" |
| A live database in any folder a sync program keeps | **Refused** | Part D §38 |
| A host whose database is on a share | **Refused** | Way 2's limits, with many people behind them |
| Way 3's pen and a host in one practice | **Refused** | Two sources of truth |
| Way 2 with the NAS syncing the live folder to a cloud | **Forbidden in the guide** | The app can't see it from a PC |
| One Windows account that is both a host's client and the holder of a practice of its own | **Refused** | One way per PC and account (§57.2) |

### 55.4 Who is trusted in each way

| | Way 1 | Way 2 | Way 3 | Way 4 |
|---|---|---|---|---|
| Holds the data and the key | This PC's Windows or Mac account | Every PC that has used the folder (each with its own key file), and the NAS (the data, encrypted) | Every approved PC (a full copy each), and the cloud provider (encrypted snapshots) | The host's Windows or Mac account only |
| Can read the practice's data with other tools | Whoever can use that account | Whoever can use any of those accounts | Whoever can use any of those accounts | Whoever can use the host's account |
| Can put an older or damaged file in place of the data | That account | Those accounts, the NAS's administrator, anyone who can write to the share | Partly: an approved PC; a folder that goes back is refused (§39.4 rule 5) | The host's account |
| Roles hold against | People using the app | People using the app | People using the app | Every other PC |
| What protects a lost or stolen PC | Disk encryption and the Windows password | The same, on each PC | The same, plus removing the PC and changing the practice's key (§42.3) | A client holds nothing to protect; the host has disk encryption |

The table goes into `ADMIN-GUIDE.md` and into the privacy notice for each way (P9.2, and each stage's switch-on task).

---

## 56. What every way shares, built once

### 56.1 The first run, in the owner's order

Shown only while nobody can sign in and no firm has been saved, as §41 sets out, with two changes.

1. **"Does your practice already use AETERNA CRM?"**
   - *Yes:* "Where is it?", offering only what is built: **From a backup file** (today's restore, 9A); **From the practice's network folder** (way 2, 9D); **From the practice's OneDrive or iCloud Drive folder** (way 3, 9E); **Connect to the practice's host PC** (way 4, Phase 10). The source sets the way.
   - *No:* **Start a new practice**, or **Start a new practice and bring in our workbook**. The second is the same wizard. An import needs a partner's session, so as soon as the first partner exists it opens the Import step instead of leaving it to the end. This is change 1: the owner asked for create *or* import, and §41 offered the import only as a line of text.
2. **"Where will the practice's data live?"**, for a new practice, before Firm details. This is change 2, and it replaces P6.6's step 0. Only way 2 changes where the database is made: **On this PC** (way 1) or **In a shared network folder** (way 2). Ways 3 and 4 make the practice on this PC and add sharing once the first partner exists, so the cards **On this PC, shared through OneDrive or iCloud Drive** and **On this PC, as the practice's host** make the wizard's last step open Settings → PCs. With only one choice built, question 2 is skipped.

Choices that aren't built are absent, never shown switched off. A PC that already holds a practice, or is a host's client, sees neither question.

### 56.2 The PC folder and the PC's identity

**The PC folder** is `<appData>/AETERNA CRM/` (*current*: it holds the pointer, and in way 1 the data too). It holds what belongs to this PC and this account and never travels: the pointer, `data-mode.json` (§57.2), `pc-identity.json`, a network root's database key and audit key (§58.3), and the record of the newest data this PC has accepted. In a run from source with `AETERNA_DATA_DIR`, it is `AETERNA_PC_DIR` if set, otherwise `<AETERNA_DATA_DIR>/.this-pc/`, so that two processes on one machine can act as two PCs in tests. An installed copy ignores both variables, as it ignores `AETERNA_DATA_DIR` today (`src/main/app/paths.ts:97-102`).

**The PC's identity** (P9.42, OD-107) is a random id and an Ed25519 key pair whose private half is sealed by the OS key store. It belongs to one Windows or Mac **account** on one PC: two accounts on one PC are two "PCs" to the app. It is not HMRC's device id, which is per device on Windows (`src/main/integrations/hmrc/platform.ts:287-296`) and stays as it is. A copied folder can't unseal the private half, so the app makes a new identity and sets the old one aside; that is how a cloned PC is noticed. The lease names the identity (way 2), the audit stretches name it (ways 2 and 3), snapshots are signed with it (way 3), and pairing pins it (way 4). The file is `pc-identity.json`, `{ version: 1, id, publicKey, wrappedPrivateKey, createdAt }`: `id` is 16 random bytes in Crockford's base 32 (26 characters), `publicKey` the raw public half in base64url, and the private half is sealed by the same key store as the audit key (`src/main/app/pc-identity.ts`). A file that can't be unsealed, or is damaged, is renamed `pc-identity.json.set-aside-<stamp>`, never deleted; a PC folder on a share, or a PC with no key store, gets no identity and nothing is written. *(11 Dec 2026, pass 349, A2-RA2-R2)* Was: `src/main/integrations/hmrc/platform.ts:258-267` (P9.63 moved `deviceIdPath`).

### 56.3 Joining a PC

| Way | How a PC joins | What a partner does |
|---|---|---|
| 1 | It doesn't. A replacement PC is restored from a backup (§41) | Types the recovery sheet if this PC's key doesn't open the backup |
| 2 | First run → *From the practice's network folder* → choose the folder | Types the recovery sheet once on that PC. The key file is written to the PC folder, never to the share (OD-26 (a), P9.46) |
| 3 | First run → *From the practice's OneDrive or iCloud Drive folder* | Types the recovery sheet, then approves the PC from an approved PC with a short code (§42.3) |
| 4 | First run → *Connect to the practice's host PC* | Chooses *Add a PC* on the host or an approved PC, gives the pairing code, and compares the check number on both screens (§59.3). No recovery sheet: a client holds no key |

When a PC joins in ways 2, 3 or 4, or a host is switched on, the app checks for disk encryption where Windows or macOS lets an ordinary account read it, and otherwise asks the partner to confirm it (OD-112). It never refuses on that alone; the guide says why it matters.

### 56.4 Closed after the last sign-out, and locked

| | Closed (Part E stage 1, 9B) | Locked (Part E stage 2, 9H) |
|---|---|---|
| Way 1 | As Part E | As §53.16 |
| Way 2 | As Part E, and the PC also lets the folder's lease go when it closes and takes it again at the next sign-in, once the strict lease is in (P9.55; OD-106 replaces OD-96 for network roots). The backup check skips while another PC holds the folder | Slots are wrapped by each person's password and not by a PC's key store, because the database is shared. 9H decides it |
| Way 3 | Closing publishes the final snapshot and frees the pen (§39.4 rule 10) | After 9E, so that slots can travel in the snapshots (§53.16 decision 2) |
| Way 4 | "The last sign-out" means across every PC. The host's listener stays up while the data is closed, and a client's sign-in opens it | Lets a host start locked and be unlocked by a partner from another PC; H6 needs it |

### 56.5 A Mac

One signed and notarised build (A13, 9G), because the Keychain ties what it seals to the app's signature (§42.4).

*(9 Dec 2026, OD-132)* Block 9G is built now, for Apple silicon only and signed ad hoc until A13; the signed, notarised build is still what a buyer gets. Way 1 on a Mac is proved by P9.69's Mac Installer pass on the owner's M4 Max; way 2 on a Mac by P9.59's Installer pass, with the Mac on A14's NAS; way 3 on a Mac waits for 9E and 9F.

- **Way 1:** the Mac build.
- **Way 2:** a share mounted under `/Volumes` must count as a network root. *Current:* `dataRootKind` calls every path that isn't on Windows `local` (`src/main/app/paths.ts:146`), so such a share would get WAL. P9.45 counts a root on any other device than the home folder as `network`. A local external disk then gets the slower, safe journal too, which costs only speed. Node's `statfs` doesn't name a Mac's file-system type, so the rule compares devices rather than parsing `mount`. The unit tests prove it in 9D; the installed app proves it in P9.59's Installer pass, with the owner's Mac on the share (OD-132). *(9 Dec 2026)* Was: "the installed app proves it in 9G".
- **Way 3:** files iCloud has evicted are "not arrived" (§42.4). Where Windows and Mac are mixed, OneDrive.
- **Way 4:** from macOS 15 a client asks for Local Network access, so the build declares `NSLocalNetworkUsageDescription`. A Mac mini can be a host.

Ready-made builds of the database module (12.11.1) exist for Electron 42 on Mac arm64 and x64; the feasibility review fetched them. Proving them in an installed app is 9G's first task.

*(9 Dec 2026, OD-132; pass 347, R6)* P9.62b fetches the darwin-arm64 build and checks it; P9.69 proves it in the installed app; no x64 build is made (9G's first task is P9.60, the records).

### 56.6 The licence

| Way | Keys | The sealed state | The trial |
|---|---|---|---|
| 1 | Any. A machine-bound key binds the PC | Four copies, as today | As today |
| 2 | An unbound key, or one per PC. The two copies in the shared folder (the root's `licence-state.json` and the `licence_state` row) carry keys only (P9.47, P9.47a) | Each PC's own two copies (beside the data folder, and outside it). The shared ones are never checked against a seal | Each PC's own, as a second PC restored from a backup has today |
| 3 | Unbound, or one per PC. Keys travel in the snapshot (§46) | Never travels | The practice's start travels, earliest wins (OD-87) |
| 4 | The host's. A machine-bound key works. Clients hold none | On the host only | The host's |

*Current, and why way 2 needs P9.47.* The copies are sealed by a key made from the machine's id (`src/main/licence/store.ts:51-63`), so on a second PC the root's two copies fail. `merge` then counts the state as tampered and, if that PC has no copy of its own yet, sets the trial to `TRIAL_FORFEITED` (`store.ts:119`): a NAS's second PC would start with its trial used up. And `persist()` reseals every copy for the PC it runs on (`src/main/licence/service.ts:291`), so each PC spoils the other's. Marking the root's two copies *shared* fixes both, with no migration (the `licence_state` row stays one row, `CHECK (id = 1)`, `0201_licence.ts:20`). The price is two fewer sealed copies on a network root against a clock turned back. That is a stated limit.

**Seats and a binding to the practice (OD-109).** A key has an optional machine code and no count of PCs (`src/main/licence/format.ts`), and a key whose firm name differs from the practice's is only a warning (`service.ts:554`). Before 9E or Phase 10 is switched on, the vendor decides whether keys carry a number of PCs and a binding to the practice's `install_id` (A16). If so, the format gains them as optional fields. A key without them behaves exactly as today's keys do, so nothing already issued stops working. A host in a container can't rely on a machine id (`/etc/machine-id` is shared through the image, or missing), so a container host needs the binding to the practice.

### 56.7 HMRC's fraud-prevention headers

| Way | Who calls HMRC | Connection method |
|---|---|---|
| 1 | This PC | `DESKTOP_APP_DIRECT` for a person; `BATCH_PROCESS_DIRECT` for the background check (*current*) |
| 2 | The PC holding the lease | The same. The device id is that PC's own (`platform.ts:287-296`; *(11 Dec 2026, pass 349, A2-RA2-R2)* Was: `platform.ts:258-267`) |
| 3 | The editing PC only. The outside keys never reach a PC that only looks (§43.2) | The same. A PC that looks shows "Connected on the editing PC" |
| 4 | The host | Background: `BATCH_PROCESS_DIRECT`. A person at the host's screen: `DESKTOP_APP_DIRECT`. A person on another PC: `DESKTOP_APP_VIA_SERVER`, refused until A4's written answer (§59.4) |

### 56.8 Jobs, backups and the things that happen once

The fifteen background jobs run where the data is written: on the one PC (way 1), on the PC holding the lease (way 2), on the editing PC (way 3, §45), on the host (way 4). In ways 2 and 3 each job run first checks that this PC still may write: the lease (P9.51) or the pen. Backups are made there too.

In way 2 the backup list holds absolute paths (`backups.file_path`, *current*), so every PC must reach the folder by the same path. The folder chooser stores a mapped drive's UNC path (P6.5), and the guide says so.

### 56.9 Data protection

- **The privacy notice says, for each way, where the data is and who holds it** (the table of §55.4), and it names HMRC, which it doesn't today. A DPIA template for each way goes in `docs/legal/` (OD-112). A solicitor confirms the wording (A12).
- **A cloud provider holding snapshots is the firm's processor.** OneDrive for Business, under Microsoft's data-processing terms, is the folder the app recommends. A consumer iCloud account has no such terms for business use and may be a restricted transfer, so iCloud Drive is not presented as OneDrive's equal: choosing it asks a partner to confirm that the firm's adviser has approved that account, and the guide says why. The question is a rule of the app, not legal advice.
- **Every file in the shared folder is encrypted and signed**, notes, seats and approvals included, and no file name carries a person's or a client's name. This corrects §39.3's table, which signed some of those files without encrypting them.
- **Erasure.** Snapshots and stored documents in the shared folder follow the retention rule of §43.3. A stored document that no snapshot inside the retention period lists is removed, by the editing PC only. The provider's own version history must be set to match, and the guide says how.
- **Incidents.** The guide's steps for a lost PC name the ICO's 72-hour deadline for reporting a breach.

---

## 57. One app, in layers

### 57.1 The picture

```
Renderer and preload      the same in every way, except: one data.changed listener,
                          one "can't reach the host" banner (way 4), the first-run
                          questions, and Settings → PCs
installIpc (ipcMain)      the single entry; start-up chooses it once:
   local                  → dispatch()                       ways 1-3, the host
   forward                → the host, over TLS               a way-4 client: no database
dispatch()                src/main/ipc/registry.ts:117
   gates, before getDb()  closed (Part E) → lease lost (way 2) → looking only (way 3)
                          → runs here? (way 4 placement)
   then, as today         session → licence read-only → handler
Handlers and services     unchanged; roles stay inside them (requireRole, 119 calls;
                          assertClientAccess, 102). Named exceptions in §59.2
getDb()                   one handle for the life of the app (Part E, P9.21)
   local root             WAL                                  ways 1, 3, the host
   network root           DELETE journal, synchronous FULL,
                          the strict lease                     way 2
Beside the handle         the snapshot publisher               way 3; any way's copy
                                                               off the premises
```

### 57.2 The PC's way: a file of its own, never a new pointer

The architect's draft made the pointer version 2. *Current:* `parseDataLocation` throws "it is not version 1" for anything else (`src/main/app/paths.ts:64`), and an unreadable pointer stops start-up (`:70-85`). A developer who ran a newer build and then an older one for an Installer pass, or a buyer who went back a version, would be left with an app that does not start. So (OD-101):

- **The pointer stays version 1 and this part never rewrites it.** It names the root, as today.
- **`data-mode.json`** in the PC folder, `{ version: 1, mode, … }`, names the way only where the root can't tell it: `cloud-folder` (with the shared folder's path), `client` (with the paired host) or `host`. Older builds don't read it.
- **With no file, the way is derived:** a `network` root is way 2; any other root is way 1. A way-1 PC writes nothing.
- **An unknown `mode` or `version` stops start-up** with "This PC was set up by a newer version of AETERNA CRM. Install version *x* or later." The file is left untouched. A `client` or `host` mode with a `network` root stops with the reason. A build that writes the file records its own version in `appVersion`, which is *x*; a file without one gives "Install the newest version." (P9.41, `src/main/app/data-mode.ts`).
- **The way back on one PC** is to rename `data-mode.json`; the PC is then way 1 (or 2) on its own data. `ADMIN-GUIDE.md` says how.
- **Source-only overrides** for tests and smoke runs: `AETERNA_DATA_MODE`, `AETERNA_PC_DIR` and `AETERNA_ROOT_KIND`. An installed copy ignores each and logs a warning, as it does for `AETERNA_DATA_DIR`.

**Older builds and the new files.** An older build ignores `data-mode.json`. On a way-3 PC it therefore opens that PC's own copy and lets people edit it, and those edits are never published; on a client it opens an empty practice of its own. That is a stated limit (§47): update every PC before use, and never install an older version on a PC that shares. Way 2's strict lease keeps writing today's lease file beside its own (§58.2), so an older build on another PC still finds the folder in use.

### 57.3 Start-up reads it once

`src/main/startup/mode.ts` (*proposed*, P9.48) is a pure function from the facts (the pointer, `data-mode.json`, the root's kind, the switches, the escape files) to the choices start-up makes:

| Step (`src/main/index.ts`) | What the choice decides |
|---|---|
| 2 | The root, the sync guard, today's lease or the strict one, and the PC folder |
| 3 | Whether a database is opened at all (not on a client), and its journal |
| 6 | Which entry `installIpc` gets (local or forward), and which gates |
| 9 | Whether jobs start here (not on a client; not on a PC that only looks) |

`index.ts` gains one call per step and no branching of its own. This answers the feasibility review's warning that P9.6, P9.10, P9.32, P6.3 and 9D would otherwise each edit start-up separately: their decisions are tested in one place, for every way. A test pins that only `src/main/startup/**` and `src/main/index.ts` import `data-mode.ts`. (The review found that a test limited to `src/main/startup/**` reading the pointer would fail today, because `src/main/app/paths.ts` and `index.ts` already read it; the pin is therefore on the mode file.)

### 57.4 The entry, the gates and the placement list

The architect's draft called `dispatch` the single seam. It is the seam for checks, not for transport.

- *Current:* the unlock window answers the renderer's calls itself on `INVOKE_CHANNEL` before the main window exists (`src/main/backup/unlock-window.ts:73`); `dispatch` fetches the database before it resolves the session (`src/main/ipc/registry.ts:122-125`); and roles are checked inside handlers, not by `dispatch`.
- So **the forwarder sits in `installIpc`** (`registry.ts:171-173`). A client's main process has no database, so nothing under `dispatch` may run there.
- **The gates run before `getDb()`**, through the optional gate Part E's P9.28 adds. Each way adds one gate, composed in a fixed order (H0). "Role" is not a gate: it stays in the handlers, and on a host they run unchanged for every caller.
- **The unlock window stays outside `dispatch`** on a PC that holds a key. 9H's unlock by password, and H6's unlock from another PC, go through `dispatch` behind a gate that answers before the database is fetched (H0).
- **The placement list**, `src/shared/ipc/placement.ts` (*proposed*, H0), says for each of the 339 channels where it runs (`host`, the default, or `local`) and whether a PC that only looks may call it (`refused`, the default, or `allowed`). Only the exceptions are listed, so no contract file changes. A test fails for any channel not classified on purpose, and for a new channel until someone decides.

### 57.5 What changes in the screens

The architect's draft said the renderer is unchanged in every way. It isn't, and the changes are named.

- *Current:* queries never retry a refused call, mutations never retry, `refetchOnWindowFocus` is off and data counts as fresh for 15 seconds (`src/renderer/src/App.tsx:42-46`). The 177 `invalidates:` lists refresh only the PC that made the change.
- **A `data.changed` event** (H0). After an audited write, the host (way 4), or a PC bringing in a newer snapshot (way 3), emits it with the tables that changed; `App.tsx`'s gate invalidates the matching queries, at most once every two seconds.
- **One banner** for a host that can't be reached, instead of an error on each screen (H2).
- **A write whose answer was lost** says "It isn't known whether this was saved. Look before trying again." rather than offering to try again blindly (H2).
- **The first-run questions** (9A, 9D) and **Settings → PCs** (9E, Phase 10).

### 57.6 Testing several PCs

One test process can't be two PCs: the database, the paths and the keys are globals of the process (§50.4). Three layers are used.

1. **Pure logic**, with everything passed in: the strict lease's races, the pen, the start-up choices.
2. **Two sessions on one database** (`createTestIpc` twice), for way 4's state per person. These are written first, and fail, before H0 changes anything.
3. **Two processes**, each with its own `AETERNA_PC_DIR`: two PCs on one shared folder (way 2, with `AETERNA_ROOT_KIND=network`); two copies with mirrored folders (way 3); a host and a client over loopback TLS (way 4).

---

## 58. Way 2 in full: a shared network folder

### 58.1 Today (*current*)

P6.1, P6.2 and P6.2a are built: the pointer, the lease and no WAL on a network root. Nothing writes the pointer yet, so a network root is reached only through a hand-written `data-location.json`. Read against the code, it isn't safe yet.

| Defect | Evidence | Fixed by |
|---|---|---|
| Taking the lease reads, then writes; two PCs that both find it stale both take it | `src/main/app/lease.ts:161-174`; no exclusive create | P9.43 |
| A PC that finds its lease taken only logs it, and carries on writing | `lease.ts:220-229`; `src/main/index.ts:135-140` | P9.44, P9.50 |
| "This PC's own lease" means the same computer name | `lease.ts:92`, `:105` | P9.43 |
| Freshness compares the other PC's clock with this one's | `lease.ts:106-107` | P9.44 |
| The key file is in the root, so a second PC's unlock renames the first PC's key aside | `src/main/app/paths.ts:157`; `src/main/backup/unlock.ts:59-66` | P9.46 |
| The audit key is in the root, sealed for one PC. Another PC can't unseal it, appends entries without the key, and the first PC then reports them as changed | `index.ts:177`; `src/main/access/audit-key.ts:123-129` *(10 Dec 2026, pass 350, R1)* Was: `src/main/access/audit-key.ts:122-128`, before lane B of 9G moved the lines. | P9.52, P9.52a |
| A second PC's trial is forfeited, and the PCs spoil each other's licence copies | §56.6 | P9.47, P9.47a |
| A share mounted on a Mac counts as local and gets WAL | `paths.ts:146` | P9.45 |
| An older file put in place of the database isn't noticed | — | P9.53 |

The lease runs at every start, on local roots too (`index.ts:135`). So every change below applies **only to a network root, and only with the `networkFolders` switch on**; a local root keeps today's lease exactly.

### 58.2 The lease made safe (OD-106)

1. **Taken with an exclusive create.** `data-lease.lock` is created with `wx`, which the share's server decides, not the PC's own cache. It names the PC's identity (§56.2), its name, the person, `since` and a counter. Today's `data-lease.json` is still written beside it, so that an older build on another PC finds the folder in use and refuses it.
2. **Read back after two seconds** through a new handle. Anything but its own id and `since` means another PC won.
3. **A stale lock** is renamed aside and created again with `wx`. Of two PCs doing this at once, one create fails.
4. **Silence is judged by the counter**, watched for 75 seconds by this PC's own steady clock, never by comparing two PCs' clocks. A PC that finds a lock whose counter doesn't move shows "Checking whether *PC-NAME* is still using the folder…" for up to 75 seconds, then offers **Take over**.
5. **Checked before every write.** Before a write, the lease gate (P9.50) checks the lock again if its last check is more than 30 seconds old. A job checks before each run, and a wake from sleep checks at once (`powerMonitor`, P9.51). A lost lease refuses the write, closes the data through Part E's handle, and the PC shows the message of §55.2.
6. **Let go at the last sign-out** and taken again at the next sign-in, once 9B is in (P9.55).
7. **`locking_mode = EXCLUSIVE`** on a network root, as a second line behind the lease. It is kept only if the backup copy, the restore check and the integrity check all pass under it on a real NAS (P9.56). **Not kept** (P9.56, 30 Nov 2026). The backups check the key file's key with a second, read-only connection to the live file, and the lock refuses that connection on any disk, not only a NAS. So the backup copy and the restore check would fail under it. Way 2 runs without it, behind the strict lease alone (`04_TRD.md`, *Connection pragmas*).

### 58.3 Keys, the audit log and older data

- **The database key** for a network root is kept in the PC folder, named by a digest of the root's real path (P9.46). A key file already in a network root is left where it is and never read.
- **The audit key** for a network root is kept in the PC folder too, and each PC keys its own stretches (P9.52, OD-108, extending OD-86). At each new lease, the PC starts a stretch unless the newest entry is already in one of its own. The check verifies the links of the whole chain and the content of this PC's stretches, and shows the others as "written on *PC-NAME*; checked there" (§44.3). Which PC wrote an entry is known from its stretch, so `audit_log` gets no new column and its hash rules don't change.
- **Older data is refused.** Each PC records in the PC folder the newest audit entry it has accepted (its id and hash). At opening, a file whose chain doesn't hold that entry is refused: "This PC has seen newer data than the folder now holds. Someone may have put an older copy in its place. Nothing has been changed." The partner's way forward is a restore, as today (P9.53). The same rule serves way 3 (§39.4 rule 5).

### 58.4 What the screens say

- **The in-use window** (P6.3): the PC, the person and since when; **Try again**; **Take over** only for a silent lock, with a confirmation; **Quit**.
- **The sign-in screen** while another PC holds the folder (after 9B): "The practice's data is open on *PC-NAME* (Jane) since 09:12. You can sign in here once it has been signed out there."
- **Settings → Backups → *The data folder*** (P6.7): the path; the badge *Shared network folder, one PC at a time*; and **Move the practice…**, which explains backup and restore (OD-105).

### 58.5 The guide (P6.8, rewritten as P9.58)

A share that only the practice's people can reach. Two-factor sign-in for the NAS's administrator. QuickConnect and other remote access off, unless the firm's IT has secured them. No NAS sync or cloud backup app watching the live folder: back up the NAS's backup folder instead. The NAS's own snapshots on, against ransomware. A UPS. Wired PCs. The same path on every PC. Backups to another disk. And, in those words, "one PC at a time".

---

## 59. Way 4 in full: the practice's host

### 59.1 Where the host runs, ranked

1. **The desktop app on an always-on office PC, with "Let other PCs use this practice" switched on.** A partner switches it on in Settings → PCs, typing their password again. The PC needs disk encryption (BitLocker or FileVault, checked where readable, otherwise confirmed), a UPS, Windows Update's restarts set outside office hours, a screen lock, and someone to sign in to Windows after each restart. **There is no automatic Windows sign-in** (OD-110): the database key is sealed for the host's Windows account, so automatic sign-in would hand the practice to anyone who switched the PC on. The app starts at sign-in and keeps the PC awake while hosting. An existing desktop, or a mini PC at £250–£450, about £25 a year in electricity; a UPS at £80–£150. **Built first.**
2. **Headless on Windows or a Mac:** the same installer started with `--host`, with a tray icon and no window. The same needs. A Mac mini uses a few watts but needs the signed Mac build (9G). No HMRC action started by a person until H3 (§59.4). **Built second.**
3. **A NAS container** (H6: an x86-64 Synology Plus or QNAP running Docker). Gated on four things:
   - 9H, so that the host starts locked and a partner unlocks it from another PC, because a container has no OS key store;
   - a main process that runs without a desktop, proved by the test suite (*current:* `src/main/ipc/appearance.ts` imports `nativeTheme`, `src/main/app/key-store.ts` needs `safeStorage`, and Companies House and email use Electron's `net` and `session`);
   - the database module's N-API line (OD-99), so one build serves every runtime;
   - the container's own design: an image signed and pinned by its digest, updated by hand and never by pulling `latest`, running as an ordinary user, listening only on the office network, its volume outside every share. Licences there use the binding to the practice (§56.6).
   **Later.**
4. **A cloud server.** It would put client data and the key on a third party's machine, which needs a processor contract and a DPIA, and it reverses `01_PRD.md` §7. **Not offered. The vendor never hosts** (OD-110).

### 59.2 The transport

- **The client** is the same installer, with `data-mode.json` `{ mode: 'client', host }`. Its main process opens no database, key, lease, licence or job. `installIpc` gets the forwarder, which sends each call to the host.
- **The wire:** HTTP/2 over TLS 1.3, with `node:http2`, which is built in. `POST /call {id, window, channel, req}` returns the Result; `GET /events` is one stream per client window; `POST /reply` answers the host's questions to the client; `/files/<id>` carries bytes. JSON is enough: no contract carries binary data or dates.
- **The listener runs in a utility process** (Electron's `utilityProcess`), which holds the TLS key but never the database key, and never touches the database. It passes whole, size-checked calls to the main process over a message port, so the main process never parses bytes from the network.
- **Sessions bind to a client window**, keyed by the PC's identity and a window token that only the client's main process holds, and given a sender number from a range the local window can't use. A dropped link keeps the binding for two minutes. Write results are kept for five minutes by call id, so a retried call never runs a write twice.
- **One open session per person across PCs** (OD-111): signing in on a second PC ends the session on the first, with today's notice. `sessions` records the PC (one migration in the auth range, in H1), so each audit entry's person maps to one PC at that moment.
- **Events** each get an audience in `src/shared/ipc/events.ts`: *caller* (`session.ended`, `vault.changed`), *person* (`notifications.*`), *everyone* (`licence.changed`, `system.statusChanged`, `backup.*`, `data.changed`) and *local* (`appearance.osChanged`, `menu.*`). *Current:* events go to one window (`src/main/events.ts:19-27`), and the notifier asks only the main window who is signed in (`src/main/services/notifier.ts:61-63`).
- **Files and dialogs.** `dispatch` records the caller in an `AsyncLocalStorage`. For a remote caller, the platform seams (`src/main/records/comms/platform.ts`, `src/main/import/platform.ts`, `src/main/backup/platform.ts`, and HMRC's) are fulfilled by the client:
  - choosing a file uploads it, within a size limit;
  - saving: the eight services that choose a path and then write the file themselves are changed to hand bytes to the platform, one task each in H2;
  - PDFs and printing happen on the client;
  - files waiting on the host are encrypted, tied to the PC and session that asked, and deleted once fetched;
  - documents opened on a client are cleared from its temporary folder at sign-out.
  So a client keeps no practice data except files a person deliberately saves there.
- **Host only:** `unlock.*`, restoring a backup, the data-folder channels, and printing the recovery sheet or the vault's passphrase sheet ("Print this at the host PC, *Office PC*."). Those two sheets never cross the wire.
- **Local to the client:** `appearance.*`, `system.ping`, `system.info`, `system.reportRendererError`, the menus, the window and the spelling checker.
- **Signing in to HMRC and Microsoft** uses a loopback listener on the PC with the browser (`src/main/integrations/hmrc/oauth/loopback.ts`, `src/main/email/microsoft.ts`). The client runs it and passes the code to the host, which keeps the verifier and the secret.
- **Edits that cross.** *Current:* no update checks what it is replacing. A client's record, a contact, a deadline, a task and an invoice not yet issued carry the `updated_at` they were read at, and a save from an out-of-date copy is refused: "*Jane* changed this at 10:42, so your changes weren't saved. Reload to see hers." Elsewhere the last save wins, and the guide says so (OD-111).

### 59.3 Pairing, TLS and the network

- **Off by default**, per practice, and by the build switch `practiceHost`.
- **Bound to one network**, the one the partner chooses when switching the host on. Private addresses only. Tailscale's `100.64.0.0/10` only on Tailscale's own interface, because guest Wi-Fi also uses private addresses and that range is shared by internet providers. No UPnP. From outside the office: the firm's VPN or Tailscale.
- **TLS:** each side makes an ECDSA P-256 key and a self-signed certificate, sealed by `safeStorage`. Mutual TLS, each side pinning the other's SHA-256 fingerprint. Node has no API for writing certificates, so H1's first task is a spike that proves a small builder (parsed by `X509Certificate`, accepted in a real handshake), or failing that a pinned library: the only new dependency this part may add, and only with the owner's agreement.
- **Pairing, proved both ways.** A partner chooses *Add a PC*. The host shows a 16-character code (80 bits), valid for 10 minutes, with five tries. **The host proves it knows the code first**, then the client, each with an HMAC over both certificates' fingerprints. A device pretending to be the host can't prove the code, so it gets nothing; a device pretending to be a client sees only a proof it can't reverse in time. Both screens then show a six-digit check number made from both fingerprints, which the partner compares while naming the PC. (A password-authenticated key exchange such as SPAKE2 would be stronger still; Node has none built in. The spike may adopt a vetted one, with the owner's agreement.)
- **Certificates expire after a year** and renew over the paired link in their last 60 days. One that lapses needs pairing again.
- **Removing a PC** drops its fingerprint, cuts its link and ends its sessions as `access_removed`, with an audit entry. Removing a person (`people.remove`) offers to remove the PCs that person paired. The list of paired PCs is a sealed file in the host's PC folder, readable while the data is closed.
- **Limits:** unpaired certificates are refused at the handshake unless a pairing window is open; ten sign-ins a minute per PC, on top of today's lock; 50 calls a second per window; a limit on uploads.
- **Firewalls.** Windows: the first listen raises "Windows Defender Firewall has blocked some features". The installer is per user (`perMachine: false`, `electron-builder.yml:86`), so switching the host on adds one rule, with the administrator's approval, for the Private profile and the local subnet only. macOS: "accept incoming network connections" if its firewall is on, and Local Network access on every Mac from macOS 15.
- **The runtime.** Electron 42 is outside Electron's support window (`docs/04_TRD.md`, OD-99), and a network listener is exposure the app doesn't have today. So **the listener is not switched on for any buyer until OD-99's move to the database module's N-API line has let Electron return inside its support window.** H0 to H2 can be built and tested meanwhile; H5's release waits.

### 59.4 HMRC from the host and its clients

- **The background check** describes the host: `BATCH_PROCESS_DIRECT`, unchanged.
- **A person at the host's own screen:** `DESKTOP_APP_DIRECT`, unchanged.
- **A person on a client** would be `DESKTOP_APP_VIA_SERVER`. The client would supply its screens, window size, network interfaces, time zone, OS user and device id over `/reply` (`CollectContext.platform` in `src/main/integrations/hmrc/fph/collect.ts` already allows a platform to be passed), and the public address would be the one the host sees. But HMRC expects a public client address, and on an office network the host sees a private one. **Until SDST confirms the arrangement in writing (A4), such calls are refused** with "File this at the host PC, *Office PC*, for now." H3 is built only after that answer.
- **A headless host has no screen**, so `Gov-Client-Screens` and `Gov-Client-Window-Size` (`collect.ts:174`, `:217`) can't describe a person there. No HMRC call started by a person is possible on such a host until H3. The buyer table says so.
- **The second factor.** *Current:* when no session is named, the Multi-Factor header reads the person's open session seen most recently (`src/main/auth/totp.ts:288-296`), and the collector names none (`collect.ts:128`). With several PCs that could describe the wrong one. H0 passes the caller's session id, which is also right for one PC.
- **One migration** widens `hmrc_api_log.connection_method`'s CHECK (`src/main/db/migrations/1200_integrations/1211_hmrc_api_log.ts:61`, a table rebuild), in H3, with its `05_Schema.md` entry as one unit (OD-76).

### 59.5 Jobs, backups, the vault and the audit log on the host

- **The fifteen jobs run on the host only**, so HMRC's single-use refresh token, Companies House, deadlines and notifications each run once.
- **Backups** go to a folder on another disk, and snapshots to OneDrive as the copy off the premises (9C). If the host dies, the newest backup or snapshot is restored on another PC, which becomes the host, and the clients pair again.
- **The vault.** *Current:* one key for the whole process, wiped when any session ends (`src/main/references/vault.ts:119`, P2.50a). With many PCs, one person signing out would lock everyone's vault. H0 makes it one key per session, proved by two-session tests written first. The passphrase is typed on the client and sent over the TLS link.
- **The audit log** is unchanged: one writer, one chain.

### 59.6 When the host can't be reached

The banner of §55.2. Calls fail as `unavailable`, and the client tries again every few seconds. A session survives a gap of up to two minutes. A write that was in flight is tried again once, by its id; otherwise the person is told it isn't known whether it was saved. There is no cache, no queue and no local database, so nothing ever needs merging. A version mismatch at the handshake (the app's version, and a digest of the contract) says which PC needs updating.

### 59.7 The licence on a host

One key on the host; the clients hold no licence state. Once keys carry a number of PCs (OD-109, A16), the host counts its paired PCs against it, and *Add a PC* says when the number is reached.

### 59.8 The one-PC buyer, unchanged

With no `data-mode.json` and the switch off, no socket opens and no utility process starts. Every call takes today's `ipcMain` path into the same `dispatch`, with today's platforms and window, and with one session the vault behaves as it does now. A start-up test proves that no listener exists. Switching the host on later moves no data.

### 59.9 The build, and the riskiest parts

| Block | About | What it holds | Entry gate |
|---|---|---|---|
| **H0 Seams** (Phase 9, during the cloud gate) | 20 | The caller's context; the gate chain; the placement list for all 339 channels; `data.changed`; event audiences; the notifier per person; the vault per session; unlocking through `dispatch`; the session id for the second factor; one session per person; a list of every module-level variable that assumes one person (the two reviews counted about 80 and about 110; the first task settles it) | Two-session tests written first |
| **H1 Host** | 22 | The certificate spike; the paired-PC list; the listener in a utility process, off; the handshake (version, contract digest); pairing both ways; renewal; removal; Settings → PCs; limits; the store of write results; `sessions` records the PC (one migration) | H0 |
| **H2 Client** | 30 | The start-up choice; the forwarder in `installIpc`; the remote platforms; the eight services that save files; the local channels; the sign-in relay; *Connect to the practice's host PC*; the banner; the version checks on five kinds of record; clearing opened copies | H1 |
| **H3 HMRC from a client** | 8 | The migration pair; the client's device facts; the via-server headers; a sandbox pass | A4's written answer |
| **H4 Headless** | 6 | `--host`, the tray icon, starting at sign-in, a setup code for the first partner | H2 |
| **H5 Release** | 6 | The guide; the privacy notice for way 4; the firewall rule; Installer passes on two Windows PCs and a Mac | OD-99's module move and a supported Electron; OD-109 settled |
| **H6 NAS host** | 14 | §59.1 rank 3 | 9H; a main process proved headless on Linux; the container's design |

How the riskiest parts are proved:

1. **H0 changes working single-person code.** Two sessions on one database, written first and failing: B's vault survives A's sign-out, and A's notifications never reach B.
2. **Parity.** One test sends every channel both locally and remotely, with the access-matrix test's requests and roles. The Results must match, refusals included.
3. **The transport.** First in one process over loopback TLS. Then two processes, with the host killed in the middle of a write: the retry returns the stored result, and nothing is written twice.
4. **Security.** An unpaired PC, a removed PC, an expired code, an address from the wrong network, a fake host, an oversized upload, garbage frames.
5. **Smoke.** `e2e/two-pcs.mjs` pairs two Electron processes. A partner adds a client; a staff member's list updates; staff are refused a partner action in the same words as on one PC. Today's smoke run passes unchanged.
6. **One thread.** A long synchronous step on the host (a backup copy, an import, `quick_check`) stalls every PC. Each is timed on a large practice in H1, and any step over two seconds gets its own task.

---

## 60. How Part D, Part E and §15 fit

### 60.1 Part D (§37 to §52)

| Part D | In Part F | What changes |
|---|---|---|
| Stage 1 Protect (P9.1 to P9.10, P6.9a to P6.9h) | **9A**, kept | The checked copy (P9.5, P9.7, P9.7a) and the waiver are dropped (OD-104). P9.6's stop offers **Use this PC's own folder** and **Quit**. P6.9a gains *Start a new practice and bring in our workbook* (§56.1); if that needs a fourth code file, it becomes P6.9i. P9.10's Installer pass drops the copy's checks |
| Stage 2 Snapshots | **9C**, kept | Every file encrypted and signed, with names that carry no personal data; the retention and erasure rule; the PC's identity in every backup; the measurements become the numbers of §61.2 |
| The gate (§39.5) | **The cloud gate**, kept as evidence | His 16 Nov words answer the two questions. The gate becomes measured numbers (§61.2) and no longer chooses between ways 3 and 4 (OD-103) |
| Stage 3 Join and look | **9E**, kept | Plus: every read from the cloud folder off the main thread, in a utility process with timeouts, copied to a local staging folder before any check (*current:* backup, restore and the document store make their file calls synchronously, and a placeholder that OneDrive must fetch would freeze the app); the disk-encryption check on joining; the way-3 privacy notice; OD-109 settled first |
| Stage 4 The pen | **9F**, kept | Its gate for PCs that look is the placement list's `whenLooking` (H0) |
| Stage 5 Mac | **9G**, kept, and built now (OD-132) | Apple silicon only, signed ad hoc until A13. P9.45 on a mounted share is proved by P9.59's Installer pass with the Mac. *(9 Dec 2026)* Was: "**9G**, kept"; "Also proves P9.45 on a mounted share" |
| Stage 6 Optional requests | **Dropped** | The host lets people add entries at once |
| Stage 7 Host, "instead of 3, 4 and 6" | **Phase 10**, as well as, not instead of | §59 |
| OD-81 to OD-92 | Kept, except as noted | OD-82 narrowed by OD-104; OD-83 and OD-84's "instead of" replaced by OD-103; OD-86 extended to way 2 by OD-108; OD-87 refined by OD-109; OD-88 and OD-92 refined by OD-112; OD-90's ground replaced by OD-113 |

### 60.2 Part E (§53)

| Part E | In Part F | What changes |
|---|---|---|
| Step 0 (P2.50a) | Built (`0f6805f`) | — |
| Stage 1 (P9.20 to P9.32) | **9B**, kept | P9.28's gate is the first in the chain of §57.4. OD-96 stands for local roots; for network roots it is replaced by OD-106 (the lease let go at closing, P9.55). OD-98's ground is replaced by OD-113 |
| Stage 2 (§53.16) | **9H**, after 9E | Way 2's slots are wrapped by passwords only; the host and H6 need it |

### 60.3 §15 and P6.1 to P6.8

| Task | In Part F |
|---|---|
| P6.1, P6.2, P6.2a | Built; kept. Local roots keep P6.2's lease exactly |
| P6.2b to P6.2d (named in §40.7, never filed) | Replaced by P9.43, P9.44, P9.46 and P9.50 |
| P6.3 | Kept, in 9D, with the "Checking…" state of §58.2 |
| P6.4, P6.5 | **Changed:** no `data.relocate` and no move. `data.chooseNetworkFolder` either makes a new practice in an empty network folder or opens the one already there; refuses a sync folder (P9.3) and a local folder; stores a mapped drive's UNC path; writes the version 1 pointer; relaunches |
| P6.6, P6.6a | **Changed:** step 0 becomes question 2 of §56.1 |
| P6.7 | **Changed:** **Move the practice…** explains backup and restore (OD-105) |
| P6.8 | **Rewritten** as the NAS guide, P9.58 |
| P6.10 (named in §41, never filed) | Renumbered P9.57 |

### 60.4 Task ids, in one place

| | Ids |
|---|---|
| **Kept** | P9.1 to P9.4, P9.6, P9.8 to P9.8b, P9.9, P9.10, P6.9a to P6.9h; P9.20 to P9.32; P6.3; P6.8 (rewritten as P9.58) |
| **Changed** | P9.6 (two choices), P9.10 (no copy), P6.9a (the workbook choice), P6.4 to P6.7 |
| **Added** | P9.40 to P9.59 (9A's additions and 9D); H0 from P9.80; 9G as P9.60 to P9.69 with their letters (28 tasks), the free ids between 9D and H0, filed by P9.60 on the owner's yes of 9 Dec 2026 (OD-132), a departure from "after H0"; 9C, 9E, 9F and 9H when each is filed, from the next free id after H0; Phase 10 as P10.x when H1 is filed. *(9 Dec 2026)* Was: "9C and 9E to 9H when each is filed", without 9G's ids. *(11 Dec 2026, OD-142)* 9I takes P9.70 to P9.77 with their letters (block 9I, filed by P9.70), so H0, not yet filed, moves to P9.80, and 9I, like 9G, departs from "after H0". Was: "H0 from P9.70" |
| **Dropped** | P9.5, P9.7, P9.7a, Part D's waiver, Part D stage 6, `data.relocate` |
| **Renumbered** | The architect's P9.11 and P9.12 become P9.41 and P9.42; Part D's P6.10 becomes P9.57; P6.2b to P6.2d become P9.43, P9.44, P9.46 and P9.50 |

P9.40 also corrects the task ids that the OD-81 to OD-92 rows of `06_Plan.md` cite from an earlier draft (*current:* OD-82 → P9.2–P9.5, OD-85 → P9.6, OD-86 → P9.7, OD-89 → P9.9, OD-92 → P9.8, none of which match §50), and lists A10 to A16, which the rows name but the *Owner actions* list (ending at A9) doesn't.

---

## 61. The build order

### 61.1 Stage by stage

Each stage merges on its own branch or branches with its behaviour off, until its switch-on task, whose Installer pass is the owner's action. The switches live in `src/shared/several-pcs.ts` (*proposed*, made by P9.3).

| # | Stage | About | Delivers on its own | Switch | What could break, and the guard |
|---|---|---|---|---|---|
| 1 | **9A Foundations** | 22 | The sync-folder guard; the first run in the owner's order; no false audit alarm after a restore elsewhere; the PC folder, `data-mode.json` and the PC's identity, unused | `syncFolderGuard`, `firstRunChoice` (P9.10) | Step 2 (P9.6): fails open, smoke both ways, Installer pass. The audit check (P9.8): a PC that never restored takes today's path, with its tests unedited |
| 2 | **9B Closed** | 15 | Closed after the last sign-out (Part E) | None; on for everyone, with `keep-open` as the way back (OD-97) | P9.32, high: the handle under every main-process test, standing down, smoke both ways, Installer pass |
| 3 | **9C Snapshots** | 14 | A verified, encrypted copy off the premises for ways 1 and 2 and, later, the host; the size and delay measured | `cloudSnapshots` | Publishing split from `makeBackup`, whose tests stay unedited; it writes only into a folder a partner chose |
| 4 | **The cloud gate** (two weeks) | — | The numbers of §61.2, recorded | — | — |
| 5 | **9D Network folder** (during and after the gate) | 26 | Way 2 | `networkFolders` | Only network roots change; a local root keeps today's lease. Installer pass with two PCs on A14's NAS |
| 6 | **H0 Seams** (during the gate) | 20 | Nothing visible; one PC sturdier; the groundwork for 9E and Phase 10 | None needed | Two-session tests first; every existing test unedited |
| 7 | **9E Join and look** | 34 | Way 3, looking | `cloudSharing` | The placement list pins every channel; cloud reads off the main thread |
| 8 | **9F The pen** | 22 | Way 3 in full | `cloudPen` | A superseded PC loses alone; a smoke run with two copies |
| 9 | **9G Mac** (now, on the owner's yes of 9 Dec 2026, OD-132; signed ad hoc until A13) | 28 | Way 1 on a Mac now; way 2 on a Mac with P9.59's Installer pass; way 3 on a Mac after 9E and 9F | None: Mac-only packaging, run-time fixes behind `darwin`, and the display work | Windows untouched, each task with its Windows proof, and the smoke and a `dist:win:linux` Build pass at the 9G merge; the Mac Installer pass, P9.69. *(9 Dec 2026)* Was: "**9G Mac** (after A13)", 8, "Ways 1 to 3 on a Mac", "Packaging only", "The Windows installer untouched; a Mac Installer pass" |
| 10 | **9H Locked** | 30 | Only a password opens the data | `lockedByPassword`, then a setting | Its own way back; after 9E, so that slots travel |
| 11 | **Phase 10 Host** (H1 to H5) | 72 | Way 4 | `practiceHost`, then the per-practice setting, off | No listener unless on; the parity test; the entry gates of §59.9 |
| 12 | **H6 NAS host** | 14 | Way 4 on the NAS | `practiceHost` | Gated (§59.1) |

The owner's "the cloud folder now, the host later" is kept: 9A to 9C, then the gate. 9D and H0 fill the gate's fortnight because neither depends on its outcome, and H0 is wanted by both 9E and Phase 10, so a change of course after the gate loses nothing.

**24 Nov 2026:** the owner said yes to 9D now ("Yes, build 9D now.", OD-113), ahead of 9C and the gate, which it doesn't depend on; its tasks are filed in `06_Plan.md` Phase 9, block 9D (with P6.3 to P6.8 and P6.33 in 6A), and it stays behind `networkFolders` until P9.59's Installer pass with two PCs on A14's NAS. 9C, the gate and 9E onward still wait for his yes.

**9 Dec 2026:** the owner said yes to 9G now ("keep the windows version intact, build one mac app considering apple silicon and pro display xdr enhancements", then "This is a m4 max macbook, recognise this macbook"; OD-132), ahead of A13, 9C and the gate: one app for Apple silicon, signed ad hoc until A13, with Windows kept exactly as it is. Its tasks are filed in `06_Plan.md` Phase 9, block 9G (P9.60 to P9.69). 9C, the gate, 9E, 9F and 9H still wait for his yes.

### 61.2 The gates between stages

**The cloud gate, before 9E.** Recorded in `06_Plan.md` as a pass:

1. A fortnight of weekly trial restores of the newest snapshot on a second PC (the existing *test* restore, which changes nothing), all clean (§39.5 item 2).
2. On a test practice the size of the owner's own (P9.40 records the figures to use), a snapshot is published in under 60 seconds with no stall of the app's main thread over 200 milliseconds; and it has fully arrived and passed its checks on the second PC within 10 minutes of publishing in at least 19 of 20 tries, and within 30 minutes in all of them.
3. A12 answered.

If item 2 fails, the owner is shown the figures and chooses: 9E and 9F with the delay stated plainly, or Phase 10 first. Nothing already built is lost either way.

**Phase 10's entry gates:** H0 done; OD-99's module move and an Electron inside its support window before H5, and before any build with the listener switched on reaches a buyer; A4's written answer before H3; OD-109 settled before H5.

### 61.3 Size, honestly

About 77 tasks finish ways 1 and 2 (9A to 9D); about 160 finish ways 1 to 3 with H0 and the Mac; about 190 with 9H; about 275 with the host and the NAS host. The architect's draft said 225. The difference is what the reviews added: the safe lease, the licence's shared copies, the audit stretches on a share, reading the cloud folder off the main thread, the screens' changes, the eight saving services, the edit checks, pairing proved both ways, the utility process and the container's design. Ways 1 to 3 add no migration before 9H; Phase 10 adds two (`sessions` records the PC; HMRC's connection method). Nothing needs an Electron change except the host's switch-on.

### 61.4 Risk of breaking today's app

| Tasks | What they touch | Risk, and the guard |
|---|---|---|
| P9.40 | Documents and `.cursorrules` | None to the app |
| P9.41 to P9.44, P9.47, P9.48 | New files, or new functions nothing calls | None until they are wired in |
| P9.45, P9.46, P9.47a | `paths.ts`, step 2 and the licence's copies, behind `networkFolders` | Low: with the switch off the results are today's, and the existing tests pass unedited |
| P9.49, P9.50 | Step 2, and `dispatch`'s gate for network roots | Medium: every start passes step 2. Guards: the switch; the start-up function's tests for every way; the smoke run |
| P9.52, P9.52a | The audit check | Medium: the core of the audit log. Guard: a local root takes today's path, with its tests unedited |
| P9.59 | Switches way 2 on | Medium: the first real network roots. Guard: the Installer pass with two PCs, a pulled cable and a sleeping laptop |
| H0 | The vault, events, the notifier | Medium: working single-person code. Guard: two-session tests first; with one window the behaviour is today's |
| Phase 10 | A network listener | High, once on. Guards: off by default twice over; no socket unless on, proved by a start-up test; a supported runtime first; the utility process |

---

## 62. Failure modes, and what the buyer sees

| # | Way | What goes wrong | What the app does | What the buyer sees |
|---|---|---|---|---|
| 1 | All | The pointer or a link puts the live database in a synced folder | Stops, and touches nothing there (§40.3) | The reason, with **Use this PC's own folder** and **Quit** |
| 2 | All | `data-mode.json` is from a newer version, or can't be read | Stops, and leaves the file alone | "This PC was set up by a newer version of AETERNA CRM. Install version *x* or later." |
| 3 | 1, 2 | The last person signs out | Closes the data (9B) and, in way 2, lets the folder go | The sign-in screen's line: "The practice's data is closed on this PC." |
| 4 | 2 | Another PC holds the folder | Refuses to open | "In use on *PC-NAME* (Jane) since 09:12. One PC at a time can use the practice's data." |
| 5 | 2 | The holder went silent (a crash, a pulled cable) | Watches its counter for up to 75 seconds, then offers to take over | "Checking whether *PC-NAME* is still using the folder…", then **Take over**, with a confirmation |
| 6 | 2 | Two PCs take over at once | One exclusive create fails, and that PC refuses | Row 4's message, on one PC |
| 7 | 2 | A laptop wakes after another PC took the folder | Checks at once on waking, and closes the data before any write | "*PC-NAME* has had the practice's data since 10:42. Nothing more was saved here." |
| 8 | 2 | The share drops in the middle of a session | Closes the data at the first I/O error | "The connection to the practice's folder on *NAS* was lost. Nothing more was saved…" |
| 9 | 2 | An older build on another PC | It finds today's lease file and refuses the folder; the strict holder treats an older build's fresh lease as in use | The older build's own "In use" message |
| 10 | 2, 3 | An older copy is put in place of the data | Refused | "This PC has seen newer data than the folder now holds…" |
| 11 | 2 | A second PC starts on the folder for the first time | Asks for the recovery sheet; writes the key to its own PC folder; starts its own audit stretch | The unlock window, as today, and one notice about the audit log |
| 12 | 2 | Backups on the same NAS volume as the data | Warns | "Your backups are on the same disk as the practice's data." |
| 13 | 2 | A Mac on a mounted share, before P9.59's Installer pass includes the Mac | Unit-tested only | Not offered on a Mac until P9.59's Installer pass includes the owner's Mac (OD-132). *(9 Dec 2026)* Was: "before 9G"; "Not offered on a Mac until 9G" |
| 14 | 3 | Each of Part D's rows 14 to 29 | As §48 | As §48 |
| 15 | 3 | A snapshot that OneDrive must first download | Read in a utility process with a time limit, into a local staging folder | "Waiting for OneDrive to download the practice's newest data." The app stays responsive |
| 16 | 3 | iCloud Drive chosen | Asks a partner to confirm the firm's adviser approved the account | The question, and a line in the guide |
| 17 | 4 | The host can't be reached | No cache, no queue | One banner: "Can't reach the practice's host, *Office PC*, since 10:42. Nothing has been saved on this PC since then." |
| 18 | 4 | The host has restarted | Waits for someone to sign in to Windows on it | "The practice's host, *Office PC*, has restarted and is waiting for someone to sign in to Windows on it." |
| 19 | 4 | A write's answer is lost | Tried again once, by its id | "It isn't known whether this was saved. Look before trying again." |
| 20 | 4 | Two people save the same record | For five kinds of record, the save from an out-of-date copy is refused | "*Jane* changed this at 10:42, so your changes weren't saved. Reload to see hers." |
| 21 | 4 | A person signs in on a second PC | Their session on the first ends | Today's notice, on the first PC |
| 22 | 4 | Filing with HMRC from a client, before A4's answer | Refused | "File this at the host PC, *Office PC*, for now." |
| 23 | 4 | Printing the recovery sheet or the vault sheet on a client | Refused | "Print this at the host PC, *Office PC*." |
| 24 | 4 | A device pretends to be the host | It can't prove the code, and pairing stops | "This PC couldn't confirm it was talking to *Office PC*. Nothing was sent." |
| 25 | 4 | A paired PC is lost | A partner removes it, and its sessions end | Settings → PCs, and the guide's incident steps, with the ICO's 72-hour deadline |
| 26 | 4 | The versions differ | The handshake refuses | "Update AETERNA CRM on *this PC* to version *x* to connect." |
| 27 | 4 | A PC's certificate has lapsed (unused for a year) | Refused at the handshake | "Pair this PC again: ask a partner to choose Add a PC." |
| 28 | All | The recovery sheet is lost | Unchanged | As today |

---

## 63. Decisions

Decided on the owner's instruction of 16 November 2026 ("use your best judgement and take necessary actions without breaking the app"), each as recommended. OD-100 is the next free number (`06_Plan.md` ends at OD-99).

| Id | Decided | Replaces or changes | Owner may want to overturn |
|---|---|---|---|
| OD-100 | The four ways of §55, chosen per practice; one installer and one code base | `01_PRD.md` §7: "multi-PC shared database", "server mode" and "cloud storage or sync" become the four ways, with their limits | |
| OD-101 | The way is kept per PC and account in `data-mode.json` in the PC folder. The pointer stays version 1 and is never rewritten. With no file, the way is derived from the root. Source-only overrides for tests | 07 §15.6; the architect's version 2 pointer | |
| OD-102 | The order of §61: 9A, 9B, 9C; 9D and H0 during the cloud gate; 9E and 9F if the gate's numbers pass; 9G after A13; 9H; Phase 10 after its entry gates; H6 last. *(9 Dec 2026, OD-132; pass 347, R7)* "9G after A13" is superseded for an ad hoc build: 9G is built now, signed ad hoc; a signed, notarised release still needs A13 | §39.2; §53.14's placement | **Yes**: the network folder first, or the host before the pen |
| OD-103 | Ways 3 and 4 are both built. The cloud gate is evidence, no longer a fork. Part D stage 6 is dropped | OD-83, OD-84; §39.2, §39.5 | |
| OD-104 | No practice is in use, so the checked copy and the waiver go; the stop stays | OD-82 | |
| OD-105 | Changing way or place goes through backup and restore, never a file move. P6.5 makes a new practice in a network folder, or opens the one there | 07 §15.4, §15.5; P6.4 to P6.7 | **Yes**, for a one-click move |
| OD-106 | Way 2's strict lease (§58.2), let go at the last sign-out and taken at sign-in. Local roots keep today's lease | OD-96 for network roots; §15.3 item 1 | |
| OD-107 | One identity per PC and account, in the PC folder; never on a share or in a backup; not HMRC's device id | 07 §42.1 | |
| OD-108 | In ways 2 and 3, each PC keys its own audit stretches with a key in its PC folder, and refuses data older than the newest it has accepted | Extends OD-86 to network roots | |
| OD-109 | Shared licence copies carry keys only. The trial is per PC in way 2 and the practice's in way 3. Keys may gain optional fields for a number of PCs and a binding to the practice, settled before 9E and Phase 10 are switched on | Refines OD-87 | **Yes**: pricing is the vendor's call (A16) |
| OD-110 | The host: no automatic Windows sign-in; disk encryption; the listener in a utility process; switched on only once Electron is back inside its support window; pairing proved both ways; HMRC actions a person starts made at the host's screen until A4's answer; the NAS host gated; the vendor never hosts | The host draft's §1 and §3 | **Yes**: he may accept automatic sign-in for convenience, against the advice |
| OD-111 | Way 4: one open session per person across PCs; `sessions` records the PC; five kinds of record refuse a save from an out-of-date copy, and elsewhere the last save wins | — | **Yes**: every record checked (about 20 more tasks), or none |
| OD-112 | Data protection per way (§56.9): OneDrive for Business recommended; iCloud Drive after a partner's confirmation; every shared file encrypted; retention and erasure; a notice and a DPIA template per way; disk encryption checked or confirmed when a PC joins | Refines OD-88 and OD-92 | No, but a solicitor confirms the wording (A12) |
| OD-113 | Phases 9 and 10 are built ahead of Phases 1 and 2 on the owner's request of 16 Nov 2026, as a further exception in `CLAUDE.md`, no longer on the ground of data loss in an app already in use | OD-90, OD-98; `CLAUDE.md` | **Needs his own yes first (A10)** |
| OD-114 | P9.40 files a review of the plan's premise "the practice already uses the app" (OD-29 (a), OD-55 (a), S2 to S4, *Why this order*). It is not decided here | `06_Plan.md` | |

---

## 64. The owner's actions

After A9 in `06_Plan.md`'s *Owner actions*. A10 to A13 are Part D's, restated.

- **A10** Confirm the `CLAUDE.md` wording of OD-113 (with OD-90 and OD-98) before any code task of Parts D to F.
- **A11** Installer passes on Windows: one PC for 9A and 9B; two PCs sharing one OneDrive folder for the cloud gate and 9F. The one-PC checks also run on GitHub's Windows machine (P9.9a, `.github/workflows/windows-acceptance.yml`), with Defender on and OneDrive simulated (its variables, folders and registry keys; no OneDrive client); a real OneDrive client and the two-PC part stay the owner's.
- **A12** Have a solicitor confirm the privacy notice's wording for each way, the position on iCloud Drive, and that the guide should ask for a business cloud account with a data-processing agreement.
- **A13** *(11 Dec 2026, OD-136: dropped; the owner will not buy the Apple Developer account, and the Mac app ships ad hoc only.)* An Apple Developer ID, for a signed, notarised Mac release, before any buyer gets the Mac app (§42.4); 9G's app, signed ad hoc for the owner's own Mac, doesn't wait for it (OD-132). *(9 Dec 2026)* Was: "An Apple Developer ID, before 9G."
- **A14** (new) A NAS to test on, before 9D is switched on: an x86-64 Synology "Plus" (DS224+ class), which can later run H6.
- **A15** (new) A spare Windows PC and a Mac for the Installer passes from 9D on. *(9 Dec 2026)* The Mac is the owner's MacBook Pro (M4 Max), for P9.69's Mac Installer pass and P9.59's pass on the share (OD-132).
- **A16** (new) Decide whether licence keys carry a number of PCs and a binding to the practice (OD-109), before 9E.
- **A4** (existing) SDST's written answer gates H3, and with it HMRC filing from a host's other PCs.

---

## 65. The first tasks

P9.40 to P9.42 belong to 9A. P9.40 follows P9.1 and P9.20 on their documents branch; P9.41 and P9.42 are built alongside Part D's stage 1. P9.43 to P9.47a are 9D's first tasks. Each is unused, or behind the `networkFolders` switch, so they can be built as soon as P9.42 is in; together they remove the blocker that would let two PCs write one file. Every code task changes at most three code files, tests counted (plan rule 2), and runs `npm run typecheck`, `npm run lint` and the tests it names; the full `npm test` and `npx electron-vite build` run at each branch's *Full check* (`CLAUDE.md`, the ruling of 10 November 2026). None adds a migration, a channel, a dependency or an Electron change. Every code task depends on A10 through P9.1.

- [ ] **P9.40 Record Part F, OD-100 to OD-114 and the re-cut of Phase 9**
  - Why: the owner's request of 16 Nov 2026; 07 §54 to §68
  - Files: `.cursorrules` (the one code file). Documents: `CLAUDE.md` (the exception widened to the tasks of 9A, 9D and H0 the owner confirms under A10), `docs/06_Plan.md` (rows OD-100 to OD-114; owner actions A10 to A16 after A9; Phase 9's blocks 9A to 9H and H0, and Phase 10 in outline; P9.5, P9.7, P9.7a and Part D stage 6 marked *dropped* with their reasons; P6.4 to P6.7 re-cut; the corrected task ids of the OD-81 to OD-92 rows; the review of OD-114 filed as a lettered task; the test practice's size for the cloud gate), `docs/01_PRD.md` (§7 reworded by OD-100), `docs/GAP_ANALYSIS.md` (GAP-24 the lease is taken by reading then writing; GAP-25 a NAS's second PC forfeits its trial; GAP-26 a second PC on a network root appends audit entries the first reports as changed; GAP-27 a share mounted on a Mac counts as local), `docs/07_Onboarding_Corrections.md` (this part)
  - Depends on: P9.1 and P9.20, which depend on A10
  - Acceptance: `git diff --name-only` shows only `docs/**`, `*.md` and `.cursorrules`; `CLAUDE.md` and `.cursorrules` name the same tasks; `grep -c "^| OD-1[01][0-9] |" docs/06_Plan.md` is 15; A10 to A16 follow A9; every dropped task is marked *dropped* with its reason, never deleted; the OD-82, OD-85, OD-86, OD-89 and OD-92 rows cite the ids of §50; no task id is used twice in `06_Plan.md` (a sorted list of task headings' ids has no repeats)
  - Verify: `git diff --name-only`; `npm run typecheck`; `npm run lint`; a *Full check* at the merge, because `.cursorrules` changes
  - Branch: `docs/several-pcs`
  - Commit: `docs(plan): record the four ways to keep the practice's data`

- [ ] **P9.41 Read the PC folder and the PC's data-mode file (unused)**
  - Why: §57.2, §56.2; OD-101. A version 2 pointer would stop older builds starting (`src/main/app/paths.ts:64`), and tests could not reach ways 2 to 4 (`AETERNA_DATA_DIR` overrides the pointer, `paths.ts:116-117`)
  - Files: `src/main/app/pc-folder.ts` (new), `src/main/app/data-mode.ts` (new), `tests/main/app/data-mode.test.ts` (new)
  - Depends on: P9.1
  - Acceptance:
    - `pcFolderFor(appData, env, packaged)` is `<appData>/AETERNA CRM` in an installed copy, whatever the environment says, and returns a warning line when `AETERNA_PC_DIR` is set there and ignored. In a run from source it is `AETERNA_PC_DIR` if set, else `<AETERNA_DATA_DIR>/.this-pc` when that is set, else `<appData>/AETERNA CRM`.
    - `readDataMode(pcFolder, rootKind, env, packaged)` returns the way and where it came from (`derived`, `file` or `override`). With no `data-mode.json`: way 2 for a `network` root, way 1 for any other, and nothing is written.
    - A file `{ version: 1, mode: 'cloud-folder' | 'client' | 'host', … }` gives that mode; extra fields are ignored. An unknown `mode` or `version` gives a stop with the words of §57.2, and the file's bytes are unchanged afterwards. Text that isn't JSON gives a stop that names the file. `client` or `host` with a `network` root gives a stop with the reason.
    - `AETERNA_DATA_MODE` is honoured only in a run from source; an installed copy ignores it and returns a warning line.
    - Neither module writes, renames or reads `data-location.json`: a test compares the pointer's bytes before and after every case.
    - A test walks `src/` and fails if any file other than `src/main/index.ts` and those under `src/main/startup/` imports `data-mode.ts`. Nothing imports either module yet.
  - Verify: `npm test -- tests/main/app/data-mode.test.ts tests/main/app/paths.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/data-modes`
  - Commit: `feat(system): read the PC folder and the PC's data-mode file`

- [ ] **P9.42 Give each PC its own identity (unused)**
  - Why: §56.2; OD-107. The lease (P9.43), the audit stretches (P9.52), snapshots (9C, 9E) and pairing (H1) each need an id that a computer's name can't give
  - Files: `src/main/app/pc-identity.ts` (new), `tests/main/app/pc-identity.test.ts` (new)
  - Depends on: P9.41
  - Acceptance:
    - `loadPcIdentity(pcFolder, protector, now)` makes `pc-identity.json` on the first call: `{ version: 1, id, publicKey, wrappedPrivateKey, createdAt }`, where `id` is 26 base32 characters from 16 random bytes and the key pair is Ed25519, its private half sealed by the key protector passed in (`osKeyProtector()` in production, as the audit key uses; a fake in tests). It is written through a temporary name and a rename.
    - Later calls return the same id. A file whose private half can't be unsealed (another account, a copied folder) is renamed `pc-identity.json.set-aside-<stamp>` and a new identity is made; the result says `replaced: 'unsealable'`. With no key store the result is `{ state: 'no_key_store' }` and nothing is written.
    - `sign` and `verify` round-trip; a signature by another identity fails to verify.
    - A PC folder that `dataRootKind` calls `network` is refused, with nothing written.
    - Nothing imports the module yet.
  - Verify: `npm test -- tests/main/app/pc-identity.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/data-modes`
  - Commit: `feat(system): give each PC its own identity`

- [ ] **P9.43 Take a network folder's lease with an exclusive create (unused)**
  - Why: §58.1, §58.2 items 1 to 3; OD-106. *Current:* `acquireLease` reads and then writes (`src/main/app/lease.ts:161-174`), so two PCs that both find the lease stale both take it, and "own" means the same computer name (`:92`, `:105`)
  - Files: `src/main/app/lease.ts`, `tests/main/app/lease-strict.test.ts` (new)
  - Depends on: P9.42
  - Acceptance:
    - `acquireStrictLease(root, o)`, with `self: { pcId, pc, user }`, creates `data-lease.lock` with an exclusive create (`wx`) holding `{ version: 1, pcId, pc, user, since, counter: 0 }`, then writes today's `data-lease.json` (version 1, this PC's name) so that an older build on another PC finds the folder in use.
    - It throws `LeaseInUseError` for a lock held by another `pcId`, and for a fresh version 1 lease from another computer name with no lock beside it (an older build holds the folder).
    - A lock the caller has been told is stale is, once confirmed, renamed to `data-lease.lock.stale-<pcId>-<stamp>` and created again with `wx`; if that create fails, another PC won, and `LeaseInUseError` is thrown.
    - After creating the lock it waits `LEASE_SETTLE_MS` (2 seconds, *proposed*; passed in by tests) and reads the lock back through a new handle; anything but its own `pcId` and `since` throws `LeaseInUseError`.
    - "Own" means the same `pcId`; a lock written under the same computer name by another id is another PC's.
    - A test runs two simulated PCs on one folder through every interleaving of their steps; each ends with exactly one holder.
    - `acquireLease`, `refreshLease`, `holdLease` and `releaseLease` are unchanged, `tests/main/app/lease.test.ts` passes unedited, and nothing calls the new function yet.
  - Verify: `npm test -- tests/main/app/lease.test.ts tests/main/app/lease-strict.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/network-folder-lease`
  - Commit: `feat(system): take a network folder's lease with an exclusive create`

- [ ] **P9.44 Watch a network folder's lease by its counter, and report its loss at once (unused)**
  - Why: §58.2 items 4 and 5. *Current:* freshness compares the other PC's clock with this one's (`lease.ts:106-107`), and a lost lease is only logged (`:220-229`)
  - Files: `src/main/app/lease.ts`, `tests/main/app/lease-strict.test.ts`
  - Depends on: P9.43
  - Acceptance:
    - `holdStrictLease(root, o)` takes the lease through P9.43, then every 60 seconds reads the lock and, while it is still its own, adds one to `counter` and writes it through a temporary name, refreshing today's `data-lease.json` too.
    - A lock that is no longer its own (another `pcId`, or `since` changed) is *lost*: `onLost` is called once, before anything more is written, and the heartbeat stops.
    - `check()` reads the lock and returns `held` or `lost`; it never throws, and an unreadable file gives `lost`.
    - `watchLease(root, o)` judges another PC's lock stale only when its counter hasn't moved for 75 seconds of this PC's monotonic clock (`performance.now`, passed in by tests), never by comparing that PC's timestamps with this PC's clock. Moving the wall clock an hour either way in the test changes no result.
    - `release()` removes the lock only while it is still its own (renamed aside, then removed), and today's file only while it names this PC.
    - Nothing calls the new functions yet, and `tests/main/app/lease.test.ts` passes unedited.
  - Verify: `npm test -- tests/main/app/lease.test.ts tests/main/app/lease-strict.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/network-folder-lease`
  - Commit: `feat(system): watch a network folder's lease by its counter`

- [ ] **P9.45 Count a share mounted on a Mac as a network folder (behind a switch)**
  - Why: §56.5; GAP-27. *Current:* `dataRootKind` returns `local` for every path that isn't on Windows (`src/main/app/paths.ts:146`)
  - Files: `src/main/app/paths.ts`, `src/shared/several-pcs.ts`, `tests/main/app/paths.test.ts`
  - Depends on: P9.3 (which makes the switch file)
  - Acceptance:
    - `src/shared/several-pcs.ts` gains `networkFolders: false`.
    - `RootProbe` gains `deviceOf(path)`. With `networkFolders` passed true and the platform `darwin`, a root whose deepest existing part is on another device from the home folder is `network`, and so is one whose device can't be read; one on the home folder's device stays `local`.
    - With the switch false, and on Windows and Linux whatever the switch, every result is today's, and every existing test in `tests/main/app/paths.test.ts` passes unedited. The Windows probe calls no new function.
    - `AETERNA_ROOT_KIND=network` forces `network` in a run from source and is ignored, with a warning, in an installed copy.
  - Verify: `npm test -- tests/main/app/paths.test.ts tests/main/startup-database.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/network-folders`
  - Commit: `feat(system): count a share mounted on a Mac as a network folder`

- [ ] **P9.46 Keep a network folder's database key on this PC (behind the switch)**
  - Why: §58.3; OD-26 (a). *Current:* the key file is in the root (`src/main/app/paths.ts:157`), so on a share the second PC's unlock renames the first PC's key aside (`src/main/backup/unlock.ts:59-66`)
  - Files: `src/main/app/paths.ts`, `src/main/index.ts`, `tests/main/app/paths.test.ts`
  - Depends on: P9.41, P9.45
  - Acceptance:
    - `dataPathsFor(root, probe, { pcFolder, networkFolders })`: for a `network` root with the switch on, `keyFile` is `<pcFolder>/keys/database-key-<16 hex characters of SHA-256 of the root's real path, case-folded on Windows>.json`; for a local root, or with the switch off, it is `<root>/database-key.json`, as today.
    - Step 2 passes the PC folder from `pcFolderFor` (P9.41); nothing else in `index.ts` changes.
    - With the switch on, a key file already in a network root is left where it is and never read, so start-up asks for the recovery sheet through today's unlock window, which writes the local file through `paths.keyFile`. The unlock window, the restore and the backup code already use `paths.keyFile`, so none of them is edited; a search shows no other join of the key file's name outside `paths.ts`.
    - Every existing test passes unedited, and with the switch off the smoke run passes unchanged.
  - Verify: `npm test -- tests/main/app/paths.test.ts tests/main/startup-database.test.ts tests/main/backup`, `npm run typecheck`, `npm run lint`, `npm run smoke`
  - Branch: `feat/network-folders`
  - Commit: `feat(system): keep a network folder's database key on this PC`

- [ ] **P9.47 Let a shared licence copy carry keys only (unused)**
  - Why: §56.6; GAP-25. *Current:* on a second PC, `merge` counts the root's copies as tampered and forfeits the trial (`src/main/licence/store.ts:110-120`)
  - Files: `src/main/licence/store.ts`, `tests/main/licence/store.test.ts`
  - Depends on: P9.1
  - Acceptance:
    - A `MarkerSink` may be marked `shared: true`, and the copy opened from it carries the mark.
    - `merge` takes licence keys from a shared copy as from any present copy (each key is still checked by its signature later), but a shared copy is never counted in `present`, `valid` or `tampered`, and gives no trial start, high-water mark or reminder date.
    - A test: a second PC's first start, with only the first PC's shared copies present, keeps the first PC's keys, is not tampered and does not get `TRIAL_FORFEITED`.
    - With no sink marked shared, every existing test in `tests/main/licence/store.test.ts` passes unedited, and a copy that fails its seal still counts as tampered. Nothing marks a sink shared yet.
  - Verify: `npm test -- tests/main/licence/store.test.ts tests/main/licence/service.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/network-folders`
  - Commit: `feat(licence): let a shared licence copy carry keys only`

- [ ] **P9.47a Treat a network folder's licence copies as shared (behind the switch)**
  - Why: §56.6. *Current:* the database's copy is made inside the service (`src/main/licence/service.ts:236`) and `persist()` reseals every copy for this PC (`:291`), so two PCs on one folder spoil each other's
  - Files: `src/main/licence/boot.ts`, `src/main/licence/service.ts`, `tests/main/licence/boot.test.ts`
  - Depends on: P9.45, P9.47
  - Acceptance:
    - `licenceCopies` marks the data folder's copy shared when the root's kind (from `dataRootKind(env.dataRoot)`, or a kind the test passes) is `network` and `networkFolders` is on; `bootLicence` then asks the service to mark its database copy shared too (a new option, off by default).
    - Otherwise neither is marked, and every existing test under `tests/main/licence/` passes unedited. The isolated run (`AETERNA_DATA_DIR`) keeps its copies as today.
    - A test alternates two machine ids on one folder and one database, five starts each: no start logs the tamper warning, each machine keeps its own trial, and a key entered on one is seen on the other.
  - Verify: `npm test -- tests/main/licence`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/network-folders`
  - Commit: `feat(licence): treat a network folder's licence copies as shared`

**9D's other tasks, in outline** (filed by P9.40; each at most three code files): P9.48 start-up's choices from one pure function, unused (`src/main/startup/mode.ts`); P9.49 step 2 asks it, and a network root takes the strict lease, behind the switch; P9.50 the lease gate in `dispatch`, so that a lost lease closes the data (after P9.28); P9.51 the lease checked at wake from sleep and before each job run; P9.52 and P9.52a the audit key per PC for a network root, a stretch at each new lease, and a check over many stretches (after P9.8); P9.53 the newest accepted audit entry, and older data refused; P9.54 an I/O error on a network root closes the data; P9.55 the lease let go at the last sign-out (after P9.32); P9.56 `locking_mode = EXCLUSIVE`, kept only if backup, restore and the integrity check pass under it; P6.3 and P6.3a the in-use window; P6.4 and P6.5 the network-folder channels, re-cut; P6.6 and P6.6a question 2; P9.57 *From the practice's network folder* on the first run; P6.7 the Settings block; P9.58 the guide and the way-2 privacy notice; P9.59 the switch on, with the Installer pass on A14's NAS.

**24 Nov 2026:** the owner said yes to 9D now (OD-113). Its tasks are filed in `06_Plan.md` Phase 9, block 9D: P9.43 to P9.47a as above, the outline's P9.48 to P9.59 with P9.52a (P9.52 is the check over many stretches, P9.52a the key per PC and a stretch at each new lease), and in 6A P6.3c and P6.3d (the *Checking…* state), P6.4 to P6.7a re-cut as §60.3 says, P6.8 (the guide of §58.5, keeping its id, while P9.58 carries the way-2 privacy notice and its DPIA template) and P6.33; P9.40d widens `CLAUDE.md`'s exception to them.

---

## 66. What was raised against the design, and what became of it

| Raised | By | Outcome |
|---|---|---|
| Automatic Windows sign-in on the host hands the key to anyone who switches it on | Security, blocker | **Fixed.** No automatic sign-in (OD-110); disk encryption; the limit stated (§55.2). Not taken: making all of Phase 10 wait for 9H. Without automatic sign-in the host is guarded as today's one PC is; 9H is needed only for an unattended restart and for H6 |
| A network listener on Electron 42, which is outside its support window | Security, blocker | **Fixed.** The listener isn't switched on for any buyer until OD-99's module move has brought Electron back inside its window; it runs in a utility process without the database key (§59.3) |
| Way 4 can't file with HMRC from clients; a headless host has no screen; the second factor may name the wrong session | Security, blocker | **Fixed as a gate and stated as a limit.** HMRC actions a person starts are made at the host's screen until A4's answer; H3 waits for it; a headless host can't make them until then; H0 passes the session id (§59.4) |
| Way 2 loses the audit log's keying | Security, serious | **Fixed.** A key per PC in the PC folder and a stretch at each new lease (P9.52, P9.52a). The PC is known from its stretch, so no column is added to `audit_log` and its hash rules don't change. Way 4 records the PC in `sessions` instead |
| The NAS share is unguarded | Security, serious | **Fixed** where a PC can see it: older data refused (P9.53); the guide (§58.5). **A limit** where it can't: a sync program on the NAS |
| Pairing proved one way only; certificates never expire; removing a person leaves their PCs paired | Security, serious | **Fixed.** The host proves the code first, then the client, with an 80-bit code; a check number; a year's certificates renewed in use; `people.remove` offers to remove that person's PCs. SPAKE2 not adopted, because Node has none built in; the spike may adopt a vetted one |
| Files crossing the wire have no owner; the outbox is unencrypted; clients keep opened documents | Security, serious | **Fixed** (§59.2). The table no longer says a client holds nothing: it holds only what a person deliberately saves there |
| No device baseline for ways 2 and 3 | Security, serious | **Fixed.** Disk encryption checked or confirmed on joining; the key changed after a loss (§42.3); the trust table (§55.4); the ICO's deadline in the guide |
| UK GDPR treated as one checkbox | Security, serious | **Fixed** (§56.9, OD-112). iCloud Drive is not refused outright, because the owner asked for it, but it is no longer presented as OneDrive's equal |
| The licence invites abuse, and fixing it later would break working installs | Security, serious | **Fixed by a gate.** OD-109 and A16 before 9E and Phase 10; optional fields, so issued keys keep working; a container host bound to the practice |
| Docker has no design | Security, serious | **Fixed** (§59.1 rank 3) |
| Guest Wi-Fi and the `100.64.0.0/10` range; `whenLooking` should default to refused; the PC's identity versus HMRC's device id | Security, minor | **Fixed** (§59.3, §57.4, §56.2) |
| The lease can let two PCs write at once | Feasibility, blocker | **Fixed** (§58.2; P9.43, P9.44, P9.50, P9.51, P9.56) |
| A version 2 pointer stops older builds starting; a version 1 pointer to a share is already way 2 | Feasibility, blocker | **Fixed.** `data-mode.json`; the pointer never rewritten; the way derived from the root (OD-101) |
| Tests and the smoke run can't reach ways 2 to 4 | Feasibility, serious | **Fixed.** The PC folder and source-only overrides (§56.2, §57.2) |
| "The renderer is unchanged" is false | Feasibility, serious | **Fixed.** The changes are named (§57.5) |
| `dispatch` is not the one seam | Feasibility, serious | **Fixed.** The forwarder in `installIpc`; gates before `getDb()`; role removed from the gate list; unlocking through `dispatch` in H0 (§57.4) |
| Reading from the cloud folder freezes the app | Feasibility, serious | **Fixed.** Reads off the main thread in 9E; a numeric limit on stalls in the cloud gate (§61.2) |
| Licence state per PC on a NAS contradicts "no migration" | Feasibility, serious | **Fixed without a migration** (P9.47, P9.47a). The weaker defence against a clock turned back is stated |
| "No handler changes" on the host is false: eight services write files; the sheets would reach a client; the last save silently wins | Feasibility, serious | **Fixed.** The eight services are counted in H2; the sheets stay on the host; OD-111 |
| H6 gated on the wrong thing | Feasibility, minor | **Fixed.** The gate is a main process proved headless, with 9H and the container's design (§59.1) |
| The counts | Feasibility, minor | **Fixed.** 339 channels checked; the module-level count left to H0's first task; the pin test re-scoped (§57.3); about 275 tasks in all |
| The three likeliest failures: a corrupted NAS database; an app that stops starting; the pen stalling on real OneDrive | Feasibility | The lease fixed before way 2 can be chosen; start-up's choices in one tested function, no file rewritten that an older build reads, and one Installer pass per switch; the cloud gate's numbers decide 9E, with H0 built first so that a change of course loses nothing |

---

## 67. What it will not do

- Let two PCs write one live database on a share, or keep a live database in a folder a sync program keeps.
- Let anyone work on a way-4 client while the host can't be reached, or merge work done apart.
- Listen to the internet, or offer port forwarding, a vendor relay or a browser client.
- Have the vendor host any practice's data, or switch to another host by itself.
- Restart a host and carry on with nobody signing in to Windows on it, before 9H.
- Switch the host's listener on for a buyer before Electron is back inside its support window.
- File with HMRC from a host's other PCs before HMRC has confirmed the arrangement in writing.
- Make roles a lock against someone who can use a PC that holds the data and its key: any PC in ways 1 to 3, and the host's own account in way 4.
- Protect a share from its own administrator, or see a sync program running on the NAS.
- Run way 3's pen and a host in one practice.
- Move a practice between ways or places by moving its files.
- Change a file an older build reads into a form that build would reject.
- Promise how quickly way 3 shows changes before the cloud gate's numbers exist.
- Need an Electron upgrade, a new native module or a new dependency for ways 1 to 3.

---

## 68. Sources for Part F

**Code, read at `730e34b`:** `src/main/app/{paths,lease,key-store}.ts`; `src/main/index.ts` (steps 2, 3, 6, 9 and quit); `src/main/startup/database.ts`; `src/main/db/connection.ts`; `src/main/access/audit-key.ts`; `src/main/licence/{store,service,boot,startup,format}.ts`; `src/main/db/migrations/0001_core.ts` (`sessions`, `audit_log`), `0200_licence/0201_licence.ts`, `1200_integrations/1211_hmrc_api_log.ts`; `src/main/ipc/registry.ts`; `src/main/backup/unlock-window.ts`; `src/main/events.ts`; `src/main/services/notifier.ts`; `src/main/auth/totp.ts`; `src/main/integrations/hmrc/fph/collect.ts` and `platform.ts`; `src/main/ipc/appearance.ts`; `src/renderer/src/App.tsx`; `src/shared/contracts/` (339 channels, 22 public; 119 `requireRole` and 102 `assertClientAccess` calls in `src/main`; 177 `invalidates:` lists in the renderer); `package.json`; `electron-builder.yml`.

**Documents:** `docs/06_Plan.md` (OD-81 to OD-99, *Owner actions*, *Why this order*, Phase 6A); this document §15, Part D and Part E; `docs/04_TRD.md` (Electron's support window, OD-99); `docs/PASSES.md` (passes 203 to 205); `CLAUDE.md`.

**Design notes beside this part (scratch, not in the repository):** the architect's draft (`modes/four-ways.md`), the host design (`modes/practice-host.md`), the security review (`modes/review-security.md`), the feasibility review, the earlier host sketch and the judge's report, and the maps of the code (`multi-pc-map.txt`, `database-lifecycle-map.md`).

**Checked, and how.** Every *current* claim above was read in the code at `730e34b`; the counts are by search. The ready-made Mac and Linux builds of the database module were fetched by the feasibility review, not here. **Not checked:** anything on a real NAS, OneDrive or iCloud Drive folder, Mac, second PC or HMRC endpoint. Outside sources, by name, none tested here: SQLite's "SQLite Over a Network, Caveats and Considerations" and "How To Corrupt An SQLite Database File"; Electron's release and support policy and its `utilityProcess` documentation; Microsoft's documentation of SMB, BitLocker and the Windows Firewall; Apple's documentation of FileVault and Local Network privacy; HMRC's fraud-prevention header specification; the ICO's guidance on breach reporting and international transfers. The repository was not changed.
