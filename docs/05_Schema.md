# 05 — Database schema and data-access security

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 · **Code baseline:** branch `docs/spec-driven-baseline`, HEAD `50457fa` when written (code identical to `8a01ebf`; `50457fa` adds documentation only), and the last recorded pass then **19, on `17f12eb`**. No migration, table or data-access code that this document describes has changed since: `git diff --stat 8a01ebf 93e9d33 -- src/main/db src/shared/contracts/import-dictionary.ts` prints nothing, and P3.94b (`93e9d33`) changed only `src/main/import/service.ts` and `selections.ts`, which nothing here describes, so the schema described here is also the schema at `93e9d33` (and at `bf2609b`), which the `package.json` line in §2.1 follows (P1.16b, 1 Nov 2026); later passes are in `docs/PASSES.md` · **Schema source:** a database freshly migrated with every migration in `src/main/db/migrations/` as `src/main/db/schema.generated.ts` describes it at `856630d` (11 Nov 2026): 44 migrations, 75 tables, 164 foreign keys; the figures above (54 tables, 731 columns) were the 28 Oct count, before the HMRC, second-factor and Companies House migrations

> **How this document relates to the others.** This is the fifth of the numbered specification set (01 PRD, 02 AppFlow, 03 UI Spec, 04 TRD, 05 Schema, 06 Plan). It was written by reading the code and a schema dump of a freshly migrated database: every statement of current behaviour cites the file it comes from. Until their content is folded into the numbered set, **`docs/ARCHITECTURE.md` (the build contract), `docs/BUILDING.md` (per-domain helpers) and `docs/DOMAINS.md` (the 15 domains and who owns what) remain the detailed references**; this document points to them rather than repeating them. Where this document and the code disagree, the code describes what happens today and this document describes what is required.

## Status markers used throughout

| Marker | Meaning |
|---|---|
| **Current** | The code does this today. A path (and line where useful) says where. |
| **Target** | Required for production but not built. |
| **GAP-SC-nn** | The code falls short of a production standard. Each is listed with its requirement in §10. |

Paths are relative to the repository root. `src/main/…` is the Electron main process, `src/shared/…` code both processes use, `src/renderer/…` the React app.

## Contents

1. Scope and personas
2. Storage model, and how web-centric standards map onto it
3. Conventions and type safety
4. Migrations
5. Relationships and delete behaviour
6. Table reference (all 101 tables, by data-dictionary domain)
7. Data-access permissions (the Row-Level Security equivalent)
8. Encryption at rest
9. The audit log and its hash chain
10. Gap register

---

## 1. Scope and personas

This document specifies the practice database: every table, column, constraint, foreign key and index; the rules that keep values well-typed; how the schema changes; who may read and write each table and where that is enforced; what is encrypted and how; and how the audit log proves it has not been edited.

| Persona | Where it comes from | What the schema holds for them |
|---|---|---|
| **Partner** | `src/shared/domain/roles.ts` (`ROLES`, rank 3) | Everything a manager can, plus deleting records the practice must keep, people management, the vault passphrase, restores, the recovery sheet, and the workbook import: choosing and previewing it, its report and passwords, committing and undoing it (OD-4 (b)). |
| **Manager** | `roles.ts` (rank 2) | Every client and every client record; practice settings, templates, backups, the audit log, licence keys, the vault (unlock, store, reveal). |
| **Staff** | `roles.ts` (rank 1) | Only the clients assigned to them (`clients.assigned_to`) and those clients' records. |
| **Vendor** — Bitopi Services Limited | `tools/licence-generator/` | Nothing in the practice database. Licence keys the vendor signs are recorded in `licence_keys` and the sealed `licence_state`; the vendor's signing key never touches the app (`src/main/licence/public-keys.ts` holds only public keys). |

*System actors* (`actor_kind = 'system'`) write on no person's behalf: `SYSTEM_ACTOR` (`'AETERNA CRM'`, `src/main/access/audit.ts:29`) for the vault's idle lock (`src/main/references/vault.ts:156`), seeding built-in templates (`src/main/records/comms/templates.ts:175`) and documents-folder upkeep (`src/main/records/comms/documents-folder.ts:80`); a `'Deadline check'` variant for the deadline job (`src/main/ipc/compliance.ts:59`); and `CH_ACTOR` (`'Companies House check'`, `src/main/integrations/companies-house/watch.ts:36`) for the Companies House check. The notification scheduler writes no audit entries of its own.

---

## 2. Storage model, and how web-centric standards map onto it

### 2.1 Engine and file

| Property | Value | Source |
|---|---|---|
| Engine | SQLite via `better-sqlite3-multiple-ciphers` 12.11.1 (pinned) | `package.json:37`; `src/main/db/connection.ts` |
| Location | `aeterna.db` with its key file `database-key.json` beside it, in the data folder (`app.getPath('appData')/AETERNA CRM`, or `AETERNA_DATA_DIR`). A **network root** (a UNC path or mapped drive, or a share mounted on a Mac, with the `networkFolders` switch on; 07 §15.3, §58) holds only the practice's data: `aeterna.db`, `documents/`, `backups/`, `data-lease.lock` and `data-lease.json`. Its key files are in this PC's own folder, under `keys/`, each named by the root's digest (the first 16 hex characters of the SHA-256 of the root's real path, `dataRootDigest`): the database key `database-key-<digest>.json` (P9.46; a `database-key.json` already in the root is left where it is and never read), the audit key `audit-key-<digest>.json` (P9.52) and the accepted entry `accepted-<digest>.json`, `{ version: 1, id, hash, at }`, the newest audit entry this PC has accepted, against which an older file put in the root is refused (P9.53). A local root keeps today's layout | `src/main/app/paths.ts` (`dataRootDigest`), `src/main/access/audit-key.ts` (`networkAuditKeyFile`), `src/main/app/accepted-head.ts`; `docs/ARCHITECTURE.md` (Start-up, step 2) |
| Encryption | SQLCipher 4 settings (`cipher = 'sqlcipher'`, `legacy = 4`) with a raw 256-bit key from `database-key.json` | `connection.ts:52` (`applyKey`) |
| Connection pragmas | `busy_timeout = 5000`, `journal_mode = WAL`, `foreign_keys = ON`, `synchronous = NORMAL` on a local data folder; on a network root (UNC path or mapped drive) `journal_mode = DELETE` and `synchronous = FULL` instead, since WAL can't work across machines (P6.2a, 07 §15.3). Every connection to the encrypted database also keeps its temporary tables and indexes in memory, `temp_store = MEMORY`, set by `applyKey()` (P6.2e, OD-141): the bundled SQLite3MultipleCiphers is built with `TEMP_STORE=1`, whose temporary files may be written unencrypted. (11 Dec 2026, OD-141.) Was: no `temp_store` | `connection.ts` (`applyConnectionPragmas`, `applyKey`), `startup/database.ts`, `backup/database-copy.ts` (`openCopy`) |
| SQL functions | `aeterna_words(a, b, …)`: the lists' search form of its arguments joined with spaces (lower case, each run of characters that are not letters or digits one space, trimmed; NULL read as empty), the same rule as `words()` in `src/main/records/work/common.ts`. Registered on every app connection (`openDatabase` and the tests' `openMemoryDatabase`), deterministic and direct-only, so no view, trigger, index, CHECK, DEFAULT or generated column can use it: a backup's copy, the read-only probe and outside tools open the file without it. `wordsMatchSql(exprs, query)` builds the lists' search as one `instr(aeterna_words(…), ?) > 0` per query word joined with `AND`, the words as parameters (P2.13); the work in progress list searches with it, its service label made in SQL by a `CASE` over `SERVICE_KINDS` (`listWip`, P2.14), and so does the Tasks list, its deadline named in SQL by a `CASE` over `DEADLINE_KINDS` (an `other` deadline's own title when it has one) (`listTasks`, P2.15), and so does the Invoices list, which works out each invoice's standing in SQL from what `receivables.ts` says is owed on it, handed over as JSON and read with `json_each` (`listInvoices`, P2.16), and so does the Receipts list, over the client's name and code, the reference, the invoice's number and the notes, with its count and sum in SQL (`listReceipts`, P2.17), and so does the Deadlines list's done view, over the client's name, trading name and code, the deadline's name (an `other` deadline's own title when it has one) and short name, both `CASE`s over `DEADLINE_KINDS`, its period as `deadlinePeriod()` words it, made in SQL with the dates as `formatCivilDate()` writes them, and the reference, its chips and total from one `GROUP BY` (`listDeadlines`, P2.18), and so does its open view, over the same columns, with each due window a `date()` condition against today in the UK passed in (`d.due_date <= date(?, '+N days')`) and the windows' counts one row of `count(CASE WHEN … THEN 1 END)` (`listDeadlines`, P2.19) | `connection.ts` (`registerSqlFunctions`); `sql.ts` (`searchWords`, `wordsMatchSql`); `tests/main/connection.test.ts` |
| Who opens it | The main process only, once, at start-up step 3; services take `db` as a parameter | `connection.ts:200`, `:280` (`getDb`) |
| Integrity | `PRAGMA quick_check` on open. A file that opens but fails the check is set aside (renamed) with its `-wal`/`-shm` as a matching set and a new database is started, with a notice saying where the old one went; a file that cannot be opened at all (wrong or missing key, not a database) is never renamed, emptied or replaced, and start-up stops | `connection.ts:1`–`:18`, `:110`, `:200` |
| Tests | Unencrypted in-memory database with the same pragmas except WAL (`openMemoryDatabase` passes `wal: false`), every migration applied, a partner, a manager and a staff user seeded (`tests/helpers/db.ts`) | `connection.ts:267` |

The renderer has no database access of any kind. Every read and write is an IPC call to a handler in the main process.

### 2.2 Web-centric standards, mapped honestly

AETERNA CRM is a local-first desktop app with no web server and no database server. The table below says what stands in for each familiar control, and where it is weaker or simply absent.

| Web or server standard | Here | Status |
|---|---|---|
| Row-Level Security (database-enforced row policies) | **None in the engine.** SQLite has no RLS. Row access is enforced in the main process by `src/main/access/policy.ts`: `requireRole()` (`:21`), `requirePartnerToDelete()` (`:31`), `assertClientAccess()` (`:44`) for a single client's record and `clientScopeSql()` (`:65`) for lists. Every domain's service calls them; see §7. | Current, by convention per handler (GAP-SC-09) |
| Database roles and grants | None. There is one connection with full rights, held by the main process. | Current; by design |
| API gateway / middleware | The IPC registry, `src/main/ipc/registry.ts:87` (`dispatch`): channel exists → session for the calling window → signed in unless `auth: 'public'` → licence read-only gate for writes → handler; errors become plain `Result`s; unaudited writes are noticed (`:107`–`:115`). | Current |
| CORS | No HTTP origin to protect. The equivalents: the Content-Security-Policy meta tag in `src/renderer/index.html:5`–`:8` (`default-src 'self'`, `connect-src 'self'`, `object-src 'none'`, `frame-src 'none'`, `form-action 'none'`); the preload's single bridge `window.aeterna` (`src/preload/index.ts:53`), which refuses any channel not in `CHANNELS` (`:29`) or event not in `EVENTS` (`:35`); IPC accepted only from the app's own top frame (`isTrustedSender`, `src/main/index.ts:134`; `registry.ts:144`); and the external-link allow-list (`src/main/app/external-links.ts`: `mailto:`, `https://wa.me`, and `https` to `gov.uk`, `ollama.com`, `bitopi.co.uk`, `login.microsoftonline.com` and their subdomains). | Current |
| Encryption at rest | SQLCipher for the whole file, plus field-level sealing for the most sensitive values and a passphrase vault for stored logins (§8). | Current; key custody is a gap (GAP-SC-11) |
| Typed API schema (OpenAPI, GraphQL SDL) | The typed channel contract in `src/shared/contracts/<domain>.ts`, composed in `src/shared/ipc/contract.ts`. | Current |
| ORM / generated row types | No ORM or query builder: hand-written SQL. A generated, checked-in description of every table and one row type per table, `src/main/db/schema.generated.ts` (P1.28), but the services still read rows through hand-written interfaces (§3.4). | Generated since P1.28; hand-written interfaces remain (GAP-SC-01) |
| Tamper-evident audit | Hash-chained, trigger-protected `audit_log` (§9). | Current; unkeyed chain (GAP-SC-10) |

---

## 3. Conventions and type safety

### 3.1 STRICT tables

**All 101 tables are `STRICT`** (verified on every `CREATE TABLE` in the dump). STRICT makes SQLite refuse a value whose storage class does not match the declared type instead of silently coercing it: `'12.50'` into an `INTEGER` column fails (`tests/main/schema.test.ts:13`). The schema uses three types only: `TEXT` (913 columns), `INTEGER` (498) and `REAL` (2: `backup_document_hashes.mtime_ms`, `ctime_ms`). There are no `BLOB` or `ANY` columns.

### 3.2 Column conventions

| Kind of value | Storage | Rule in the schema | Helper | Status |
|---|---|---|---|---|
| Money | `INTEGER`, whole pence, column named `*_pence` | Sign rules per column (`>= 0`, `<> 0` for receipts; none where negatives mean something) | — | Current (8 tables, §6). `client_members.capital_pence` may not be below zero (OD-9): triggers refuse a new capital below zero on new writes only (`0413_capital_sign`, §6.2.2), and rows written before it are not checked (GAP-SC-07) |
| Civil date | `TEXT` `YYYY-MM-DD` | `CHECK (c IS NULL OR (c GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(c) IS c))`: the right shape and a real calendar day (`2026-02-30`, `2024-13-01`, `2026-00-10` and `2026-01-32` are refused, `schema.test.ts`, *dateCheck()'s CHECK*). `IS` is never NULL, where `=` is NULL when SQLite's `date()` can't read a month or day out of range, and a CHECK passes a NULL result (GAP-SC-17, fixed in P1.40c) | `dateCheck()` `src/main/db/sql.ts` | Current. Which databases have it: a database the migrations build from P1.40c on has the `IS` condition on every civil-date column. The practice's database, migrated by 1.0.0, keeps the `= c` CHECK its tables were made with (50 columns; a CHECK passes `2026-13-01` there). Those 50 are covered by the app's checks, not by triggers or a rebuild (P1.40d, choice (b)): every writer of them checks its value is a real calendar day first, as *Who writes a civil date made by 1.0.0* below lists; a new writer of one of them must do the same, and add itself to that list. The unreleased migrations that use the helper (`0414_vat_registered_on`, `0415_client_stop_dates`, `1213_hmrc_invitations`, `1214_vat_obligations`, `1215_vat_liabilities`, `1216_vat_payments`, `1218_vat_customer_info`, `1219_vat_returns`, `1223_hmrc_snapshots`, `1225_itsa_businesses`, `1226_itsa_obligations`, `1228_sa_account_snapshots`) give it the fixed check when they first run. `import_batches.plan_date` is checked by triggers on new writes only (`1002_plan_date_check`, §6.10.1): rows written before it are not (GAP-SC-06) |
| Tax year | `TEXT` `YYYY-YY` | `GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'` (shape only; the second part is not checked to follow the first) | local `TAX_YEAR()` in 0410 and 0501 | Current. Every `TAX_YEAR()` column checks the follow-on rule, the last two digits the first year plus one (mod 100), by triggers on new writes only: the clients columns (`payroll_scheme_years.tax_year`, `sa_registrations.first_year_on_file` and `last_year_on_file`) by `0412_tax_year_rule` (§6.3.2, §6.4.2), and the compliance columns (`deadlines.tax_year`, `hmrc_submission_log.tax_year`) by `0502_tax_year_rule` (§6.3.1, §6.3.3); `itsa_status.tax_year` (1224) checks it in its own CHECK (§6.3.12), and `itsa_businesses.quarterly_type_tax_year`, `latency_tax_year_1` and `latency_tax_year_2` (1225) in theirs (§6.3.13), `itsa_obligations.tax_year` (1226) in its own (§6.3.14), and `itsa_calculations.tax_year` (1227) in its own (§6.3.15). Rows written before them are checked for shape only (GAP-SC-06) |
| Instant | `TEXT`, ISO 8601 UTC with milliseconds, `2026-10-20T15:36:18.992Z` | Default `NOW` = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`; **no CHECK on shape** | `NOW`, `nowIso()` `sql.ts:4`, `:26` | Current; unchecked today. Decided (OD-9, recorded in P1.41): a new write must have the shape `YYYY-MM-DDTHH:MM:SS.mmmZ`, enforced by triggers on new writes, one migration per domain range (P1.41b to P1.41g), because a CHECK would need a table rebuild and the practice's rows written earlier are not to be rejected (GAP-SC-06). The helper is in place (P1.41a): `instantTriggers(table, columns)` in `sql.ts` returns two triggers, `<table>_instant_insert` (`BEFORE INSERT`) and `<table>_instant_update` (`BEFORE UPDATE OF` the columns), that `RAISE(ABORT, 'A time on <table> must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ, …')` unless each value is NULL or meets `instantCondition()`: text, `GLOB` the stored shape, and `strftime('%Y-%m-%dT%H:%M:%fZ', c) IS c` (a real instant; `IS`, never NULL, as in `dateCheck()`). On update only a value that changes is checked, so a row written earlier can still be updated in its other columns. A civil date, no `Z`, no milliseconds, month 13, 30 February, plain text and a number are refused (`schema.test.ts`, *instantTriggers()*). In use for core, auth, licence and backup (P1.41b): `0302_instant_shape` adds the two triggers to each of their 19 tables with an instant, for every `*_at` column `0001` to `0301` gave it (`RANGE_0001_0399_INSTANTS` in the migration; `schema_migrations`, the runner's own record, is left out), and logs how many rows already hold another shape, a warning when any do (`migrate.test.ts`, *the shape of new instants in core, auth, licence and backup*). It sits in the backup folder because it must run after `0301_backups` has made the range's last tables. The trigger names are per table, so a later range that adds an `*_at` column to one of these tables (`data_issues.status_at`, `0702_issue_notes`) drops and remakes that table's pair with the full column list. Clients and compliance follow (P1.41c): `0504_instant_shape` does the same for the 11 tables of 0400–0599 with an instant (`RANGE_0400_0599_INSTANTS`), from the compliance folder because it must run after `0501_compliance` has made `deadlines`, `hmrc_submission_log` and `onboarding_marks`; the range adds no `*_at` column to a table of a lower range, so no earlier pair is remade (`migrate.test.ts`, *the shape of new instants in clients and compliance*). Work and AML follow (P1.41d): `0703_instant_shape` does the same for the 6 tables of 0600–0799 with an instant (`RANGE_0600_0799_INSTANTS`), from the AML folder because it must run after `0702_issue_notes`; that migration added `status_at` to `data_issues`, so `0703` drops `data_issues`' pair and makes it again with all six instants (`DATA_ISSUES_INSTANTS`), counting in its log only the rows whose `status_at` has another shape, as `0302` counted the rest (`migrate.test.ts`, *the shape of new instants in work and AML*). Comms and references follow (P1.41e): `0902_instant_shape` does the same for the 10 tables of 0800–0999 with an instant (`RANGE_0800_0999_INSTANTS`), from the references folder because it must run after `0901_references` has made the references tables; the range adds no `*_at` column to a table of a lower range, so no earlier pair is remade (`migrate.test.ts`, *the shape of new instants in comms and references*). Import, insights and analytics follow (P1.41f): `1103_instant_shape` does the same for the 4 tables of 1000–1199 with an instant (`RANGE_1000_1199_INSTANTS`: `import_batches`, `import_links`, `import_changes`, `notification_seen`), from the insights folder because it must run after `1102_notification_client`, the range's last migration (analytics has none yet); the range adds no `*_at` column to a table of a lower range, so no earlier pair is remade (`migrate.test.ts`, *the shape of new instants in import and insights*). Integrations follows (P1.41g): `1233_instant_shape` does the same for the 25 tables of 1200–1299 with an instant (`RANGE_1200_1299_INSTANTS`), after `1232_itsa_biss`, the range's last migration; the range adds no `*_at` column to a table of a lower range, so no earlier pair is remade. Three instants are stored as Companies House or HMRC gave them, need not have milliseconds or a `Z`, and are left out (`RANGE_1200_1299_GIVEN_INSTANTS`): `ch_changes.published_at`, `vat_returns.processed_at` (HMRC's `processingDate`) and `itsa_calculations.calculated_at` (HMRC's `calculationTimestamp`); refusing one would lose an accepted VAT return's receipt or a sync's answer, and they keep the CHECKs their tables give them (`migrate.test.ts`, *the shape of new instants in integrations*). Every range is now covered |
| Boolean | `INTEGER` 0/1 | `CHECK (c IN (0, 1))` | `boolCheck()` `sql.ts:12` | Current on every yes/no column |
| JSON | `TEXT` | `CHECK (json_valid(c))` (`sa_registrations.filing_routes` also `json_type = 'array'`) | — | Current on every JSON column |
| Field-crypto sealed | `TEXT` `v1:<base64>`, column `*_enc` | `CHECK (c IS NULL OR c GLOB 'v[0-9]*:*')` (a plain NI number is refused, `schema.test.ts:12`) | `encryptedCheck()` `sql.ts:17` | Current (4 columns) |
| Vault sealed | `TEXT` `vault1:<base64>` | `CHECK (… GLOB 'vault[0-9]*:*')` | local `vaultSealed()` in 0901 | Current (2 columns) |
| Row timestamps | `created_at` on 82 of 101 tables (not `notification_seen`, which has `seen_at`, `schema_migrations`, which has `applied_at`, `hmrc_payment_journeys` and `hmrc_sync_runs`, which have `started_at`, `hmrc_sync_client_results`, which takes its time from its run, `hmrc_snapshots`, which has `fetched_at`, or `vat_obligations`, `vat_liabilities`, `vat_payments`, `vat_penalties`, `vat_customer_info`, `itsa_status`, `itsa_businesses`, `itsa_obligations`, `itsa_calculations`, `sa_penalties` and `itsa_biss`, which have `first_seen_at` and `last_seen_at`, or `sa_account_snapshots`, which has `retrieved_at` and `changed_at`); `updated_at` on 52 tables, where rows change | `NOT NULL DEFAULT NOW`, except `audit_log.created_at`, `credential_consents.created_at` and `vault_keys.created_at`, which are `NOT NULL` with no default (the code sets them) | `TIMESTAMPS` `sql.ts:22` | Current. `updated_at` is set by the code on update; there is no trigger. |
| Who changed it | `created_by`, `updated_by` → `users(id) ON DELETE SET NULL` | FK | local `BY` constant per migration | Current |
| Codes and names compared without case | `COLLATE NOCASE` | `users.username`, `invites.username`, `clients.code`, `invoices.number`; indexes `clients_name` and `sign_in_events_username` | — | Current |
| Enumerations | `TEXT` | `CHECK (c IN (…))` with the list written out in the migration "so this migration never changes once released" (e.g. `0501_compliance.ts:21`–`:22`) | — | Current; drift risk (GAP-SC-02) |

SQLite passes a `CHECK` whose result is NULL, so a nullable column with `CHECK (c IN (…))` also accepts NULL. The column tables in §6 say "(or null)" wherever that applies.

**Who writes a civil date made by 1.0.0 (P1.40d).** The 50 civil-date columns 1.0.0's migrations made keep the CHECK that passes a month or day out of range (GAP-SC-17), so each writer checks the value first. Read from every `INSERT` and `UPDATE` in `src/main` that names one (`grep -rn` of each column; the backups copy the whole database file and write no row, and no repair writes these columns):

| Columns | Writer | Check the value passes first |
|---|---|---|
| `clients.incorporation_date`, `engagement_letter_on`, `relationship_ended_on`, `date_of_birth` | The client record (`records/clients/clients.ts`, `parseClientValues`; `followStatus` sets `relationship_ended_on` to today) | `pastDateIf` → `optionalDate` → `isCivilDate` (`ipc/input.ts`); today from `todayInLondon` |
| `clients.incorporation_date` | Update from Companies House (`integrations/companies-house/preview.ts`) | The Companies House client's `date()`, `isCivilDate` (P1.40e) |
| `clients.incorporation_date` | The import's projector (`import/core/project.ts`, written by `import/core/engine.ts`) | `isoDate` (`import/core/normalise.ts`), which reads only real days; undo writes back the value the row held |
| `client_services.starts_on`, `ends_on` | `records/clients/services.ts` | `optionalDate` |
| `client_contacts.date_of_birth` | `records/clients/contacts.ts` | `pastDateIf` |
| `pension_schemes.duties_start_date`, `declaration_date`, `last_payment_date`; `sa_registrations.registered_on`; `client_members.date_of_birth`, `appointed_on`, `resigned_on` | `records/clients/registers.ts` (`savePension`, `saveSaRegistration`, `saveMember`) | `optionalDate`, `pastDateIf` |
| `pension_schemes.duties_start_date`, `declaration_date`, `last_payment_date` | The import's projector | `isoDate` |
| `licence_keys.issued_on`, `starts_on`, `valid_until` | `licence/service.ts` | From the signed key's day numbers (`dateFromDayNumber`, `licence/format.ts`), always real |
| `deadlines.period_end`, `period_start`, `due_date`, `done_on` | The deadline planner (`records/compliance/deadlines.ts`, from `shared/domain/deadline-plan.ts`) | Computed by `civilDate`, `addDays` and `addMonths` (`shared/domain/dates.ts`), which give only real days, from stored dates and Companies House's due date when `parseCivilDate` reads it (`integrations/companies-house/facts.ts`) |
| `deadlines.done_on`, `period_end`; `hmrc_submission_log.submitted_on`, `period_end` | Mark filed, not needed, reopen (`records/compliance/deadlines.ts`) and the HMRC submissions log (`records/compliance/hmrc.ts`) | `requiredDate`, `optionalDate`; NULL when cleared |
| `deadlines.period_end`, `due_date`, `done_on` | The HMRC sync (`integrations/hmrc/sync/service.ts`, `sync/facts.ts`) when HMRC feeds a client's deadlines (OD-44) | Read from `vat_obligations` and `itsa_obligations`, whose civil-date columns have the fixed CHECK (`dateCheck()`, `1214`, `1226`), so only real days reach `DeadlineFacts`; the planner's own writes then go through `deadlines.ts` as above |
| `deadlines.*` | The import's projector | `isoDate`, or computed as above |
| `tasks.due_date` | `records/work/tasks.ts`; the assistant's `create_task` (`integrations/assistant/tools.ts`) through it | `optionalDate`; the assistant first refuses what `isCivilDate` doesn't read |
| `invoices.invoice_date`, `due_date`, `paid_on` | `records/work/invoices.ts` | `optionalDate`, or today, or `addDays` |
| `receipts.received_on`; `wip_entries.entry_date` | `records/work/receipts.ts`; `records/work/wip.ts` | `requiredDate` |
| `aml_checks.checked_on`, `id_expires_on`, `review_due_on` | `records/aml/checks.ts` | `requiredDate`, `optionalDate`, or computed by `addMonths` |
| `communications.follow_up_on` | `records/comms/communications.ts`, `records/comms/whatsapp.ts`, `email/service.ts` | `optionalDate` |
| `practice_identifiers.issued_on`, `renewal_due`, `valid_to`; `client_identifiers.issued_on`, `valid_to` | `references/practice.ts`; `references/identifiers.ts` | `optionalDate` |
| `agent_authorisations.*` (six dates) | `references/authorisations.ts`: the record's editor, the authorisation code's receipt, and `applyHmrcRelationship` for what HMRC says | `optionalDate`; today or `addDays`; HMRC's expiry read by `realDate` (`integrations/hmrc/apis/agent-authorisation.ts`) and stored in `hmrc_invitations.expires_on`, which has the fixed CHECK |
| `credential_consents.given_on`, `withdrawn_on` | `references/vault.ts` | `requiredDate`; today |
| `ch_company_state.accounts_next_due`, `last_accounts_made_up_to`, `cs_next_due`, `cs_last_made_up_to` | The Companies House watch (`integrations/companies-house/watch.ts`, `stateFromProfile`, `saveState`), by the daily check and the stream | The Companies House client's `date()`, `isCivilDate` (P1.40e; before it, shape only) |

A value stored before P1.40e by the Companies House watch or the update could be impossible; none is known, and the watch rewrites `ch_company_state` at each check.

**Owner decision OD-9 (2 Nov 2026, `06_Plan.md`):** `client_members.capital_pence` may not be negative (P1.40), and instants (`*_at`) get a shape check (recorded in P1.41). Why a check: every instant is written by `nowIso()` or the `NOW` default, so an instant of any other shape can only come from a bug or an import, and a sort or a comparison of instants as text then silently misorders. How: by `BEFORE INSERT` and `BEFORE UPDATE OF` triggers on new writes, as for `plan_date` and the tax years, not by a column CHECK, which would mean rebuilding every table with an `*_at` column and could refuse rows the practice already holds. Rows written before a trigger are not checked. The work is split by migration range: P1.41a (the helper), P1.41b (core, auth, licence, backup), P1.41c (clients, compliance), P1.41d (work, aml), P1.41e (comms, references), P1.41f (import, insights), P1.41g (integrations).

### 3.3 Integrity rules held in the schema

Beyond column CHECKs, the schema itself holds these business rules (all listed per table in §6):

- **State coherence** — e.g. an invoice's number, prefix, sequence and issue time come together and only drafts lack them (`invoices`, four CHECKs); a closed task has `done_at` and an open one does not (`tasks`); an open deadline has no `done_at` (`deadlines`).
- **Reasons required** — waiving an onboarding requirement, marking a deadline not needed and cancelling an invoice each need a non-blank reason (`length(trim(…)) > 0`). Waiving a data issue needs a reason that is not NULL, but the schema does not refuse a blank one (`data_issues`: `CHECK (status <> 'waived' OR waived_reason IS NOT NULL)`).
- **AML** — a high-risk check cannot be saved without enhanced due diligence (`aml_checks`: `CHECK (risk_level <> 'high' OR edd_done = 1)`).
- **Uniqueness by meaning** — one primary contact per client, one active consent per client, one submission per deadline, one Pensions Regulator letter code per employer, one PAYE reference per client case-insensitively (partial and expression UNIQUE indexes).
- **Append-only audit** — two triggers (§9).

### 3.4 TypeScript row types and the schema

| Question | Answer | Status |
|---|---|---|
| Are row types generated from the schema? | **Yes, since P1.28, but not yet used.** `describeSchema()` in `src/main/db/schema-describe.ts` reads a migrated database through SQLite's pragmas: every table (SQLite's own `sqlite_` tables left out, `schema_migrations` in) with its columns in declared order (name, declared type, NOT NULL, the DEFAULT as SQL text, place in the primary key), its foreign keys (columns, table, referenced columns, `ON UPDATE`, `ON DELETE`) and its indexes (name, unique, how made, key columns, partial, the `CREATE INDEX` text). Tables and indexes are sorted by name and foreign keys by their first column's place, so the output is deterministic. `renderSchemaModule()` writes it as `src/main/db/schema.generated.ts`: `SCHEMA` (the description), one `<Table>Row` interface per table (`client_contacts` → `ClientContactsRow`; TEXT is `string`, INTEGER and REAL are `number`, and a column is `\| null` unless it is NOT NULL or the table's rowid) and the `Tables` map with `TableName`. The file is never edited by hand; after a migration it is regenerated with `UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts`, and without that variable the test fails while the file is stale (§4.3 rule 12). There is still no ORM or query builder in `package.json` (runtime dependencies are `better-sqlite3-multiple-ciphers`, `exceljs`, `nodemailer`). | Current (P1.28); the services don't use the generated types yet (GAP-SC-01) |
| How are rows typed today? | Hand-written interfaces next to the SQL that reads them, applied with a cast: about 60 `interface …Row` declarations in `src/main` (e.g. `ClientRow` `src/main/records/clients/rows.ts:42`, `DeadlineDbRow` `src/main/records/compliance/deadlines.ts:96`, `InvoiceDbRow` `src/main/records/work/invoices.ts:74`), used as `db.prepare(…).get(…) as XRow`. The same table can have several partial shapes (`ClientRow` also in `src/main/references/sheet.ts:37` and `src/main/records/analytics/risk.ts:77`). | Current |
| What the renderer sees | Never a row: the channel contracts in `src/shared/contracts/<domain>.ts` define response shapes, which handlers build from rows (`toRow()`, `toItem()` and similar). | Current |
| What catches a drift between SQL and types | Between the migrations and `schema.generated.ts`: `tests/main/schema-generated.test.ts`, which migrates a fresh database and fails while the checked-in file differs. Between the schema and the hand-written interfaces: only tests that exercise the query, and the database's own CHECKs at write time; the compiler cannot see a renamed column or a wrong nullability until an interface is derived from the generated row types (`Pick<…Row, …>`, P1.30, P1.31). | GAP-SC-01 |
| Do enum lists agree between migrations and TypeScript? | The migrations write their lists out locally and do not export them (e.g. `CLIENT_TYPES` in `0001_core.ts:16`, `DEADLINE_KINDS` in `0501_compliance.ts:22`), so no test compares them with the TypeScript unions in `src/shared`. A value added to a union without a migration is refused by the CHECK at run time. `0801_comms.ts` departs from the rule: it seeds templates from `DEFAULT_TEMPLATES` imported from `@shared/contracts/comms`, so editing that constant would change what a fresh install's migration writes. 0801 still imports its seed: it is released, so it is left exactly as it shipped (OD-59 (b)), and a test pins what it writes: `tests/main/schema.test.ts` (*migration 0801's template seed*) migrates a fresh database up to 0801 and compares its `email_templates` rows, field by field and in `id` order, each `built_in = 1`, with a literal copy in `tests/fixtures/email-templates-0801.json`, so a change to the constant fails it. New wording for a built-in template is a new migration in the comms range, never an edit of 0801 (P1.25). | GAP-SC-02 (enum lists); 0801's seed pinned by test (P1.25) |

**Required (target):** a generated, checked-in description of every table's columns (name, type, nullability) derived from a freshly migrated database, with a test that fails when it is stale (done: `schema.generated.ts`, P1.28); row interfaces derived from it (or a typed query layer) so a renamed or retyped column fails the type check; and a test that each schema CHECK list equals the matching TypeScript union.

---

## 4. Migrations

### 4.1 The range-per-domain scheme

Migrations are the only source of the schema (`src/main/db/migrate.ts:1`). Core's migration is `src/main/db/migrations/0001_core.ts`; every other domain keeps its own in `src/main/db/migrations/<range>_<domain>/`, lists them in that folder's `index.ts`, and `src/main/db/migrations/index.ts:30` (`MIGRATION_GROUPS`) composes the folders with each domain's number range. Of the 16 domains in `docs/DOMAINS.md`, *design* and *release* own no tables and have no range.

| Domain | Range | Folder | Migrations today | Creates | Alters |
|---|---|---|---|---|---|
| core | 0001–0099 | `migrations/0001_core.ts` | `0001_core` | `app_meta`, `users`, `sessions`, `invites`, `sign_in_events`, `firm`, `settings`, `clients`, `client_services`, `client_contacts`, `audit_log` (+2 triggers), `data_issues`, `notifications` | — |
| auth | 0100–0199 | `0100_auth/` | `0101_people`, `0102_totp` | `user_totp` (0102) | `users` (+`idle_minutes`); indexes on `sign_in_events`, `invites`; `sessions` (+`second_factor_at` in 0102) |
| licence | 0200–0299 | `0200_licence/` | `0201_licence` | `licence_state`, `licence_keys` | — |
| backup (and system) | 0300–0399 | `0300_backup/` | `0301_backups`, `0302_instant_shape`, `0303_backup_client_folders` | `backups`, `backup_document_hashes`, `recovery_sheets` | the two instant triggers (OD-9) on every table of 0001–0399 with an `*_at` column, 19 tables, in 0302 |
| clients | 0400–0499 | `0400_clients/` | `0410_client_registers`, `0411_payroll_contact_index`, `0412_tax_year_rule`, `0413_capital_sign`, `0414_vat_registered_on`, `0415_client_stop_dates` (0401–0409 left free for test fixtures, folder `index.ts`) | `client_other_names`, `client_links`, `payroll_schemes`, `payroll_scheme_years`, `pension_schemes`, `sa_registrations`, `client_income_sources`, `client_members` | `clients` (+5 columns, 2 indexes), `client_contacts` (+2 columns); seeds `app_meta.clients_last_code_number`; `payroll_schemes` (`payroll_schemes_contact` in 0411); `payroll_scheme_years` (+2 triggers on `tax_year`) and `sa_registrations` (+4 triggers on `first_year_on_file` and `last_year_on_file`) in 0412; `client_members` (+2 triggers on `capital_pence`) in 0413; `clients.vat_registered_on` in 0414; `clients.ceased_on` and `clients.trading_ceased_on` in 0415 |
| compliance | 0500–0599 | `0500_compliance/` | `0501_compliance`, `0502_tax_year_rule`, `0503_deadline_historic`, `0504_instant_shape`, `0505_accounting_periods`, `0506_ct_notice_served` (folder `index.ts`) | `deadlines`, `hmrc_submission_log`, `onboarding_marks`, `accounting_periods` | `deadlines` (+2 triggers on `tax_year`) and `hmrc_submission_log` (+2 triggers on `tax_year`) in 0502; `deadlines` (+`historic`, 1 partial index) in 0503; the two instant triggers (OD-9) on every table of 0400–0599 with an `*_at` column, 11 tables, in 0504; `accounting_periods` (+its own 2 instant triggers, 3 indexes) in 0505; `accounting_periods` (+`ct_notice_served_on`) in 0506 |
| work | 0600–0699 | `0600_work/` | `0601_work` | `tasks`, `invoices`, `invoice_lines`, `receipts`, `wip_entries` | — |
| aml (and issues) | 0700–0799 | `0700_aml/` | `0701_aml_checks`, `0702_issue_notes`, `0703_instant_shape`, `0704_issue_params` | `aml_checks` | `data_issues` (+3 columns, 1 index in 0702; its instant-shape trigger pair remade with `status_at` in 0703; +`params_json` in 0704) |
| comms | 0800–0899 | `0800_comms/` | `0801_comms`, `0802_hmrc_authorisation_template`, `0803_onboarding_template` | `communications`, `email_templates` (seeded), `documents` | `email_templates` (seeds the built-in `hmrc_authorisation_request` in 0802 and `onboarding_reminder` in 0803) |
| references | 0900–0999 | `0900_references/` | `0901_references`, `0902_instant_shape` | `practice_identifiers`, `client_identifiers`, `agent_authorisations`, `vault_keys`, `credential_consents`, `credential_vault`, `credential_secrets` | the two instant triggers (OD-9) on every table of 0800–0999 with an `*_at` column, 10 tables, in 0902 |
| import | 1000–1099 | `1000_import/` | `1001_import`, `1002_plan_date_check`, `1003_import_held_rows` | `import_batches`, `import_links`, `import_changes`, `import_held_rows` (1003) | `import_batches` (+2 triggers on `plan_date` in 1002); `import_held_rows` (+its own 2 instant triggers, 6 indexes) in 1003 |
| insights | 1100–1149 | `1100_insights/` | `1101_notification_seen`, `1102_notification_client`, `1103_instant_shape` | `notification_seen` | `notifications` (2 indexes in 1101; `notifications_client` in 1102); the two instant triggers (OD-9) on every table of 1000–1199 with an `*_at` column, 4 tables, in 1103 |
| analytics | 1150–1199 | `1150_analytics/` | none (empty list) | — | — |
| integrations | 1200–1299 | `1200_integrations/` | `1201_companies_house`, `1202_assistant`, `1203_conversation_client`, `1210_hmrc_connections`, `1211_hmrc_api_log`, `1212_hmrc_relationships`, `1213_hmrc_invitations`, `1214_vat_obligations`, `1215_vat_liabilities`, `1216_vat_payments`, `1217_vat_penalties`, `1218_vat_customer_info`, `1219_vat_returns`, `1220_hmrc_payment_journeys`, `1221_hmrc_sync_runs`, `1222_hmrc_sync_client_results`, `1223_hmrc_snapshots`, `1224_itsa_status`, `1225_itsa_businesses`, `1226_itsa_obligations`, `1227_itsa_calculations`, `1228_sa_account_snapshots`, `1229_sa_penalties`, `1230_vat_return_drafts`, `1231_hmrc_identity_fp`, `1232_itsa_biss`, `1233_instant_shape` | `ch_company_state`, `ch_changes`, `assistant_conversations`, `assistant_messages`, `hmrc_connections`, `hmrc_api_log`, `hmrc_relationships`, `hmrc_invitations`, `vat_obligations`, `vat_liabilities`, `vat_payments`, `vat_penalties`, `vat_customer_info`, `vat_returns`, `hmrc_payment_journeys`, `hmrc_sync_runs`, `hmrc_sync_client_results`, `hmrc_snapshots`, `itsa_status`, `itsa_businesses`, `itsa_obligations`, `itsa_calculations`, `sa_account_snapshots`, `sa_penalties`, `vat_return_drafts`, `itsa_biss` | `assistant_conversations` (`assistant_conversations_client` in 1203); the two instant triggers (OD-9) on every table of 1200–1299 with an `*_at` column the app writes, 25 tables, in 1233 |
| files | 1300–1399 | `1300_files/` | `1301_client_files`, `1302_file_tags` | `file_folders`, `client_files`, `file_scans` (1301); `file_tags` (seeded with the sixteen ready-made tags), `client_file_tags` (1302); each with its own two instant triggers (OD-9) | — |
| intake | 1400–1499 | `1400_intake/` | `1401_enquiries`, `1402_onboarding`, `1403_letters` | `enquiries`, `enquiry_entries`, `client_onboardings`, `client_onboarding_steps`, `client_onboarding_files`, `letters`, `letter_lines`, each with its own two instant triggers (OD-9; `client_onboarding_files` has `created_at` alone, `letter_lines` no instant and no trigger) | — |
| messages | 1500–1599 | `1500_messages/` | `1501_messages`, `1502_mailboxes`, `1503_group_messages`, `1504_microsoft_mailboxes` (columns alone) | `messages`, `message_files`, `message_senders`, `mailboxes`, `mailbox_folders`, `communication_files`, `group_messages`, `group_message_clients`, `group_opt_outs`, `communication_returns`, each with its own two instant triggers (OD-9; `communication_files` and `communication_returns` have `created_at` alone) | — |

**HMRC's tables and what is still to come (P8.104).** Every table of `docs/07_Onboarding_Corrections.md` §27.2, integrations 1210 to 1230 and 1232, is in the code and has its full entry below (§6.3.5 to §6.3.19, §6.8.7 and §6.8.8, §6.9.7 to §6.9.11); so is `1231_hmrc_identity_fp`, which adds a column and triggers to `hmrc_relationships` and no table (§6.8.7, OD-72 (b)); so are clients `0414_vat_registered_on` (OD-35 (a)) and compliance `0503_deadline_historic` (OD-21 (b)). Clients `0415_client_stop_dates` (`ceased_on`, `trading_ceased_on`; §6.1.1, P7.38) is in the code too. So is compliance `0505_accounting_periods` (§6.3.20, P7.45; 0504 went to the instant triggers), with `0506_ct_notice_served`, which adds `ct_notice_served_on` to it and no table (§6.3.20, P7.46b; OD-54, row 12 as corrected). So is import `1003_import_held_rows` (§6.10.4, P5.1; it makes its own instant triggers, as `1103_instant_shape` ran its fixed list without it). So is aml `0704_issue_params` (`data_issues.params_json`, §6.5.2, P5.37; the plan proposed 0703, which went to the instant triggers). The deadline rule markers (`manual`, `manual:override:`, `retired:`) need no migration; they are values of `deadlines.rule` (§6.3.1).

**Phase 11, block 11B (`DOMAINS.md`, *files*).** The sixteenth domain, *files*, has the range 1300–1399 in the folder `1300_files/`, above every range in use, so its tables can refer to `clients`, `users` and `documents` without changing them. *Current since P11.9a:* `1301_client_files` creates `file_folders`, `client_files` and `file_scans` (§6.7.4 to §6.7.6); the folder records and the scan write them (P11.17 to P11.28), behind the `clientFolders` switch, which stays off until P11.71. *Current since P11.29b:* `1302_file_tags` creates `file_tags` and `client_file_tags` and seeds the ready-made tags (§6.7.7, §6.7.8); no code writes a tag or puts one on a file until P11.30. The backup domain's `0303_backup_client_folders` (P11.63a) adds four columns to `backups`: `client_folders` (`none`, `included` or `unreachable`), `client_files`, `client_files_bytes` and `client_files_missing`. The client-intake domain (1400–1499) and the messages domain (1500–1599) came with block 11C (08 §12.2): `1401_enquiries` and `1501_messages`, both current.

**Phase 11, block 11C (`DOMAINS.md`, *intake* and *messages*).** Two more domains take the ranges above it, in the order their tables refer to each other. *Current since P11.85:* *intake*, 1400–1499 in `1400_intake/`, with `1401_enquiries` (`enquiries`, `enquiry_entries`, §6.7.9 and §6.7.10). *Current since P11.88:* *messages*, 1500–1599 in `1500_messages/`, with `1501_messages` (`messages`, `message_files`, `message_senders`, §6.7.11 to §6.7.13). The `enquiries` switch is off, so no row is written to them yet. No table in use changes: `file_folders` has allowed the kind `enquiry` since `1301_client_files`.

**Phase 11, block 11D.** *Current since P11.206:* the *messages* range gains `1502_mailboxes`: `mailboxes`, `mailbox_folders` and `communication_files` (§6.7.14 to §6.7.16). `messages` gains `mailbox_id` (→ `mailboxes.id` ON DELETE SET NULL), `answers_id` (→ `communications.id` ON DELETE SET NULL) and `waits_for` (NULL, or one of `unknown`, `several`, `folder`, `too_large`, `unreadable`), with an index for each reference; `message_files` gains `part` (`file`, or `email` for the email itself); and `communications` gains the index `communications_message` on `message_id`, where not NULL.

**Phase 11, block 11E.** *Current since P11.263:* the *messages* range gains `1503_group_messages`: `group_messages`, `group_message_clients`, `group_opt_outs` and `communication_returns` (§6.7.17 to §6.7.20). No table before it changes.

**Phase 11, block 11G.** *Current since P11.301:* the *intake* range gains `1402_onboarding`: `client_onboardings`, `client_onboarding_steps` and `client_onboarding_files` (§6.7.21 to §6.7.23). *Current since P11.303:* *comms* gains `0803_onboarding_template`, one more built-in template. No table before them changes.

**Phase 11, block 11H.** *Current since P11.339:* the *intake* range gains `1403_letters`: `letters` and `letter_lines` (§6.7.24 and §6.7.25). No table before them changes; the fee table and the wording are settings of the group `letters`.

**Phase 11, block 11I.** *Current since P11.381:* the *messages* range gains `1504_microsoft_mailboxes`: `mailboxes` gains `service` and `account` (§6.7.14), and `mailbox_folders` gains `mark` (§6.7.15). `service` says which of the two a mailbox is at, `account` who signed in at Microsoft, and `mark` where to go on in a folder there: the address the service gave. No table is new, and every row there is stays as it is: a mailbox read by IMAP.

`schema_migrations` is not created by a migration: `ensureMigrationTable()` (`migrate.ts:58`) creates it on first use.

### 4.2 How `migrate()` applies and records them

`migrate(db, migrations)` (`migrate.ts:75`):

1. **Validates** the list (`validateMigrations()`, `:44`): every id matches `^\d{4}_[a-z0-9_]+$`, no id repeats, and no two share a four-digit number (`0401_a` and `0401_b` are refused).
2. **Reads what has run** from `schema_migrations` (`appliedMigrations()`, `:65`).
3. **Refuses a newer database**: if `schema_migrations` holds an id this build does not know, it throws a `MigrationError` saying a newer version made changes and that *the database has not been changed* (`:80`–`:86`).
4. **Applies the pending ones in id order**, compared character by character, never by locale (`compareMigrationIds()`, `:39`). Each runs inside its own transaction: `up(db, log)`, where `log` is the logger `migrate()` was given (the app's log, `[migrate]`, at start-up; none when a restored backup is brought up to date), then `INSERT INTO schema_migrations (id)` with `applied_at` defaulting to now. A failure rolls that migration back, logs it, and stops start-up with a plain message (`:88`–`:114`).
5. **Table rebuilds**: a migration with `foreignKeys: 'off'` runs with foreign keys switched off around its transaction, and `PRAGMA foreign_key_check` must be empty before it commits (`:91`–`:110`). No migration uses this today.

Tested in `tests/main/migrate.test.ts`: order and idempotence (`:10`), ranges and core first (`:22`), rollback (`:36`), newer-database refusal (`:51`), id validation (`:58`), character-by-character order (`:64`), folders listed oldest first (`:73`), foreign-key check on rebuild (`:80`). §4.3's rules 3, 4 and 6 are tested in `tests/main/migration-rules.test.ts` (P1.26).

### 4.3 The rule for adding a migration

| # | Rule | Enforced by | Status |
|---|---|---|---|
| 1 | One file per migration in your domain's folder, exporting `{ id: 'NNNN_name', up(db, log) }` (most ignore `log`, the logger `migrate()` was given, and write `up(db)`; one that leaves rows a new rule would refuse logs how many, as `1002_plan_date_check`, `0412_tax_year_rule`, `0413_capital_sign` and `0502_tax_year_rule` do), added to that folder's `index.ts` array in id order | `migrate.test.ts:73` | Current |
| 2 | The id's number lies inside your domain's range and is not shared | `migrate.test.ts:22`; `validateMigrations()` | Current |
| 3 | A released migration is never edited or renamed; write a new one | `CLAUDE.md` (*Schema changes only through migrations*: "no edits to a released migration"); `migrate.ts:5` (comment); applied ids stay in `schema_migrations`; `tests/main/migration-rules.test.ts` (*released migrations*) against `tests/fixtures/released-migrations.json` | Rule (`CLAUDE.md`, since `acd6f22`), tested since P1.26: each released migration's file must still exist, still hold its id, and match the SHA-256 it shipped with, and its id must still be in `MIGRATIONS`, so an edit, move or rename fails CI (GAP-SC-08) |
| 4 | Never drop user data, and change the schema only by a migration: no `CREATE`, `ALTER` or `DROP` run by hand, from a script or from a handler | `CLAUDE.md` (*Schema changes only through migrations*); `migrate.ts:4` (comment); `tests/main/migration-rules.test.ts` (*released migrations*) | Rule (`CLAUDE.md`, since `acd6f22`); partly tested since P1.26: the checksum test holds each released migration as it shipped, so a schema change has to be a new migration. A new migration that drops data, and DDL run from a script or a handler, are caught only in review (GAP-SC-08) |
| 5 | STRICT tables, the `sql.ts` helpers, `*_pence` money, `TEXT` dates, `created_at`/`updated_at`, `*_enc` for sealed values | `docs/BUILDING.md` (Migrations) | Convention; STRICT holds today on all 101 tables |
| 6 | Reference core tables and lower-numbered domains only | each folder's `index.ts` comment; `tests/main/migration-rules.test.ts` (*foreign keys between migrations*) | Tested since P1.26 (GAP-SC-08): the migrations are applied to a fresh database one at a time, each foreign key is traced to the migration that added it (a `CREATE TABLE`, or an `ALTER TABLE … ADD COLUMN … REFERENCES`), and it must point at a table created by that migration or an earlier one, and still there at the end. As ranges rise domain by domain, that is core or a lower-numbered domain. Holds today for all 193 keys. |
| 7 | Write enum lists out in the migration rather than importing them | comments in 0501, 0601, 0701, 0801, 0802, 0803, 0901; for 0801's template seed, `tests/main/schema.test.ts` (*migration 0801's template seed*) against `tests/fixtures/email-templates-0801.json`; for 0802's, the same file (*migration 0802's template seed*) against a literal copy in the test; for 0803's, `tests/main/intake/onboarding/template.test.ts`, the same way | Convention; broken once by 0801's template seed, which still imports `DEFAULT_TEMPLATES`: 0801 is left as released (OD-59 (b)) and the test pins what it seeds, so a change to the constant fails it (P1.25; GAP-SC-02). `0802_hmrc_authorisation_template` writes its template out; the test pins it and holds it equal to `HMRC_AUTHORISATION_TEMPLATE`, the wording `templates.reset` puts back (P8.29f) |
| 8 | Changing a core table: in your own range, by `ALTER TABLE … ADD COLUMN` or an index (as 0410 and 0702 do) | `docs/DOMAINS.md` (shared files) | Current |
| 9 | Describe every new table in the data dictionary (`src/shared/contracts/import-dictionary.ts`) with a `browse` level | `tests/main/import/explorer.test.ts:14` fails if a table is not described | Current |
| 10 | Every new foreign key to `clients` is CASCADE (belongs to the client), SET NULL (a log kept after the client goes) or NO ACTION (kept record, with a `registerClientDeleteCheck` or caught by `blockingReferences()`); every foreign key to `users` that is not SET NULL gets a `registerPersonLinkCheck`, except CASCADE to `users` for personal rows (sessions, `user_totp`, notifications) | §5, §7.4, §7.5 | Convention; holds today, with three kinds of exception that are on purpose. A log kept after the client goes is SET NULL (`hmrc_api_log.client_id`). Rows that belong to a person are CASCADE to `users` (`sessions`, `user_totp`, `notifications`), with no person-link check, because nothing of the person's work is in them. A NO ACTION key to `clients` is caught by `registerClientDeleteCheck` or, for `vat_returns`, by `blockingReferences()` (`records/clients/hooks.ts`), which finds every NO ACTION key to `clients` itself |
| 11 | Describe every schema change in the same task as its migration, or in the lettered task that follows it at once on the same branch (OD-76: the two are one unit, ticked together, with the gates on the pair's last commit, and the branch does not merge with only the first done): in this document (§4.1's row for the domain; the table's section in §6, its columns, constraints, indexes and triggers; §3 where a convention's status changes), and a new table or column also in the data dictionary (`src/shared/contracts/import-dictionary.ts`) | `CLAUDE.md` (*Schema changes only through migrations*: "described in `docs/05_Schema.md` and the import data dictionary … in the same task, or in the lettered task that follows it at once on the same branch") | Rule (`CLAUDE.md`, since `acd6f22`). Only a new table missing from the dictionary fails a test (rule 9); this document and a new column's dictionary entry are checked in review |
| 12 | Regenerate `src/main/db/schema.generated.ts` after every migration, in the same task: `UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts`; never edit it by hand. A regenerated file doesn't count towards a task's three code files (OD-60) | `CLAUDE.md` (*Types follow the schema*); `tests/main/schema-generated.test.ts` | Tested since P1.28: the test migrates a fresh database, writes the module again and fails, naming that command, while the checked-in file differs |

**When a release ships.** `tests/fixtures/released-migrations.json` lists every migration a release has shipped, with the SHA-256 of its file as it shipped (CRLF line endings read as LF, so a Windows checkout hashes the same). It starts with 1.0.0, the installer of pass 19 (`17f12eb`), which shipped every migration up to `1202_assistant`. A release adds, as a new entry at the end of `releases` (its version), each migration it ships for the first time, with its id, file and SHA-256, in a `chore(db)` commit (`06_Plan.md`, *Build order* rule 5; `docs/RELEASING.md` §1); entries are never edited or removed. A migration on a branch that no release has shipped yet, such as every migration after `1202_assistant` today, is not listed and may still be changed. The checksum covers a migration file's own text, not what it imports: the `sql.ts` helpers are shared with code that is still changing, and 0801's seed from `DEFAULT_TEMPLATES` is pinned by its own test (rule 7).

There are no down-migrations. Recovery from a bad release is by restoring a backup (`docs/ARCHITECTURE.md`, backup domain), and a database migrated by a newer build is refused rather than altered.

---

## 5. Relationships and delete behaviour

### 5.1 The shape

`clients.id` is the hub: 58 foreign keys point at it. `users.id` is the other: 134 foreign keys point at it — 107 `ON DELETE SET NULL` (86 of them `created_by`/`updated_by` stamps), 23 NO ACTION and 4 CASCADE (counted from the migrated schema, P11.339). Every foreign key is `ON UPDATE NO ACTION` (ids never change).

```
users ─┬─< sessions, user_totp, notifications(recipient), assistant_conversations (CASCADE: personal)
       ├─< clients.assigned_to / partner_id, deadlines, tasks, wip_entries,
       │   invoices.issued_by, receipts.recorded_by, hmrc_submission_log,
       │   aml_checks.checked_by, communications, documents,
       │   credential_consents, import_batches, vat_returns.confirmed_by,
       │   hmrc_payment_journeys.started_by                                 (NO ACTION: attributable)
       └─< created_by / updated_by on most tables                           (SET NULL: stamp)

clients ─┬─< client_services, client_contacts, client_other_names, client_links (both sides),
         │   client_income_sources, client_members, sa_registrations, payroll_schemes ─< payroll_scheme_years,
         │   pension_schemes, deadlines, onboarding_marks, tasks, communications,
         │   client_identifiers, agent_authorisations, credential_vault ─< credential_secrets,
         │   data_issues, notifications, ch_changes, hmrc_relationships,
         │   hmrc_invitations, vat_obligations, vat_liabilities, vat_payments,
         │   vat_penalties, vat_customer_info, hmrc_payment_journeys,
         │   hmrc_sync_client_results, hmrc_snapshots, itsa_status,
         │   itsa_businesses, itsa_obligations, itsa_calculations,
         │   sa_account_snapshots, sa_penalties, vat_return_drafts,
         │   itsa_biss                                                       (CASCADE: belongs to the client)
         ├─< invoices ─< invoice_lines, receipts, wip_entries, hmrc_submission_log,
         │   aml_checks, documents, credential_consents, vat_returns         (NO ACTION: kept records)
         └─< assistant_conversations, hmrc_api_log                           (SET NULL)

vat_obligations ─< vat_return_drafts                                      (CASCADE: a draft goes with its obligation)
hmrc_sync_runs ─< hmrc_sync_client_results                                (CASCADE: purged with its run)
hmrc_sync_runs ─< hmrc_snapshots                                          (SET NULL: kept past its run)
```

Tables with no foreign keys at all: `app_meta`, `audit_log` (deliberately: entries outlive what they name), `backup_document_hashes`, `ch_company_state` (keyed by company number, joined to `clients.company_number`), `licence_state`, `notification_seen`, `schema_migrations`, `hmrc_sync_runs` (a run-wide ledger: it names no client, and `hmrc_api_log.run_id` points at it by value). Polymorphic references that are not foreign keys: `audit_log.entity`/`entity_id`/`client_id`, `data_issues.entity`/`entity_id`, `import_links.entity_table`/`entity_id`, `import_changes.entity_table`/`entity_id`. The import engine copes with a linked row deleted since (`src/main/import/core/engine.ts:374`, `:605`).

### 5.2 Kept records versus cascades

| ON DELETE | Count | Meaning | Examples |
|---|---|---|---|
| CASCADE | 72 | The child belongs to the parent and goes with it. | A client's contacts, registers, deadlines, tasks, conversation, HMRC relationships, authorisation requests, VAT obligations, VAT liabilities, VAT payments, VAT penalties, VAT customer information, HMRC payment journeys, HMRC sync results, HMRC snapshots, Income Tax statuses, Income Tax businesses, Income Tax obligations, Income Tax calculations, Self Assessment account snapshots, Income Tax penalties, VAT return drafts and Income Tax year-to-date summaries; a VAT obligation's draft; a sync run's client results; a person's sessions and second factor; an invoice's lines; a client's folder record, while the folder holds no file's record (§6.7.4); a sealed file's record with the stored document it became (§6.7.5); a tag on a file, with the file's record and with the tag (§6.7.8); an enquiry that was won, with its client (§6.7.9), and an enquiry's timeline and the messages attached to it (§6.7.10, §6.7.11); a message's files (§6.7.12); a sender remembered for a client, with the client (§6.7.13); how far a mailbox is read, with the mailbox (§6.7.15), a message's files, with the message (§6.7.16); a client's part in a group reminder, with either (§6.7.18), that they take none, with the client (§6.7.19), that an email came back, with the email (§6.7.20); a client's onboarding, its steps and the files on them, with the client (§6.7.21 to §6.7.23); and a letter with its client or its enquiry, and its services with the letter (§6.7.24, §6.7.25). |
| SET NULL | 134 | The child stays; the link is cleared. | Who-did-it stamps, among them who triggered an Income Tax calculation; a task's deadline; a VAT return's deadline and client approval document; a VAT return draft's client approval document, who prepared it and who last changed it; a receipt's or WIP entry's invoice; a credit note's original; an assistant conversation's client; an HMRC API log row's connection, person and client; an HMRC relationship's connection and who confirmed its identity; an HMRC authorisation request's connection; an HMRC snapshot's sync run; an enquiry's folder record (§6.7.9); what an attached message became, and the sealed file a file of it became (§6.7.11, §6.7.12); the mailbox a message came from, what it answers, the file a message's file is (§6.7.11, §6.7.16); the email a client's part in a group reminder became (§6.7.18); the file on an onboarding step (§6.7.23); and a letter's PDF, and the signed copy or the answer to it (§6.7.24). |
| NO ACTION | 39 | The parent cannot be deleted while the child names it. | **Kept records** on clients (invoices, receipts, WIP, HMRC submissions, VAT returns and their obligations, AML checks, documents, consents); the files in a client's folder, which keep the folder's record and, through it, the client (`client_files.folder_id`, §6.7.5); **attribution** of people on those records and on deadlines, tasks and communications, of who added a file, and of who looks after an enquiry or wrote an entry on its timeline; the import journal; vault key versions; a file tag that has tags under it (`file_tags.parent_id`, §6.7.7). |

The code turns each NO ACTION refusal into a plain sentence *before* the database refuses: kept-record delete checks for clients (§7.4) and person-link checks for people (§7.5). The schema is the last line of defence (`tests/main/schema.test.ts:30`).

**Note:** `communications` cascade with the client. They are not on the kept-record list in `docs/DOMAINS.md` or `src/main/access/policy.ts:7`, so a client with no kept records can be deleted together with its whole conversation history (the deletion is audited with the counts of rows removed and unlinked, `src/main/records/clients/clients.ts:604`, `:618`).

---

## 6. Table reference

Tables are grouped by the data dictionary's domains (`DICTIONARY_DOMAINS`, `src/shared/contracts/import-dictionary.ts`), in its order, with its label, grain and description. For each: purpose, migration and owning domain, a column table (SQLite type, NOT NULL, default, CHECKs in words, keys, sealed values and their context, money and date kinds), table-level constraints, foreign keys with ON DELETE and why, and indexes with what they serve. Unless a note says otherwise, a `*_at` column is an instant (ISO 8601 UTC) with no shape CHECK (on the tables of core, auth, licence and backup, new values are checked by the `0302_instant_shape` triggers their *Created by* row names, §3.2), and a `*_on`/`*_date` column is a checked civil date. Partial indexes with `WHERE c IS NOT NULL` serve equality look-ups on `c` (SQLite infers `c IS NOT NULL` from `c = ?`). Foreign keys with no leading index are marked in the foreign-key tables where they matter (GAP-SC-03). Since P1.36, `tests/main/schema-fk-index.test.ts` fails on any foreign key with no index led by its columns (a partial index counts when the planner can search it on them, as `WHERE c IS NOT NULL` allows) unless its allow-list gives the reason, and fails on an entry that has since been indexed, so the list only shrinks. It holds 74 keys today: the 70 to `users` (68 `*_by` columns, `invites.accepted_user_id` and `recovery_sheets.user_id`), person removal only; and `import_links.first_batch_id`/`last_batch_id`, `credential_secrets.key_version` and `agent_authorisations.code_key_version`, small tables or bulk paths (GAP-SC-04).


### 6.1 Clients

Who the practice acts for: the client record, its services, sources of income, other names and links between clients. (7 tables: `clients`, `client_services`, `client_income_sources`, `client_other_names`, `client_links`, `ch_company_state`, `ch_changes`.)

#### 6.1.1 `clients` — Clients

> **The stop dates (Phase 7).** The columns are in the code (P7.38); who writes them is still target. Clients migration `0415_client_stop_dates` (P7.38, with its dictionary task P7.38a; OD-46 part 4; design `docs/07_Onboarding_Corrections.md` §36.5) adds two nullable civil-date columns, each `CHECK`ed as a real calendar date: **`ceased_on`**, the day the business ceased to exist (struck off or dissolved, or for an unincorporated business its final cessation, with no further returns expected), not before incorporation and at most 366 days ahead; and **`trading_ceased_on`**, the day trading stopped while the company is still on the register. Both are separate from `relationship_ended_on` (the AML relationship's end) and `company_status` (overwritten by the daily Companies House check). Neither is written by `clients.update`: only `deadlines.stop` and `deadlines.undoStop`, through the clients domain's `setStopDates()`. Their column rows are in the table below; `setStopDates()` and the refusal in `clients.update` are P7.39.

| | |
|---|---|
| Purpose | The client record: identity, status, core tax references, address and the people who look after it. `id` is the key every client-linked table references; `code` (`CL0001`) is the human-facing code, changeable but never empty. `assigned_to` drives staff scoping (`src/main/access/policy.ts:44`). |
| Grain | One row per client. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); altered by `0410_client_registers` (adds `date_of_birth`, `charity_number`, `website`, indexes `clients_type`, `clients_updated`), `0414_vat_registered_on` (adds `vat_registered_on`) and `0415_client_stop_dates` (adds `ceased_on`, `trading_ceased_on`); triggers `clients_instant_insert` and `clients_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | is the client (`id`) |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `code` | TEXT | yes |  | not blank; UNIQUE; case-insensitive (NOCASE) |  |
| `name` | TEXT | yes |  | not blank |  |
| `trading_name` | TEXT |  |  |  |  |
| `type` | TEXT | yes | `'company'` | one of `company`, `llp`, `partnership`, `sole_trader`, `individual`, `trust`, `charity` |  |
| `status` | TEXT | yes | `'active'` | one of `prospect`, `onboarding`, `active`, `review_required`, `dormant`, `former_client`, `ceased`, `dissolved` |  |
| `company_number` | TEXT |  |  |  |  |
| `company_status` | TEXT |  |  |  | As Companies House reports it: active, dissolved, liquidation, … |
| `incorporation_date` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `year_end_month` | INTEGER |  |  | 1–12 (or null) |  |
| `year_end_day` | INTEGER |  |  | 1–31 (or null) |  |
| `utr` | TEXT |  |  |  |  |
| `ct_utr` | TEXT |  |  |  |  |
| `nino_enc` | TEXT |  |  | field-crypto sealed value `v<n>:…` (or null) | **sealed** (field-crypto, context `clients.nino`, `src/main/records/clients/rows.ts:37`) |
| `vat_number` | TEXT |  |  |  |  |
| `vat_stagger` | TEXT |  |  | one of `1`, `2`, `3`, `monthly`, `annual` (or null) | Quarterly stagger 1 (Mar/Jun/Sep/Dec), 2 (Apr/Jul/Oct/Jan), 3 (May/Aug/Nov/Feb), or monthly / annual returns. |
| `vat_scheme` | TEXT |  |  | one of `standard`, `flat_rate`, `cash_accounting`, `annual_accounting` (or null) |  |
| `mtd_vat` | INTEGER | yes | `0` | boolean 0 or 1 |  |
| `paye_ref` | TEXT |  |  |  |  |
| `accounts_office_ref` | TEXT |  |  |  |  |
| `ch_auth_code_enc` | TEXT |  |  | field-crypto sealed value `v<n>:…` (or null) | **sealed** (field-crypto, context `clients.ch_auth_code`, `rows.ts:38`) |
| `email` | TEXT |  |  |  |  |
| `phone` | TEXT |  |  |  |  |
| `address_line1` | TEXT |  |  |  |  |
| `address_line2` | TEXT |  |  |  |  |
| `town` | TEXT |  |  |  |  |
| `county` | TEXT |  |  |  |  |
| `postcode` | TEXT |  |  |  |  |
| `country` | TEXT |  |  |  |  |
| `assigned_to` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION | Who looks after the client day to day (staff see only their own clients), and the responsible partner. No ON DELETE action: removing the person is refused while they are assigned. |
| `partner_id` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION | Responsible partner; no ON DELETE action, as above. |
| `engagement_letter_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `relationship_ended_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) | When the relationship ended (AML records are kept five years after it). |
| `fee_pence` | INTEGER |  |  | ≥ 0 (or null) | money, whole pence. **Not a client's fee (OD-8 (a), owner, 14 Nov 2026):** a client's fee is the sum of its `client_services.fee_pence` (§6.1.2); no handler writes this column and, since P2.31, nothing reads it (the forecast's fallback to it is gone). The column stays until a migration drops it. |
| `notes` | TEXT |  |  |  |  |
| `legacy_ref` | TEXT |  |  |  | The client's id in the workbook or system it was imported from. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `date_of_birth` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) | Added by `0410_client_registers`. |
| `charity_number` | TEXT |  |  |  | Added by `0410_client_registers`. |
| `website` | TEXT |  |  |  | Added by `0410_client_registers`. |
| `vat_registered_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) | VAT registration date: the date from which the client is registered for VAT, the VAT known fact HMRC's agent services ask for (OD-35 (a)). Data explorer: a date labelled "VAT registration date". Added by `0414_vat_registered_on` (`src/main/db/migrations/0400_clients/0414_vat_registered_on.ts`). |
| `ceased_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) | The day the business ceased to exist: struck off or dissolved, or for an unincorporated business its final cessation, with no further returns expected (07 §36.5, OD-46 part 4). Nothing whose period opens after it is made. Separate from `relationship_ended_on` and `company_status`; not written by `clients.update`, only by `setStopDates()` (P7.39), which keeps it not before incorporation and at most 366 days ahead. Data explorer: a date labelled "Business ceased on" (P7.38a). Added by `0415_client_stop_dates` (`src/main/db/migrations/0400_clients/0415_client_stop_dates.ts`). |
| `trading_ceased_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) | The day trading stopped; the company is still on the register (07 §36.5, OD-46 part 4). It never stops accounts or confirmation statements. Separate from `relationship_ended_on` and `company_status`; not written by `clients.update`, only by `setStopDates()` (P7.39). Data explorer: a date labelled "Trading stopped on" (P7.38a). Added by `0415_client_stop_dates`. |

Table constraints:

- Year end month and day are both set or both empty. `CHECK ((year_end_month IS NULL) = (year_end_day IS NULL))`
- The year-end day exists in that month (29 February allowed). `CHECK (year_end_day IS NULL OR year_end_day <= CASE year_end_month WHEN 2 THEN 29 WHEN 4 THEN 30 WHEN 6 THEN 30 WHEN 9 THEN 30 WHEN 11 THEN 30 ELSE 31 END)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `assigned_to` | `users.id` | NO ACTION | NO ACTION | Staff scoping. NO ACTION: removing the person is refused while they look after clients (`person-links.ts` built-in check `clients.assigned`). |
| `partner_id` | `users.id` | NO ACTION | NO ACTION | NO ACTION: refused while they are responsible partner (`clients.partner`). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `clients_assigned` | assigned_to |  |  | Staff scoping (`clientScopeSql`), "My clients", person-link check `clients.assigned`. |
| `clients_company_number` | company_number |  | `company_number IS NOT NULL` | Duplicate company number check; Companies House join. |
| `clients_legacy_ref` | legacy_ref |  | `legacy_ref IS NOT NULL` | Import matching by workbook id. |
| `clients_name` | name COLLATE NOCASE |  |  | Name order and look-up, case-insensitive. |
| `clients_partner` | partner_id |  |  | Person-link check `clients.partner`. |
| `clients_status` | status |  |  | Current / no-longer views. |
| `clients_type` | type |  |  | Client list filter by type. |
| `clients_updated` | updated_at |  |  | Recently changed clients. |
| `sqlite_autoindex_clients_1` | code | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.1.2 `client_services` — Services

| | |
|---|---|
| Purpose | Each service the practice provides to a client, with its fee, how often it is charged and when it runs. |
| Grain | One row per service a client takes. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); triggers `client_services_instant_insert` and `client_services_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `service` | TEXT | yes |  | not empty | accounts, ct600, vat, payroll, self_assessment, confirmation_statement, bookkeeping, cis, p11d, pension, … |
| `frequency` | TEXT | yes | `'annual'` | one of `one_off`, `weekly`, `monthly`, `quarterly`, `annual` |  |
| `fee_pence` | INTEGER |  |  | ≥ 0 (or null) | money, whole pence |
| `starts_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `ends_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `active` | INTEGER | yes | `1` | boolean 0 or 1 |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- A service does not end before it starts. `CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `client_services_client` | client_id |  |  | A client's services. |
| `client_services_service` | service |  | `active = 1` | Clients taking an active service (filters, deadline generation). |

#### 6.1.3 `client_income_sources` — Sources of income

| | |
|---|---|
| Purpose | What a Self Assessment client earns from: employment, property, self-employment and so on. |
| Grain | One row per source of income. |
| Created by | `0410_client_registers` (`src/main/db/migrations/0400_clients/0410_client_registers.ts`); triggers `client_income_sources_instant_insert` and `client_income_sources_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `kind` | TEXT | yes |  | one of `self_employment`, `property`, `partnership`, `employment`, `company_director`, `cis_subcontractor`, `pension`, `savings_investments`, `foreign`, `capital_gains`, `other` |  |
| `detail` | TEXT | yes | `''` |  |  |
| `active` | INTEGER | yes | `1` | boolean 0 or 1 |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- `UNIQUE (client_id, kind, detail)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `client_income_sources_client` | client_id |  |  | A client's income sources. |
| `sqlite_autoindex_client_income_sources_1` | client_id, kind, detail | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.1.4 `client_other_names` — Other names

| | |
|---|---|
| Purpose | Trading names, former names and other names a client is known by, found by search and Go to…. `name_key` is `nameKey()` of the name (`src/main/records/clients/search.ts`), so search and duplicate checks agree. |
| Grain | One row per other name for a client. |
| Created by | `0410_client_registers` (`src/main/db/migrations/0400_clients/0410_client_registers.ts`); triggers `client_other_names_instant_insert` and `client_other_names_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `name` | TEXT | yes |  | not blank |  |
| `name_key` | TEXT | yes |  | not empty | nameKey() of the name (src/main/records/clients/search.ts), for search and duplicates. |
| `kind` | TEXT | yes | `'also_known_as'` | one of `trading_as`, `former_name`, `also_known_as` |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- `UNIQUE (client_id, name_key)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `client_other_names_key` | name_key |  |  | Search and Go to… by other name; duplicate checks. |
| `sqlite_autoindex_client_other_names_1` | client_id, name_key | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.1.5 `client_links` — Links between clients

| | |
|---|---|
| Purpose | Directors of companies, spouses and partners, group companies and connected businesses, read from both sides. |
| Grain | One row per link from one client to another. |
| Created by | `0410_client_registers` (`src/main/db/migrations/0400_clients/0410_client_registers.ts`); triggers `client_links_instant_insert` and `client_links_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `from_client_id`, and `to_client_id` as the other side |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `from_client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `to_client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `kind` | TEXT | yes |  | one of `director_of`, `shareholder_of`, `psc_of`, `partner_in`, `member_of`, `trustee_of`, `beneficiary_of`, `parent_company_of`, `spouse_or_partner`, `group_member`, `connected_to` |  |
| `basis` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- `UNIQUE (from_client_id, to_client_id, kind)`
- A client cannot be linked to itself. `CHECK (from_client_id <> to_client_id)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `from_client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `to_client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `client_links_to` | to_client_id |  |  | Links read from the other side (both clients' files show a link). |
| `sqlite_autoindex_client_links_1` | from_client_id, to_client_id, kind | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.1.6 `ch_company_state` — Companies House as last seen

| | |
|---|---|
| Purpose | Each client company as the daily Companies House check last saw it: status, filing dates and red flags, kept for the client file when the network is away. Keyed by company number; a client is joined on its own `company_number`. The whole profile is kept as JSON for offline display. No foreign key: a row outlives a deleted client or a changed company number (GAP-SC-05). |
| Grain | One row per client company number. |
| Created by | `1201_companies_house` (`src/main/db/migrations/1200_integrations/1201_companies_house.ts`); triggers `ch_company_state_instant_insert` and `ch_company_state_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `checked_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations |
| STRICT | yes |
| Primary key | (`company_number`) (TEXT, with an automatic unique index) |
| Client link (dictionary) | none |
| Data explorer | managers and partners; hidden columns: `profile_json` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `company_number` | TEXT | yes |  | **PK**; exactly 8 characters |  |
| `company_name` | TEXT |  |  |  |  |
| `status` | TEXT |  |  |  |  |
| `status_detail` | TEXT |  |  |  |  |
| `accounts_next_due` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `accounts_overdue` | INTEGER |  |  | boolean 0 or 1 (or null) |  |
| `last_accounts_made_up_to` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `cs_next_due` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `cs_overdue` | INTEGER |  |  | boolean 0 or 1 (or null) |  |
| `cs_last_made_up_to` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `registered_office` | TEXT |  |  |  |  |
| `has_insolvency_history` | INTEGER |  |  | boolean 0 or 1 (or null) |  |
| `has_charges` | INTEGER |  |  | boolean 0 or 1 (or null) |  |
| `profile_json` | TEXT |  |  | valid JSON (or null) | The profile as Companies House sent it, for the client file when the network is away. hidden in the Data explorer |
| `checked_at` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `problem` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

_None._

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_ch_company_state_1` | company_number | yes (primary key) |  | Primary key look-ups. |

**Owner decision OD-9 (2 Nov 2026, `06_Plan.md`):** a `ch_company_state` row that outlives its client is kept on purpose, as that former client's Companies House history.

#### 6.1.7 `ch_changes` — Companies House changes

| | |
|---|---|
| Purpose | Every change the Companies House check or stream noticed for a client company, recorded once (`change_key` UNIQUE), however often the stream repeats it, with red flags marked. |
| Grain | One row per change noticed at Companies House. |
| Created by | `1201_companies_house` (`src/main/db/migrations/1200_integrations/1201_companies_house.ts`); triggers `ch_changes_instant_insert` and `ch_changes_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `found_at`, `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06). `published_at` is Companies House's instant as given and is not checked |
| Owning domain | integrations |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` (nullable) |
| Data explorer | everyone (staff: their clients' rows only); hidden columns: `change_key`, `detail` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `company_number` | TEXT | yes |  | exactly 8 characters |  |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE |  |
| `source` | TEXT | yes |  | one of `check`, `stream` |  |
| `category` | TEXT | yes |  | one of `status`, `strike_off`, `accounts_overdue`, `confirmation_overdue`, `accounts`, `confirmation`, `officers`, `psc`, `charges`, `insolvency`, `address`, `name`, `filing`, `other` |  |
| `red_flag` | INTEGER | yes | `0` | boolean 0 or 1 |  |
| `summary` | TEXT | yes |  | not blank |  |
| `detail` | TEXT |  |  | valid JSON (or null) | hidden in the Data explorer |
| `change_key` | TEXT | yes |  | UNIQUE | One change is recorded once, however often the stream repeats it. hidden in the Data explorer |
| `published_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `found_at` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Changes go with the client they are about (1201 comment). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `ch_changes_client` | client_id, found_at |  |  | The client file's Companies House changes. |
| `ch_changes_company` | company_number, found_at |  |  | Changes for one company number. |
| `ch_changes_found` | found_at |  |  | Activity → Today's Companies House panel. |
| `sqlite_autoindex_ch_changes_1` | change_key | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

### 6.2 People

The people behind each client: contacts, directors, partners, members and trustees. (2 tables: `client_contacts`, `client_members`.)

#### 6.2.1 `client_contacts` — Contacts and directors

| | |
|---|---|
| Purpose | Primary contacts, directors, PSCs, payroll and bookkeeping contacts, with Companies House identity verification. |
| Grain | One row per person connected to a client. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); altered by `0410_client_registers` (adds `position`, `idv_status`); triggers `client_contacts_instant_insert` and `client_contacts_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `name` | TEXT | yes |  | not blank |  |
| `role` | TEXT | yes | `'contact'` | one of `contact`, `director`, `psc`, `secretary`, `shareholder`, `partner`, `member`, `trustee`, `beneficiary`, `payroll`, `bookkeeper`, `other` |  |
| `email` | TEXT |  |  |  |  |
| `phone` | TEXT |  |  |  |  |
| `mobile` | TEXT |  |  |  |  |
| `is_primary` | INTEGER | yes | `0` | boolean 0 or 1 |  |
| `ch_personal_code` | TEXT |  |  |  | The Companies House personal code (identity verification). |
| `date_of_birth` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `address_line1` | TEXT |  |  |  |  |
| `address_line2` | TEXT |  |  |  |  |
| `town` | TEXT |  |  |  |  |
| `county` | TEXT |  |  |  |  |
| `postcode` | TEXT |  |  |  |  |
| `country` | TEXT |  |  |  |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `position` | TEXT |  |  |  | Added by `0410_client_registers`. |
| `idv_status` | TEXT | yes | `'unknown'` | one of `unknown`, `code_held`, `verified`, `not_required` | Added by `0410_client_registers`. |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `client_contacts_client` | client_id |  |  | A client's contacts; the CASCADE on client delete. |
| `client_contacts_one_primary` | client_id | yes | `is_primary = 1` | Enforces one primary contact per client (UNIQUE partial). |

#### 6.2.2 `client_members` — Partners, members and trustees

| | |
|---|---|
| Purpose | Partners, LLP members, trustees, settlors and beneficiaries, their shares and capital. NI numbers are held sealed. |
| Grain | One row per person on a client’s own register. |
| Created by | `0410_client_registers` (`src/main/db/migrations/0400_clients/0410_client_registers.ts`); triggers `0413_capital_sign` (`0413_capital_sign.ts`); triggers `client_members_instant_insert` and `client_members_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `kind` | TEXT | yes |  | one of `partner`, `general_partner`, `limited_partner`, `designated_member`, `member`, `trustee`, `settlor`, `beneficiary`, `protector` |  |
| `name` | TEXT | yes |  | not blank |  |
| `utr` | TEXT |  |  |  |  |
| `nino_enc` | TEXT |  |  | field-crypto sealed value `v<n>:…` (or null) | **sealed** (field-crypto, context `client_members.nino`, `rows.ts:39`) |
| `date_of_birth` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `share_basis_points` | INTEGER |  |  | 0–10000 (or null) | A share as hundredths of a per cent: 3333 is 33.33%. |
| `capital_pence` | INTEGER |  |  | not below zero on new writes (triggers below), or null | money, whole pence. May not be below zero (OD-9): new writes are checked by `0413_capital_sign`'s triggers; rows written before it are not (GAP-SC-07). The client file (`clients.saveMember`, `src/main/records/clients/registers.ts`) refuses a new or changed capital below zero first, `Their capital account can’t be below zero.` on `capitalPence`, and keeps one saved below zero before the rule as it is, unwritten, until it is changed (`tests/main/clients/registers.test.ts`) |
| `appointed_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `resigned_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `email` | TEXT |  |  |  |  |
| `phone` | TEXT |  |  |  |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- Resignation is not before appointment. `CHECK (resigned_on IS NULL OR appointed_on IS NULL OR resigned_on >= appointed_on)`

Triggers (`0413_capital_sign`, OD-9, GAP-SC-07):

| Trigger | When | Rule |
|---|---|---|
| `client_members_capital_pence_insert` | BEFORE INSERT | `RAISE(ABORT, 'A capital account can’t be below zero.')` when `NEW.capital_pence < 0`. Zero and NULL pass. |
| `client_members_capital_pence_update` | BEFORE UPDATE OF `capital_pence` | The same rule, whenever `capital_pence` is written, even unchanged. An update of other columns (notes, dates, share) is not checked. |

Rows already in the table are left as they are: 0413 rebuilds nothing, so no user data is at risk (`tests/main/schema.test.ts`, *a partner's or member's capital*). The client file never writes back a capital kept from before, since it writes only what changed, so saving the person's other details is not held up by one. Before it finishes, 0413 counts the rows whose capital is below zero and logs `Migration 0413_capital_sign: N existing capital account(s) below zero, left as they are; new capitals are checked.`, a warning when N is above 0.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `client_members_client` | client_id |  |  | A client's members register. |

### 6.3 Tax and compliance

What is due when, Self Assessment registrations, submissions to HMRC, onboarding marks, the VAT obligations, liabilities, payments, penalties and customer information HMRC returns, the VAT returns filed through the CRM and the drafts of returns being prepared, the HMRC payment journeys started from it, the Income Tax status HMRC gives per tax year, the Income Tax businesses HMRC holds, the Income Tax obligations HMRC returns, the Income Tax calculations HMRC holds, the Self Assessment account HMRC holds, the Income Tax penalties HMRC holds, and the year-to-date summary HMRC holds for each Income Tax business, and the accounting periods recorded for a client. (20 tables: `deadlines`, `sa_registrations`, `hmrc_submission_log`, `onboarding_marks`, `vat_obligations`, `vat_liabilities`, `vat_payments`, `vat_penalties`, `vat_customer_info`, `vat_returns`, `hmrc_payment_journeys`, `itsa_status`, `itsa_businesses`, `itsa_obligations`, `itsa_calculations`, `sa_account_snapshots`, `sa_penalties`, `vat_return_drafts`, `itsa_biss`, `accounting_periods`.)

#### 6.3.1 `deadlines` — Deadlines

> **Historic periods (OD-21 (b); design `docs/07_Onboarding_Corrections.md` §6).** A historic row is open with no known outcome; it is hidden from every open list (`openWhere`). **Current (P5.2, P5.2a):** compliance migration `0503_deadline_historic` adds the `historic` column and the partial index `deadlines_historic` below; every row that existed before it reads 0, and the three status CHECKs and the UNIQUE key are unchanged, because a historic row keeps `status = 'open'`. The data dictionary lists `historic` under `bools`, labelled "Historic (no known outcome)", so the Data explorer shows it as Yes/No. **Target (P5.10):** `openWhere()` (`src/main/records/compliance/deadlines.ts`) does not read the flag yet; P5.10 adds `d.historic = 0` to it and to the client file's open query, and gives the client file its own list of historic rows. Until then nothing writes a 1: the import starts doing so in P5.5.

| | |
|---|---|
| Purpose | Every statutory deadline worked out for a client, added by hand or brought in by an import: the period, the due date, why it is due then, and whether it is filed or not needed. Generated from services and dates, added by hand, or imported (`origin`). Status rules are table CHECKs. |
| Grain | One row per deadline for one period. |
| Created by | `0501_compliance` (`src/main/db/migrations/0500_compliance/0501_compliance.ts`); triggers `0502_tax_year_rule` (`0502_tax_year_rule.ts`); `historic` and its index added by `0503_deadline_historic`; triggers `deadlines_instant_insert` and `deadlines_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `done_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | compliance |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only); `historic` shown as Yes/No |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `kind` | TEXT | yes |  | one of `accounts`, `ct600`, `ct_payment`, `confirmation_statement`, `vat_return`, `self_assessment`, `partnership_return`, `trust_return`, `payroll_year_end`, `p11d`, `cis_return`, `mtd_update`, `pension_redeclaration`, `other` |  |
| `period_end` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) | The period it is for: a year end, quarter end, the tax year's end, a confirmation or re-enrolment date. |
| `period_start` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `tax_year` | TEXT |  |  | tax year `YYYY-YY` (or null); on new writes, the second year follows the first (triggers below) | New writes are checked by `0502_tax_year_rule`'s triggers; rows written before it are checked for shape only (GAP-SC-06) |
| `source` | TEXT | yes | `''` |  | The register row it comes from ('pension:3', 'payroll:2'), or ''. |
| `title` | TEXT |  |  |  | For an 'other' deadline: what it is. |
| `due_date` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `basis` | TEXT | yes |  | not blank | Why it is due then, in a sentence, and the rule (with its version) that made it. |
| `rule` | TEXT | yes | `''` |  | The rule that worked a generated row out, with the rules' version (`vat.1m7d@2026.10`). `retired:{old rule}` marks a generated row the rules no longer give that was kept as not needed rather than deleted, because it had a note, a hand assignment or a linked HMRC submission, or was overdue; it is brought back, open, on the same row if the rules give its key again (P7.23, `src/shared/domain/deadline-plan.ts`). An HMRC-confirmed row's rule is `vat.hmrc@{version}`, `mtd.hmrc@…` or `sa.hmrc@…` (07 §27.1; no new `origin`). `manual` with origin `manual` also marks a generated row a person reopened when the rules no longer gave its key, its basis "Reopened by {name}; the rules no longer give this period" (P7.24, `reopenDeadline` in `src/main/records/compliance/deadlines.ts`; 07 §36.4, DC-18); the rules leave it in place. *Target (P7.34, `src/main/records/compliance/manual.ts`; 07 §36.6):* `manual` marks a row a person added (origin `manual`); `manual:override:{origin}:{old rule}` marks a generated or imported row whose due date a manager changed with a reason (origin then `manual`), and keeps what *Undo the override* restores. The rules never insert beside, update or remove a row whose origin is `manual`, and a rule with any of these prefixes never matches an HMRC rule (`src/main/records/compliance/health.ts`). |
| `origin` | TEXT | yes | `'generated'` | one of `generated`, `manual`, `imported` |  |
| `status` | TEXT | yes | `'open'` | one of `open`, `filed`, `not_needed` |  |
| `assignee_id` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `done_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) | Filed (or paid) on, with the filing's reference. |
| `reference` | TEXT |  |  |  |  |
| `not_needed_reason` | TEXT |  |  |  |  |
| `done_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `done_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `note` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `historic` | INTEGER | yes | `0` | boolean 0 or 1 | 1: open with no known outcome, such as a period the master workbook archived without a filing date (`0503_deadline_historic`). Dictionary label "Historic (no known outcome)". Only an open row is meant to carry it: marking the row filed or not needed clears it (target, P5.14). The deadline rules clear it on the successor of a row a person or HMRC has just closed, when they run straight after the close (P7.28, `reinstate` in `src/shared/domain/deadline-plan.ts`). |

Table constraints:

- `UNIQUE (client_id, kind, period_end, source)`
- A filed deadline has its filing date. `CHECK (status <> 'filed' OR done_on IS NOT NULL)`
- "Not needed" needs a non-blank reason. `CHECK (status <> 'not_needed' OR (not_needed_reason IS NOT NULL AND length(trim(not_needed_reason)) > 0))`
- Only open deadlines lack `done_at`. `CHECK ((status = 'open') = (done_at IS NULL))`

Triggers (`0502_tax_year_rule`, GAP-SC-06):

| Trigger | When | Rule |
|---|---|---|
| `deadlines_tax_year_insert` | BEFORE INSERT | `RAISE(ABORT, 'A tax year must run from one year to the next, written YYYY-YY, like 2025-26.')` unless `NEW.tax_year` is NULL, or matches `'[0-9][0-9][0-9][0-9]-[0-9][0-9]'` with its last two digits the first year plus one, mod 100 (`2025-26` and `2099-00` pass; `2026-99`, `2025-27` and `2025/26` are refused). A BEFORE trigger runs before the column's CHECK, so a value of the wrong shape gets this message too. |
| `deadlines_tax_year_update` | BEFORE UPDATE OF `tax_year` | The same rule, whenever `tax_year` is written, even unchanged. Closing, reopening or assigning a deadline doesn't write it, so isn't checked; each run of the deadline rules writes it on the rows it updates, moves or brings back, with the year the rules work out, which runs on. |

Rows already in the table are left as they are: 0502 rebuilds nothing, so no user data is at risk (`tests/main/schema.test.ts`, *a tax year on a deadline or an HMRC submission*). The app's own writes already give a tax year that runs on: the deadline rules work it out from a date (`taxYearOf()`, `taxYearEndingIn()`, `src/shared/domain/deadlines.ts`), and the import reads it through `normaliseTaxYear()` (`src/shared/contracts/clients.ts`) or works it out from the period end. A deadline written before 0502 whose tax year fails the rule can still be closed, but filing it with an HMRC submission copies its tax year into the log (§6.3.3), and that is refused; an import undo that would write back such a year is refused too. Before it finishes, 0502 counts, per column, the rows whose tax year fails the rule and logs `Migration 0502_tax_year_rule: N existing tax year(s) whose second year doesn’t follow the first (deadlines.tax_year A, hmrc_submission_log.tax_year B), left as they are; new tax years are checked.`, a warning when N is above 0. It runs after 0503 on a database that already has 0503 (`migrate()` applies whatever is pending, in id order).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `assignee_id` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `done_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `deadlines_assignee` | assignee_id |  |  | Worklist by person; person-link check `compliance.deadlines`. |
| `deadlines_client` | client_id, due_date |  |  | A client's deadlines by due date. |
| `deadlines_done_by` | done_by |  | `done_by IS NOT NULL` | Person-link check `compliance.deadlinesClosed`. |
| `deadlines_historic` | client_id, period_end |  | `historic = 1` | A client's historic rows by period, for its file (`0503_deadline_historic`; read from P5.10). |
| `deadlines_open_due` | due_date |  | `status = 'open'` | The one open-deadline list (Home, Deadlines, notifications, forecast, reports). |
| `sqlite_autoindex_deadlines_1` | client_id, kind, period_end, source | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.3.2 `sa_registrations` — Self Assessment registrations

| | |
|---|---|
| Purpose | Who files Self Assessment, how, and for which years. One per client (`client_id` UNIQUE). |
| Grain | One row per Self Assessment registration. |
| Created by | `0410_client_registers` (`src/main/db/migrations/0400_clients/0410_client_registers.ts`); triggers `0412_tax_year_rule` (`0412_tax_year_rule.ts`); triggers `sa_registrations_instant_insert` and `sa_registrations_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | UNIQUE; → `clients.id` ON DELETE CASCADE |  |
| `utr` | TEXT |  |  |  |  |
| `status` | TEXT | yes | `'registered'` | one of `registered`, `to_register`, `dormant`, `ceased` |  |
| `registered_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `business_description` | TEXT |  |  |  |  |
| `filing_routes` | TEXT | yes | `'[]'` | valid JSON array | A JSON list of filing routes: ["own_agent", "client_account"]. |
| `first_year_on_file` | TEXT |  |  | tax year `YYYY-YY` (or null); on new writes, the second year follows the first (triggers below) | New writes are checked by `0412_tax_year_rule`'s triggers; rows written before it are checked for shape only (GAP-SC-06) |
| `last_year_on_file` | TEXT |  |  | tax year `YYYY-YY` (or null); on new writes, the second year follows the first (triggers below) | As `first_year_on_file` |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- The last year on file is not before the first. `CHECK (first_year_on_file IS NULL OR last_year_on_file IS NULL OR last_year_on_file >= first_year_on_file)`

Triggers (`0412_tax_year_rule`, GAP-SC-06):

| Trigger | When | Rule |
|---|---|---|
| `sa_registrations_first_year_on_file_insert` | BEFORE INSERT | `RAISE(ABORT, 'A tax year must run from one year to the next, written YYYY-YY, like 2025-26.')` unless `NEW.first_year_on_file` is NULL, or matches `'[0-9][0-9][0-9][0-9]-[0-9][0-9]'` with its last two digits the first year plus one, mod 100 (`2025-26` and `2099-00` pass; `2026-99`, `2025-27` and `2025/26` are refused). A BEFORE trigger runs before the column's CHECK, so a value of the wrong shape gets this message too. |
| `sa_registrations_first_year_on_file_update` | BEFORE UPDATE OF `first_year_on_file` | The same rule, whenever `first_year_on_file` is written, even unchanged. |
| `sa_registrations_last_year_on_file_insert` | BEFORE INSERT | The same rule on `NEW.last_year_on_file`. |
| `sa_registrations_last_year_on_file_update` | BEFORE UPDATE OF `last_year_on_file` | The same rule, whenever `last_year_on_file` is written, even unchanged. |

Each year has its own update trigger, so an update is checked only on the years it writes: a change to the notes, or to the other year, is not held up by a year written before 0412 that fails the rule. Rows already in the table are left as they are: 0412 rebuilds nothing, so no user data is at risk (`tests/main/schema.test.ts`, *a tax year on the client's registers*). The client file's registers and the import already write these years through `normaliseTaxYear()` (`src/shared/contracts/clients.ts`), which applies the same rule; an import undo that would write back a year written before 0412 that fails the rule is refused. Before it finishes, 0412 counts, per column, the rows whose tax year fails the rule and logs `Migration 0412_tax_year_rule: N existing tax year(s) whose second year doesn’t follow the first (payroll_scheme_years.tax_year A, sa_registrations.first_year_on_file B, sa_registrations.last_year_on_file C), left as they are; new tax years are checked.`, a warning when N is above 0.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_sa_registrations_1` | client_id | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.3.3 `hmrc_submission_log` — HMRC submissions

| | |
|---|---|
| Purpose | Returns sent to HMRC, with references and outcomes. A record the practice must keep: no CASCADE, so a client with submissions cannot be deleted; only a partner deletes one (`src/main/records/compliance/hmrc.ts`). |
| Grain | One row per submission to HMRC. |
| Created by | `0501_compliance` (`src/main/db/migrations/0500_compliance/0501_compliance.ts`); triggers `0502_tax_year_rule` (`0502_tax_year_rule.ts`); triggers `hmrc_submission_log_instant_insert` and `hmrc_submission_log_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | compliance |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE NO ACTION | No CASCADE: a client with submissions logged can't be deleted. |
| `kind` | TEXT | yes |  | one of `ct600`, `vat_return`, `self_assessment`, `partnership_return`, `trust_return`, `payroll_year_end`, `p11d`, `cis_return`, `mtd_update`, `other` |  |
| `period_end` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `tax_year` | TEXT |  |  | tax year `YYYY-YY` (or null); on new writes, the second year follows the first (triggers below) | New writes are checked by `0502_tax_year_rule`'s triggers; rows written before it are checked for shape only (GAP-SC-06) |
| `submitted_on` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `reference` | TEXT |  |  |  |  |
| `outcome` | TEXT | yes | `'accepted'` | one of `accepted`, `pending`, `rejected` |  |
| `amount_pence` | INTEGER |  |  |  | Tax due on the return (below zero for a repayment). money, whole pence; below zero for a repayment (no sign CHECK) |
| `notes` | TEXT |  |  |  |  |
| `deadline_id` | INTEGER |  |  | → `deadlines.id` ON DELETE SET NULL |  |
| `submitted_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Triggers (`0502_tax_year_rule`, GAP-SC-06):

| Trigger | When | Rule |
|---|---|---|
| `hmrc_submission_log_tax_year_insert` | BEFORE INSERT | `RAISE(ABORT, 'A tax year must run from one year to the next, written YYYY-YY, like 2025-26.')` unless `NEW.tax_year` is NULL or runs on (as §6.3.1's triggers). |
| `hmrc_submission_log_tax_year_update` | BEFORE UPDATE OF `tax_year` | The same rule, whenever `tax_year` is written, even unchanged. Editing a submission writes only the columns that changed (`src/main/records/compliance/hmrc.ts`), so a change to its notes, reference or outcome is not checked. |

Rows already in the table are left as they are, and 0502 logs how many fail the rule (§6.3.1). The submissions log reads a tax year through `normaliseTaxYear()`, which applies the same rule; filing a deadline with a submission copies the deadline's tax year (§6.3.1).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | NO ACTION | NO ACTION | Kept record: blocks deleting the client. |
| `deadline_id` | `deadlines.id` | SET NULL | NO ACTION | The deadline may be worked out again; the submission stays. |
| `submitted_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `hmrc_submission_log_by` | submitted_by |  |  | Person-link check `compliance.hmrcSubmissions`. |
| `hmrc_submission_log_client` | client_id, submitted_on |  |  | A client's submissions by date. |
| `hmrc_submission_log_one_per_deadline` | deadline_id | yes | `deadline_id IS NOT NULL` | Enforces at most one submission per deadline (UNIQUE partial). |
| `hmrc_submission_log_submitted` | submitted_on |  |  | Submissions log by date. |

#### 6.3.4 `onboarding_marks` — Onboarding marks

| | |
|---|---|
| Purpose | Onboarding requirements a person marked provided or waived (with a reason). The gaps themselves are worked out from the client record each time; only the manual marks are stored. |
| Grain | One row per requirement marked by hand. |
| Created by | `0501_compliance` (`src/main/db/migrations/0500_compliance/0501_compliance.ts`); triggers `onboarding_marks_instant_insert` and `onboarding_marks_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | compliance |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `requirement` | TEXT | yes |  | not empty |  |
| `status` | TEXT | yes |  | one of `provided`, `waived` |  |
| `reason` | TEXT |  |  |  |  |
| `marked_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- `UNIQUE (client_id, requirement)`
- A waiver needs a non-blank reason. `CHECK (status <> 'waived' OR (reason IS NOT NULL AND length(trim(reason)) > 0))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `marked_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_onboarding_marks_1` | client_id, requirement | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.3.5 `vat_obligations` — VAT obligations from HMRC

| | |
|---|---|
| Purpose | Every VAT obligation HMRC's VAT (MTD) API has returned for a client (07 §27.2 row 1214, §27.3, §25.1): HMRC's start, end and due dates, open or fulfilled, the date HMRC received the return, HMRC's period key, and when the CRM first and last saw it. The deadline planner reads it; a return is submitted or viewed by its period key. |
| Grain | One row per obligation HMRC returned for a client, in one environment. |
| Created by | `1214_vat_obligations` (`src/main/db/migrations/1200_integrations/1214_vat_obligations.ts`, P8.31); triggers `vat_obligations_instant_insert` and `vat_obligations_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers; hidden column: `period_key` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `period_start` | TEXT | yes |  | real calendar date `YYYY-MM-DD` (`dateCheck`) | HMRC's `start`, stored as given, never through `Date`. |
| `period_end` | TEXT | yes |  | real calendar date (`dateCheck`); not before `period_start` | HMRC's `end`: the deadline's key (`deadlines.period_end`, §27.3). |
| `due_date` | TEXT | yes |  | real calendar date (`dateCheck`) | HMRC's `due`; HMRC's date wins over the rule's (§27.3). |
| `status` | TEXT | yes |  | one of `open`, `fulfilled` | HMRC's status `O` and `F`. |
| `received_on` | TEXT |  |  | real calendar date (`dateCheck`); only when `fulfilled` | HMRC's `received`: "Received by HMRC {date}". |
| `period_key` | TEXT | yes |  | four characters, letters, digits and `#`; UNIQUE with `client_id` and `environment` | HMRC's `periodKey`, stored as given (`#` is percent-encoded as `%23` only in a request path). **Hidden**: never shown to anyone, and never in a DTO, a basis, an audit entry, a notification or a log (§25.3, §27.2). `9999` (ceasing to trade) is a real final return; `0000` (transactions outside a period) is stored and never matched to a deadline. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return it. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw HMRC return it. |
| `gone_since` | TEXT |  |  | not before `last_seen_at` | Since when HMRC has stopped returning it inside a window fetched in full; null while HMRC returns it, cleared if it comes back. |

Table constraints:

- `UNIQUE (client_id, environment, period_key)`: one row per obligation, so a later sync updates its row instead of adding one.
- `CHECK (period_end >= period_start)`, `CHECK (status = 'fulfilled' OR received_on IS NULL)`, `CHECK (last_seen_at >= first_seen_at)` and `CHECK (gone_since IS NULL OR gone_since >= last_seen_at)`.
- **Rows are never deleted.** An obligation HMRC no longer returns is marked `gone_since`, never removed; the one exception is the client's deletion (CASCADE). A rule for the code; the schema has no trigger, which would also stop the CASCADE.
- The table never references `deadlines`: obligations are matched to deadline rows by slot (07 §27.1), so `applyFacts` deleting a deadline never touches it.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_vat_obligations_1` | client_id, environment, period_key | yes (from UNIQUE) |  | Enforces one row per obligation; also serves the CASCADE on client delete. |
| `vat_obligations_client` | client_id, environment, period_end |  |  | A client's obligations in period order, for the timeline and the reconciliation. |
| `vat_obligations_open` | environment, due_date | | `status = 'open'` | The open obligations across clients, by due date. |

#### 6.3.6 `vat_liabilities` — VAT liabilities from HMRC

| | |
|---|---|
| Purpose | Every VAT liability HMRC's VAT (MTD) API has returned for a client (07 §27.2 row 1215, §25.1): HMRC's tax period, the charge type, the original and outstanding amounts, the due date, and when the CRM first and last saw it. It **never changes a deadline's status** (07 §27.3): a return is filed or not whatever is owed. It feeds the KB §E6 prompts, the risk reasons and the *payment outstanding* badge. |
| Grain | One row per liability HMRC returned for a client, in one environment. |
| Created by | `1215_vat_liabilities` (`src/main/db/migrations/1200_integrations/1215_vat_liabilities.ts`, P8.32); triggers `vat_liabilities_instant_insert` and `vat_liabilities_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `period_start` | TEXT |  |  | real calendar date `YYYY-MM-DD` (`dateCheck`); null exactly when `period_end` is | HMRC's `taxPeriod.from`, stored as given, never through `Date`. HMRC omits the period for some charges. |
| `period_end` | TEXT |  |  | real calendar date (`dateCheck`); not before `period_start` | HMRC's `taxPeriod.to`. |
| `charge_type` | TEXT | yes |  | not blank | HMRC's `type`, as HMRC words it (for example *VAT Return Debit Charge*). |
| `original_pence` | INTEGER | yes |  | `>= 0` | HMRC's `originalAmount`, in whole pence. |
| `outstanding_pence` | INTEGER |  |  | null or `>= 0` | HMRC's `outstandingAmount`, in whole pence; null when HMRC omits it. Above 0: the *payment outstanding* badge. |
| `due_date` | TEXT |  |  | real calendar date (`dateCheck`) | HMRC's `due`, when it gives one. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return it. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw HMRC return it. |

Table constraints:

- `CHECK ((period_start IS NULL) = (period_end IS NULL))`, `CHECK (period_end IS NULL OR period_end >= period_start)` and `CHECK (last_seen_at >= first_seen_at)`.
- **No unique key.** HMRC gives a liability no id, and two charges of one type for one period can both be real, so the VAT sync's store matches rows itself (`sync/store.ts`, P8.57: period, charge type and due date); a unique key would refuse the second.
- **It never changes a deadline.** The table never references `deadlines`, and nothing reads it to set a deadline's status (07 §27.3).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `vat_liabilities_client` | client_id, environment, period_end |  |  | A client's liabilities in period order, for the HMRC tab and the sync's matching; also serves the CASCADE on client delete. |
| `vat_liabilities_outstanding` | environment, due_date |  | `outstanding_pence > 0` | What is still owed across clients, by due date: the *payment outstanding* badge and the risk reasons. |

#### 6.3.7 `vat_payments` — VAT payments from HMRC

| | |
|---|---|
| Purpose | Every VAT payment HMRC's VAT (MTD) API has returned for a client (07 §27.2 row 1216, §25.1): the amount, the date HMRC received it, and when the CRM first and last saw it. **HMRC does not link payments to liabilities**, so the table has no link to `vat_liabilities`, and the CRM never guesses which charge a payment paid. Like a liability, a payment **never changes a deadline's status** (07 §27.3). |
| Grain | One row per payment HMRC returned for a client, in one environment. |
| Created by | `1216_vat_payments` (`src/main/db/migrations/1200_integrations/1216_vat_payments.ts`, P8.33); triggers `vat_payments_instant_insert` and `vat_payments_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `amount_pence` | INTEGER | yes |  | none on the sign | HMRC's `amount`, in whole pence; kept as HMRC reports it. |
| `received_on` | TEXT |  |  | real calendar date `YYYY-MM-DD` (`dateCheck`) | HMRC's `received`, stored as given, never through `Date`; null when HMRC omits it. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return it. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw HMRC return it. |

Table constraints:

- `CHECK (last_seen_at >= first_seen_at)`.
- **No unique key.** HMRC gives a payment no id, and two payments of the same amount on the same day can both be real, so the VAT sync matches rows itself; a unique key would refuse the second.
- **No link to liabilities, and none to deadlines.** HMRC does not say which liability a payment paid, so there is no `vat_liabilities` column; the table never references `deadlines`, and nothing reads it to set a deadline's status (07 §27.3).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `vat_payments_client` | client_id, environment, received_on |  |  | A client's payments by date received, for the HMRC tab and the sync's matching; also serves the CASCADE on client delete. |

#### 6.3.8 `vat_penalties` — VAT penalties from HMRC

| | |
|---|---|
| Purpose | What HMRC's VAT (MTD) penalties endpoint last returned for a client (07 §27.2 row 1217, §25.1, §30.2): the late-submission penalty points, active and inactive, HMRC's threshold, the late-submission penalty charges, the late-payment penalties posted and estimated, and HMRC's details. It **feeds the points at stake on open VAT rows** ("2 of 4 points; a £200 penalty at 4"), HMRC's prompts (KB §E6) **and the risk reasons** (points at or near the threshold, late-payment penalties accruing). Like a liability, a penalty **never changes a deadline's status** (07 §27.3). |
| Grain | One row per client and environment: HMRC answers with one document per VAT number, and the VAT sync replaces the row with each answer. |
| Created by | `1217_vat_penalties` (`src/main/db/migrations/1200_integrations/1217_vat_penalties.ts`, P8.34); triggers `vat_penalties_instant_insert` and `vat_penalties_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE; UNIQUE with `environment` | HMRC data is deleted with the client (07 §26.6). |
| `active_points` | INTEGER | yes | 0 | `>= 0` | HMRC's `activePenaltyPoints` (late submission); 0 when HMRC returns none. |
| `inactive_points` | INTEGER | yes | 0 | `>= 0` | HMRC's `inactivePenaltyPoints`. |
| `threshold` | INTEGER |  |  | `> 0` when set | HMRC's `regimeThreshold`: the points at which a penalty is charged (4 for quarterly returns); null when HMRC returns no late-submission summary. |
| `charges_pence` | INTEGER | yes | 0 | `>= 0` | HMRC's late-submission `penaltyChargeAmount`, in whole pence. |
| `lpp_posted_pence` | INTEGER | yes | 0 | `>= 0` | HMRC's `LPPPostedTotal`: late-payment penalties charged, in whole pence. |
| `lpp_estimated_pence` | INTEGER | yes | 0 | `>= 0` | HMRC's `LPPEstimatedTotal`: late-payment penalties still accruing, in whole pence. |
| `details` | TEXT | yes | `'{}'` | `json_valid` | HMRC's late-submission and late-payment penalty details, as the sync parsed them. HMRC's details carry no period key, and the sync never adds one. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return it. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw HMRC return it. |

Table constraints:

- `CHECK (last_seen_at >= first_seen_at)`.
- `UNIQUE (client_id, environment)`: one document per client and environment, which the sync replaces.
- **No link to deadlines.** The table never references `deadlines`, and nothing reads it to set a deadline's status (07 §27.3); it is read for the points at stake, the prompts and the risk reasons only.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_vat_penalties_1` | client_id, environment | yes (from UNIQUE) |  | The unique key: a client's penalties in one environment, for the HMRC tab and the sync; also serves the CASCADE on client delete. |
| `vat_penalties_at_stake` | environment, client_id |  | `active_points > 0 OR lpp_estimated_pence > 0` | The clients with points or late-payment penalties accruing, across clients: the points at stake and the risk reasons. |

#### 6.3.9 `vat_customer_info` — VAT customer information from HMRC

| | |
|---|---|
| Purpose | What HMRC's VAT customer information endpoint (`/information`) last returned for a client (07 §27.2 row 1218, §27.3): the effective registration date and the Flat Rate Scheme category and start date; and, beside them, the name HMRC's Check a UK VAT number returned when a person last ran it for the client (`/information` has no name, OD-78). **Its values reach the client record only as previewed suggestions applied by a person**: the effective registration date as a suggested `clients.vat_registered_on` (if 0414, OD-35) and the VAT service's start, where a mismatch with a stored date is a warning; the Flat Rate Scheme as a suggested `vat_scheme = 'flat_rate'`, only when the scheme is blank or standard (otherwise flagged), with the first-year 1% discount reminder. **The business name is used only for the identity confirmation** (07 §27.1): it is shown, and **never written to the record**. It is written by a person's check (`checkClientVatNumber`, `vat-check-run.ts`, P8.62j), never by the sync, whose upsert leaves it as it is; a check that finds no registration clears it, and a name kept for a VAT number the client no longer holds is cleared at the next look (`forgetVatNameOfAnotherNumber`) and is not given before then (`checkedVatName` gives the name, with the time of the check, only while the check's audit entry carries the keyed fingerprint of the number the client holds). No migration or sync writes a column of `clients` from this table. |
| Grain | One row per client and environment: HMRC answers with one document per VAT number, and the VAT sync replaces the row's customer information with each answer, and a person's check its business name. |
| Created by | `1218_vat_customer_info` (`src/main/db/migrations/1200_integrations/1218_vat_customer_info.ts`, P8.35); triggers `vat_customer_info_instant_insert` and `vat_customer_info_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE; UNIQUE with `environment` | HMRC data is deleted with the client (07 §26.6). |
| `effective_registration_date` | TEXT |  |  | a real calendar date when set | HMRC's effective registration date, as given (never through `Date`). A suggestion for `clients.vat_registered_on`, never written to it. |
| `frs_category` | TEXT |  |  | not blank when set | HMRC's Flat Rate Scheme category, as given; null when the client is not on the scheme. |
| `frs_start_date` | TEXT |  |  | a real calendar date when set; needs `frs_category` | HMRC's Flat Rate Scheme start date. |
| `business_name` | TEXT |  |  | not blank when set | The name HMRC's Check a UK VAT number returned when a person last checked the client's VAT number (OD-78 (c), P8.62j); null until a check, after one that finds no registration, and once the number changes. Shown for the identity confirmation only, never written to the record. The sync never writes it. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return it. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw HMRC return it. |

Table constraints:

- `CHECK (frs_start_date IS NULL OR frs_category IS NOT NULL)`: a scheme start needs a category.
- `CHECK (last_seen_at >= first_seen_at)`.
- `UNIQUE (client_id, environment)`: one document per client and environment, which the sync replaces.
- **No link to deadlines.** The table never references `deadlines`.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_vat_customer_info_1` | client_id, environment | yes (from UNIQUE) |  | The unique key: a client's customer information in one environment, for the HMRC tab, the suggestions and the identity confirmation; also serves the CASCADE on client delete. |

#### 6.3.10 `vat_returns` — VAT returns filed through the CRM

| | |
|---|---|
| Purpose | Each VAT return a person files for a client through HMRC's VAT (MTD) API from the CRM (07 §27.2 row 1219, §28, §30.3): the `vat_obligations` row it is for, the nine boxes in whole pence, the SHA-256 of the payload sent, the version of the agent declaration text ticked, who confirmed it (password re-entry) and when, **the client's approval** of the figures (date, method and an optional document; OD-51, required before the declaration because the declaration says the client approved the information), the **state**, and HMRC's receipt (processing date, form bundle number, payment indicator, charge reference). **The row is written with `state = 'sending'` before the POST** (07 §28): a 201 sets `accepted` and the receipt; HMRC's refusal sets `refused` with its code; a timeout, a 5xx or a crash leaves `unknown`, and a `sending` row found at start-up becomes `unknown`. Nothing is re-posted automatically, and while a row for the obligation is `sending` or `unknown` the dialog refuses a new submission until the check settles or a partner overrides. **A client with a receipt cannot be deleted**, as with `hmrc_submission_log`, and **the receipt is also saved as a document on the client file** (C9.11), so a restored backup that lacks the row still has it on file (`hmrc_receipt_missing`, 07 §28). The period key is never copied here; it stays on `vat_obligations`. |
| Grain | One row per attempt to file a return for an obligation, in one environment; at most one accepted row per obligation. |
| Created by | `1219_vat_returns` (`src/main/db/migrations/1200_integrations/1219_vat_returns.ts`, P8.36); triggers `vat_returns_instant_insert` and `vat_returns_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `confirmed_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06). `processed_at` is HMRC's instant as given and is not checked |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers (the payload hash hidden) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` (NO ACTION) | A client with a return can't be deleted. |
| `obligation_id` | INTEGER | yes |  | → `vat_obligations.id` (NO ACTION) | The obligation the return is for; its period key is never copied here. |
| `deadline_id` | INTEGER |  |  | → `deadlines.id` ON DELETE SET NULL | The deadline the return files, when matched. |
| `box1_pence` … `box5_pence` | INTEGER | yes |  | box 3 = box 1 + box 2; box 5 = \|box 3 − box 4\| | Boxes 1 to 5 as sent, in pence. |
| `box6_pence` … `box9_pence` | INTEGER | yes |  | whole pounds (`% 100 = 0`) | Boxes 6 to 9 as sent, in pence. HMRC's ranges are the pure rules' (P8.37). |
| `payload_sha256` | TEXT | yes |  | 64 lower-case hex characters | The SHA-256 of the payload sent. Hidden in the data explorer. |
| `declaration_version` | TEXT | yes |  | not blank | The version of the agent declaration text (07 §25.4) the person ticked. |
| `confirmed_by` | INTEGER | yes |  | → `users.id` (NO ACTION) | Who confirmed it, with password re-entry. |
| `confirmed_at` | TEXT | yes |  |  | When (ISO 8601 UTC). |
| `client_approved_on` | TEXT | yes |  | a real calendar date | When the client approved the figures (OD-51). |
| `client_approval_method` | TEXT | yes |  | not blank | How the client approved them. |
| `client_approval_document_id` | INTEGER |  |  | → `documents.id` ON DELETE SET NULL | The optional document showing the approval; the date and method stay if it is deleted. |
| `state` | TEXT | yes | `'sending'` | one of `sending`, `accepted`, `refused`, `unknown` | Written `sending` before the POST (07 §28). |
| `processed_at` | TEXT |  |  | not blank when set; only when `accepted` | HMRC's processing date, an instant as given. |
| `form_bundle_number` | TEXT |  |  | not blank when set; only when `accepted` | HMRC's form bundle number, the submission log's reference. Empty on a return read as already filed after `DUPLICATE_SUBMISSION` ("not returned by HMRC"). |
| `payment_indicator` | TEXT |  |  | not blank when set; only when `accepted` | How to pay, as HMRC gives it (Direct Debit or bank). |
| `charge_ref_number` | TEXT |  |  | not blank when set; only when `accepted` | HMRC's charge reference. |
| `refusal_code` | TEXT |  |  | not blank when set; only when `refused` | HMRC's error code, which the dialog shows as a sentence. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the row was saved, before the POST. |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `created_at` | When the state last changed. |

Table constraints:

- `CHECK (box3_pence = box1_pence + box2_pence)` and `CHECK (box5_pence = abs(box3_pence - box4_pence))`.
- `CHECK (box6_pence % 100 = 0 AND … box9_pence % 100 = 0)`: whole pounds.
- `CHECK (state = 'accepted' OR (processed_at, form_bundle_number, payment_indicator and charge_ref_number all null))`: only an accepted row has a receipt.
- `CHECK (state = 'refused' OR refusal_code IS NULL)`.
- `CHECK (updated_at >= created_at)`.
- **Deadlines only by SET NULL** (07 §27.2): `applyFacts` hard-deletes deadlines, so the link is cleared, never refused or cascaded.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | NO ACTION | NO ACTION | A kept record: a client with a return can't be deleted (as `hmrc_submission_log`). |
| `obligation_id` | `vat_obligations.id` | NO ACTION | NO ACTION | The obligation stays while a return names it. |
| `deadline_id` | `deadlines.id` | SET NULL | NO ACTION | A deadline deleted by the rules clears the link. |
| `confirmed_by` | `users.id` | NO ACTION | NO ACTION | Attribution: who confirmed the filing. |
| `client_approval_document_id` | `documents.id` | SET NULL | NO ACTION | The approval's date and method stay without the document. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `vat_returns_client` | client_id, environment, confirmed_at |  |  | A client's returns, for the HMRC tab; also the look-up a client delete makes (to refuse it). |
| `vat_returns_obligation` | obligation_id, state |  |  | An obligation's returns, for the dialog's check for one `sending` or `unknown`. |
| `vat_returns_one_accepted` | obligation_id | yes | `state = 'accepted'` | At most one accepted return per obligation. |
| `vat_returns_unsettled` | environment, state |  | `state IN ('sending', 'unknown')` | The start-up sweep (`sending` to `unknown`) and the checks that settle an unknown outcome. |
| `vat_returns_deadline` | deadline_id |  | `deadline_id IS NOT NULL` | A deadline delete clears the link without scanning. |
| `vat_returns_confirmed_by` | confirmed_by |  |  | A person removal finds their returns without scanning. |
| `vat_returns_approval_document` | client_approval_document_id |  | `client_approval_document_id IS NOT NULL` | A document delete clears the link without scanning. |

#### 6.3.11 `hmrc_payment_journeys` — HMRC payment journeys

| | |
|---|---|
| Purpose | Each time a person presses **Pay now** ("Open HMRC's payment page (you will be paying)") on a client's VAT liability or Self Assessment balance (07 §27.2 row 1220, §25.1 Initiate payment, OD-38): HMRC's tax regime, the kind of reference the payment is placed against, the amount asked for in whole pence, HMRC's journey id, HMRC's status, who started it and when, and when the status was last read. **No card or bank data is ever held, and no money is handled**: the payer enters their details on HMRC's own page, in their browser. The table has no column for a card, a bank account, a sort code or the page's address, and the reference itself (the VRN or UTR) is not copied here; it stays on the client record. The row is written once HMRC answers the start with a journey id (a start with no readable answer is *outcome unknown*, nothing has been paid, and nothing is recorded); the Pay now flow (P8.47) polls HMRC's status until HMRC's ledger catches up and records each change. |
| Grain | One row per payment journey started from the CRM, in one environment; a journey id is unique in its environment. |
| Created by | `1220_hmrc_payment_journeys` (`src/main/db/migrations/1200_integrations/1220_hmrc_payment_journeys.ts`, P8.46); triggers `hmrc_payment_journeys_instant_insert` and `hmrc_payment_journeys_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `started_at`, `status_checked_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `regime` | TEXT | yes |  | one of `Vat`, `SelfAssessment` | HMRC's tax regime, as HMRC spells it. |
| `reference_kind` | TEXT | yes |  | one of `vrn`, `utr`; `vrn` with `Vat`, `utr` with `SelfAssessment` | The 9-digit VRN for VAT, the 10-digit UTR for Self Assessment. The reference itself is not stored. |
| `amount_pence` | INTEGER | yes |  | 0 or more | The amount asked for; 0 lets the payer enter it on HMRC's page. |
| `journey_id` | TEXT | yes |  | a lower-case UUID (36 characters); unique with `environment` | HMRC's `clientJourneyId`, for the status. |
| `status` | TEXT | yes | `'InProgress'` | one of `InProgress`, `Completed`, `Failed` | HMRC's status, as HMRC spells it. |
| `started_by` | INTEGER | yes |  | → `users.id` (NO ACTION) | Who pressed Pay now. |
| `started_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When; stands in for `created_at`. |
| `status_checked_at` | TEXT |  |  | not before `started_at` | When the status was last read from HMRC; null until the first poll. |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `started_at` | When a status was last recorded. |

Table constraints:

- `CHECK ((regime = 'Vat' AND reference_kind = 'vrn') OR (regime = 'SelfAssessment' AND reference_kind = 'utr'))`.
- `CHECK (status_checked_at IS NULL OR status_checked_at >= started_at)` and `CHECK (updated_at >= started_at)`.
- No reference to `deadlines`.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | HMRC data belongs to the client and goes with it (07 §26.6). |
| `started_by` | `users.id` | NO ACTION | NO ACTION | Attribution: who started the payment (as `vat_returns.confirmed_by`). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `hmrc_payment_journeys_client` | client_id, environment, started_at |  |  | A client's journeys, for the HMRC tab; also serves the CASCADE on client delete. |
| `hmrc_payment_journeys_journey` | environment, journey_id | yes |  | A journey id is HMRC's and unique in its environment; the status poll finds the row by it. |
| `hmrc_payment_journeys_in_progress` | environment, status_checked_at |  | `status = 'InProgress'` | The journeys still in progress, oldest check first, for the status poll. |
| `hmrc_payment_journeys_started_by` | started_by |  |  | A person removal finds their journeys without scanning. |

#### 6.3.12 `itsa_status` — Income Tax status from HMRC

| | |
|---|---|
| Purpose | The Making Tax Digital for Income Tax status HMRC's Self Assessment Individual Details API (2.0, R2) last returned for a client and tax year (07 §27.2 row 1224, §25.1, §27.3 "Income Tax status per year"): the status (MTD Mandated, MTD Voluntary, Annual, MTD Exempt, Digitally Exempt, Dormant or No Status), HMRC's reason, when HMRC says the status was set, and the qualifying income (HMRC's business income two years prior). **MTD Mandated or MTD Voluntary** means HMRC's quarterly obligations are expected that year and the `mtd_income_tax` service is suggested on from 6 April; **any other status** means no quarterly updates that year and a suggestion to switch the service off. The status reaches the client record **only as a previewed suggestion applied by a person** (OD-40; `src/main/integrations/hmrc/preview.ts`); it also decides which years' tax return obligations become `self_assessment` rows under rule `sa.hmrc` (§27.3). `CLIENT_NOT_MTD_ENROLLED` is not a status: it is `hmrc_relationships.state = 'not_enrolled'`. |
| Grain | One row per client, tax year and environment: the sync replaces a year's row with each answer. The current year is always asked for; **next year's row exists only once HMRC has set it** (`futureYears=true`; HMRC says availability after the current year varies), so a missing year means HMRC has said nothing, never *No Status*. |
| Created by | `1224_itsa_status` (`src/main/db/migrations/1200_integrations/1224_itsa_status.ts`, P8.71); triggers `itsa_status_instant_insert` and `itsa_status_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers, as the other tables HMRC's sync fills under Tax and compliance (P8.71a). |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE; UNIQUE with `environment` and `tax_year` | HMRC data is deleted with the client (07 §26.6). |
| `tax_year` | TEXT | yes |  | `YYYY-YY`, the second year the first plus one (`2026-27`, `2099-00`) | HMRC's tax year, as HMRC writes it. |
| `status` | TEXT | yes |  | one of `mtd_mandated`, `mtd_voluntary`, `annual`, `mtd_exempt`, `digitally_exempt`, `dormant`, `no_status` | HMRC's status (`MTD Mandated` … `No Status`), stored as the keys of `ITSA_STATUSES` in `preview.ts`. |
| `status_reason` | TEXT |  |  | 1 to 200 characters, not blank, when set | HMRC's `statusReason`, as HMRC words it (`Sign up - return available`); not a closed list, because HMRC adds reasons. |
| `submitted_on` | TEXT |  |  | starts `YYYY-MM-DDT` when set | HMRC's `submittedOn`: when the status was set, an instant as given. |
| `qualifying_income_pence` | INTEGER |  |  | 0 or more when set | HMRC's `businessIncome2YearsPrior`, in whole pence; null when HMRC gives none. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return this year's status. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw it. |

Table constraints:

- `CHECK (last_seen_at >= first_seen_at)`.
- `UNIQUE (client_id, environment, tax_year)`: one status per client, year and environment, which the sync replaces.
- **No link to deadlines.** The table never references `deadlines` (07 §27.2: integrations reference deadlines only `ON DELETE SET NULL`).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_itsa_status_1` | client_id, environment, tax_year | yes (from UNIQUE) |  | The unique key: a client's statuses by year in one environment, for the suggestions, the HMRC tab and the tax return obligations; also serves the CASCADE on client delete. |

#### 6.3.13 `itsa_businesses` — Income Tax businesses from HMRC

| | |
|---|---|
| Purpose | The self-employment and property businesses HMRC's Business Details API (2.0 reads, R2) last returned for a client under Making Tax Digital for Income Tax (07 §27.2 row 1225, §25.1): HMRC's `businessId`, the type of business, the trading name, the start and end dates, cash or accruals, the quarterly period type (standard quarters ending on the 5th, or calendar quarters ending on the month end) and the tax year it was chosen for, and the **latency** HMRC gives a new business: until when it may report annually, and annual or quarterly for each of the two tax years it covers. The screen says "reporting annually until …", never the word *latent*. HMRC's quarterly obligations are to be kept per business in `itsa_obligations` (1226, P8.73), naming the business by HMRC's id. |
| Grain | One row per client, HMRC business and environment: the sync replaces a business's row with each answer it accepts. |
| Created by | `1225_itsa_businesses` (`src/main/db/migrations/1200_integrations/1225_itsa_businesses.ts`, P8.72); triggers `itsa_businesses_instant_insert` and `itsa_businesses_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers, as the other tables HMRC's sync fills under Tax and compliance (P8.72a). |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE; UNIQUE with `environment` and `business_id` | HMRC data is deleted with the client (07 §26.6). |
| `business_id` | TEXT | yes |  | `X`, a capital letter or digit, `IS`, then 11 digits (`XAIS12345678901`) | HMRC's `businessId`, as HMRC gives it. |
| `type_of_business` | TEXT | yes |  | one of `self_employment`, `uk_property`, `foreign_property`, `property_unspecified` | HMRC's `typeOfBusiness` (`self-employment` …), stored as a key. |
| `trading_name` | TEXT |  |  | 1 to 105 characters, not blank, when set | HMRC's `tradingName`; HMRC gives none for a property business. |
| `commencement_date` | TEXT |  |  | civil date (`dateCheck`) | HMRC's `commencementDate`: when the business started. |
| `cessation_date` | TEXT |  |  | civil date (`dateCheck`); not before `commencement_date` | HMRC's `cessationDate`: when it ceased; null while it trades. |
| `accounting_type` | TEXT |  |  | one of `cash`, `accruals` when set | Cash basis or accruals, when HMRC gives it. |
| `quarterly_period_type` | TEXT |  |  | one of `standard`, `calendar` when set | HMRC's `quarterlyTypeChoice.quarterlyPeriodType`: standard quarters end on the 5th (5 Jul, 5 Oct, 5 Jan, 5 Apr), calendar quarters on the month end. Null when HMRC gives no choice. |
| `quarterly_type_tax_year` | TEXT |  |  | `YYYY-YY`, the second year the first plus one; set only with `quarterly_period_type` | HMRC's `taxYearOfChoice`: the year the choice was made for. |
| `latency_end_date` | TEXT |  |  | civil date (`dateCheck`) | HMRC's `latencyEndDate`: shown as "reporting annually until …". |
| `latency_tax_year_1` | TEXT |  |  | `YYYY-YY`, follow-on checked | HMRC's `taxYear1`. |
| `latency_indicator_1` | TEXT |  |  | one of `annual`, `quarterly` | HMRC's `latencyIndicator1` (`A` or `Q`). |
| `latency_tax_year_2` | TEXT |  |  | `YYYY-YY`, follow-on checked; the year after `latency_tax_year_1` | HMRC's `taxYear2`. |
| `latency_indicator_2` | TEXT |  |  | one of `annual`, `quarterly` | HMRC's `latencyIndicator2` (`A` or `Q`). |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return the business. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw it. |

Table constraints:

- `CHECK (cessation_date IS NULL OR commencement_date IS NULL OR cessation_date >= commencement_date)`.
- `CHECK (quarterly_type_tax_year IS NULL OR quarterly_period_type IS NOT NULL)`.
- The five latency columns are all null or all set, and `latency_tax_year_2` is the year after `latency_tax_year_1` (HMRC's `latencyDetails` comes whole or not at all).
- `CHECK (last_seen_at >= first_seen_at)`.
- `UNIQUE (client_id, environment, business_id)`: one row per client, business and environment, which the sync replaces.
- **No link to deadlines.** The table never references `deadlines` (07 §27.2: integrations reference deadlines only `ON DELETE SET NULL`).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_itsa_businesses_1` | client_id, environment, business_id | yes (from UNIQUE) |  | The unique key: a client's businesses in one environment, for the HMRC tab and matching obligations to their business; also serves the CASCADE on client delete. |

#### 6.3.14 `itsa_obligations` — Income Tax obligations from HMRC

| | |
|---|---|
| Purpose | The Making Tax Digital for Income Tax obligations HMRC's Obligations API (3.0, R2) returns for a client (07 §27.2 row 1226, §25.1, §25.2): each business's quarterly updates for the year and the year's tax return (HMRC's final declaration), with the tax year, HMRC's start, end and due dates, open or fulfilled, and the date HMRC received it. HMRC's `dueDate` is the authority (the 7th from 2026-27) and is stored as given, never derived from the period end: a calendar quarter ending 30 June is due 7 August (07 §27.3). The deadline engine reads it through `DeadlineFacts.hmrc` (one `mtd_update` row per quarter slot across the client's businesses, and the `self_assessment` row for years HMRC has as MTD Mandated or MTD Voluntary); the table never references `deadlines`. |
| Grain | One row per obligation HMRC has returned for a client in one environment: a quarter per business and period end, or the tax return per tax year. Never deleted except with the client; an obligation HMRC stops returning inside a window fetched in full gets `gone_since`. |
| Created by | `1226_itsa_obligations` (`src/main/db/migrations/1200_integrations/1226_itsa_obligations.ts`, P8.73); triggers `itsa_obligations_instant_insert` and `itsa_obligations_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers, as the other tables HMRC's sync fills under Tax and compliance (P8.73a). |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `kind` | TEXT | yes |  | one of `quarterly`, `tax_return` | A quarterly update for one business, or the year's tax return (HMRC's final declaration obligation). |
| `tax_year` | TEXT | yes |  | `YYYY-YY`, the second year the first plus one | The tax year the obligation belongs to. |
| `business_id` | TEXT |  |  | `X`, a capital letter or digit, `IS`, then 11 digits; set exactly when `kind = 'quarterly'` | HMRC's `businessId`. Held as HMRC's id, not a key to `itsa_businesses`, whose rows the sync replaces. |
| `type_of_business` | TEXT |  |  | one of `self_employment`, `uk_property`, `foreign_property`, `property_unspecified`; set exactly when `kind = 'quarterly'` | HMRC's `typeOfBusiness`, stored as a key as in `itsa_businesses`. |
| `period_start` | TEXT | yes |  | civil date (`dateCheck`) | HMRC's start, as given: 6 April, or 1 April for calendar quarters, so not checked against the tax year's bounds. |
| `period_end` | TEXT | yes |  | civil date (`dateCheck`); not before `period_start` | HMRC's end; a quarter's key with its business. |
| `due_date` | TEXT | yes |  | civil date (`dateCheck`) | HMRC's `dueDate`, the authority; never derived. |
| `status` | TEXT | yes |  | one of `open`, `fulfilled` | HMRC's status. Fulfilment can show up to an hour after filing (07 §25.1). |
| `received_on` | TEXT |  |  | civil date (`dateCheck`); only when `status = 'fulfilled'` | The date HMRC received the update or return. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return the obligation. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw it. |
| `gone_since` | TEXT |  |  | not before `last_seen_at` | Since when HMRC has stopped returning it inside a window fetched in full (07 §27.1); null while HMRC returns it, cleared if it comes back. |

Table constraints:

- `CHECK (period_end >= period_start)`.
- A quarterly update names its business (`business_id` and `type_of_business` both set); the tax return names none (both null).
- `CHECK (status = 'fulfilled' OR received_on IS NULL)`.
- `CHECK (last_seen_at >= first_seen_at)` and `CHECK (gone_since IS NULL OR gone_since >= last_seen_at)`.
- One quarterly update per client, environment, business and period end, and one tax return per client, environment and tax year (the two partial unique indexes below).
- **No link to deadlines.** The table never references `deadlines` (07 §27.2: integrations reference deadlines only `ON DELETE SET NULL`); quarters are matched to `mtd_update` rows by slot (07 §27.1).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `itsa_obligations_client` | client_id, environment, period_end | no |  | A client's obligations by period end, for the HMRC tab, the timeline and the reconciliation; also serves the CASCADE on client delete. |
| `itsa_obligations_quarter` | client_id, environment, business_id, period_end | yes | `kind = 'quarterly'` | One quarterly update per business and period end. |
| `itsa_obligations_tax_return` | client_id, environment, tax_year | yes | `kind = 'tax_return'` | One tax return per tax year. |
| `itsa_obligations_open` | environment, due_date | no | `status = 'open'` | The open obligations, by due date, across clients. |

#### 6.3.15 `itsa_calculations` — Income Tax calculations from HMRC

| | |
|---|---|
| Purpose | The Making Tax Digital for Income Tax calculations HMRC's Individual Calculations API (8.0, read and in-year, R2) lists for a client (07 §27.2 row 1227, §25.1): HMRC's calculation id, its type, the tax year, who HMRC says asked for it and, when it was triggered from the CRM, the person who did, when HMRC calculated it, its outcome, and the summary last retrieved for the calculation viewer, which shows an in-year estimate only with HMRC's disclaimer (07 §25.4). **Main agent only**: Individual Calculations is never called for a supporting agent (07 §27.3, `hmrc_relationships.agent_type`), and the gate is in the Income Tax sync (P8.81), not the schema. 9.0 (the tax return, amendments and HMRC's corrections) is not used, so nothing here files anything. |
| Grain | One row per calculation HMRC has listed for a client in one environment; HMRC's calculation id is unique, so the sync refreshes the row when the calculation is listed again. Deleted only with the client. |
| Created by | `1227_itsa_calculations` (`src/main/db/migrations/1200_integrations/1227_itsa_calculations.ts`, P8.74); triggers `itsa_calculations_instant_insert` and `itsa_calculations_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `retrieved_at`, `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06). `calculated_at` is HMRC's instant as given and is not checked |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers, as the other tables HMRC's sync fills under Tax and compliance (P8.74a). |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `calculation_id` | TEXT | yes |  | a UUID (hex digits, either case) or 8 digits; unique per environment | HMRC's `calculationId`. |
| `calculation_type` | TEXT | yes |  | one of `in_year`, `intent_to_finalise`, `intent_to_amend`, `final_declaration`, `confirm_amendment` | HMRC's `calculationType`, stored as a snake_case key of HMRC's name. |
| `tax_year` | TEXT | yes |  | `YYYY-YY`, the second year the first plus one | The tax year calculated. |
| `requested_by` | TEXT | yes |  | one of `customer`, `hmrc`, `agent` | HMRC's `requestedBy`. |
| `triggered_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL; set only when `requested_by = 'agent'` | The person who triggered the calculation from the CRM; null when it was not triggered here, or that person was removed. |
| `calculated_at` | TEXT | yes |  | an instant (`YYYY-MM-DDT…`) | HMRC's `calculationTimestamp`, as given; the in-year disclaimer's date. |
| `outcome` | TEXT |  |  | one of `processed`, `error` | HMRC's `calculationOutcome`; null until HMRC gives one. |
| `summary` | TEXT |  |  | a JSON object (`json_valid`, `json_type = 'object'`); set exactly when `retrieved_at` is | The figures the calculation viewer shows, amounts in whole pence. Never a NINO, a token or HMRC's whole response. Null until retrieved. |
| `retrieved_at` | TEXT |  |  | an instant (`YYYY-MM-DDT…`); set exactly when `summary` is | When the summary was retrieved. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC list the calculation. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw it. |

Table constraints:

- `CHECK ((summary IS NULL) = (retrieved_at IS NULL))`.
- `CHECK (triggered_by IS NULL OR requested_by = 'agent')`: a calculation triggered from the CRM is an agent's request.
- `CHECK (last_seen_at >= first_seen_at)`.
- One row per environment and calculation id (the unique index below).
- **No link to deadlines.** The table never references `deadlines` or `hmrc_relationships`: the main-agent gate is the sync's, read from the relationship at the time of the call.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |
| `triggered_by` | `users.id` | SET NULL | NO ACTION | A who-did-it stamp: the calculation stays when the person is removed. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `itsa_calculations_calculation` | environment, calculation_id | yes |  | One row per HMRC calculation; the sync's upsert. |
| `itsa_calculations_client` | client_id, environment, tax_year, calculated_at | no |  | A client's calculations by year, latest first, for the calculation viewer; also serves the CASCADE on client delete. |
| `itsa_calculations_triggered_by` | triggered_by | no | `triggered_by IS NOT NULL` | The SET NULL when a person is removed. |

#### 6.3.16 `sa_account_snapshots` — Self Assessment account from HMRC

| | |
|---|---|
| Purpose | The client's Self Assessment account as HMRC's Self Assessment Accounts API (4.0, reads, R2) last returned it (07 §27.2 row 1228, §25.1): the balance and transactions (overdue, payable now and pending, the next payments on account, each with its due date; the total; the coding-out amounts; and the charges and credits behind them), and the payments and allocations (each payment and how HMRC used it). HMRC holds data only since the client's MTD sign-up. **Main agent only**: Self Assessment Accounts is never called for a supporting agent (07 §27.3, `hmrc_relationships.agent_type`), and the gate is in the Income Tax sync (P8.81), not the schema. Income Tax penalties are `sa_penalties` (1229); the raw response, with its content hash, is `hmrc_snapshots` (§6.9.11). Never changes a deadline. |
| Grain | One row per client, environment and part (`balance_and_transactions`, `payments_and_allocations`), replaced by each read. Deleted only with the client. |
| Created by | `1228_sa_account_snapshots` (`src/main/db/migrations/1200_integrations/1228_sa_account_snapshots.ts`, P8.75); triggers `sa_account_snapshots_instant_insert` and `sa_account_snapshots_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `retrieved_at`, `changed_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers, as the other tables HMRC's sync fills under Tax and compliance (P8.75a). |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `part` | TEXT | yes |  | one of `balance_and_transactions`, `payments_and_allocations`; unique per client and environment | Which of the two reads the row holds. |
| `from_date` | TEXT |  |  | civil date (`dateCheck()`); set exactly when `to_date` is | The start of the window asked for, as sent; null when HMRC's default was used. |
| `to_date` | TEXT |  |  | civil date (`dateCheck()`); not before `from_date` | The end of the window asked for. |
| `summary` | TEXT | yes |  | a JSON object (`json_valid`, `json_type = 'object'`) | The balance, or the payments' totals; amounts in whole pence, due dates as civil dates. Never a NINO, a token or HMRC's whole response. |
| `details` | TEXT | yes |  | a JSON array (`json_valid`, `json_type = 'array'`) | The transactions, or the payments with their allocations; amounts in whole pence. |
| `retrieved_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `changed_at` | When the CRM last read it. |
| `changed_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When its summary or details last changed. |

Table constraints:

- `CHECK ((from_date IS NULL) = (to_date IS NULL))`: a window has both ends or neither.
- `CHECK (to_date IS NULL OR to_date >= from_date)`.
- `CHECK (retrieved_at >= changed_at)`.
- One row per client, environment and part (the unique index below).
- **No link to deadlines.** The table never references `deadlines` or `hmrc_relationships`: the main-agent gate is the sync's, read from the relationship at the time of the call.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sa_account_snapshots_client` | client_id, environment, part | yes |  | One row per part; the sync's upsert and the client file's HMRC tab; also serves the CASCADE on client delete. |

#### 6.3.17 `sa_penalties` — Income Tax penalties from HMRC

| | |
|---|---|
| Purpose | The client's Income Tax penalties under Making Tax Digital as HMRC's Self Assessment Accounts API (R2) last returned them (07 §27.2 row 1229, §25.1): the late-submission penalty points, active and inactive, HMRC's threshold, the late-submission penalty charges, the late-payment penalties charged and still accruing, and HMRC's details. HMRC holds data only since the client's MTD sign-up. **Main agent only**: Self Assessment Accounts is never called for a supporting agent (07 §27.3, `hmrc_relationships.agent_type`), and the gate is in the Income Tax sync (P8.81), not the schema. The balance and payments are `sa_account_snapshots` (§6.3.16); VAT's penalties are `vat_penalties` (§6.3.8); the raw response, with its content hash, is `hmrc_snapshots` (§6.9.11). Feeds the points at stake and the risk reasons; never changes a deadline. |
| Grain | One row per client and environment: HMRC's one penalties document, replaced by each read. Deleted only with the client. |
| Created by | `1229_sa_penalties` (`src/main/db/migrations/1200_integrations/1229_sa_penalties.ts`, P8.76); triggers `sa_penalties_instant_insert` and `sa_penalties_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers, as the other tables HMRC's sync fills under Tax and compliance (P8.76a). |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production`; unique with `client_id` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `active_points` | INTEGER | yes | 0 | `>= 0` | Active late-submission penalty points. |
| `inactive_points` | INTEGER | yes | 0 | `>= 0` | Inactive late-submission penalty points. |
| `threshold` | INTEGER |  |  | null or `> 0` | The points at which a penalty is charged; null when HMRC returns no late-submission summary. |
| `charges_pence` | INTEGER | yes | 0 | `>= 0` | Late-submission penalty charges, in whole pence. |
| `lpp_posted_pence` | INTEGER | yes | 0 | `>= 0` | Late-payment penalties charged, in whole pence. |
| `lpp_estimated_pence` | INTEGER | yes | 0 | `>= 0` | Late-payment penalties still accruing, in whole pence. |
| `details` | TEXT | yes | `'{}'` | a JSON object (`json_valid`, `json_type = 'object'`) | HMRC's late-submission and late-payment penalty details, as parsed. Never a NINO, a token or HMRC's whole response. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return it. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw HMRC return it. |

Table constraints:

- `UNIQUE (client_id, environment)`: one penalties document per client and environment.
- `CHECK (last_seen_at >= first_seen_at)`.
- **No link to deadlines.** The table never references `deadlines` or `hmrc_relationships`: a penalty never changes a deadline's status (07 §27.3), and the main-agent gate is the sync's, read from the relationship at the time of the call.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_sa_penalties_1` | client_id, environment | yes |  | The UNIQUE constraint: the sync's upsert; also serves the CASCADE on client delete. |
| `sa_penalties_at_stake` | environment, client_id | no | `active_points > 0 OR lpp_estimated_pence > 0` | The clients with points or late-payment penalties accruing: the points at stake and the risk reasons. |

#### 6.3.18 `vat_return_drafts` — VAT return drafts

| | |
|---|---|
| Purpose | A VAT return someone has started to prepare and not yet filed (07 §27.2 row 1230, §30.3, §30.7; OD-68 (a)): the `vat_obligations` row it is for, the nine boxes in whole pence as the person left them, the client's approval of the figures as far as it has been recorded (date, method and an optional document, as `vat_returns` holds them; OD-51), who prepared the draft, who last changed it, and when. The draft is kept in the encrypted database so that a restart loses nothing and a manager or partner on another PC opens what a member of staff prepared (staff prepare, managers and partners file; OD-36). **A draft is work in progress**: every box and every part of the approval may be empty, and it may hold figures the dialog's checks still flag; the arithmetic and HMRC's ranges are the pure rules' (P8.37) and are enforced on `vat_returns` (§6.3.10), the row written when the return is filed. **Nothing here is ever sent to HMRC**, and the code removes the draft once HMRC accepts the return (target, P8.45g). The period key is never copied here (it stays on `vat_obligations`), and the table holds no VAT number and no token. **A draft is not a filing attempt**, so, unlike `vat_returns` (OD-69), it is deleted with its client and does not keep it. |
| Grain | At most one row per environment, client and VAT obligation. Deleted with the client or the obligation, and by the code once HMRC accepts the return. |
| Created by | `1230_vat_return_drafts` (`src/main/db/migrations/1200_integrations/1230_vat_return_drafts.ts`, P8.45e); triggers `vat_return_drafts_instant_insert` and `vat_return_drafts_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers: the boxes are the client's figures, as on `vat_returns`. Nothing is hidden, because the table holds no period key and no payload hash. |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production`; unique with `client_id` and `obligation_id` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | A draft goes with its client (07 §26.6). |
| `obligation_id` | INTEGER | yes |  | → `vat_obligations.id` ON DELETE CASCADE | The obligation the draft is for; its period key is never copied here. |
| `box1_pence` … `box9_pence` | INTEGER |  |  |  | The nine boxes as the person left them, in whole pence; null where nothing has been entered yet. No arithmetic, range or whole-pound CHECK: a draft keeps figures the dialog still flags. |
| `client_approved_on` | TEXT |  |  | null or a real calendar date | When the client approved the figures (OD-51), if recorded yet. |
| `client_approval_method` | TEXT |  |  | null or not blank | How the client approved them, if recorded yet. |
| `client_approval_document_id` | INTEGER |  |  | → `documents.id` ON DELETE SET NULL | The optional document showing the approval; the date and method stay if it is deleted. |
| `prepared_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who first saved the draft. |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who saved it last. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the draft was first saved. |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `created_at` | When it was last saved. |

Table constraints:

- One draft per environment, client and obligation (the unique index `vat_return_drafts_one` below).
- `CHECK (updated_at >= created_at)`.
- **No state and no receipt.** A draft is never `sending`, `accepted`, `refused` or `unknown`; those are states of `vat_returns`. Whether a period may take a draft at all (not while a return for it is `sending`, `unknown` or `accepted`) is the code's rule (target, P8.45g), not the schema's.
- **No link to deadlines.** A draft never marks a deadline; only an accepted return does.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). Not a kept record, unlike `vat_returns`. |
| `obligation_id` | `vat_obligations.id` | CASCADE | NO ACTION | A draft means nothing without its obligation. Obligations are never deleted except with their client. |
| `client_approval_document_id` | `documents.id` | SET NULL | NO ACTION | The approval's date and method stay without the document. |
| `prepared_by` | `users.id` | SET NULL | NO ACTION | A person removed leaves the draft, without their name. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | The same. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `vat_return_drafts_one` | client_id, environment, obligation_id | yes |  | At most one draft per environment, client and obligation: the save's upsert; a client's drafts, for the HMRC tab; also serves the CASCADE on client delete. |
| `vat_return_drafts_obligation` | obligation_id |  |  | An obligation delete finds its draft without scanning. |
| `vat_return_drafts_prepared_by` | prepared_by |  | `prepared_by IS NOT NULL` | The SET NULL when a person is removed. |
| `vat_return_drafts_updated_by` | updated_by |  | `updated_by IS NOT NULL` | The same. |
| `vat_return_drafts_approval_document` | client_approval_document_id |  | `client_approval_document_id IS NOT NULL` | A document delete clears the link without scanning. |

#### 6.3.19 `itsa_biss` — Income Tax year-to-date summaries from HMRC

| | |
|---|---|
| Purpose | The year-to-date summary HMRC's Business Income Source Summary API (3.0, reads, R2) returns for each self-employment and property business of a client in a tax year (07 §27.2 row 1232, §25.1; OD-73 (a)): HMRC's business id, the type of business HMRC was asked for, the tax year, and the totals from the quarterly updates HMRC has received so far, in whole pence: income, expenses, additions, deductions, and the net and taxable profit and loss. It is the only in-year profit figure a supporting agent may see, so it is read for **main and supporting agents alike** (07 §25.1, §27.3), unlike `itsa_calculations`, `sa_account_snapshots` and `sa_penalties`. The figures are HMRC's and are shown as HMRC's; nothing here files anything, and no NINO, token or response body is kept. Never changes a deadline or the client record. |
| Grain | One row per client, HMRC business, tax year and environment, which the Income Tax sync replaces (P8.83g: read once a London day while the `MTD-IT` relationship is `ok`, for main and supporting agents, through the snapshot store, `hmrc_snapshots` under `business=<digest>&taxYear=…&type=…`). A business HMRC has nothing for yet has no row, and neither has a property business HMRC has not yet said the kind of, which cannot be asked for. Deleted only with the client. |
| Created by | `1232_itsa_biss` (`src/main/db/migrations/1200_integrations/1232_itsa_biss.ts`, P8.83e); triggers `itsa_biss_instant_insert` and `itsa_biss_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under Tax and compliance in the dictionary) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers, as the other tables HMRC's sync fills under Tax and compliance (P8.83e, P8.83f). Nothing is hidden: the table holds the client's figures and HMRC's business id, never a NINO. |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production`; unique with `client_id`, `business_id` and `tax_year` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `business_id` | TEXT | yes |  | `X`, a capital letter or digit, `IS`, then 11 digits (`XAIS12345678901`) | HMRC's `businessId`, as on `itsa_businesses`; not a foreign key, because the sync replaces those rows. |
| `type_of_business` | TEXT | yes |  | one of `self_employment`, `uk_property`, `foreign_property` | The `typeOfBusiness` HMRC was asked for, stored as a snake_case key of HMRC's name (`self-employment` is `self_employment`). |
| `tax_year` | TEXT | yes |  | `YYYY-YY`, the second year the first plus one | The tax year the summary is for (`2026-27`). |
| `income_pence` | INTEGER |  |  |  | HMRC's total income for the year so far, in whole pence; null when HMRC gives none. |
| `expenses_pence` | INTEGER |  |  |  | HMRC's total expenses so far; null when HMRC gives none. |
| `additions_pence` | INTEGER |  |  |  | HMRC's total additions so far; null when HMRC gives none. |
| `deductions_pence` | INTEGER |  |  |  | HMRC's total deductions so far; null when HMRC gives none. |
| `net_profit_pence` | INTEGER | yes | 0 | not negative | HMRC's net profit so far; 0 when HMRC gives none. |
| `taxable_profit_pence` | INTEGER | yes | 0 | not negative | HMRC's taxable profit so far; 0 when HMRC gives none. |
| `net_loss_pence` | INTEGER | yes | 0 | not negative | HMRC's net loss so far, its own figure, never a negative profit; 0 when HMRC gives none. |
| `taxable_loss_pence` | INTEGER | yes | 0 | not negative | HMRC's taxable loss so far; 0 when HMRC gives none. |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When the CRM first saw HMRC return the summary. |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `first_seen_at` | When the CRM last saw it: the "as at" of the figures. |

Table constraints:

- `UNIQUE (client_id, environment, business_id, tax_year)`: one row per client, HMRC business, tax year and environment.
- `CHECK (last_seen_at >= first_seen_at)`.
- **No CHECK ties the figures together.** They are HMRC's totals as given; the schema does not recompute profit from income and expenses.
- **No link to deadlines or businesses.** The table never references `deadlines`, `itsa_businesses` (whose rows the sync replaces) or `hmrc_relationships`.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_itsa_biss_1` | client_id, environment, business_id, tax_year | yes |  | The UNIQUE constraint: the sync's upsert; a client's summaries, for the Income Tax section; also serves the CASCADE on client delete. |

#### 6.3.20 `accounting_periods` — Accounting periods

| | |
|---|---|
| Purpose | The periods of account (scope `accounts`) and the Corporation Tax periods only (scope `ct`) that a person, Companies House or a stop fixed for a client (OD-46 part 5; C15.25; 07 §36.7, "the model"). The deadline generator keeps a recorded period exactly and works out the others from the client's year end, which stays as the pattern after the last fixed period (P7.46). Each row says how the period came about (`change`), why (`reason`, required), on what evidence, and, where CA 2006 s392 limits a change, the partner's exception and its reason; and, when it is recorded, the day HMRC's notice to file was served (`ct_notice_served_on`, FA 1998 Sch 18 para 14(1)(d)). What needs other rows or the law's judgement (an overlap within a scope, the 18-month limit, the 5-year rule, a notice after the filing deadline, a filed row touched) is checked by `checkAccountingPeriod()` (`src/shared/domain/accounting-periods.ts`, P7.46), used by the dialog and the handler, not by the schema. |
| Grain | One row per recorded period of a client and scope. Deleted with the client. |
| Created by | `0505_accounting_periods` (`src/main/db/migrations/0500_compliance/0505_accounting_periods.ts`, P7.45; 0504 went to `0504_instant_shape`), with its own triggers `accounting_periods_instant_insert` and `accounting_periods_instant_update` (OD-9; it runs after `0504_instant_shape`): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; altered by `0506_ct_notice_served` (`src/main/db/migrations/0500_compliance/0506_ct_notice_served.ts`, P7.46b), which adds `ct_notice_served_on` with the same date CHECK as the table's other dates; every existing row reads NULL, so nothing is rebuilt |
| Owning domain | compliance |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone, as `deadlines` (P7.45a). Nothing is hidden. |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE; unique with `scope` and `starts_on` | The client the period is for. |
| `scope` | TEXT | yes |  | one of `accounts`, `ct` | `accounts`: a period of account, which also gives its Corporation Tax periods (CTA 2009 s10(1)(a)); `ct`: a Corporation Tax period only, replacing the derived ones. |
| `starts_on` | TEXT | yes |  | real date (`YYYY-MM-DD`) | The period's first day. |
| `ends_on` | TEXT | yes |  | real date; after `starts_on` | The period's last day. |
| `change` | TEXT | yes |  | one of `shortened`, `extended`, `one_off`, `first`, `final`, `correction` | How the period came about: a s392 notice shortening or extending it, a one-off period, the first or final period, or a correction of a year end recorded wrongly. |
| `reference_date` | TEXT |  |  | real date; at most 7 days from `ends_on` | The accounting reference date, when the period was made up to a date within 7 days of it (CA 2006 s390(3)); its due dates are worked out from this date. |
| `notice_on` | TEXT |  |  | real date; required for a person's `shortened` or `extended` change | The day the AA01 notice was given to Companies House (s392; s442(4) for a shortened period). |
| `reason` | TEXT | yes |  | not blank | Why the period was recorded. |
| `evidence` | TEXT |  |  |  | What it rests on: the AA01, Companies House's record, the stop. |
| `origin` | TEXT | yes | `'person'` | one of `person`, `companies_house`, `stop` | Who fixed it: a person, Companies House's period recorded as it is, or a stop recording the final period (§36.5). The s392 checks apply only to a person's `shortened` or `extended` change. |
| `limit_exception` | TEXT |  |  | null or one of `over_18_months`, `align_group`, `administration`, `secretary_of_state` | A partner's exception to a limit of s392: more than 18 months, or an extension within 5 years of an earlier one (aligning with a subsidiary or parent undertaking, administration, the Secretary of State's approval). |
| `limit_exception_reason` | TEXT |  |  | required, not blank, with `limit_exception`; null without one | Why the exception applies. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  |  |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  |  |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who recorded it. |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who last changed it. |
| `ct_notice_served_on` | TEXT |  |  | real date (`YYYY-MM-DD`) | The day HMRC's notice to deliver a company tax return (CT603) was served for the period (0506, P7.46b). FA 1998 Sch 18 para 14(1)(d) puts its CT600 never before 3 months after this day (OD-54, row 12 as corrected); the rules use it when it is recorded (P7.46c) and ignore that limb when it is NULL, as it can only make a date later. The dictionary labels it "HMRC’s notice to file served on". |

Table constraints:

- `UNIQUE (client_id, scope, starts_on)`: no two periods of one client and scope start on the same day. A wider overlap is `checkAccountingPeriod()`'s error, not the schema's.
- `CHECK (ends_on > starts_on)`.
- `CHECK (reference_date IS NULL OR abs(julianday(reference_date) - julianday(ends_on)) <= 7)` (s390(3)).
- `CHECK (origin <> 'person' OR notice_on IS NOT NULL OR change IN ('one_off', 'first', 'final', 'correction'))`: a person's shortened or extended change has its AA01 date.
- `CHECK (limit_exception IS NULL OR (limit_exception_reason IS NOT NULL AND length(trim(limit_exception_reason)) > 0))` and `CHECK (limit_exception IS NOT NULL OR limit_exception_reason IS NULL)`: an exception has its reason, and a reason comes only with an exception.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who recorded it; the period stays when the person is removed. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who last changed it. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_accounting_periods_1` | client_id, scope, starts_on | yes |  | The UNIQUE constraint; also serves the CASCADE on client delete. |
| `accounting_periods_client` | client_id, scope, ends_on |  |  | A client's periods by scope and end, for the generator and the card. |
| `accounting_periods_created_by` | created_by |  | `created_by IS NOT NULL` | The SET NULL when a person is removed. |
| `accounting_periods_updated_by` | updated_by |  | `updated_by IS NOT NULL` | The SET NULL when a person is removed. |

### 6.4 Payroll and pensions

PAYE schemes by tax year, and workplace pension duties. (3 tables: `payroll_schemes`, `payroll_scheme_years`, `pension_schemes`.)

#### 6.4.1 `payroll_schemes` — PAYE schemes

| | |
|---|---|
| Purpose | Employer PAYE and Accounts Office references, pay frequency and whether the scheme is running. One PAYE reference per client, case-insensitively (`payroll_schemes_one_reference`). |
| Grain | One row per PAYE scheme. |
| Created by | `0410_client_registers` (`src/main/db/migrations/0400_clients/0410_client_registers.ts`); altered by `0411_payroll_contact_index` (adds index `payroll_schemes_contact`, P1.35); triggers `payroll_schemes_instant_insert` and `payroll_schemes_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `paye_reference` | TEXT | yes |  | not blank |  |
| `accounts_office_ref` | TEXT |  |  |  |  |
| `frequency` | TEXT |  |  | one of `weekly`, `fortnightly`, `four_weekly`, `monthly`, `quarterly`, `annually` (or null) |  |
| `status` | TEXT | yes | `'running'` | one of `running`, `not_started`, `dormant`, `closed`, `unknown` |  |
| `payroll_contact_id` | INTEGER |  |  | → `client_contacts.id` ON DELETE SET NULL |  |
| `cis_contractor` | INTEGER | yes | `0` | boolean 0 or 1 |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `payroll_contact_id` | `client_contacts.id` | SET NULL | NO ACTION | The scheme stays if the contact goes; its payroll contact is cleared. The SET NULL finds a contact's schemes through `payroll_schemes_contact`. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `payroll_schemes_client` | client_id |  |  | A client's PAYE schemes. |
| `payroll_schemes_contact` | payroll_contact_id |  | `payroll_contact_id IS NOT NULL` | Removing a contact, on its own or with its client: the SET NULL finds the schemes it is payroll contact for by index instead of scanning the table (0411; R-11). `tests/main/schema.test.ts` (*the PAYE scheme index a contact delete walks*) checks the query plan, that the delete's foreign-key action seeks the index and never scans the table, and that the scheme stays with its payroll contact cleared. |
| `payroll_schemes_one_reference` | client_id, upper(paye_reference) | yes |  | UNIQUE expression index: one PAYE reference per client, case-insensitive. |

#### 6.4.2 `payroll_scheme_years` — Payroll years

| | |
|---|---|
| Purpose | Employees, CIS subcontractors and the RTI position for each scheme and tax year. |
| Grain | One row per PAYE scheme per tax year. |
| Created by | `0410_client_registers` (`src/main/db/migrations/0400_clients/0410_client_registers.ts`); triggers `0412_tax_year_rule` (`0412_tax_year_rule.ts`); triggers `payroll_scheme_years_instant_insert` and `payroll_scheme_years_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | via `scheme_id` → `payroll_schemes.client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `scheme_id` | INTEGER | yes |  | → `payroll_schemes.id` ON DELETE CASCADE |  |
| `tax_year` | TEXT | yes |  | tax year `YYYY-YY`; on new writes, the second year follows the first (triggers below) | New writes are checked by `0412_tax_year_rule`'s triggers; rows written before it are checked for shape only (GAP-SC-06) |
| `employees` | INTEGER |  |  | ≥ 0 (or null) |  |
| `cis_subcontractors` | INTEGER |  |  | ≥ 0 (or null) |  |
| `rti_status` | TEXT |  |  | one of `submitting`, `nil_eps`, `not_started`, `dormant`, `ceased` (or null) |  |
| `payroll_file` | TEXT |  |  |  |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- `UNIQUE (scheme_id, tax_year)`

Triggers (`0412_tax_year_rule`, GAP-SC-06):

| Trigger | When | Rule |
|---|---|---|
| `payroll_scheme_years_tax_year_insert` | BEFORE INSERT | `RAISE(ABORT, 'A tax year must run from one year to the next, written YYYY-YY, like 2025-26.')` unless `NEW.tax_year` matches `'[0-9][0-9][0-9][0-9]-[0-9][0-9]'` with its last two digits the first year plus one, mod 100 (as §6.3.2's triggers). A NULL tax year passes the trigger and is refused by NOT NULL. |
| `payroll_scheme_years_tax_year_update` | BEFORE UPDATE OF `tax_year` | The same rule, whenever `tax_year` is written, even unchanged. An update of other columns (employees, RTI status, notes) is not checked. |

Rows already in the table are left as they are, and 0412 logs how many fail the rule (§6.3.2).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `scheme_id` | `payroll_schemes.id` | CASCADE | NO ACTION | A year line is part of its scheme. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_payroll_scheme_years_1` | scheme_id, tax_year | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.4.3 `pension_schemes` — Workplace pensions

| | |
|---|---|
| Purpose | Auto-enrolment duties, the provider and the declaration of compliance. The duties start date drives the re-declaration deadlines (compliance). |
| Grain | One row per pension scheme. |
| Created by | `0410_client_registers` (`src/main/db/migrations/0400_clients/0410_client_registers.ts`); triggers `pension_schemes_instant_insert` and `pension_schemes_instant_update` added by `0504_instant_shape` (`src/main/db/migrations/0500_compliance/0504_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | clients (compliance reads `duties_start_date`) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `provider` | TEXT |  |  |  |  |
| `letter_code` | TEXT |  |  |  | The Pensions Regulator's letter code: one employer each. |
| `duties_start_date` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `declaration_date` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `declaration_status` | TEXT |  |  | one of `not_yet_due`, `due`, `made` (or null) |  |
| `last_payment_date` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `pension_schemes_client` | client_id |  |  | A client's pension schemes. |
| `pension_schemes_letter_code` | letter_code | yes | `letter_code IS NOT NULL` | UNIQUE partial: a Pensions Regulator letter code belongs to one employer. |

### 6.5 AML and data quality

Due diligence checks and the issues found in the data. (2 tables: `aml_checks`, `data_issues`.)

#### 6.5.1 `aml_checks` — AML checks

| | |
|---|---|
| Purpose | Risk rating, customer due diligence, identity evidence (its number sealed), PEP and sanctions screening and the review date. Kept five years after the relationship ends. Each check is kept; the newest gives the client's standing. Deletable only by a partner, and only once the five-year retention after the relationship ended has passed (`src/main/records/aml/checks.ts`, `deleteCheck`). |
| Grain | One row per due diligence check. |
| Created by | `0701_aml_checks` (`src/main/db/migrations/0700_aml/0701_aml_checks.ts`); triggers `aml_checks_instant_insert` and `aml_checks_instant_update` added by `0703_instant_shape` (`src/main/db/migrations/0700_aml/0703_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | aml |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE NO ACTION | No CASCADE: a client with AML checks can't be deleted. |
| `kind` | TEXT | yes | `'cdd'` | one of `cdd`, `review`, `event` |  |
| `checked_on` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `risk_level` | TEXT | yes |  | one of `low`, `medium`, `high` |  |
| `risk_reasons` | TEXT |  |  |  |  |
| `edd_done` | INTEGER | yes | `0` | boolean 0 or 1 | Enhanced due diligence: required before a high-risk check can be saved, with what was done. |
| `edd_notes` | TEXT |  |  |  |  |
| `source_of_funds` | TEXT |  |  |  |  |
| `source_of_wealth` | TEXT |  |  |  |  |
| `id_type` | TEXT |  |  | one of `passport`, `driving_licence`, `national_id`, `biometric_residence_permit`, `birth_certificate`, `company_documents`, `electronic`, `other` (or null) | The ID evidence: its number is sealed (field-crypto, context 'aml_checks.id_number'). |
| `id_number_enc` | TEXT |  |  | field-crypto sealed value `v<n>:…` (or null) | **sealed** (field-crypto, context `aml_checks.id_number`, `src/main/records/aml/checks.ts:83`) |
| `id_expires_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `verification_method` | TEXT |  |  | one of `in_person`, `certified_copy`, `electronic`, `video_call`, `other` (or null) |  |
| `electronic_check_ref` | TEXT |  |  |  |  |
| `pep_outcome` | TEXT | yes | `'not_checked'` | one of `not_checked`, `clear`, `pep`, `associate` |  |
| `sanctions_outcome` | TEXT | yes | `'not_checked'` | one of `not_checked`, `clear`, `potential_match`, `match` |  |
| `outcome` | TEXT | yes |  | one of `verified`, `conditions`, `pending`, `not_verified` |  |
| `review_due_on` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `notes` | TEXT |  |  |  |  |
| `checked_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION | Who carried out the check (they can't be removed from the practice while this names them). |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- A high-risk check cannot be saved without enhanced due diligence done. `CHECK (risk_level <> 'high' OR edd_done = 1)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | NO ACTION | NO ACTION | Kept record: blocks deleting the client. |
| `checked_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `aml_checks_checked_by` | checked_by |  | `checked_by IS NOT NULL` | Person-link count `aml.checkedBy`. |
| `aml_checks_client` | client_id, checked_on, id |  |  | A client's checks in date order; the newest check gives the standing. |
| `aml_checks_review` | review_due_on |  |  | Reviews falling due (the AML review reminder job, `src/main/ipc/aml.ts`). |

#### 6.5.2 `data_issues` — Data issues

| | |
|---|---|
| Purpose | Problems found in the data — references that fail their check, import findings, rows that did not join — with what to do and whether it is resolved or waived. One row per `dedupe_key`, raised and resolved through `raiseIssue()` / `resolveIssue()` (`src/main/access/issues.ts`). |
| Grain | One row per issue found in the data. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); altered by `0702_issue_notes` (adds `note`, `status_by`, `status_at`, index `data_issues_severity_open`); triggers `data_issues_instant_insert` and `data_issues_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `first_seen_at`, `last_seen_at`, `resolved_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06). `0703_instant_shape` (`src/main/db/migrations/0700_aml/0703_instant_shape.ts`) drops that pair and makes it again with `status_at` (added by `0702_issue_notes`) as the sixth column, so a new or changed `status_at` is checked the same way; altered by `0704_issue_params` (`src/main/db/migrations/0700_aml/0704_issue_params.ts`, P5.37; 07 §9 row 5), which adds `params_json`, NULL on every row already there |
| Owning domain | core (`src/main/access/issues.ts`); register screens by aml |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` (nullable) |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `dedupe_key` | TEXT | yes |  | UNIQUE |  |
| `source` | TEXT | yes |  | not empty | reference_check, import, migration, onboarding, … |
| `kind` | TEXT | yes |  | not empty |  |
| `severity` | TEXT | yes | `'warning'` | one of `info`, `warning`, `error` |  |
| `status` | TEXT | yes | `'open'` | one of `open`, `in_progress`, `resolved`, `waived` |  |
| `title` | TEXT | yes |  | not blank |  |
| `detail` | TEXT |  |  |  |  |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE |  |
| `entity` | TEXT |  |  |  |  |
| `entity_id` | TEXT |  |  |  | text id of the record concerned; not a foreign key |
| `field` | TEXT |  |  |  |  |
| `first_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `resolved_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `resolved_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `waived_reason` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `note` | TEXT |  |  |  | Added by `0702_issue_notes`. |
| `status_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Added by `0702_issue_notes`. |
| `status_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) Added by `0702_issue_notes`. |
| `params_json` | TEXT |  |  | `params_json IS NULL OR json_valid(params_json)` | Added by `0704_issue_params`. The two values a choose-a-value issue offers, as JSON, so the register can apply the other one in one step (07 §9 row 5): for `conflicting_value` `{ table, column, kept, other }`, each value as the column holds it, the row being the issue's client, or the client's contact or PAYE scheme holding `kept`; for `due_date_differs_from_rule` `{ workbook, rule }` as civil dates, the workbook's kept (written by the import's projection, `project.ts` `issueParams`, P5.37a; the adapter names the two values, P5.37aa); NULL for every other issue, and for a sealed value (a NINO or an authentication code), which is never written in clear. Hidden in the Data explorer (`import-dictionary.ts`). |

Table constraints:

- A waived issue has a reason. `CHECK (status <> 'waived' OR waived_reason IS NOT NULL)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Issues about a client go with it. |
| `resolved_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `status_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `data_issues_client` | client_id |  | `client_id IS NOT NULL` | A client's issues tab. |
| `data_issues_entity` | entity, entity_id |  |  | Issues about one record; auto-resolve on correction. |
| `data_issues_severity_open` | severity |  | `status IN ('open', 'in_progress')` | Open issues by severity (the register's default order). |
| `data_issues_status` | status |  |  | Register filter by status. |
| `sqlite_autoindex_data_issues_1` | dedupe_key | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

### 6.6 Work and billing

Tasks, work in progress, invoices and receipts. (5 tables: `tasks`, `wip_entries`, `invoices`, `invoice_lines`, `receipts`.)

#### 6.6.1 `tasks` — Tasks

| | |
|---|---|
| Purpose | Work to do, who does it and by when, linked to a client and a deadline. May belong to a client and to one of its deadlines. `done` and `cancelled` are both closed (`done_at` set). |
| Grain | One row per task. |
| Created by | `0601_work` (`src/main/db/migrations/0600_work/0601_work.ts`); triggers `tasks_instant_insert` and `tasks_instant_update` added by `0703_instant_shape` (`src/main/db/migrations/0700_aml/0703_instant_shape.ts`, OD-9): a new row, or a changed value, in `done_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | work |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` (nullable) |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE |  |
| `deadline_id` | INTEGER |  |  | → `deadlines.id` ON DELETE SET NULL |  |
| `title` | TEXT | yes |  | not blank |  |
| `notes` | TEXT |  |  |  |  |
| `assignee_id` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `due_date` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `priority` | TEXT | yes | `'normal'` | one of `urgent`, `high`, `normal`, `low` |  |
| `status` | TEXT | yes | `'open'` | one of `open`, `in_progress`, `done`, `cancelled` |  |
| `done_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `done_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- Only done or cancelled tasks have `done_at`. `CHECK ((status IN ('done', 'cancelled')) = (done_at IS NOT NULL))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | A client's tasks go with it. |
| `deadline_id` | `deadlines.id` | SET NULL | NO ACTION | A deadline worked out again leaves its task behind (0601 comment). |
| `assignee_id` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `done_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `tasks_assignee` | assignee_id |  |  | "My tasks"; person-link check `work.tasks`. |
| `tasks_client` | client_id |  |  | A client's tasks; CASCADE on client delete. |
| `tasks_deadline` | deadline_id |  | `deadline_id IS NOT NULL` | Tasks for a deadline. |
| `tasks_done` | done_at |  | `done_at IS NOT NULL` | Recently completed tasks. |
| `tasks_open_due` | due_date |  | `status IN ('open', 'in_progress')` | Open tasks by due date (Home, Calendar). |

#### 6.6.2 `wip_entries` — Work in progress

| | |
|---|---|
| Purpose | Time and work recorded against clients, with rate and value, and the invoice it was billed on. Time (minutes at an hourly rate) or a fixed fee, valued in pence; `invoice_id` set when billed and cleared (SET NULL) if that invoice goes, so the work is unbilled again. |
| Grain | One row per time or work entry. |
| Created by | `0601_work` (`src/main/db/migrations/0600_work/0601_work.ts`); triggers `wip_entries_instant_insert` and `wip_entries_instant_update` added by `0703_instant_shape` (`src/main/db/migrations/0700_aml/0703_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | work |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE NO ACTION | No CASCADE: a client with work in progress can't be deleted. |
| `entry_date` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `kind` | TEXT | yes | `'time'` | one of `time`, `fee` |  |
| `description` | TEXT | yes |  | not blank |  |
| `service` | TEXT |  |  |  |  |
| `minutes` | INTEGER |  |  | ≥ 0 (or null) |  |
| `rate_pence` | INTEGER |  |  | ≥ 0 (or null) | Per hour. money, whole pence |
| `value_pence` | INTEGER | yes |  | ≥ 0 | money, whole pence |
| `billable` | INTEGER | yes | `1` | boolean 0 or 1 |  |
| `person_id` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `invoice_id` | INTEGER |  |  | → `invoices.id` ON DELETE SET NULL | The invoice this was billed on; null while unbilled. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- A time entry has minutes and an hourly rate. `CHECK (kind <> 'time' OR (minutes IS NOT NULL AND rate_pence IS NOT NULL))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | NO ACTION | NO ACTION | Kept record: blocks deleting the client. |
| `person_id` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `invoice_id` | `invoices.id` | SET NULL | NO ACTION | The work becomes unbilled again if the invoice goes (0601 comment). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `wip_entries_client` | client_id, entry_date |  |  | A client's work in progress by date. |
| `wip_entries_invoice` | invoice_id |  | `invoice_id IS NOT NULL` | Work billed on an invoice (released when it goes). |
| `wip_entries_person` | person_id |  | `person_id IS NOT NULL` | Person-link check `work.wip`. |
| `wip_entries_unbilled` | client_id |  | `invoice_id IS NULL AND billable = 1` | Unbilled billable work per client (Home figure, billing). |

#### 6.6.3 `invoices` — Invoices

| | |
|---|---|
| Purpose | Invoices raised and credit notes, their amounts and VAT, and whether they are paid or cancelled. A record the practice must keep. A draft has no number; issuing gives `prefix`, `sequence`, `number` and `issued_at` together. The number is never reused (a cancelled invoice keeps it). Totals are kept on the invoice. |
| Grain | One row per invoice or credit note. |
| Created by | `0601_work` (`src/main/db/migrations/0600_work/0601_work.ts`); triggers `invoices_instant_insert` and `invoices_instant_update` added by `0703_instant_shape` (`src/main/db/migrations/0700_aml/0703_instant_shape.ts`, OD-9): a new row, or a changed value, in `cancelled_at`, `issued_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | work |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE NO ACTION | No CASCADE: a client with invoices can't be deleted. |
| `kind` | TEXT | yes | `'invoice'` | one of `invoice`, `credit_note` |  |
| `status` | TEXT | yes | `'draft'` | one of `draft`, `open`, `paid`, `cancelled` |  |
| `number` | TEXT |  |  | UNIQUE; case-insensitive (NOCASE) | Given when issued ('INV-0012'); the number (and its sequence) is never reused. |
| `prefix` | TEXT |  |  |  |  |
| `sequence` | INTEGER |  |  | ≥ 1 (or null) |  |
| `credits_invoice_id` | INTEGER |  |  | → `invoices.id` ON DELETE SET NULL | For a credit note: the invoice it is against. |
| `invoice_date` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `due_date` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `reference` | TEXT |  |  |  |  |
| `notes` | TEXT |  |  |  |  |
| `net_pence` | INTEGER | yes | `0` | ≥ 0 | money, whole pence |
| `vat_pence` | INTEGER | yes | `0` | ≥ 0 | money, whole pence |
| `gross_pence` | INTEGER | yes | `0` | ≥ 0 | money, whole pence |
| `paid_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `cancelled_reason` | TEXT |  |  |  |  |
| `cancelled_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `issued_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `issued_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- Only drafts lack a number. `CHECK ((status = 'draft') = (number IS NULL))`
- Number, sequence, prefix and issue time come together (four CHECKs). `CHECK ((number IS NULL) = (sequence IS NULL))`
- (as above) `CHECK ((number IS NULL) = (prefix IS NULL))`
- (as above) `CHECK ((number IS NULL) = (issued_at IS NULL))`
- A paid invoice has its paid date. `CHECK (status <> 'paid' OR paid_on IS NOT NULL)`
- Only cancelled invoices have a cancellation time. `CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))`
- A cancellation needs a non-blank reason. `CHECK (status <> 'cancelled' OR (cancelled_reason IS NOT NULL AND length(trim(cancelled_reason)) > 0))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | NO ACTION | NO ACTION | Kept record: blocks deleting the client. |
| `credits_invoice_id` | `invoices.id` | SET NULL | NO ACTION | A credit note keeps existing if its invoice goes; `deleteInvoice()` refuses while credit notes point at it (`src/main/records/work/invoices.ts`). |
| `issued_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `invoices_client` | client_id, invoice_date |  |  | A client's invoices by date. |
| `invoices_credits` | credits_invoice_id |  | `credits_invoice_id IS NOT NULL` | Credit notes against an invoice (delete refusal). |
| `invoices_issued_by` | issued_by |  | `issued_by IS NOT NULL` | Person-link check `work.invoices`. |
| `invoices_open_due` | due_date |  | `status = 'open'` | Open invoices by due date (aged receivables). |
| `invoices_sequence` | kind, sequence |  | `sequence IS NOT NULL` | Next invoice number per kind; numbers never reused. |
| `invoices_status` | status |  |  | Billing filter by status. |
| `sqlite_autoindex_invoices_1` | number | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.6.4 `invoice_lines` — Invoice lines

| | |
|---|---|
| Purpose | Each line of an invoice: the description, service, net amount and VAT. |
| Grain | One row per line on an invoice. |
| Created by | `0601_work` (`src/main/db/migrations/0600_work/0601_work.ts`); triggers `invoice_lines_instant_insert` and `invoice_lines_instant_update` added by `0703_instant_shape` (`src/main/db/migrations/0700_aml/0703_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | work |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | via `invoice_id` → `invoices.client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `invoice_id` | INTEGER | yes |  | → `invoices.id` ON DELETE CASCADE |  |
| `position` | INTEGER | yes |  | ≥ 1 |  |
| `description` | TEXT | yes |  | not blank |  |
| `service` | TEXT |  |  |  | The service the work was for ('accounts', 'vat'), when it was one. |
| `net_pence` | INTEGER | yes |  | ≥ 0 | money, whole pence |
| `vat_rate` | TEXT | yes | `'standard'` | one of `standard`, `reduced`, `zero`, `exempt` |  |
| `vat_pence` | INTEGER | yes | `0` | ≥ 0 | money, whole pence |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- `UNIQUE (invoice_id, position)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `invoice_id` | `invoices.id` | CASCADE | NO ACTION | Lines are part of the invoice. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_invoice_lines_1` | invoice_id, position | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.6.5 `receipts` — Receipts

| | |
|---|---|
| Purpose | Money received, optionally against a particular invoice. A record the practice must keep. Below zero for a refund (`amount_pence <> 0`). |
| Grain | One row per payment received. |
| Created by | `0601_work` (`src/main/db/migrations/0600_work/0601_work.ts`); triggers `receipts_instant_insert` and `receipts_instant_update` added by `0703_instant_shape` (`src/main/db/migrations/0700_aml/0703_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | work |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE NO ACTION | No CASCADE: a client with receipts can't be deleted. |
| `invoice_id` | INTEGER |  |  | → `invoices.id` ON DELETE SET NULL |  |
| `received_on` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `amount_pence` | INTEGER | yes |  | ≠ 0 | Below zero for a refund. money, whole pence |
| `method` | TEXT |  |  | one of `bank_transfer`, `card`, `direct_debit`, `cheque`, `cash`, `other` (or null) |  |
| `reference` | TEXT |  |  |  |  |
| `notes` | TEXT |  |  |  |  |
| `recorded_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | NO ACTION | NO ACTION | Kept record: blocks deleting the client. |
| `invoice_id` | `invoices.id` | SET NULL | NO ACTION | The money stays received (on account) if the invoice goes. |
| `recorded_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `receipts_client` | client_id, received_on |  |  | A client's receipts by date. |
| `receipts_invoice` | invoice_id |  | `invoice_id IS NOT NULL` | Receipts against an invoice (what is owed). |
| `receipts_received` | received_on |  |  | Money received by date (forecast, reports). |
| `receipts_recorded_by` | recorded_by |  | `recorded_by IS NOT NULL` | Person-link check `work.receipts`. |

### 6.7 Communications and documents

Emails, calls, meetings and notes, templates, stored documents, the client folders with the index of their files, the tags on those files, the enquiries with their timelines, the messages held for review with their files and senders, the mailboxes they are read from, the files that go with a message, the group reminders with who each was for, the clients who take none, the emails that came back, the onboarding checklists with their steps and files, and the proposals and letters with their services. (25 tables: `communications`, `email_templates`, `documents`, `file_folders`, `client_files`, `file_scans`, `file_tags`, `client_file_tags`, `enquiries`, `enquiry_entries`, `messages`, `message_files`, `message_senders`, `mailboxes`, `mailbox_folders`, `communication_files`, `group_messages`, `group_message_clients`, `group_opt_outs`, `communication_returns`, `client_onboardings`, `client_onboarding_steps`, `client_onboarding_files`, `letters`, `letter_lines`.)

#### 6.7.1 `communications` — Communications

| | |
|---|---|
| Purpose | Every email, WhatsApp message, call, meeting and note with a client, with follow-ups. Emails and WhatsApp messages sent from the app (recipients, method, whole text, message id, error) and calls, meetings, notes logged by hand. |
| Grain | One row per email, message, call, meeting or note. |
| Created by | `0801_comms` (`src/main/db/migrations/0800_comms/0801_comms.ts`); triggers `communications_instant_insert` and `communications_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `happened_at`, `follow_up_done_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | comms |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `channel` | TEXT | yes |  | one of `email`, `whatsapp`, `call`, `meeting`, `note` |  |
| `direction` | TEXT |  |  | one of `outgoing`, `incoming` (or null) |  |
| `subject` | TEXT |  |  |  |  |
| `body` | TEXT | yes |  |  |  |
| `status` | TEXT | yes | `'logged'` | one of `logged`, `opened`, `pending`, `sent`, `failed` |  |
| `recipients` | TEXT |  |  |  | Who it went to: the addresses, or the WhatsApp number. |
| `sent_via` | TEXT |  |  | one of `mail_app`, `smtp`, `microsoft365`, `resend`, `whatsapp` (or null) |  |
| `message_id` | TEXT |  |  |  |  |
| `error` | TEXT |  |  |  |  |
| `template_key` | TEXT |  |  |  |  |
| `happened_at` | TEXT | yes |  |  | When it happened: the call, the meeting, the sending. ISO 8601 UTC. instant, ISO 8601 UTC (by comment; not CHECKed) |
| `duration_minutes` | INTEGER |  |  | ≥ 0 (or null) |  |
| `with_whom` | TEXT |  |  |  |  |
| `follow_up_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `follow_up_done_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `follow_up_done_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `author_id` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- A follow-up can only be done if one was set. `CHECK (follow_up_done_at IS NULL OR follow_up_on IS NOT NULL)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `follow_up_done_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `author_id` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `communications_author` | author_id |  |  | Person-link count `comms.author`. |
| `communications_client_time` | client_id, happened_at |  |  | One client's conversation in time order. |
| `communications_follow_up` | follow_up_on |  | `follow_up_on IS NOT NULL AND follow_up_done_at IS NULL` | Open follow-ups falling due (follow-up job). |
| `communications_time` | happened_at |  |  | Communications screen across clients, by time. |

#### 6.7.2 `email_templates` — Email templates

| | |
|---|---|
| Purpose | Practice templates with merge fields, including the built-in ones. The built-in templates are seeded by 0801 from `DEFAULT_TEMPLATES` (`src/shared/contracts/comms.ts`) with `built_in = 1`; they can be reset, not deleted. 0801 is left as released (OD-59 (b)); `tests/main/schema.test.ts` pins its seed against `tests/fixtures/email-templates-0801.json` (§3.4, GAP-SC-02). `0803_onboarding_template` (P11.303) adds `onboarding_reminder` ("Onboarding reminder", channel `both`), which asks a client for what their onboarding still waits for. `0802_hmrc_authorisation_template` adds one more built-in row, `hmrc_authorisation_request` ("HMRC authorisation request", channel `email`), the message that sends a client the link to authorise the practice with HMRC (07 §30.4). Its key, name, channel, subject and body are written out in the migration, not imported (§4.3 rule 7), and match `HMRC_AUTHORISATION_TEMPLATE` in the contract, which `templates.reset` puts back; a database that already has a template with that key keeps it as it is (`ON CONFLICT(key) DO NOTHING`). `tests/main/schema.test.ts` (*migration 0802's template seed*) pins the row against a literal copy, holds it equal to the contract's wording on a fresh database, and holds that an existing row under the key is left alone. `ensureDefaultTemplates` adds only 0801's set. |
| Grain | One row per template. |
| Created by | `0801_comms` (`src/main/db/migrations/0800_comms/0801_comms.ts`); `0802_hmrc_authorisation_template` and `0803_onboarding_template` seed one more row each; triggers `email_templates_instant_insert` and `email_templates_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | comms |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | everyone (no client link, so staff see every row; `src/main/import/explorer.ts:48`) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `key` | TEXT | yes |  | 1–60 characters; UNIQUE |  |
| `name` | TEXT | yes |  | not blank |  |
| `channel` | TEXT | yes | `'both'` | one of `email`, `whatsapp`, `both` |  |
| `subject` | TEXT | yes |  |  |  |
| `body` | TEXT | yes |  | not blank |  |
| `built_in` | INTEGER | yes | `0` | boolean 0 or 1 |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_email_templates_1` | key | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.7.3 `documents` — Documents

| | |
|---|---|
| Purpose | Files stored for each client in the documents folder, included in backups: copied into the data folder's documents folder, one folder per client, and recorded by a path relative to that folder. A record the practice must keep. |
| Grain | One row per stored document. |
| Created by | `0801_comms` (`src/main/db/migrations/0800_comms/0801_comms.ts`); triggers `documents_instant_insert` and `documents_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | comms |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE NO ACTION | No CASCADE: a client with documents can't be deleted. |
| `file_name` | TEXT | yes |  | not blank |  |
| `rel_path` | TEXT | yes |  | not empty; UNIQUE | Relative to the documents folder, with / between parts: 'CL0042/Accounts 2026.pdf'. |
| `category` | TEXT | yes | `'general'` | one of `general`, `accounts`, `tax`, `vat`, `payroll`, `companies_house`, `identity`, `engagement`, `correspondence`, `bank`, `other` |  |
| `size_bytes` | INTEGER | yes |  | ≥ 0 |  |
| `note` | TEXT |  |  |  |  |
| `added_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | NO ACTION | NO ACTION | Kept record: blocks deleting the client. |
| `added_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `documents_added_by` | added_by |  |  | Person-link count `comms.documents`. |
| `documents_client` | client_id, created_at |  |  | A client's documents, newest first. |
| `sqlite_autoindex_documents_1` | rel_path | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.7.4 `file_folders` — Client folders

| | |
|---|---|
| Purpose | One row for each client's folder in the client-folders place (08 §5.1): its name there, and whether the app has made it, seen it or lost it. The place itself is not here: the database holds only an id for it (the setting `files` / `location`), and each PC keeps its own path (`04_TRD.md` §9.19). A record the practice must keep while the folder has files: `client_files.folder_id` holds it, and its client with it. Current since P11.9a. A row is made by `ensureFolderRow()` and `ensureFolderRows()` (P11.17, `src/main/files/folders.ts`), before any folder is: a place that can't be reached never undoes a new client. What a pass over the place finds is written by `makeFolders()` (P11.18); no job runs a pass until P11.24. |
| Grain | One row per client folder; `enquiry` folders come with block 11C. |
| Created by | `1301_client_files` (`src/main/db/migrations/1300_files/1301_client_files.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | files |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `kind` | TEXT | yes | `'client'` | one of `client`, `enquiry` | `FILE_FOLDER_KINDS` (`src/shared/domain/files.ts`). `enquiry` is unused until block 11C. |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE; required when `kind` is `client`; one folder a client | The record belongs to its client and goes with it. A folder that still has a file's record is kept by `client_files.folder_id`, so a client with files can't be deleted, and a client whose folder holds none still can. *(25 Dec 2026, on building P11.9: P11.6 proposed NO ACTION here, which would have kept every client that has an empty folder.)* The folder on the disk is never touched. |
| `folder_name` | TEXT | yes |  | not blank; one part of a path: no `/`, no backslash and no leading dot; unique within its `kind`, without regard to case | The folder's own name in the place: 'CL0042 Harbour Bakery Ltd'. Given once, from the client's code and name (`clientFolderName()`: at most 120 characters and 240 bytes, so that a disk which counts a name in bytes can hold it, P11.18b), and kept when the client's name changes. A pass replaces it with the name found on the disk, as that disk spells it, when it adopts a folder already there or follows one a person renamed (P11.18; audited as `files.folder.adopt` or `files.folder.follow`). No two client folders share a name as `foldName()` compares them: whole, composed and without case, which is more than the index below sees. Where a second client would be given a name already taken, its code is said again at the end, then a count (P11.17). |
| `made_at` | TEXT |  |  |  | instant. When the app made the folder, or adopted one already there; NULL until then, and while the app can't tell which of two folders is the client's (P11.18). |
| `seen_at` | TEXT |  |  |  | instant. When a pass over the place last found the folder (`makeFolders()`, P11.18). |
| `missing_since` | TEXT |  |  | only once `made_at` is set | instant. When a pass first failed to find a folder that had been made; cleared when the folder is there again. Set only by a pass that read the place's top level and found the practice's marker in it, so a drive that is unplugged marks nothing missing. A missing folder is not made again by a pass. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who made the record: the person whose new client it was made for; NULL when the app made it for a client it found without one. |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who last changed the record; NULL when the app did (a folder made, adopted, followed, gone or back). A pass that only sees the folder sets `seen_at` and `updated_at` and leaves this alone. |

Indexes: `file_folders_client` (UNIQUE on `client_id` where it is not NULL), `file_folders_name` (UNIQUE on `kind`, `folder_name COLLATE NOCASE`: SQLite's case-blind comparison covers the letters A to Z, and the files domain compares the whole name before it makes a folder, P11.17), `file_folders_created_by` and `file_folders_updated_by` (partial, where not NULL).

Triggers: `file_folders_instant_insert` and `file_folders_instant_update`, over `made_at`, `seen_at`, `missing_since`, `created_at` and `updated_at` (`FILE_FOLDERS_INSTANTS`). `tests/main/files/tables.test.ts` holds every rule above (P11.9b).

#### 6.7.5 `client_files` — Client files

| | |
|---|---|
| Purpose | The index of every file in a client's folder (08 §5.2): where it is, how big, when changed, and what finds it again after a rename or a move (the operating system's file ID, then a SHA-256 of its content). It holds no content. A file sealed into the encrypted store keeps its row, with the stored document it became. Current since P11.9a. One module writes it (`fileIndex()` in `src/main/files/index-store.ts`, P11.22): the scan for what it finds (`scanLocation()`, P11.24), and the actions a person takes for a file the app added, a note, a sealed file's name and note, and a missing file's record forgotten (P11.34a), and for a record sealed, unsealed, or made for a stored document that had none (`markSealed()`, `markUnsealed()`, `insertSealed()`, P11.44a). A row is deleted only when a missing file's record is forgotten. |
| Grain | One row per file the app has seen, present, missing or sealed. |
| Created by | `1301_client_files`, with its own pair of instant triggers (OD-9) |
| Owning domain | files |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | through `folder_id` → `file_folders.client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `folder_id` | INTEGER | yes |  | → `file_folders.id` ON DELETE NO ACTION | No CASCADE: a folder with files is kept, and so is its client (§6.7.4). |
| `rel_path` | TEXT | yes |  | not empty; no empty part, no `.` or `..` part and no backslash, so a row can never name a place outside its folder; unique within its folder among present files | Inside the folder, with / between parts: 'Accounts/Accounts 2026.pdf'. A name that holds a backslash, which only macOS and Linux allow, can't be indexed. |
| `file_name` | TEXT | yes |  | not blank; no `/`; the last part of `rel_path` | The last part of `rel_path`. |
| `size_bytes` | INTEGER | yes |  | ≥ 0 |  |
| `modified_at` | TEXT |  |  |  | instant. The file's own modified time when last seen. |
| `os_file_id` | TEXT |  |  | NULL, or not empty | '<device>:<file number>' from the operating system; NULL where it gives none. |
| `sha256` | TEXT |  |  | NULL, or 64 lower-case hex characters | The content's fingerprint; NULL until read, and for a file over 200 MB. |
| `state` | TEXT | yes | `'present'` | one of `present`, `missing`, `sealed` | `CLIENT_FILE_STATES` (`src/shared/domain/files.ts`). |
| `missing_since` | TEXT |  |  | set exactly while `state` is `missing` | instant. When a scan first failed to find it. |
| `source` | TEXT | yes | `'folder'` | one of `app`, `folder`, `email`, `whatsapp`, `scan`, `generated` | `CLIENT_FILE_SOURCES`. `app`: added through the app; `folder`: found by a scan; the others arrive with later blocks. |
| `document_id` | INTEGER |  |  | → `documents.id` ON DELETE CASCADE; set exactly while `state` is `sealed` | The stored document a sealed file became; the row goes with it. Unsealing clears it in the same change that makes the row `present` again, before the stored document is removed (P11.45). |
| `note` | TEXT |  |  |  |  |
| `added_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION | Who added it through the app; NULL for a file found by a scan. |
| `last_seen_at` | TEXT |  |  |  | instant. When a scan last found it, to within a day: a sighting of a file that is where and as it was is written again only once it is a day old, so a scan after nothing changed writes nothing (P11.24). |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `client_files_place` (UNIQUE on `folder_id`, `rel_path` where `state` is `present`), `client_files_folder` (`folder_id`, `state`), `client_files_file_id` (where not NULL), `client_files_sha` (where not NULL), `client_files_document` (where not NULL), `client_files_added_by`, `client_files_created_by` and `client_files_updated_by` (partial, where not NULL).

Triggers: `client_files_instant_insert` and `client_files_instant_update`, over `modified_at`, `missing_since`, `last_seen_at`, `created_at` and `updated_at` (`CLIENT_FILES_INSTANTS`). A file's own modified time that can't be written as an instant (a year outside 0000 to 9999) is stored as NULL by the scan (P11.21). `tests/main/files/tables.test.ts` holds every rule above (P11.9b).

#### 6.7.6 `file_scans` — Scans of the client folders

| | |
|---|---|
| Purpose | A record of each scan of the client folders (08 §5.2): why it ran, how long, what it found, and whether it finished. It names no client, no file and no path. Current since P11.9a; `scanLocation()` writes a row for each run and keeps the newest 200 (P11.24). A scan of a place that is not ready records no run. `fileLocation.get` tells managers and partners the last one (P11.14), which Settings → Client folders shows (P11.16); `files.scanNow` answers the run it started to whoever asked (P11.28). |
| Grain | One row per scan. |
| Created by | `1301_client_files`, with its own pair of instant triggers (OD-9) |
| Owning domain | files |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `cause` | TEXT | yes |  | one of `startup`, `hourly`, `manual`, `change` | `FILE_SCAN_CAUSES`. |
| `started_at` | TEXT | yes |  |  | instant |
| `finished_at` | TEXT |  |  | not before `started_at` | instant; NULL while it runs, and for a run that was cut short. |
| `complete` | INTEGER | yes | `0` | 0 or 1; 1 only once `finished_at` is set | 0 when files were left for the next run. |
| `folders` | INTEGER | yes | `0` | ≥ 0 | Client folders walked. |
| `files` | INTEGER | yes | `0` | ≥ 0 | Files found. |
| `added` | INTEGER | yes | `0` | ≥ 0 |  |
| `changed` | INTEGER | yes | `0` | ≥ 0 |  |
| `moved` | INTEGER | yes | `0` | ≥ 0 | Renamed or moved, found again by file ID or fingerprint. |
| `missing` | INTEGER | yes | `0` | ≥ 0 |  |
| `back` | INTEGER | yes | `0` | ≥ 0 | Missing files found again. |
| `left_over` | INTEGER | yes | `0` | ≥ 0 | Files whose content was not read when the time ran out: new files, which are recorded once read, and changed ones. |
| `problem` | TEXT |  |  |  | Why it stopped, in words, without a path. |
| `pc_name` | TEXT |  |  |  | The computer that ran it. |
| `started_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL; only on a `manual` scan | Who pressed Scan now; NULL for a job's run. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |

Indexes: `file_scans_started` (`started_at`), `file_scans_started_by` (partial, where not NULL).

Triggers: `file_scans_instant_insert` and `file_scans_instant_update`, over `started_at`, `finished_at`, `created_at` and `updated_at` (`FILE_SCANS_INSTANTS`). `tests/main/files/tables.test.ts` holds every rule above (P11.9b).

#### 6.7.7 `file_tags` — File tags

| | |
|---|---|
| Purpose | The practice's tags for files (08 §5.3): a name, a colour and an optional parent, the same list for every client. Category, Tax year and Source, with the tags under them, are ready-made and keep their names. Tags live here and never in a file's name or folder, so a file renamed or moved outside the app keeps them with its record. |
| Grain | One row per tag. |
| Created by | `1302_file_tags` (`src/main/db/migrations/1300_files/1302_file_tags.ts`), which also seeds the sixteen ready-made tags, written out in the migration (§4.3 rule 7); with its own pair of instant triggers (OD-9) |
| Owning domain | files |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | everyone |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `name` | TEXT | yes |  | 1 to 60 characters, with no space at either end; held once under its parent, whatever the case of its letters | Counted in characters, as a person counts them, not in bytes. |
| `colour` | TEXT | yes | `'neutral'` | one of `neutral`, `accent`, `success`, `warning`, `danger`, `info` | One of the design system's six tones (`03_UI_Spec.md` §7.6); `FILE_TAG_COLOURS`. |
| `parent_id` | INTEGER |  |  | → `file_tags.id` ON DELETE NO ACTION; never the row's own `id` | A tag with tags under it can't be removed. |
| `kind` | TEXT | yes | `'custom'` | one of `custom`, `category`, `tax_year`, `source`; each kind but `custom` has one tag with no parent | Anything but `custom` is ready-made; `FILE_TAG_KINDS`. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `file_tags_name` (UNIQUE on `coalesce(parent_id, 0)`, `lower(name)`: `0` stands for no parent, since ids start at 1; SQLite's `lower()` folds the letters A to Z, and `saveTag()` compares the rest with `foldName()`, P11.30), `file_tags_parent` (where not NULL), `file_tags_ready_made` (UNIQUE on `kind` where `parent_id` is NULL and `kind` is not `custom`, added on building P11.29: the code finds `Tax year` by its kind, never by its name), `file_tags_created_by` and `file_tags_updated_by` (partial, where not NULL).

Triggers: `file_tags_instant_insert` and `file_tags_instant_update`, over `created_at` and `updated_at` (`FILE_TAGS_INSTANTS`).

Seeded rows (16, each `neutral`, with no `created_by`): `Category` (`category`), `Tax year` (`tax_year`) and `Source` (`source`), with no parent; under `Category`, `Accounts`, `Tax returns`, `VAT`, `Payroll`, `Companies House`, `Engagement and letters`, `Correspondence`, `Bank and finance`, `General` and `Other`, the ten sub-folders a client's folder starts with (`SUB_FOLDERS`, without `Incoming`, which is where a file waits and not what it is); under `Source`, `Email`, `WhatsApp` and `Scan`; nothing under `Tax year`, where a year's tag is made the first time it is used (`taxYearTag()`, P11.32) and nothing else may go (`saveTag()`).

What a row can't hold is the code's (`src/main/files/tags.ts`, P11.30): that a parent is not one of the tag's own children, that a tag is at most three levels deep, and that a ready-made tag is never renamed, moved or removed. `tests/main/files/tag-tables.test.ts` holds every rule above (P11.29c).

#### 6.7.8 `client_file_tags` — Tags on files

| | |
|---|---|
| Purpose | Which file carries which tag (08 §5.3). Removing a tag removes its rows here and never a file; a file's rows go with its record. A file carries any number of tags, whether it is present, missing or sealed. |
| Grain | One row per file and tag. |
| Created by | `1302_file_tags`, with its own instant trigger pair (OD-9) |
| Owning domain | files |
| STRICT | yes |
| Primary key | (`file_id`, `tag_id`). A table with a rowid, as every table here is: the Data explorer orders pages by it |
| Client link (dictionary) | through `file_id` → `client_files.folder_id` → `file_folders.client_id` (`ClientLink`'s `through`, P11.29a) |
| Data explorer | everyone (staff: the rows on their own clients' files only; a row on a file in a folder that is no client's is seen only by those who see every client) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `file_id` | INTEGER | yes |  | → `client_files.id` ON DELETE CASCADE; **PK** with `tag_id` |  |
| `tag_id` | INTEGER | yes |  | → `file_tags.id` ON DELETE CASCADE; **PK** with `file_id` |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant; when the tag was put on the file |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who put it on. |

Indexes: the primary key's own (`file_id`, `tag_id`), which also leads the key to `client_files`; `client_file_tags_tag` (`tag_id`), `client_file_tags_created_by` (partial, where not NULL).

Triggers: `client_file_tags_instant_insert` and `client_file_tags_instant_update`, over `created_at` (`CLIENT_FILE_TAGS_INSTANTS`). `tests/main/files/tag-tables.test.ts` holds every rule above (P11.29c).

#### 6.7.9 `enquiries` — Enquiries

| | |
|---|---|
| Purpose | Someone who has asked about the practice’s services and is not a client (OD-154; 08 §6): who they are, what they want, where they came from, how far it has got and who owns it. Erased 90 days after it is lost (a setting). Converted once, it names the client it became. |
| Grain | One row per enquiry. |
| Created by | `1401_enquiries` (`src/main/db/migrations/1400_intake/1401_enquiries.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | intake |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id`, once won |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `name` | TEXT | yes |  | not blank | The person or the business; at most 200 characters, held by the code. |
| `type` | TEXT |  |  | NULL, or one of the client types (`CLIENT_TYPES`) | NULL while it isn’t known; asked for on converting. |
| `contact_name` | TEXT |  |  |  | Who to speak to, when the name is a business’s. |
| `email` | TEXT |  |  |  |  |
| `phone` | TEXT |  |  |  |  |
| `company_number` | TEXT |  |  |  | As Companies House writes it. |
| `source` | TEXT | yes | `'other'` | one of `email`, `whatsapp`, `phone`, `referral`, `website`, `in_person`, `other` |  |
| `source_detail` | TEXT |  |  |  | Who referred them, for one. |
| `wants` | TEXT |  |  |  | What they asked for, in words. |
| `status` | TEXT | yes | `'new'` | one of `new`, `contacted`, `proposal_sent`, `won`, `lost` | `won` only by converting. |
| `lost_reason` | TEXT |  |  | NULL, or one of `chose_another`, `price`, `no_reply`, `not_a_fit`, `other`; set exactly when `status` is `lost` |  |
| `lost_note` | TEXT |  |  | NULL unless `status` is `lost` |  |
| `lost_on` | TEXT |  |  | a date; set exactly when `status` is `lost` |  |
| `erase_on` | TEXT |  |  | a date, no earlier than `lost_on`; set exactly when `status` is `lost` | `lost_on` and the period in force; moved when the period changes. |
| `owner_id` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION | NULL: nobody’s yet; managers and partners see it. |
| `folder_id` | INTEGER |  |  | → `file_folders.id` ON DELETE SET NULL; one enquiry a folder | NULL while client folders are off or none was needed yet, and once the enquiry is a client: the folder is the client’s then. |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE; set exactly when `status` is `won` | A client deleted by mistake takes the enquiry it came from with it. |
| `won_at` | TEXT |  |  | set exactly when `status` is `won` | instant |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `enquiries_open` (`status`, `updated_at`), `enquiries_owner` (`owner_id`, where not NULL), `enquiries_erase` (`erase_on`, where not NULL), `enquiries_folder` (UNIQUE, where not NULL), `enquiries_client` (UNIQUE, where not NULL), `enquiries_created_by` and `enquiries_updated_by` (partial, where not NULL).

#### 6.7.10 `enquiry_entries` — An enquiry’s timeline

| | |
|---|---|
| Purpose | What has passed between the practice and an enquiry (08 §6): messages filed to it, calls, meetings, notes, and its steps. They become the client’s communications when it is converted. |
| Grain | One row per entry. |
| Created by | `1401_enquiries` (`src/main/db/migrations/1400_intake/1401_enquiries.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | intake |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | through `enquiry_id` → `enquiries.client_id` |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `enquiry_id` | INTEGER | yes |  | → `enquiries.id` ON DELETE CASCADE |  |
| `kind` | TEXT | yes |  | one of `note`, `call`, `meeting`, `email`, `whatsapp`, `step` |  |
| `direction` | TEXT |  |  | NULL, or `outgoing` or `incoming`; set exactly for `email`, `whatsapp` and `call` |  |
| `subject` | TEXT |  |  |  |  |
| `body` | TEXT | yes | `''` |  | At most 20,000 characters, held by the code. |
| `moved_to` | TEXT |  |  | NULL, or one of the statuses; set exactly for `step` | The status a step moved to. |
| `happened_at` | TEXT | yes |  |  | instant |
| `duration_minutes` | INTEGER |  |  | NULL, or ≥ 0; only for `call` and `meeting` |  |
| `author_id` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION | NULL for a message received. No CASCADE: a person who wrote on a timeline is kept. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `enquiry_entries_time` (`enquiry_id`, `happened_at`), `enquiry_entries_author` (where not NULL), `enquiry_entries_created_by` and `enquiry_entries_updated_by` (partial, where not NULL).

#### 6.7.11 `messages` — Messages held for review

| | |
|---|---|
| Purpose | A message from someone the app could not place, until a person files it, blocks its sender or dismisses it (OD-151; 08 §6). A filed one keeps where it went; a dismissed one keeps nothing but what stops it coming back. |
| Grain | One row per message. |
| Created by | `1501_messages` (`src/main/db/migrations/1500_messages/1501_messages.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | messages |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id`, once filed |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `channel` | TEXT | yes |  | one of `email`, `whatsapp` |  |
| `direction` | TEXT | yes | `'incoming'` | one of `outgoing`, `incoming` | `outgoing` for sent mail read from a mailbox (block 11D). |
| `state` | TEXT | yes | `'held'` | one of `held`, `filed`, `dismissed` |  |
| `source` | TEXT | yes | `'hand'` | one of `hand`, `mailbox`, `whatsapp` |  |
| `outside_id` | TEXT |  |  | unique within its `channel` where not NULL | The Message-ID, or WhatsApp’s own. |
| `sender_name` | TEXT |  |  |  |  |
| `sender_address` | TEXT |  |  | not blank unless `dismissed` | An address or a number, as it came. |
| `sender_key` | TEXT |  |  | not blank unless `dismissed` | `senderKey()`: what matching, remembering and blocking go by. |
| `subject` | TEXT |  |  |  |  |
| `body` | TEXT |  |  | NULL once `filed` | Plain text, at most 100,000 characters, as a communication may have (held by the code), while it is held; then the entry it was filed as has it, alone. |
| `sent_at` | TEXT |  |  |  | instant |
| `delete_on` | TEXT |  |  | a date; set exactly when `state` is `held` |  |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE | Whom it was attached to. |
| `enquiry_id` | INTEGER |  |  | → `enquiries.id` ON DELETE CASCADE | A `filed` message names a client or an enquiry, or, once the enquiry is a client, both. |
| `communication_id` | INTEGER |  |  | → `communications.id` ON DELETE SET NULL |  |
| `enquiry_entry_id` | INTEGER |  |  | → `enquiry_entries.id` ON DELETE SET NULL |  |
| `decided_at` | TEXT |  |  | NULL exactly while `held` | instant |
| `decided_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL; NULL while `held` | NULL when its day decided it. |
| `mailbox_id` | INTEGER |  |  | → `mailboxes.id` ON DELETE SET NULL | The mailbox it was read from. |
| `answers_id` | INTEGER |  |  | → `communications.id` ON DELETE SET NULL | The email of the practice’s that it answers. |
| `waits_for` | TEXT |  |  | NULL, or one of `unknown`, `several`, `folder`, `too_large`, `unreadable` | Why the app didn’t file it by itself; NULL for one added by hand. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |

Indexes: `messages_outside` (UNIQUE on `channel`, `outside_id`, where not NULL), `messages_held` (`sent_at`, where `state` is `held`), `messages_delete` (`delete_on`, where not NULL), `messages_sender` (`channel`, `sender_key`, where `state` is `held`), and one for each reference (partial, where not NULL). A CHECK holds that a `dismissed` message has no sender, subject, text or time.

#### 6.7.12 `message_files` — Files of held messages

| | |
|---|---|
| Purpose | Each file that came with a message: held encrypted, filed to a folder or a stored document, kept encrypted with an enquiry, or refused because it is a program or a script (08 §7.3). |
| Grain | One row per file of a message. |
| Created by | `1501_messages` (`src/main/db/migrations/1500_messages/1501_messages.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | messages |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | through `message_id` |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `message_id` | INTEGER | yes |  | → `messages.id` ON DELETE CASCADE |  |
| `file_name` | TEXT | yes |  | not blank; no slash | As it came, made safe. |
| `size_bytes` | INTEGER | yes |  | ≥ 0 |  |
| `sha256` | TEXT | yes |  | 64 lower-case hex characters |  |
| `state` | TEXT | yes | `'held'` | one of `held`, `kept`, `filed`, `refused` | `held` and `kept` have a file in `documents/.held`; `refused` is a program or a script, which is named and never kept. |
| `category` | TEXT |  |  | NULL, or one of the document categories; required while `kept` | What a `kept` file is stored under once its enquiry is a client. |
| `client_file_id` | INTEGER |  |  | → `client_files.id` ON DELETE SET NULL; only once `filed` | Its record in the folder it was put in, or its sealed one. |
| `part` | TEXT | yes | `'file'` | one of `file`, `email` | `email`: the email itself, as it came. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `message_files_message` (`message_id`), `message_files_client_file` (where not NULL), `message_files_created_by` and `message_files_updated_by` (partial, where not NULL).

#### 6.7.13 `message_senders` — Senders remembered or blocked

| | |
|---|---|
| Purpose | What to do with a sender’s next message: whose client it is, or that it isn’t stored (08 §6). |
| Grain | One row per sender and channel. |
| Created by | `1501_messages` (`src/main/db/migrations/1500_messages/1501_messages.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | messages |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `channel` | TEXT | yes |  | one of `email`, `whatsapp` |  |
| `sender_key` | TEXT | yes |  | not blank; unique within its `channel` |  |
| `shown_as` | TEXT | yes |  | not blank | The address or number as it was written. |
| `rule` | TEXT | yes |  | one of `client`, `blocked` |  |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE; set exactly when `rule` is `client` |  |
| `turned_away` | INTEGER | yes | `0` | ≥ 0; `0` unless `blocked` | Messages of a blocked sender that were not stored. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `message_senders_key` (UNIQUE on `channel`, `sender_key`), `message_senders_client` (where not NULL), `message_senders_created_by` and `message_senders_updated_by` (partial, where not NULL).

#### 6.7.14 `mailboxes` — The practice’s mailboxes

| | |
|---|---|
| Purpose | A mailbox the app reads, and what it is signed in to with (OD-150; 08 §7.1). |
| Grain | One row per mailbox; at most ten, held by the code. |
| Created by | `1502_mailboxes` (`src/main/db/migrations/1500_messages/1502_mailboxes.ts`), with its own pair of instant triggers (OD-9); `1504_microsoft_mailboxes` adds `service` and `account` |
| Owning domain | messages |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `name` | TEXT | yes |  | not blank | What the practice calls it. |
| `address` | TEXT | yes |  | not blank | The email address it is for: one of the practice’s own. |
| `host` | TEXT | yes |  | not blank; with `username`, unique whatever its case |  |
| `port` | INTEGER | yes |  | 1 to 65,535 |  |
| `security` | TEXT | yes |  | one of `tls`, `starttls` | Never without. |
| `username` | TEXT | yes |  | not blank |  |
| `password_enc` | TEXT | yes |  | a sealed value | Sealed with the field keys; never given back. |
| `reads_sent` | INTEGER | yes | `1` | 0 or 1 | Whether its Sent folder is read too. |
| `read_from` | TEXT | yes |  | a date | Nothing sent before it is read. |
| `paused` | INTEGER | yes | `0` | 0 or 1 |  |
| `last_checked_at` | TEXT |  |  |  | instant |
| `last_read_at` | TEXT |  |  |  | instant; when it was last read to the end |
| `problem` | TEXT |  |  |  | What went wrong at the last check, in words; NULL when nothing did. |
| `service` | TEXT | yes | `'imap'` | one of `imap`, `microsoft365` | One at Microsoft 365 has its address as `username`, `graph.microsoft.com` as `host`, and in `password_enc` what Microsoft gave for staying signed in. |
| `account` | TEXT |  |  | not blank | Who signed in at Microsoft; NULL for one read by IMAP. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `mailboxes_account` (UNIQUE on `lower(host)`, `lower(username)`), `mailboxes_created_by` and `mailboxes_updated_by` (partial, where not NULL).

#### 6.7.15 `mailbox_folders` — How far a mailbox is read

| | |
|---|---|
| Purpose | The Inbox and the Sent folder of a mailbox, and the last message read of each (08 §7.2). |
| Grain | One row per folder that has been read. |
| Created by | `1502_mailboxes` (`src/main/db/migrations/1500_messages/1502_mailboxes.ts`), with its own pair of instant triggers (OD-9); `1504_microsoft_mailboxes` adds `mark` |
| Owning domain | messages |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `mailbox_id` | INTEGER | yes |  | → `mailboxes.id` ON DELETE CASCADE |  |
| `role` | TEXT | yes |  | one of `inbox`, `sent`; one of each a mailbox |  |
| `path` | TEXT | yes |  | not empty | Its name on the server. |
| `uid_validity` | TEXT | yes |  | not empty | The server’s own numbering: another value, and the folder is read again from `read_from`. |
| `last_uid` | INTEGER | yes | `0` | ≥ 0 | Read up to and with this number. |
| `mark` | TEXT |  |  | not empty | For a mailbox at Microsoft 365, where to go on: the address the service gave. Its `uid_validity` is `mark` and its `last_uid` 0. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |

Indexes: `mailbox_folders_role` (UNIQUE on `mailbox_id`, `role`).

#### 6.7.16 `communication_files` — Files with messages

| | |
|---|---|
| Purpose | What came or went with a message in a client’s conversation, and the email itself where it is kept (08 §7.3, §7.4). A file’s name stays when the file goes. |
| Grain | One row per file of a message. |
| Created by | `1502_mailboxes` (`src/main/db/migrations/1500_messages/1502_mailboxes.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | comms |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | through `communication_id` → `communications.client_id` |
| Data explorer | everyone who sees the client |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `communication_id` | INTEGER | yes |  | → `communications.id` ON DELETE CASCADE |  |
| `client_file_id` | INTEGER |  |  | → `client_files.id` ON DELETE SET NULL | NULL once the app has no such file. |
| `file_name` | TEXT | yes |  | not blank |  |
| `size_bytes` | INTEGER | yes |  | ≥ 0 |  |
| `part` | TEXT | yes | `'file'` | one of `file`, `email` |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |

Indexes: `communication_files_communication` (`communication_id`), `communication_files_client_file` (where not NULL).

#### 6.7.17 `group_messages` — Group reminders

| | |
|---|---|
| Purpose | One message sent to a group of clients, each with an email of their own (OD-153; 08 §7.5). |
| Grain | One row per group reminder. |
| Created by | `1503_group_messages` (`src/main/db/migrations/1500_messages/1503_group_messages.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | messages |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `channel` | TEXT | yes | `'email'` | one of `email`, `whatsapp` | By WhatsApp from block 11F. |
| `name` | TEXT | yes |  | not blank | Its template’s name, or its subject. |
| `template_key` | TEXT |  |  |  |  |
| `subject` | TEXT |  |  |  |  |
| `body` | TEXT | yes |  | not blank | With its fields. |
| `chosen` | TEXT | yes |  | JSON | The group: the filter a person chose. |
| `state` | TEXT | yes | `'sending'` | one of `sending`, `paused`, `done`, `stopped` |  |
| `paused_for` | TEXT |  |  | NULL, or one of `person`, `closed`, `failing`, `not_ready`, `sender`; there exactly while `paused` |  |
| `started_at` | TEXT | yes |  |  | instant |
| `finished_at` | TEXT |  |  | there exactly once `done` or `stopped` | instant |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `group_messages_open` (`started_at`, partial, where `sending` or `paused`), `group_messages_created_by` and `group_messages_updated_by` (partial, where not NULL). `updated_by` is whoever sends it: the last person who started it or went on with it.

#### 6.7.18 `group_message_clients` — Who a group reminder is for

| | |
|---|---|
| Purpose | What became of each client of a group reminder. |
| Grain | One row per client of each. |
| Created by | `1503_group_messages` (`src/main/db/migrations/1500_messages/1503_group_messages.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | messages |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `group_message_id` | INTEGER | yes |  | → `group_messages.id` ON DELETE CASCADE |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE; once in each group reminder |  |
| `address` | TEXT |  |  | there while its turn is still to come | Where it goes. |
| `subject` | TEXT |  |  |  |  |
| `body` | TEXT |  |  | there while its turn is still to come, NULL once it has gone or never will | What they get, filled in. |
| `state` | TEXT | yes | `'waiting'` | one of `waiting`, `sending`, `sent`, `failed`, `unsure`, `left_out` |  |
| `left_out_for` | TEXT |  |  | one of `by_hand`, `takes_none`, `no_address`, `not_filled`, `not_current`, `stopped`; there exactly while `left_out` |  |
| `problem` | TEXT |  |  |  | Why it couldn’t be sent, in words. |
| `tried_at` | TEXT |  |  |  | instant |
| `communication_id` | INTEGER |  |  | → `communications.id` ON DELETE SET NULL | The email in the client’s conversation. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |

Indexes: `group_message_clients_once` (UNIQUE on `group_message_id`, `client_id`), `group_message_clients_client`, `group_message_clients_communication` (partial, where not NULL).

#### 6.7.19 `group_opt_outs` — Clients who take no group reminders

| | |
|---|---|
| Purpose | The clients left out of every group reminder. Everybody else gets them. |
| Grain | One row per client who takes none. |
| Created by | `1503_group_messages` (`src/main/db/migrations/1500_messages/1503_group_messages.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | messages |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone who sees the client |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE; UNIQUE |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `group_opt_outs_created_by` and `group_opt_outs_updated_by` (partial, where not NULL).

#### 6.7.20 `communication_returns` — Emails that came back

| | |
|---|---|
| Purpose | The emails a mail server said didn’t arrive (08 §7.5). |
| Grain | At most one row per email. |
| Created by | `1503_group_messages` (`src/main/db/migrations/1500_messages/1503_group_messages.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | comms |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | through `communication_id` → `communications.client_id` |
| Data explorer | everyone who sees the client |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `communication_id` | INTEGER | yes |  | → `communications.id` ON DELETE CASCADE; UNIQUE |  |
| `returned_at` | TEXT | yes |  |  | instant; when the app read the report |
| `address` | TEXT |  |  |  | Whom it didn’t reach, where the report says. |
| `reason` | TEXT |  |  |  | In the mail server’s own words. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |

Indexes: none beyond the UNIQUE one.

#### 6.7.21 `client_onboardings` — Onboarding checklists

| | |
|---|---|
| Purpose | The course of a client’s onboarding (OD-155; 08 §9). |
| Grain | One row per checklist; one open for a client at a time. |
| Created by | `1402_onboarding` (`src/main/db/migrations/1400_intake/1402_onboarding.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | intake |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone who sees the client |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE; once while `open` |  |
| `state` | TEXT | yes | `'open'` | one of `open`, `complete`, `overridden`, `ended` |  |
| `started_on` | TEXT | yes |  | a date | UK date |
| `ended_at` | TEXT |  |  | there exactly once it is not `open` | instant |
| `override_reason` | TEXT |  |  | there exactly while `overridden` | Why the client was made active early. |
| `steps_left` | TEXT |  |  | JSON; there exactly while `overridden` | The names of the required steps that were left. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `client_onboardings_open` (UNIQUE on `client_id`, partial, where `open`), `client_onboardings_client`, `client_onboardings_created_by` and `client_onboardings_updated_by` (partial, where not NULL).

#### 6.7.22 `client_onboarding_steps` — Steps of an onboarding checklist

| | |
|---|---|
| Purpose | A step of one checklist, as the practice’s list had it when the checklist started, and how it stands. |
| Grain | One row per step of each. |
| Created by | `1402_onboarding` (`src/main/db/migrations/1400_intake/1402_onboarding.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | intake |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | through `onboarding_id` → `client_onboardings.client_id` |
| Data explorer | everyone who sees the client |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `onboarding_id` | INTEGER | yes |  | → `client_onboardings.id` ON DELETE CASCADE |  |
| `position` | INTEGER | yes |  | 0 or more |  |
| `key` | TEXT | yes |  | not empty; once in each checklist | What the practice’s list knows it by. |
| `label` | TEXT | yes |  | not blank |  |
| `about` | TEXT |  |  |  | What to ask for, or how to check it. |
| `kind` | TEXT | yes |  | one of `hand`, `engagement_letter`, `aml`, `authorisation`, `record` | What settles it. |
| `asked` | TEXT | yes |  | one of `client`, `other`, `practice` | Whom it waits for. |
| `required` | INTEGER | yes | 1 | 0 or 1 |  |
| `expected_days` | INTEGER | yes |  | 1 to 365 |  |
| `waits_for` | TEXT |  |  |  | The key of the step before it. |
| `state` | TEXT | yes | `'outstanding'` | one of `outstanding`, `received`, `verified`, `not_needed` |  |
| `open_since` | TEXT |  |  | a date | UK date; NULL while it waits for another |
| `reason` | TEXT |  |  | only while `not_needed` |  |
| `settled_at` | TEXT |  |  | there exactly while `verified` or `not_needed` | instant |
| `settled_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | NULL when the app read it off the record. |
| `last_asked_on` | TEXT |  |  | a date | UK date |
| `times_asked` | INTEGER | yes | 0 | 0 or more |  |
| `stalled_told_at` | TEXT |  |  |  | instant |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |

Indexes: `client_onboarding_steps_once` (UNIQUE on `onboarding_id`, `key`), `client_onboarding_steps_settled_by` (partial, where not NULL).

#### 6.7.23 `client_onboarding_files` — Files on onboarding steps

| | |
|---|---|
| Purpose | The client’s files that were put on a step. |
| Grain | One row per file on each step. |
| Created by | `1402_onboarding` (`src/main/db/migrations/1400_intake/1402_onboarding.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | intake |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | through `step_id` → `client_onboarding_steps.onboarding_id` |
| Data explorer | everyone who sees the client |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `step_id` | INTEGER | yes |  | → `client_onboarding_steps.id` ON DELETE CASCADE |  |
| `client_file_id` | INTEGER |  |  | → `client_files.id` ON DELETE SET NULL; once on each step |  |
| `file_name` | TEXT | yes |  | not blank | What it was called, for when its record is gone. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `client_onboarding_files_once` (UNIQUE on `step_id`, `client_file_id`, partial, where not NULL), `client_onboarding_files_step` (`step_id`), `client_onboarding_files_client_file` and `client_onboarding_files_created_by` (partial, where not NULL).

#### 6.7.24 `letters` — Proposals and letters

| | |
|---|---|
| Purpose | A proposal, an engagement letter or a professional clearance letter, from its draft to its answer (OD-158; 08 §10). |
| Grain | One row per letter. |
| Created by | `1403_letters` (`src/main/db/migrations/1400_intake/1403_letters.ts`), with its own pair of instant triggers (OD-9) |
| Owning domain | intake |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id`, or through `enquiry_id` → `enquiries.client_id` |
| Data explorer | everyone who sees the client |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `kind` | TEXT | yes |  | one of `proposal`, `engagement`, `clearance`; only a `proposal` without a client |  |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE; exactly one of this and `enquiry_id` |  |
| `enquiry_id` | INTEGER |  |  | → `enquiries.id` ON DELETE CASCADE | NULL once the enquiry is a client, whose letter it then is. |
| `title` | TEXT | yes |  | not blank |  |
| `body` | TEXT | yes |  |  | With its merge fields while a `draft`; as it was made from then on. |
| `plus_vat` | INTEGER | yes | 0 | 0 or 1 | Whether the fees are said to be before VAT. |
| `state` | TEXT | yes | `'draft'` | one of `draft`, `ready`, `sent`, `accepted`, `declined`, `withdrawn`; `declined` only for a proposal | `accepted` reads *Signed* for an engagement letter and *Answered* for a clearance letter. |
| `valid_until` | TEXT |  |  | a date | UK date; a proposal’s |
| `to_name` | TEXT |  |  |  | The previous accountant, for a clearance letter. |
| `to_email` | TEXT |  |  |  |  |
| `to_address` | TEXT |  |  |  |  |
| `made_at` | TEXT |  |  | NULL exactly while a `draft` | instant |
| `client_file_id` | INTEGER |  |  | → `client_files.id` ON DELETE SET NULL | The PDF. |
| `file_name` | TEXT |  |  |  | What it was called, for when its record is gone. |
| `sent_on` | TEXT |  |  | a date; none while `draft` or `ready`, and there from `sent` on, but for one `withdrawn` before it went | UK date |
| `message_id` | TEXT |  |  |  | The Message-ID of the email it went to an enquiry with. |
| `closed_on` | TEXT |  |  | a date; there exactly while `accepted`, `declined` or `withdrawn` | UK date |
| `answer_file_id` | INTEGER |  |  | → `client_files.id` ON DELETE SET NULL | The signed copy, or the answer. |
| `answer_file_name` | TEXT |  |  |  | What it was called. |
| `answer_note` | TEXT |  |  |  | Where it is kept, or a word on it. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Indexes: `letters_client`, `letters_enquiry`, `letters_client_file`, `letters_answer_file`, `letters_message`, `letters_created_by` and `letters_updated_by` (each partial, where not NULL), `letters_open` (on `state`, partial, where `draft`, `ready` or `sent`).

#### 6.7.25 `letter_lines` — Services in a letter

| | |
|---|---|
| Purpose | The services and fees a proposal or an engagement letter lists. |
| Grain | One row per service of each letter. |
| Created by | `1403_letters` (`src/main/db/migrations/1400_intake/1403_letters.ts`) |
| Owning domain | intake |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | through `letter_id` → `letters.client_id` |
| Data explorer | everyone who sees the client |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `letter_id` | INTEGER | yes |  | → `letters.id` ON DELETE CASCADE |  |
| `position` | INTEGER | yes |  | 0 or more; once in each letter |  |
| `service` | TEXT | yes |  | not empty | One of the services in `src/shared/domain/clients.ts`. |
| `label` | TEXT | yes |  | not blank | What the letter calls it. |
| `about` | TEXT | yes | `''` |  | What it includes. |
| `frequency` | TEXT | yes |  | one of `one_off`, `weekly`, `monthly`, `quarterly`, `annual` |  |
| `fee_pence` | INTEGER |  |  | 0 or more | NULL for a fee still to be agreed. |

Indexes: `letter_lines_order` (UNIQUE on `letter_id`, `position`).

### 6.8 References and access

Every other reference a client is known by, agent authorisations, permissions and stored logins, what HMRC last said about each authorisation, and the authorisation requests sent through HMRC. (8 tables: `client_identifiers`, `agent_authorisations`, `credential_consents`, `credential_vault`, `credential_secrets`, `vault_keys`, `hmrc_relationships`, `hmrc_invitations`.)

#### 6.8.1 `client_identifiers` — Further references

| | |
|---|---|
| Purpose | CIS, EORI, TRS, CGT property account, SDLT, charity and every other reference beyond the client record, each checked by its own rule. |
| Grain | One row per reference. |
| Created by | `0901_references` (`src/main/db/migrations/0900_references/0901_references.ts`); triggers `client_identifiers_instant_insert` and `client_identifiers_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | references |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `kind` | TEXT | yes |  | not empty |  |
| `value` | TEXT | yes |  | 1–200 characters after trimming |  |
| `issuer` | TEXT |  |  |  |  |
| `context` | TEXT |  |  |  |  |
| `issued_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `valid_to` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `status` | TEXT | yes | `'active'` | one of `active`, `closed` |  |
| `note_verdict` | TEXT |  |  | one of `invalid`, `unusual` (or null) |  |
| `note` | TEXT |  |  |  |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- `UNIQUE (client_id, kind, value)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `client_identifiers_client` | client_id |  |  | A client's references. |
| `client_identifiers_value` | value |  |  | "Whose reference is this?" look-up by value. |
| `sqlite_autoindex_client_identifiers_1` | client_id, kind, value | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.8.2 `agent_authorisations` — Agent authorisations

| | |
|---|---|
| Purpose | Whether the practice is authorised for each tax, how, the dates, and whether a posted code is waiting. One row per client per tax service. The code HMRC posted is sealed under the vault key until the authorisation is active, and is hidden from the Data explorer. |
| Grain | One row per tax service per client. |
| Created by | `0901_references` (`src/main/db/migrations/0900_references/0901_references.ts`); triggers `agent_authorisations_instant_insert` and `agent_authorisations_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | references |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only); hidden columns: `code_enc`, `code_key_version` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `service` | TEXT | yes |  | not empty |  |
| `method` | TEXT |  |  | one of `asa_request`, `online_code`, `form_64_8`, `auth_code`, `other` (or null) |  |
| `status` | TEXT | yes | `'not_requested'` | one of `not_requested`, `requested`, `code_posted`, `active`, `expired`, `removed` |  |
| `requested_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `code_posted_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `code_received_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `authorised_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `expires_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `removed_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `code_enc` | TEXT |  |  | vault-sealed value `vault<n>:…` (or null) | The code HMRC posted, sealed under the vault key, until the authorisation is active. **vault-sealed** (AES-256-GCM under the vault key, AAD `aeterna-vault:code:<id>`, `src/main/references/vault.ts:222`); hidden in the Data explorer |
| `code_key_version` | INTEGER |  |  | → `vault_keys.version` ON DELETE NO ACTION | passphrase version that sealed `code_enc`; hidden in the Data explorer |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- `UNIQUE (client_id, service)`
- A sealed code always names the key version that sealed it, and vice versa. `CHECK ((code_enc IS NULL) = (code_key_version IS NULL))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it. |
| `code_key_version` | `vault_keys.version` | NO ACTION | NO ACTION | Names the passphrase version that sealed the code. NO ACTION: a passphrase change reseals every code before deleting older `vault_keys` rows (`vault.ts:436`–`:444`). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `agent_authorisations_waiting` | status, expires_on |  |  | Authorisations waiting or expiring (`waitingAuthorisations()`, `authorisationNotices()`). |
| `sqlite_autoindex_agent_authorisations_1` | client_id, service | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.8.3 `credential_consents` — Permission to hold sign-ins

| | |
|---|---|
| Purpose | Each client’s permission for the practice to hold their government sign-in, and when it was withdrawn. History kept: at most one active (unwithdrawn) permission per client (`credential_consents_one_active`). A record the practice must keep (no CASCADE). |
| Grain | One row per permission given (history kept). |
| Created by | `0901_references` (`src/main/db/migrations/0900_references/0901_references.ts`); triggers `credential_consents_instant_insert` and `credential_consents_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `recorded_at`, `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | references |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE NO ACTION | No CASCADE: a client's permission record is kept. |
| `given_on` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `method` | TEXT | yes |  | one of `signed_agreement`, `engagement_letter`, `email`, `in_person`, `other` |  |
| `evidence` | TEXT |  |  |  |  |
| `scope` | TEXT |  |  |  |  |
| `notes` | TEXT |  |  |  |  |
| `recorded_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION | Who recorded it (they can't be removed from the practice while this names them). |
| `recorded_at` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `withdrawn_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `withdrawn_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `created_at` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- A withdrawal always names who recorded it. `CHECK ((withdrawn_on IS NULL) = (withdrawn_by IS NULL))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | NO ACTION | NO ACTION | Kept record: blocks deleting the client (`references.consents` delete check). |
| `recorded_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `withdrawn_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `credential_consents_client` | client_id |  |  | A client's permission history; delete check `references.consents`. |
| `credential_consents_one_active` | client_id | yes | `withdrawn_on IS NULL` | Enforces at most one active permission per client (UNIQUE partial). |

#### 6.8.4 `credential_vault` — Stored logins

| | |
|---|---|
| Purpose | Portal logins for clients and the practice. Their secrets are sealed in a separate table that is never shown here. `owner` is `client` (with `client_id`) or `practice` (without). |
| Grain | One row per login. |
| Created by | `0901_references` (`src/main/db/migrations/0900_references/0901_references.ts`); triggers `credential_vault_instant_insert` and `credential_vault_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | references |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` (nullable) |
| Data explorer | everyone (staff: their clients' rows only) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `owner` | TEXT | yes |  | one of `client`, `practice` |  |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE |  |
| `kind` | TEXT | yes | `'other'` | one of `government_sign_in`, `other` |  |
| `platform` | TEXT | yes |  | 1–120 characters after trimming |  |
| `login_id` | TEXT |  |  |  |  |
| `url` | TEXT |  |  |  |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- A client login has a client; a practice login has none. `CHECK ((owner = 'client') = (client_id IS NOT NULL))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | A client's stored logins go with it; withdrawal of permission also deletes them at once (`vault.ts:1`). |
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `credential_vault_client` | client_id |  | `client_id IS NOT NULL` | A client's stored logins. |
| `credential_vault_kind` | kind |  |  | Government sign-ins versus other logins. |

#### 6.8.5 `credential_secrets` — Stored secrets

| | |
|---|---|
| Purpose | The sealed secrets of stored logins (passwords, recovery words, backup codes). Never shown; opened one at a time from Stored logins, with every reveal recorded. Each secret sealed on its own under the vault key, bound to its login, field and label; `key_version` names the passphrase version that sealed it. |
| Grain | One row per secret of a login. |
| Created by | `0901_references` (`src/main/db/migrations/0900_references/0901_references.ts`); triggers `credential_secrets_instant_insert` and `credential_secrets_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `last_revealed_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | references |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `credential_id` | INTEGER | yes |  | → `credential_vault.id` ON DELETE CASCADE |  |
| `field` | TEXT | yes |  | one of `password`, `recovery_word`, `backup_codes`, `memorable_info`, `pin`, `other` |  |
| `label` | TEXT | yes | `''` | at most 60 characters |  |
| `secret_enc` | TEXT | yes |  | vault-sealed value `vault<n>:…` | **vault-sealed** (AAD `aeterna-vault:secret:<credential_id>:<field>:<label>`, `vault.ts:216`) |
| `key_version` | INTEGER | yes |  | → `vault_keys.version` ON DELETE NO ACTION | passphrase version that sealed it |
| `reveal_count` | INTEGER | yes | `0` | ≥ 0 |  |
| `last_revealed_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `last_revealed_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- `UNIQUE (credential_id, field, label)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `credential_id` | `credential_vault.id` | CASCADE | NO ACTION | Secrets are part of their login. |
| `key_version` | `vault_keys.version` | NO ACTION | NO ACTION | As above. |
| `last_revealed_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `credential_secrets_credential` | credential_id |  |  | A login's secrets. |
| `sqlite_autoindex_credential_secrets_1` | credential_id, field, label | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.8.6 `vault_keys` — Vault key settings

| | |
|---|---|
| Purpose | How the vault key is derived from the passphrase, and a check value: one row per passphrase version, holding the scrypt parameters, salt and an HMAC verifier. Never the key or the passphrase (`src/main/references/vault.ts:1`). |
| Grain | One row per vault key version. |
| Created by | `0901_references` (`src/main/db/migrations/0900_references/0901_references.ts`); triggers `vault_keys_instant_insert` and `vault_keys_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | references |
| STRICT | yes |
| Primary key | `version` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `version` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `kdf` | TEXT | yes |  | always `scrypt` |  |
| `salt` | TEXT | yes |  |  |  |
| `n` | INTEGER | yes |  |  |  |
| `r` | INTEGER | yes |  |  |  |
| `p` | INTEGER | yes |  |  |  |
| `verifier` | TEXT | yes |  |  |  |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `created_at` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

_None beyond the primary key._

#### 6.8.7 `hmrc_relationships` — HMRC relationships

| | |
|---|---|
| Purpose | What HMRC last said about the practice's authorisation for a client and a tax service (07 §27.2 row 1212, §26.2 item 6, §27.1): the state, when it was last checked and last answered well, when to check again, who confirmed that the business HMRC returns is this client, when, and for which number (OD-49; the number as a keyed fingerprint, OD-72 (b)), and whether the row feeds the client's deadlines (the pilot list, `hmrc.feedsDeadlines = 'pilot'`, OD-47). Written by the Agent Authorisation checks (Phase 8); changes are passed to `agent_authorisations` (§6.8.2). It keeps a keyed HMAC of the identifier checked, and of the identifier the identity was confirmed for, never the VRN or NINO itself. |
| Grain | One row per client, service and connection (agent services account), in one environment. |
| Created by | `1212_hmrc_relationships` (`src/main/db/migrations/1200_integrations/1212_hmrc_relationships.ts`, P8.21); altered by `1231_hmrc_identity_fp` (`1231_hmrc_identity_fp.ts`, P8.59i, OD-72 (b): adds `identity_confirmed_fp` and the triggers below, and moves the `hmrc` settings map `identity_confirmations` into the column); triggers `hmrc_relationships_instant_insert` and `hmrc_relationships_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `last_attempt_at`, `last_good_at`, `identity_confirmed_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers; hidden columns: `identifier_fp`, `identity_confirmed_fp` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `service` | TEXT | yes |  | one of `MTD-VAT`, `MTD-IT` | HMRC's service names in the Agent Authorisation API. |
| `connection_id` | INTEGER |  |  | → `hmrc_connections.id` ON DELETE SET NULL | The agent services account the state was read through (§26.2 item 6). Null once that connection is removed. |
| `identifier_fp` | TEXT |  |  | null or 64 lower-case hex digits | A keyed HMAC of the VRN or NINO checked, never a plain hash (a 9-digit VRN could be brute-forced) and never the identifier; the format refuses a VRN or NINO typed in. When it no longer matches the client's current identifier, the feed stops (§27.1). Hidden in the Data explorer. |
| `agent_type` | TEXT |  |  | one of `main`, `supporting` (or null) | Found by checking with `agentType=main`, then `supporting`; null until known. |
| `state` | TEXT | yes | `'unknown'` | one of `unknown`, `ok`, `not_authorised`, `not_enrolled`, `insolvent`, `not_found`, `invalid_identifier`, `missing_identifier`, `no_obligations`, `shared_identifier` | `shared_identifier`: the VRN is held by more than one live client (OD-49). |
| `state_since` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed); when the state took its current value. |
| `last_attempt_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `last_good_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed); the last usable answer from HMRC. |
| `next_check_after` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed); not checked again before then (backoff, or the next look). |
| `failures_in_a_row` | INTEGER | yes | `0` | ≥ 0 |  |
| `last_error_code` | TEXT |  |  | null or not empty | HMRC's error `code` of the last failure. |
| `identity_confirmed_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who confirmed that the business HMRC returns for the number is this client. |
| `identity_confirmed_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed); kept when the person is removed. |
| `identity_confirmed_fp` | TEXT |  |  | null or 64 lower-case hex digits | The fingerprint of the identifier the confirmation in `identity_confirmed_by` and `_at` was given for: the same keyed HMAC as `identifier_fp`, never the VRN or NINO. Null until a person confirms. The row is confirmed for the number it holds now exactly when `identity_confirmed_fp = identifier_fp`, so a changed number needs a new confirmation (07 §27.1). Added by `1231_hmrc_identity_fp`. Hidden in the Data explorer. |
| `feeds_deadlines` | INTEGER | yes | `0` | 0 or 1 | The pilot list (OD-47); shown as yes/no. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- `UNIQUE (client_id, service, connection_id)`. SQLite counts nulls as distinct, so rows whose connections were removed may stand side by side until they are checked again.
- With no fingerprint the state is `unknown` or `missing_identifier`, and `missing_identifier` never has one.
- A confirmer implies a confirmation time (`identity_confirmed_by IS NULL OR identity_confirmed_at IS NOT NULL`); the time stays when the person is removed.
- Nothing feeds deadlines before its identity is confirmed (`feeds_deadlines = 0 OR identity_confirmed_at IS NOT NULL`).
- The rules that tie the confirmation to its fingerprint span columns, and 1212 is released (a CHECK across columns can't be added without rebuilding the table), so triggers hold them for new writes (below).
- The table never references `deadlines` (07 §27.2: integrations reference deadlines only `ON DELETE SET NULL`).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |
| `connection_id` | `hmrc_connections.id` | SET NULL | NO ACTION | What HMRC said stays until the client is checked through another connection. |
| `identity_confirmed_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `hmrc_relationships_confirmed_by` | identity_confirmed_by |  | `identity_confirmed_by IS NOT NULL` | Removing a person clears the link by index (R-11). |
| `hmrc_relationships_connection` | connection_id |  |  | Removing a connection clears the link by index (R-11). |
| `hmrc_relationships_due` | environment, service, next_check_after |  |  | The clients due for a check in this environment. |
| `sqlite_autoindex_hmrc_relationships_1` | client_id, service, connection_id | yes (from UNIQUE) |  | Enforces one row per client, service and connection; also serves a client's rows and the CASCADE on client delete. |

Triggers (`1231_hmrc_identity_fp`, OD-72 (b)):

| Trigger | When | What it does |
|---|---|---|
| `hmrc_relationships_identity_fp_insert` | BEFORE INSERT, a confirmation time with no fingerprint on a row with no `identifier_fp` | Refuses: "An HMRC identity confirmation needs the fingerprint of the number it was given for." |
| `hmrc_relationships_identity_fp_time` | BEFORE UPDATE OF `identity_confirmed_at`, the same case | Refuses, with the same message. |
| `hmrc_relationships_identity_fp_clear` | BEFORE UPDATE OF `identity_confirmed_fp`, the fingerprint cleared while a confirmation time stands | Refuses, with the same message; clearing both together is allowed. |
| `hmrc_relationships_identity_fp_insert_fill` | AFTER INSERT, a confirmation time with no fingerprint | Fills `identity_confirmed_fp` from the row's `identifier_fp`: a time written alone confirms the number the row holds. |
| `hmrc_relationships_identity_fp_time_fill` | AFTER UPDATE OF `identity_confirmed_at`, a time written with the fingerprint left as it was | Fills `identity_confirmed_fp` from the row's `identifier_fp`; a fingerprint written in the same statement is kept. |
| `hmrc_relationships_feed_insert` | BEFORE INSERT with `feeds_deadlines = 1`, unless the row is confirmed for the number it holds | Refuses: "HMRC can’t feed a client’s deadlines before its identity is confirmed for the number it has now." |
| `hmrc_relationships_feed_update` | BEFORE UPDATE OF `feeds_deadlines` from 0 to 1, unless `identity_confirmed_fp = identifier_fp` | Refuses, with the same message. A number that changes later leaves the row on the pilot list; it feeds nothing until it is confirmed again, which the fact source checks on every read. |

What the migration did to existing data: each entry of the `hmrc` settings map `identity_confirmations` (`"<environment>:<clientId>:<service>"` to the fingerprint) was copied to that client's confirmed rows of that environment and service, and the map was removed. An entry with no confirmed row was dropped, and a confirmed row the map had no fingerprint for lost its confirmation and its place on the pilot list, so the client is asked again before HMRC feeds its deadlines. The migration logs the three counts.

#### 6.8.8 `hmrc_invitations` — HMRC authorisation requests

| | |
|---|---|
| Purpose | Every authorisation request the practice has sent a client through HMRC's Agent Authorisation API (07 §27.2 row 1213, §25.1, §30.4): HMRC's id, the service and agent type asked for, the agent services account it was sent from, its status as HMRC last gave it, the client's link and the date it expires. HMRC lists requests for 30 days only; the CRM keeps every row, so the request tracker has the whole history. |
| Grain | One row per request HMRC created, in one environment. |
| Created by | `1213_hmrc_invitations` (`src/main/db/migrations/1200_integrations/1213_hmrc_invitations.ts`, P8.22); triggers `hmrc_invitations_instant_insert` and `hmrc_invitations_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the two never mix. |
| `invitation_id` | TEXT | yes |  | 1 to 64 letters and digits; UNIQUE with `environment` | HMRC's id for the request (from the `Location` header or HMRC's list). |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE | HMRC data is deleted with the client (07 §26.6). |
| `service` | TEXT | yes |  | one of `MTD-VAT`, `MTD-IT` | HMRC's service names in the Agent Authorisation API. |
| `agent_type` | TEXT | yes | `'main'` | one of `main`, `supporting` | A supporting agent exists for Income Tax only (table CHECK). |
| `connection_id` | INTEGER |  |  | → `hmrc_connections.id` ON DELETE SET NULL | The agent services account the request was sent from. Null once that connection is removed. |
| `status` | TEXT | yes | `'pending'` | one of `pending`, `accepted`, `rejected`, `expired`, `cancelled`, `deauthorised`, `partialauth` | HMRC's status, lower-cased (`Partialauth`: an Income Tax client accepted but is not yet signed up for MTD). |
| `client_link` | TEXT |  |  | null or an `https://` address | HMRC's `clientActionUrl`: the page the client opens to accept. |
| `expires_on` | TEXT | yes |  | real calendar date `YYYY-MM-DD` (`dateCheck`) | 21 days after the request was made; the dialog's "Expires on {date}". |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- `UNIQUE (environment, invitation_id)`: one row per HMRC request, so a recovered request (`DUPLICATE_AUTHORISATION_REQUEST`, §30.4) updates its row instead of adding one.
- `CHECK (service = 'MTD-IT' OR agent_type = 'main')`: VAT requests are always for the main agent.
- No known fact (VRN, VAT registration date, NINO, postcode) is stored here.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |
| `connection_id` | `hmrc_connections.id` | SET NULL | NO ACTION | The history outlives a removed connection. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `hmrc_invitations_client` | client_id, created_at |  |  | A client's requests in order; the CASCADE on client delete. |
| `hmrc_invitations_connection` | connection_id |  |  | Removing a connection clears the link by index (R-11). |
| `hmrc_invitations_status` | environment, status, expires_on |  |  | The requests still open, to look at again and count down. |
| `sqlite_autoindex_hmrc_invitations_1` | environment, invitation_id | yes (from UNIQUE) |  | Enforces one row per HMRC request. |

### 6.9 The practice

The firm itself, its references, the people who sign in, the licence, the HMRC connections, the HMRC API log, the HMRC sync's run ledger, its per-client results, HMRC's raw responses and the people's optional second factors. (12 tables: `firm`, `practice_identifiers`, `users`, `invites`, `licence_keys`, `licence_state`, `hmrc_connections`, `hmrc_api_log`, `hmrc_sync_runs`, `hmrc_sync_client_results`, `hmrc_snapshots`, `user_totp`.)

#### 6.9.1 `firm` — The firm

| | |
|---|---|
| Purpose | The firm’s name, address, contact details and its own tax references. Exactly one row once set up (`CHECK (id = 1)`). |
| Grain | One row per firm. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); triggers `firm_instant_insert` and `firm_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | auth |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias); always 1 (single-row table) |  |
| `name` | TEXT | yes |  | not blank |  |
| `trading_name` | TEXT |  |  |  |  |
| `address_line1` | TEXT |  |  |  |  |
| `address_line2` | TEXT |  |  |  |  |
| `town` | TEXT |  |  |  |  |
| `county` | TEXT |  |  |  |  |
| `postcode` | TEXT |  |  |  |  |
| `country` | TEXT | yes | `'United Kingdom'` |  |  |
| `email` | TEXT |  |  |  |  |
| `phone` | TEXT |  |  |  |  |
| `website` | TEXT |  |  |  |  |
| `company_number` | TEXT |  |  |  |  |
| `vat_number` | TEXT |  |  |  |  |
| `utr` | TEXT |  |  |  |  |
| `paye_ref` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

_None beyond the primary key._

#### 6.9.2 `practice_identifiers` — Practice references

| | |
|---|---|
| Purpose | Agent codes, the agent reference number, AML supervision, ICO, professional body, insurance, ACSP and the firm’s other references, with renewal dates. |
| Grain | One row per reference. |
| Created by | `0901_references` (`src/main/db/migrations/0900_references/0901_references.ts`); triggers `practice_identifiers_instant_insert` and `practice_identifiers_instant_update` added by `0902_instant_shape` (`src/main/db/migrations/0900_references/0902_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | references |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `kind` | TEXT | yes |  | not empty |  |
| `value` | TEXT | yes |  | 1–200 characters after trimming |  |
| `issuer` | TEXT |  |  |  |  |
| `context` | TEXT |  |  |  |  |
| `issued_on` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `renewal_due` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `valid_to` | TEXT |  |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `note_verdict` | TEXT |  |  | one of `invalid`, `unusual` (or null) | 'invalid' or 'unusual' with the sentence, when the value doesn't pass its check. |
| `note` | TEXT |  |  |  |  |
| `notes` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Table constraints:

- `UNIQUE (kind, value)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `created_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `practice_identifiers_renewal` | renewal_due |  | `renewal_due IS NOT NULL` | Renewal countdowns and reminders. |
| `sqlite_autoindex_practice_identifiers_1` | kind, value | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.9.3 `users` — People who sign in

| | |
|---|---|
| Purpose | Everyone who can sign in, with their role, last sign-in and sign-out time. Passwords are stored only as scrypt hashes and never shown. A person is never deleted while clients or past work are under them; access is turned off instead (0001 comment; `src/main/auth/person-links.ts`). |
| Grain | One row per person with a sign-in. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); altered by `0101_people` (adds `idle_minutes`); triggers `users_instant_insert` and `users_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `locked_at`, `last_sign_in_at`, `password_changed_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | auth |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners; hidden columns: `password_hash` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `username` | TEXT | yes |  | 3–64 characters; UNIQUE; case-insensitive (NOCASE) |  |
| `name` | TEXT | yes |  | not blank |  |
| `email` | TEXT |  |  |  |  |
| `role` | TEXT | yes |  | one of `partner`, `manager`, `staff` |  |
| `password_hash` | TEXT |  |  |  | scrypt$N$r$p$salt$hash; null until the person sets a password from an invite. hidden in the Data explorer; no channel response type carries it |
| `active` | INTEGER | yes | `1` | boolean 0 or 1 |  |
| `must_change_password` | INTEGER | yes | `0` | boolean 0 or 1 |  |
| `failed_sign_ins` | INTEGER | yes | `0` | ≥ 0 |  |
| `locked_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `last_sign_in_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `password_changed_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `idle_minutes` | INTEGER |  |  | 1–1440 (or null) | null: the practice's setting (`settings` auth / idleMinutes) Added by `0101_people`. |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `created_by` | `users.id` | SET NULL | NO ACTION | Self-reference stamp; cleared if the creator is removed. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | Self-reference stamp. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_users_1` | username | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |
| `users_role` | role |  | `active = 1` | Active people by role (audiences, pickers). |

#### 6.9.4 `invites` — Invitations

| | |
|---|---|
| Purpose | Single-use, expiring invitations to join the practice, where only the token's hash is stored. `accepted_at` and `cancelled_at` are mutually exclusive. |
| Grain | One row per invitation. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); altered by `0101_people` (adds index `invites_open`); triggers `invites_instant_insert` and `invites_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `expires_at`, `accepted_at`, `cancelled_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | auth |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `token_hash` | TEXT | yes |  | UNIQUE | hash of the single-use token; the token itself is not stored |
| `name` | TEXT | yes |  | not blank |  |
| `email` | TEXT |  |  |  |  |
| `username` | TEXT |  |  | case-insensitive (NOCASE) |  |
| `role` | TEXT | yes |  | one of `partner`, `manager`, `staff` |  |
| `invited_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `expires_at` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `accepted_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `accepted_user_id` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `cancelled_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `cancelled_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- An invitation is not both accepted and cancelled. `CHECK (accepted_at IS NULL OR cancelled_at IS NULL)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `invited_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `accepted_user_id` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |
| `cancelled_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `invites_open` | expires_at |  | `accepted_at IS NULL AND cancelled_at IS NULL` | Finding open invitations (0101 comment). |
| `sqlite_autoindex_invites_1` | token_hash | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.9.5 `licence_keys` — Licence keys

| | |
|---|---|
| Purpose | Every licence key entered on this PC: the firm it names, the term it covers and when it was entered. The record of keys entered. The keys themselves live in the sealed state. |
| Grain | One row per key entered on this PC. |
| Created by | `0201_licence` (`src/main/db/migrations/0200_licence/0201_licence.ts`); triggers `licence_keys_instant_insert` and `licence_keys_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `entered_at`, `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | licence |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `key_id` | TEXT | yes |  | `<signing key id>:<serial>`, digits each side; UNIQUE | '<signing key id>:<serial>', as the key itself carries them. |
| `serial` | TEXT | yes |  | not empty |  |
| `kind` | TEXT | yes |  | one of `term`, `clock_reset` |  |
| `firm` | TEXT | yes |  |  |  |
| `term` | TEXT | yes |  |  |  |
| `issued_on` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `starts_on` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `valid_until` | TEXT | yes |  | civil date `YYYY-MM-DD` that is a real calendar date (or null) |  |
| `machine_bound` | INTEGER | yes | `0` | boolean 0 or 1 |  |
| `entered_at` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `entered_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `entered_by_name` | TEXT |  |  |  | Kept as it was, so the history still names a person who has since been removed. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `entered_by` | `users.id` | SET NULL | NO ACTION | Cleared if the person goes; `entered_by_name` keeps the name. A person-link check (`licence.keys`) still refuses removal while keys name them. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `licence_keys_entered` | entered_at |  |  | Key history on the Licence screen. |
| `sqlite_autoindex_licence_keys_1` | key_id | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.9.6 `licence_state` — Licence state

| | |
|---|---|
| Purpose | The sealed trial and licence state, so winding the clock back adds nothing. Written only by the licence service; one of several sealed copies of the licence markers, each HMAC-sealed to this PC (`src/main/licence/store.ts:1`). An edited copy fails its seal and counts for nothing. |
| Grain | One row per sealed licence record. |
| Created by | `0201_licence` (`src/main/db/migrations/0200_licence/0201_licence.ts`); triggers `licence_state_instant_insert` and `licence_state_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | licence |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias); always 1 (single-row table) |  |
| `sealed` | TEXT | yes |  | valid JSON | HMAC-sealed marker document (`src/main/licence/store.ts`) |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

_None._

Indexes:

_None beyond the primary key._

#### 6.9.7 `hmrc_connections` — HMRC connections

| | |
|---|---|
| Purpose | Each HMRC agent services account the practice has connected (07 §26.2 item 4, §27.2 row 1210): the ARN, the scopes HMRC granted, the sealed refresh token, the 18-month grant, its status, who connected it and the refresh lease. The access token is never stored: it stays in memory (§26.2). |
| Grain | One row per agent services account per environment; several accounts allowed (§26.2 item 6). |
| Created by | `1210_hmrc_connections` (`src/main/db/migrations/1200_integrations/1210_hmrc_connections.ts`, P8.5); triggers `hmrc_connections_instant_insert` and `hmrc_connections_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `granted_at`, `grant_expires_at`, `last_refreshed_at`, `refresh_lease_started_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners; `refresh_token_enc` hidden |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production`; UNIQUE with `arn` | Every HMRC table carries it and every query filters on it (§26.5). |
| `arn` | TEXT | yes |  | a capital letter, `ARN` and seven digits (`GLOB '[A-Z]ARN[0-9]…'`); UNIQUE with `environment` | The agent reference number. |
| `scopes` | TEXT | yes |  | not empty | The granted `scope` string, space-separated, as HMRC returned it. |
| `refresh_token_enc` | TEXT |  |  | sealed `v<n>:…` (`encryptedCheck`), or null | field-crypto, context `hmrc_connections.refresh_token`. Single use: replaced at every refresh. Required while `status` is `connected`. |
| `granted_at` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed); the start of the 18-month countdown. |
| `grant_expires_at` | TEXT | yes |  | later than `granted_at` | instant; `granted_at` + 18 months. |
| `last_refreshed_at` | TEXT |  |  |  | instant (not CHECKed). |
| `status` | TEXT | yes | `'connected'` | one of `connected`, `needs_reconnect`, `disconnected` | `needs_reconnect` after `invalid_grant` or a lost rotation (§26.3, §28). |
| `connected_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who connected the account. |
| `refresh_lease_owner` | TEXT |  |  | null or not empty; null exactly when `refresh_lease_started_at` is | Which PC and process holds the refresh lease. |
| `refresh_lease_started_at` | TEXT |  |  |  | instant; when the lease was taken, so a stale one can be broken. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table rules: the lease's two columns are both set or both null; a `connected` row always holds a refresh token; one row per (`environment`, `arn`).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `connected_by` | `users.id` | SET NULL | NO ACTION | A stamp: the connection outlives the person who made it. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `hmrc_connections_connected_by` | connected_by |  |  | Removing a person: the SET NULL finds their connections by index instead of scanning the table (R-11, `tests/main/schema-fk-index.test.ts`). |
| `hmrc_connections_status` | environment, status |  |  | The current environment's connections by status (the refresh and the reconnect banner). |
| `sqlite_autoindex_hmrc_connections_1` | environment, arn | yes (from UNIQUE) |  | Enforces one row per account per environment; also serves look-ups by its leading column(s). |

#### 6.9.8 `hmrc_api_log` — HMRC API log

| | |
|---|---|
| Purpose | Every HTTP attempt made to HMRC (07 §26.3, §27.2 row 1211): what was called, how it ended and how long it took, for Diagnostics, the reconciliation report and an answer to HMRC. Written by `HmrcClient` (P8.11) on every attempt, whatever the outcome. It never keeps a token, a body, a period key, a VRN or a NINO. |
| Grain | One row per HTTP attempt; a retried call has one row per try (`attempt`). |
| Created by | `1211_hmrc_api_log` (`src/main/db/migrations/1200_integrations/1211_hmrc_api_log.ts`, P8.10); triggers `hmrc_api_log_instant_insert` and `hmrc_api_log_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `requested_at`, `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers |
| Retention | 24 months (OD-44): rows older than that are deleted by age; rows are never changed. |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5. |
| `requested_at` | TEXT | yes |  |  | instant, ISO 8601 UTC (not CHECKed); when the attempt was sent. |
| `run_id` | INTEGER |  |  | none (by value) | The sync run that made the call, if any (`hmrc_sync_runs.id`). No foreign key: 1211 was released before `hmrc_sync_runs` (1221) existed, and a released migration is never edited. |
| `connection_id` | INTEGER |  |  | → `hmrc_connections.id` ON DELETE SET NULL | The agent services account used; null for a call with no user token. |
| `user_id` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who started it; always null for `BATCH_PROCESS_DIRECT`. |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE SET NULL | The client the call was about, if any. |
| `api` | TEXT | yes |  | not empty | HMRC's API name (`vat`, `agent-authorisation`, …; `HmrcApi` in `integrations/hmrc/config.ts`). |
| `api_version` | TEXT | yes |  | not empty | The version pinned in the `Accept` header. |
| `method` | TEXT | yes |  | one of `GET`, `POST`, `PUT`, `DELETE` |  |
| `path_template` | TEXT | yes |  | starts with `/`; no run of six or more digits | The path with identifiers as placeholders (`/organisations/vat/{vrn}/obligations`); the digit rule refuses a filled-in VRN or NINO. |
| `status` | INTEGER |  |  | null or 100–599 | Null when no response came (network error or the 30 s timeout). |
| `error_code` | TEXT |  |  | null or not empty | HMRC's error `code` (§25.3). |
| `correlation_id` | TEXT |  |  | null or not empty | HMRC's `X-CorrelationId`, when sent. |
| `duration_ms` | INTEGER | yes |  | ≥ 0 |  |
| `attempt` | INTEGER | yes | `1` | ≥ 1 | 1 for the first try, then one more for each retry of the same call (§26.3). |
| `connection_method` | TEXT | yes |  | one of `DESKTOP_APP_DIRECT`, `BATCH_PROCESS_DIRECT` | The fraud-prevention connection method (§26.4). |
| `omitted_headers` | TEXT | yes | `'[]'` | a JSON array | The fraud-prevention header names left out or sent empty. |
| `deprecation` | TEXT |  |  |  | HMRC's `Deprecation` header, as sent. |
| `sunset` | TEXT |  |  |  | HMRC's `Sunset` header, as sent. |
| `test_scenario` | TEXT |  |  | null or not empty; only in the sandbox | `Gov-Test-Scenario`. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table rules: a test scenario only in the sandbox; a batch call has no person.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `connection_id` | `hmrc_connections.id` | SET NULL | NO ACTION | The log outlives a removed connection. |
| `user_id` | `users.id` | SET NULL | NO ACTION | The log outlives the person. |
| `client_id` | `clients.id` | SET NULL | NO ACTION | Like the audit log, the record of calls made stays when a client is deleted; it holds no identifier of theirs. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `hmrc_api_log_client` | client_id |  |  | Deleting a client clears the link by index (R-11). |
| `hmrc_api_log_connection` | connection_id |  |  | Removing a connection clears the link by index (R-11). |
| `hmrc_api_log_requested` | environment, requested_at |  |  | Diagnostics' latest calls, and the 24-month pruning. |
| `hmrc_api_log_run` | run_id |  | `run_id IS NOT NULL` | A run's calls, for the reconciliation report. |
| `hmrc_api_log_user` | user_id |  |  | Removing a person clears the link by index (R-11). |

#### 6.9.9 `hmrc_sync_runs` — HMRC sync runs

| | |
|---|---|
| Purpose | The HMRC sync's run ledger (07 §27.2 row 1221, §27.1, §27.5, §28): one row per look of `integrations.hmrcSync`, and one row per plan the circuit breaker held for a trigger that is not the sync (§27.1: "a plan held there is recorded in the ledger with its trigger"). A look is written at its start as `running`, its heartbeat is moved on every 30 seconds, and it is finished in `finally`. A row left `running` with a stale heartbeat (the app quit mid-run) is marked `interrupted` at the next start and is not reported as a problem (§28). It feeds the sync status, the catch-up at start (§27.5), the reconciliation report and shadow mode (§29.4). It holds **no client, identifier, period key or token**; the per-client detail is `hmrc_sync_client_results` (1222). |
| Grain | One row per sync run (a look, or a held non-sync plan), in one environment. |
| Created by | `1221_hmrc_sync_runs` (`src/main/db/migrations/1200_integrations/1221_hmrc_sync_runs.ts`, P8.51); triggers `hmrc_sync_runs_instant_insert` and `hmrc_sync_runs_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `started_at`, `heartbeat_at`, `finished_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under The practice in the dictionary, beside the API log) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none (run-wide) |
| Data explorer | managers. 07 sets no browse level for this table (it does for `hmrc_api_log` and `hmrc_snapshots`); P8.51a chose *managers*, as for the API log: the rows name no client and hold nothing secret, but they are diagnostics, not staff work. |
| Retention | 400 days (OD-44): rows older than that, by `started_at`, are deleted by age. |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) | `hmrc_api_log.run_id` holds it, by value. |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5. |
| `trigger_kind` | TEXT | yes |  | one of `startup`, `daily`, `manual_all`, `manual_client`, `after_filing`, `reconnect`, `backfill` (a look of the sync), or `six_hourly_check`, `client_change`, `import`, `feed_setting`, `environment_switch`, `parser_upgrade`, `rules_bump` (the non-sync trigger of a held plan) | What started it (§27.5's triggers; §27.1's other triggers). Not named `trigger`, a SQL keyword. |
| `pc_name` | TEXT | yes |  | 1–255 characters | The computer that ran it, as the operating system names it. |
| `started_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | When it started; stands in for `created_at`. |
| `heartbeat_at` | TEXT | yes | now (ISO 8601 UTC, ms) | not before `started_at` | Moved on every 30 seconds while the look runs; a stale one marks the run `interrupted` at the next start. |
| `finished_at` | TEXT |  |  | null exactly while `running`; not before `started_at` | When it finished (set in `finally`). |
| `outcome` | TEXT | yes | `'running'` | one of `running`, `completed`, `stopped`, `interrupted`, `held`, `shadow` | `held`: the breaker held the run itself (a look in which the breaker held only some clients is `completed`, those clients' results `held`, P8.65v); `shadow`: allowed by the CHECK but given to no run (OD-70, the owner, 10 Nov 2026): a look made in shadow mode ends `completed`, and `shadow` is the outcome of each client's result (`hmrc_sync_client_results.outcome`, §29.4). |
| `stop_reason` | TEXT |  |  | one of `read_only`, `lease_lost`, `resumed`, `call_limit`, `time_limit`, `needs_reconnect`, `health_gate`, `error`; set exactly when `stopped` | Why a stopped look stopped (§27.5: *stopped (read-only)*, the lease re-check, `powerMonitor` resume, the 600-call and 60-minute limits). |
| `clients_due` | INTEGER | yes | `0` | ≥ 0 | Clients due in the look. |
| `clients_done` | INTEGER | yes | `0` | ≥ 0, at most `clients_due` | Clients finished; the rest stay due. |
| `calls` | INTEGER | yes | `0` | ≥ 0 | Calls made to HMRC. |
| `throttled` | INTEGER | yes | `0` | ≥ 0 | Calls HMRC answered 429. |
| `server_errors` | INTEGER | yes | `0` | ≥ 0 | Calls that met a server error (5xx). |
| `added`, `closed`, `moved`, `reversioned`, `superseded`, `removed`, `flagged` | INTEGER | yes | `0` | ≥ 0 | What the plan did to deadlines (§27.1; a `rule` change alone counts as `reversioned`, not `moved`). |
| `held` | INTEGER | yes | `0` | ≥ 0 | Steps the breaker held for a partner. |
| `rules_version` | TEXT | yes |  | not empty | `DEADLINE_RULES_VERSION` it ran with. |
| `parser_version` | TEXT | yes |  | not empty | The HMRC response parser's version. |
| `app_version` | TEXT | yes |  | not empty | The app's version. |

Table constraints:

- `CHECK ((outcome = 'running') = (finished_at IS NULL))` and `CHECK ((outcome = 'stopped') = (stop_reason IS NOT NULL))`.
- `CHECK (trigger_kind IN (<the sync triggers>) OR outcome = 'held')`: a non-sync trigger is recorded only for a held plan.
- `CHECK (clients_done <= clients_due)`, `CHECK (heartbeat_at >= started_at)` and `CHECK (finished_at IS NULL OR finished_at >= started_at)`.
- No foreign keys: no reference to `deadlines`, and no compliance table references it.

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `hmrc_sync_runs_started` | environment, started_at |  |  | The latest runs, for the sync status and the catch-up at start; the 400-day purge. |
| `hmrc_sync_runs_running` | environment, heartbeat_at |  | `outcome = 'running'` | The runs still marked running, checked for a stale heartbeat at the next start. |

#### 6.9.10 `hmrc_sync_client_results` — HMRC sync results by client

| | |
|---|---|
| Purpose | What each look of the HMRC sync did for each client and service (07 §27.2 row 1222, §29.4, §29.5): the client's outcome in the run, the calls made for it, the obligations HMRC returned, the counts of what the plan did and held, and the **diff**, one entry per planned step. It feeds the reconciliation report (§29.5: the run totals must equal the sum of these rows), shadow mode's *What HMRC would change* (§29.4) and the client's sync history. It **never holds a period key** (no column for one, and the diff names a period by its end date), nor a VRN, NINO, token or raw body. |
| Grain | One row per sync run, client and service, in one environment. |
| Created by | `1222_hmrc_sync_client_results` (`src/main/db/migrations/1200_integrations/1222_hmrc_sync_client_results.ts`, P8.52) |
| Owning domain | integrations (described under The practice in the dictionary, beside the run ledger) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` |
| Data explorer | managers (staff never: diagnostics, as for the run ledger). 07 sets no browse level for this table; P8.52a chose *managers*. |
| Retention | With its run: deleted when the run is purged after 400 days (OD-44), and with the client (§26.6). |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `run_id` | INTEGER | yes |  | → `hmrc_sync_runs.id` ON DELETE CASCADE | The look that produced it. |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5; the run's environment. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `service` | TEXT | yes |  | one of `MTD-VAT`, `MTD-IT` | As in `hmrc_relationships`. |
| `outcome` | TEXT | yes |  | one of `unchanged`, `applied`, `held`, `shadow`, `failed`, `stopped` | `unchanged`: the same content hash, nothing planned (§29.6); `applied`: the plan was applied; `held`: the circuit breaker held the client or the run; `shadow`: planned and stored, nothing applied (§29.4); `failed`: HMRC or the store refused; `stopped`: the run stopped before the client finished. |
| `error_code` | TEXT |  |  | null or 1–100 characters; set when `failed`, and may be set on `stopped` | HMRC's error `code` (or the store's); never a body or a sentence. The store's own code `CONNECTOR_GONE` is set on a `stopped` result when the connection's person is no longer a user (P8.65g); the reconciliation report maps it to its sentence (P8.65u). A held run's `held` results carry why the run breaker held the look, `RUN_HELD_STEPS` (the destructive steps) or `RUN_HELD_CLIENTS` (the per-client breaker's share of the clients, P8.65q), which the held-run notice reads (P8.65w). |
| `calls` | INTEGER | yes | `0` | ≥ 0 | Calls made to HMRC for this client and service. |
| `obligations_seen` | INTEGER | yes | `0` | ≥ 0 | Obligations HMRC returned. |
| `added`, `closed`, `moved`, `reversioned`, `superseded`, `removed`, `flagged` | INTEGER | yes | `0` | ≥ 0 | What the plan did to this client's deadlines (as in `hmrc_sync_runs`). |
| `held` | INTEGER | yes | `0` | ≥ 0 | Steps the breaker held for a partner. |
| `diff` | TEXT | yes | `'[]'` | valid JSON, an array | One entry per planned step: `{ kind, periodEnd, change, dueBefore, dueAfter, statusBefore, statusAfter }` (the deadline kind, the period end, the change, and the due date and status before and after; null where a step has no before or no after). No period key and no deadline id. |

Table constraints:

- `UNIQUE (run_id, client_id, service)`: one result per client and service in a run.
- `CHECK (outcome <> 'failed' OR error_code IS NOT NULL)`: a failure says why.
- `CHECK (outcome <> 'unchanged' OR (<every count> = 0 AND diff = '[]'))`: an unchanged client planned nothing.
- No reference to `deadlines` (07 §27.2: integrations reference deadlines only `ON DELETE SET NULL`; a step is named by kind and period end, so `applyFacts` deleting a row loses nothing here), and no compliance table references it.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `run_id` | `hmrc_sync_runs.id` | CASCADE | NO ACTION | Part of its run; purged with it after 400 days (OD-44). |
| `client_id` | `clients.id` | CASCADE | NO ACTION | Belongs to the client; goes with it (07 §26.6). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| (the UNIQUE constraint) | run_id, client_id, service | yes |  | A run's results, for the reconciliation report; deleting a run by index. |
| `hmrc_sync_client_results_client` | client_id, environment, run_id |  |  | A client's results, latest run last, for its sync history and the shadow ledger; deleting a client by index. |

#### 6.9.11 `hmrc_snapshots` — HMRC responses (raw)

| | |
|---|---|
| Purpose | Exactly what HMRC returned to the sync (07 §27.2 row 1223, §27.1, §28, §29.6): one stored response per client, service, endpoint and request, with its content hash, the parser version that read it and its state. Phase 1 of a look stores a client's responses as `pending` and plans from them in memory; phase 2 accepts them (superseding the accepted one before), or the circuit breaker leaves them `held` for a partner. A body the parser refuses is `rejected` and the accepted one before it is kept (§28, partial or malformed data). A response with the same content hash as the accepted one writes nothing (§29.6), and neither does one with the content hash of the answer a partner last rejected for the slot, while the client's record is unchanged (07 §27.1, OD-71, P8.63n). After a parser upgrade the stored bodies are parsed again without calling HMRC (§28, rules or parser version changes). The bodies **hold period keys** and identifiers, so the table is never browsed. |
| Grain | One row per response stored for a client, service, endpoint and request, in one environment. |
| Created by | `1223_hmrc_snapshots` (`src/main/db/migrations/1200_integrations/1223_hmrc_snapshots.ts`, P8.53); triggers `hmrc_snapshots_instant_insert` and `hmrc_snapshots_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `fetched_at`, `decided_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations (described under The practice in the dictionary, beside the run ledger) |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none: the table is never browsed |
| Data explorer | **never** (07 §27.2: "Dictionary: never (holds period keys)"). Only the sync's store (C10.7) reads `body`. |
| Retention | Per client, environment, endpoint and request: the latest accepted, the latest held and the two before (OD-44), and the latest answer a partner rejected, which is what stops the same answer being asked again (OD-71, P8.63n); a `pending` snapshot left by a look that did not finish is discarded at the next start; all of a client's snapshots go with the client (§26.6). The purge is the sync's store's (C10.7); the run they came from may be purged first (400 days), leaving `run_id` null. |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `environment` | TEXT | yes |  | one of `sandbox`, `production` | §26.5. |
| `client_id` | INTEGER | yes |  | → `clients.id` ON DELETE CASCADE |  |
| `service` | TEXT | yes |  | one of `MTD-VAT`, `MTD-IT` | As in `hmrc_relationships`. |
| `run_id` | INTEGER |  |  | → `hmrc_sync_runs.id` ON DELETE SET NULL | The look that fetched it; null once that run is purged. |
| `endpoint` | TEXT | yes |  | starts with `/`; no six digits in a row | HMRC's path **template**, identifiers as placeholders (e.g. `/organisations/vat/{vrn}/obligations`), as in `hmrc_api_log.path_template`. |
| `request_key` | TEXT | yes | `''` | no six digits in a row | The query as sent, keys in order, without identifiers (`status=O`; `from=2025-11-09&status=F&to=2026-11-08`); `''` when there is none. With the client, environment and endpoint it names the snapshot's slot. |
| `window_from`, `window_to` | TEXT |  |  | real dates (`dateCheck`); both or neither; from ≤ to | The date range asked for (the window fetched in full, §27.1), when the request has one. |
| `body` | TEXT | yes |  |  | The response body exactly as HMRC sent it, unparsed. Holds period keys; never shown, logged or put in a DTO. |
| `content_hash` | TEXT | yes |  | 64 lower-case hex characters | SHA-256 of `body`; an unchanged response is recognised by it (§29.6). |
| `parser_version` | TEXT | yes |  | at least 1 character | The version of the parser that read it; a bump parses the stored bodies again. |
| `state` | TEXT | yes | `'pending'` | one of `pending`, `accepted`, `held`, `rejected`, `superseded` | See Purpose. |
| `reject_reason` | TEXT |  |  | null or 1–500 characters; set exactly when `rejected` | Why: the parser's refusal (e.g. an obligation without `due`), or a partner's rejection of a held change, which starts `Rejected by {name}`, carries the note and ends ` [record {16 hex}]`, a digest of the client's record as the plan reads it when it was rejected (the rejection is in force while that digest and HMRC's answer stay the same; 07 §27.1, OD-71). Never a body or a period key. |
| `fetched_at` | TEXT | yes | `NOW` |  | When the response was stored (ISO 8601 UTC). |
| `decided_at` | TEXT |  |  | null exactly while `pending`; not before `fetched_at` | When it left `pending`. |

Table constraints:

- `CHECK ((window_from IS NULL) = (window_to IS NULL))` and `CHECK (window_from IS NULL OR window_from <= window_to)`: a window is whole and in order.
- `CHECK ((state = 'rejected') = (reject_reason IS NOT NULL))`: a rejection says why, and nothing else carries a reason.
- `CHECK ((state = 'pending') = (decided_at IS NULL))` and `CHECK (decided_at IS NULL OR decided_at >= fetched_at)`.
- No reference to `deadlines` (07 §27.2: integrations reference deadlines only `ON DELETE SET NULL`), and no compliance table references it.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | HMRC data is deleted with the client (07 §26.6). |
| `run_id` | `hmrc_sync_runs.id` | SET NULL | NO ACTION | Snapshots are kept by their own rule (OD-44), past the run's 400 days. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `hmrc_snapshots_client` | client_id, environment, endpoint, request_key, state |  |  | A client's snapshots per slot: the content-hash check, the parser upgrade, the retention purge; deleting a client by index. |
| `hmrc_snapshots_one_accepted` | client_id, environment, endpoint, request_key | yes | `state = 'accepted'` | One accepted snapshot per slot: accepting a newer one supersedes it first. |
| `hmrc_snapshots_run` | run_id |  |  | A run's snapshots, for phase 2 and for discarding what an unfinished look left pending; clearing a purged run by index. |

#### 6.9.12 `user_totp` — Second factors

| | |
|---|---|
| Purpose | The optional second factor at sign-in (OD-33 (b); PRD GAP-06, GAP-21): a time-based one-time code (TOTP, RFC 6238) from an authenticator app. While `confirmed_at` is null the person is still setting it up; once set, the second factor is on and sign-in asks for a code. Turning it off deletes the row; setting it up again makes a new secret and reference (0102 comment). |
| Grain | At most one row per person. |
| Created by | `0102_totp` (`src/main/db/migrations/0100_auth/0102_totp.ts`); triggers `user_totp_instant_insert` and `user_totp_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `confirmed_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | auth |
| STRICT | yes |
| Primary key | `user_id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners; hidden columns: `secret_enc`, `reference`, `last_used_step` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `user_id` | INTEGER | yes (rowid) |  | **PK** (rowid alias); → `users.id` ON DELETE CASCADE |  |
| `secret_enc` | TEXT | yes |  | sealed by field-crypto (`v1:…`) | the shared secret, sealed with context `user_totp.secret`; hidden in the Data explorer; no channel response type carries it after setup |
| `confirmed_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed); null while being set up |
| `last_used_step` | INTEGER |  |  | ≥ 0 (or null) | the 30-second step (Unix seconds / 30) of the last code accepted, so a code is never accepted twice; hidden |
| `reference` | TEXT | yes |  | UNIQUE; at least 32 characters | a random id for this factor, never reused; HMRC's Multi-Factor header carries a hash of it as `unique-reference` (P8.95e), never the secret; hidden |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- A code is accepted only once the second factor is set up. `CHECK (last_used_step IS NULL OR confirmed_at IS NOT NULL)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `user_id` | `users.id` | CASCADE | NO ACTION | A second factor is personal and goes with its person, like their sessions. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_user_totp_1` | reference | yes (from UNIQUE) |  | Enforces the uniqueness rule. |

### 6.10 Imports

Each workbook import, where every imported row came from, every change an import made, and the rows it held back. (4 tables: `import_batches`, `import_links`, `import_changes`, `import_held_rows`.)

#### 6.10.1 `import_batches` — Imports

| | |
|---|---|
| Purpose | Each import of the master workbook: the file and its SHA-256, the plan fingerprint, who imported it and whether it was undone. Append-only by use; nothing cascades to clients, because the journal must outlive what it describes (1001 comment). |
| Grain | One row per import run. |
| Created by | `1001_import` (`src/main/db/migrations/1000_import/1001_import.ts`); triggers `1002_plan_date_check` (`1002_plan_date_check.ts`); triggers `import_batches_instant_insert` and `import_batches_instant_update` added by `1103_instant_shape` (`src/main/db/migrations/1100_insights/1103_instant_shape.ts`, OD-9): a new row, or a changed value, in `committed_at`, `undone_at`, `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | import |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `batch_uid` | TEXT | yes |  | UNIQUE |  |
| `adapter_id` | TEXT | yes |  | not empty |  |
| `adapter_version` | TEXT | yes |  |  |  |
| `source_system` | TEXT | yes |  | not empty |  |
| `file_name` | TEXT | yes |  |  |  |
| `file_sha256` | TEXT | yes |  | exactly 64 characters | SHA-256 hex |
| `file_size` | INTEGER | yes |  | ≥ 0 |  |
| `plan_date` | TEXT | yes |  | a real calendar day, `YYYY-MM-DD`, on new writes (triggers below) | The practice's calendar day the plan was made for. New writes are checked by `dateCheck()`'s rule; rows written before `1002_plan_date_check` are not, and there is no column CHECK (GAP-SC-06) |
| `plan_fingerprint` | TEXT | yes |  | exactly 64 characters | SHA-256 hex of the previewed plan |
| `status` | TEXT | yes |  | one of `committed`, `undone` |  |
| `stats_json` | TEXT | yes | `'{}'` | valid JSON | What the commit wrote (`commitImport`, `src/main/import/core/engine.ts`): `totals` and `tables` (new, changed, linked, already the same and kept-as-is counts, overall and per table), `clientMatching`, and `omitted`, what the import left out on purpose (07 §5, P5.8): `clientKeys` and `sheets`, each sorted and without repeats, and `cascade`, the rows per table that leaving those clients out also left out. Both lists and the cascade are empty when nothing was left out; an import made before P5.8 has no `omitted` |
| `committed_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `committed_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `undone_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `undone_by` | INTEGER |  |  | → `users.id` ON DELETE NO ACTION |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- An undone batch has its undo time, and only an undone one. `CHECK ((status = 'undone') = (undone_at IS NOT NULL))`

Triggers (`1002_plan_date_check`, GAP-SC-06):

| Trigger | When | Rule |
|---|---|---|
| `import_batches_plan_date_insert` | BEFORE INSERT | `RAISE(ABORT, 'An import’s plan date must be a real calendar day, written YYYY-MM-DD.')` unless `dateCheck()`'s condition on `NEW.plan_date` is true. Refusing a NULL result as well means a month or day out of range (`2026-13-01`), which a `dateCheck()` CHECK made before P1.40c passes, is refused (GAP-SC-17); a NULL plan date passes the trigger and is refused by NOT NULL. |
| `import_batches_plan_date_update` | BEFORE UPDATE OF `plan_date` | The same rule, whenever `plan_date` is written, even unchanged. An update of other columns (undo sets `status`, `undone_at`, `undone_by`; the commit sets `stats_json`) is not checked, so an import written before 1002 with an unreadable plan date can still be undone. |

Rows already in the table are left as they are: 1002 rebuilds nothing, so no user data is at risk (`tests/main/schema.test.ts`, *an import's plan date*). Before it finishes, 1002 counts the rows whose plan date fails the triggers' rule and logs `Migration 1002_plan_date_check: N existing import(s) with a plan date that isn’t a real calendar day, left as they are; new plan dates are checked.`, a warning when N is above 0 (P1.37a).

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `committed_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |
| `undone_by` | `users.id` | NO ACTION | NO ACTION | Names a person on a record that must stay attributable: the person cannot be removed while this row names them (access is turned off instead). |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `import_batches_committed_by` | committed_by |  | `committed_by IS NOT NULL` | Person-link count `import.batches`. |
| `import_batches_status` | status, id |  |  | Latest committed import (undo applies to the latest only). |
| `import_batches_undone_by` | undone_by |  | `undone_by IS NOT NULL` | Person-link count `import.batches`. |
| `sqlite_autoindex_import_batches_1` | batch_uid | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.10.2 `import_links` — Imported rows

| | |
|---|---|
| Purpose | Which source row each record came from, so a re-import updates it rather than adding it again. The merge base is not shown. `snapshot_json` holds the values the source gave last time (sealed values as a fingerprint), the base for the next three-way merge. |
| Grain | One row per imported row. |
| Created by | `1001_import` (`src/main/db/migrations/1000_import/1001_import.ts`); triggers `import_links_instant_insert` and `import_links_instant_update` added by `1103_instant_shape` (`src/main/db/migrations/1100_insights/1103_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | import |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners; hidden columns: `snapshot_json` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `source_system` | TEXT | yes |  |  |  |
| `entity_table` | TEXT | yes |  |  |  |
| `external_key` | TEXT | yes |  |  |  |
| `entity_id` | INTEGER | yes |  |  | row id in `entity_table`; not a foreign key (polymorphic) |
| `snapshot_json` | TEXT | yes | `'{}'` | valid JSON | The values the source gave last time (sealed values as a fingerprint), the merge base next time. hidden in the Data explorer |
| `first_batch_id` | INTEGER |  |  | → `import_batches.id` ON DELETE NO ACTION |  |
| `last_batch_id` | INTEGER |  |  | → `import_batches.id` ON DELETE NO ACTION |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- `UNIQUE (source_system, entity_table, external_key)`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `first_batch_id` | `import_batches.id` | NO ACTION | NO ACTION | Journal: an import batch cannot be deleted while links name it. |
| `last_batch_id` | `import_batches.id` | NO ACTION | NO ACTION | As above. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `import_links_entity` | entity_table, entity_id |  |  | Which source row a record came from. |
| `sqlite_autoindex_import_links_1` | source_system, entity_table, external_key | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.10.3 `import_changes` — Import changes

| | |
|---|---|
| Purpose | Every row an import added, changed or linked, in order, so the latest import can be undone. The row snapshots are not shown. Every insert, update and link an import made, in order, with the row before and after, so the latest import can be undone exactly. |
| Grain | One row per row changed by an import. |
| Created by | `1001_import` (`src/main/db/migrations/1000_import/1001_import.ts`); triggers `import_changes_instant_insert` and `import_changes_instant_update` added by `1103_instant_shape` (`src/main/db/migrations/1100_insights/1103_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | import |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners; hidden columns: `before_json`, `after_json`, `prev_link_json` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `batch_id` | INTEGER | yes |  | → `import_batches.id` ON DELETE NO ACTION |  |
| `entity_table` | TEXT | yes |  |  |  |
| `entity_id` | INTEGER | yes |  |  | row id in `entity_table`; not a foreign key (polymorphic) |
| `external_key` | TEXT | yes |  |  |  |
| `action` | TEXT | yes |  | one of `insert`, `update`, `link` |  |
| `before_json` | TEXT |  |  | valid JSON (or null) | hidden in the Data explorer |
| `after_json` | TEXT |  |  | valid JSON (or null) | hidden in the Data explorer |
| `link_created` | INTEGER | yes | `0` | boolean 0 or 1 | 1 when this change created the link row (undo removes it); otherwise the link before, to put back. |
| `prev_link_json` | TEXT |  |  | valid JSON (or null) | hidden in the Data explorer |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `batch_id` | `import_batches.id` | NO ACTION | NO ACTION | Journal: an import batch cannot be deleted while its changes exist. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `import_changes_batch` | batch_id, id |  |  | Replaying one batch's changes in order for undo. |
| `import_changes_entity` | entity_table, entity_id |  |  | Has an imported row been touched since (undo refusal). |

#### 6.10.4 `import_held_rows` — Held rows

| | |
|---|---|
| Purpose | The workbook rows the import held back instead of dropping them (07 §3.2 (c), §7.1; PRD GAP-15): an `Email_Directory` address the workbook never matched to a client (kind `email`), or a `Credentials` login whose client is unknown (kind `login`, never with its password). The value is sealed in `payload_enc` (field-crypto, context `import_held_rows.payload`) and exists only while the row is `held`; attributing, discarding or expiring it clears the value. `expires_on` is the plan date plus the retention days (OD-20: 90 days from the import, then automatic deletion, no per-row extension). The engine writes the rows insert-only (P5.4), so a re-import never revives a row a person resolved. |
| Grain | One row per row the import held back. Deleted with the client it was attributed to. |
| Created by | `1003_import_held_rows` (`src/main/db/migrations/1000_import/1003_import_held_rows.ts`, P5.1; 1002 went to `1002_plan_date_check`), with its own triggers `import_held_rows_instant_insert` and `import_held_rows_instant_update` (OD-9; `1103_instant_shape` ran its fixed list without this table): a new row, or a changed value, in `resolved_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ` |
| Owning domain | import |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none (`client_id` is set only by attribution) |
| Data explorer | managers and partners; `payload_enc` is sealed and shows as "held", never the value. Nothing else in the row is personal. Sorted by `expires_on`. |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `source_system` | TEXT | yes |  | unique with `external_key` | As `import_links.source_system`. |
| `external_key` | TEXT | yes |  | unique with `source_system` | The import link key: `email:<EMAIL_ID>` or `login:<CRED_ID>`. |
| `kind` | TEXT | yes |  | one of `email`, `login` | `HeldRowKind` (`src/shared/contracts/import.ts`). |
| `source_sheet` | TEXT | yes |  |  | The workbook sheet, as in "Email_Directory row 212 (EM-0457)". |
| `source_row` | INTEGER | yes |  |  | The sheet row. |
| `source_id` | TEXT | yes |  |  | The workbook's own id for the row (`EMAIL_ID`, `CRED_ID`). |
| `client_ref` | TEXT |  |  |  | The workbook's `CLIENT_ID` as written; not a key. |
| `match_words` | TEXT |  |  |  | `MATCH_STATUS` as written (no personal data). |
| `payload_enc` | TEXT |  |  | sealed `v<n>:…` (`encryptedCheck`), or null; required exactly while `status` is `held` | field-crypto, context `import_held_rows.payload`. Sealed JSON: email `{ address, nameOnRecord, matchedTo, action, source, notes }`; login `{ platform, loginId, lastVerified, notes }`, never a password. Shown as "held" in the Data explorer. |
| `status` | TEXT | yes | `'held'` | one of `held`, `attributed`, `discarded`, `expired` | `HeldRowStatus` (`src/shared/contracts/import.ts`). |
| `expires_on` | TEXT | yes |  | real date (`YYYY-MM-DD`) | The plan date plus `HELD_RETENTION_DAYS` (OD-20); a held row past it is expired by `import.heldExpiry` (P5.20). |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE | Set by attribution; in the engine's `DERIVED_ROWS` as `'1 = 1'`, so it never blocks undoing the client (P5.4). |
| `contact_id` | INTEGER |  |  | → `client_contacts.id` ON DELETE SET NULL | The contact an attributed email address became. |
| `resolved_at` | TEXT |  |  | null exactly while `status` is `held` | When the row was attributed, discarded or expired. |
| `resolved_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who resolved it; null for an expiry. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  |  |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  |  |
| `created_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who ran the import that held it. |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who last changed it. |

Table constraints:

- `UNIQUE (source_system, external_key)`: a re-import finds the row it held before rather than holding it twice.
- `CHECK ((status = 'held') = (payload_enc IS NOT NULL))`: the value exists only while the row is held.
- `CHECK ((status = 'held') = (resolved_at IS NULL))`: a held row has no resolution time, and a resolved row has one.

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `client_id` | `clients.id` | CASCADE | NO ACTION | An attributed row belongs to its client; goes with it. |
| `contact_id` | `client_contacts.id` | SET NULL | NO ACTION | The row stays when the contact goes. |
| `resolved_by` | `users.id` | SET NULL | NO ACTION | Who resolved it; the row stays when the person is removed. |
| `created_by` | `users.id` | SET NULL | NO ACTION | As above. |
| `updated_by` | `users.id` | SET NULL | NO ACTION | As above. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_import_held_rows_1` | source_system, external_key | yes (from UNIQUE) |  | Enforces the uniqueness rule; the engine's match on re-import. |
| `import_held_rows_expiry` | status, expires_on |  |  | The expiry job's held rows past their date; the screen's next expiry. |
| `import_held_rows_client` | client_id |  | `client_id IS NOT NULL` | The CASCADE on client delete. |
| `import_held_rows_contact` | contact_id |  | `contact_id IS NOT NULL` | The SET NULL on contact delete. |
| `import_held_rows_resolved_by` | resolved_by |  | `resolved_by IS NOT NULL` | The SET NULL when a person is removed. |
| `import_held_rows_created_by` | created_by |  | `created_by IS NOT NULL` | The SET NULL when a person is removed. |
| `import_held_rows_updated_by` | updated_by |  | `updated_by IS NOT NULL` | The SET NULL when a person is removed. |

### 6.11 System

The audit log, backups, notifications, sessions and settings. (13 tables: `audit_log`, `backups`, `backup_document_hashes`, `recovery_sheets`, `notifications`, `notification_seen`, `assistant_conversations`, `assistant_messages`, `sessions`, `sign_in_events`, `settings`, `app_meta`, `schema_migrations`.)

#### 6.11.1 `audit_log` — Audit log

| | |
|---|---|
| Purpose | Who changed or looked at what, and when, hash-chained so changes made outside the app show. Secret values are never written here. Security → Audit log reads it in words. Append-only (two triggers) and hash-chained; see §9. No foreign keys: entries outlive the people and clients they name (0001 comment). |
| Grain | One row per recorded action. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); triggers `audit_log_instant_insert` and `audit_log_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | core (`src/main/access/audit.ts`); screens by aml |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` column exists, but the dictionary declares no client link |
| Data explorer | managers and partners; hidden columns: `prev_hash`, `hash` |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `actor_kind` | TEXT | yes |  | one of `user`, `system` |  |
| `actor_id` | INTEGER |  |  |  |  |
| `actor_name` | TEXT | yes |  |  |  |
| `action` | TEXT | yes |  | not empty |  |
| `entity` | TEXT | yes |  | not empty |  |
| `entity_id` | TEXT |  |  |  |  |
| `client_id` | INTEGER |  |  |  |  |
| `summary` | TEXT |  |  |  |  |
| `before_json` | TEXT |  |  | valid JSON (or null) | redacted before writing (§9) |
| `after_json` | TEXT |  |  | valid JSON (or null) | redacted before writing (§9) |
| `prev_hash` | TEXT | yes |  | exactly 64 characters | hidden in the Data explorer |
| `hash` | TEXT | yes |  | exactly 64 characters; UNIQUE | SHA-256 hex; hidden in the Data explorer |
| `created_at` | TEXT | yes |  |  | instant, ISO 8601 UTC; set by `recordChange()` (no default) |

Foreign keys:

_None._

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `audit_log_actor` | actor_id, id |  |  | Audit log filtered by person. |
| `audit_log_client` | client_id, id |  | `client_id IS NOT NULL` | A client's history. |
| `audit_log_entity` | entity, entity_id |  |  | History of one record. |
| `audit_log_time` | created_at |  |  | Activity → Today and date filters on the audit log. |
| `sqlite_autoindex_audit_log_1` | hash | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.11.2 `backups` — Backups

| | |
|---|---|
| Purpose | Backups taken: where they are, who made them, what they hold and when each was last tested. |
| Grain | One row per backup. |
| Created by | `0301_backups` (`src/main/db/migrations/0300_backup/0301_backups.ts`); altered by `0303_backup_client_folders` (adds `client_folders`, `client_files`, `client_files_bytes`, `client_files_missing`); triggers `backups_instant_insert` and `backups_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `tested_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | backup |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `file_name` | TEXT | yes |  | not empty |  |
| `file_path` | TEXT | yes |  | not empty; UNIQUE |  |
| `folder` | TEXT | yes |  | not empty |  |
| `kind` | TEXT | yes |  | one of `automatic`, `manual` |  |
| `bytes` | INTEGER | yes |  | ≥ 0 |  |
| `key_fingerprint` | TEXT | yes |  | key fingerprint `XXXX-XXXX` (upper-case hex) |  |
| `app_version` | TEXT | yes |  |  |  |
| `schema_version` | TEXT |  |  |  | The newest migration id in the backed-up database. |
| `clients` | INTEGER | yes | `0` | ≥ 0 |  |
| `documents` | INTEGER | yes | `0` | ≥ 0 |  |
| `documents_bytes` | INTEGER | yes | `0` | ≥ 0 |  |
| `documents_missing` | INTEGER | yes | `0` | ≥ 0 |  |
| `new_documents` | INTEGER | yes | `0` | ≥ 0 |  |
| `note` | TEXT |  |  |  |  |
| `made_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL | Who pressed Back up now; null for an automatic backup or one found in the folder. |
| `tested_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `test_ok` | INTEGER |  |  | boolean 0 or 1 (or null) |  |
| `test_summary` | TEXT |  |  |  |  |
| `test_problems` | TEXT |  |  | valid JSON (or null) |  |
| `tested_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `client_folders` | TEXT | yes | `'none'` | one of `none`, `included`, `unreachable`, `no_room` | What the backup holds of the client folders (block 11B): every file in them that could be read; nothing, because their place couldn't be reached; nothing, because the backup folder's drive hadn't room for them; or nothing, because no place is chosen for them or they are switched off. Backups made before 0303 read `none`. |
| `client_files` | INTEGER | yes | `0` | ≥ 0 | Client-folder files the backup holds. |
| `client_files_bytes` | INTEGER | yes | `0` | ≥ 0 | Their size, before they are encrypted. |
| `client_files_missing` | INTEGER | yes | `0` | ≥ 0 | Files and folders in the client folders that couldn't be read when the backup was made. |

Table constraints:

- A test time and a test result come together. `CHECK ((tested_at IS NULL) = (test_ok IS NULL))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `made_by` | `users.id` | SET NULL | NO ACTION | SET NULL in the schema, but the `backup.backups` person-link check refuses removal while backups name the person (`src/main/ipc/backup.ts:191`). |
| `tested_by` | `users.id` | SET NULL | NO ACTION | As above. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `backups_created` | created_at |  |  | Backup list, newest first. |
| `backups_kind` | kind, created_at |  |  | Pruning automatic backups (newest 14 kept). |
| `sqlite_autoindex_backups_1` | file_path | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.11.3 `backup_document_hashes` — Backup fingerprints

| | |
|---|---|
| Purpose | Fingerprints of stored documents, and of the files in the client folders (block 11B), so a backup reads a file again only when it has changed. Keyed by the document's relative path; a client-folder file's key is `folders:` and its place in the client folders, which no document's path can be (none holds a colon). |
| Grain | One row per stored document or client-folder file. |
| Created by | `0301_backups` (`src/main/db/migrations/0300_backup/0301_backups.ts`); triggers `backup_document_hashes_instant_insert` and `backup_document_hashes_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | backup |
| STRICT | yes |
| Primary key | (`rel`) (TEXT, with an automatic unique index) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `rel` | TEXT | yes |  | **PK**; not empty | The document's place in the documents folder, with forward slashes; or `folders:` and a client-folder file's place in the client folders. |
| `size` | INTEGER | yes |  | ≥ 0 |  |
| `mtime_ms` | REAL | yes |  |  | file modified time, ms since epoch (REAL) |
| `ctime_ms` | REAL | yes |  |  | file change time, ms since epoch (REAL) |
| `sha256` | TEXT | yes |  | exactly 64 characters |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

_None._

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_backup_document_hashes_1` | rel | yes (primary key) |  | Primary key look-ups. |

#### 6.11.4 `recovery_sheets` — Recovery sheets

| | |
|---|---|
| Purpose | Each time the recovery sheet was saved or printed, by whom, and for which key. The database key itself is never stored here, only its fingerprint (which is printed on the sheet). |
| Grain | One row per sheet saved or printed. |
| Created by | `0301_backups` (`src/main/db/migrations/0300_backup/0301_backups.ts`); triggers `recovery_sheets_instant_insert` and `recovery_sheets_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | backup |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `key_fingerprint` | TEXT | yes |  | key fingerprint `XXXX-XXXX` (upper-case hex) |  |
| `method` | TEXT | yes |  | one of `pdf`, `print` |  |
| `user_id` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `user_name` | TEXT | yes |  | not blank | Kept as it was, so the record still names a person whose account has since gone. |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `user_id` | `users.id` | SET NULL | NO ACTION | Cleared if the person goes; `user_name` keeps the name as it was. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `recovery_sheets_key` | key_fingerprint, created_at |  |  | Has the sheet for the current key been saved or printed. |

#### 6.11.5 `notifications` — Notifications

| | |
|---|---|
| Purpose | What each person has been told about — deadlines, follow-ups, renewals, backups, the licence — and when it was marked done. Exactly one of `recipient_id` or `audience`. `subject_key` (e.g. `deadline:42`) lets a notification be marked done automatically (`src/main/access/notify.ts`). |
| Grain | One row per notification to a person or audience. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); altered by `1101_notification_seen` (adds indexes `notifications_audience`, `notifications_kind`) and `1102_notification_client` (adds index `notifications_client`, P1.33); triggers `notifications_instant_insert` and `notifications_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `read_at`, `done_at`, `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | core (`src/main/access/notify.ts`); screens and scheduler by insights |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` column exists, but the dictionary declares no client link |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `recipient_id` | INTEGER |  |  | → `users.id` ON DELETE CASCADE |  |
| `audience` | TEXT |  |  | one of `everyone`, `managers`, `partners` (or null) |  |
| `kind` | TEXT | yes |  | not empty |  |
| `severity` | TEXT | yes | `'info'` | one of `info`, `success`, `warning`, `danger` |  |
| `title` | TEXT | yes |  | not blank |  |
| `body` | TEXT |  |  |  |  |
| `subject_key` | TEXT |  |  |  | e.g. `deadline:42` |
| `dedupe_key` | TEXT |  |  | UNIQUE |  |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE CASCADE |  |
| `route` | TEXT |  |  |  |  |
| `route_params` | TEXT |  |  | valid JSON (or null) |  |
| `read_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `done_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `done_reason` | TEXT |  |  | one of `dealt_with`, `dismissed`, `expired` (or null) |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Table constraints:

- Exactly one of a recipient or an audience. `CHECK ((recipient_id IS NULL) <> (audience IS NULL))`
- A done time and its reason come together. `CHECK ((done_at IS NULL) = (done_reason IS NULL))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `recipient_id` | `users.id` | CASCADE | NO ACTION | A person's notifications go with them. |
| `client_id` | `clients.id` | CASCADE | NO ACTION | A client's notifications go with it, found through `notifications_client`. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `notifications_audience` | audience, done_at |  | `audience IS NOT NULL` | The bell: a person's audiences' notifications (1101 comment). |
| `notifications_client` | client_id |  | `client_id IS NOT NULL` | Deleting a client: the CASCADE finds its notifications by index instead of scanning the table (1102; GAP-SC-03, R-11). `tests/main/schema.test.ts` (*the index a client delete walks*) checks the query plan and the delete's foreign-key action. |
| `notifications_kind` | kind, done_at |  |  | Notifications by kind (scheduler). |
| `notifications_open_subject` | subject_key |  | `done_at IS NULL` | Marking open notifications done when their subject is dealt with (`completeSubject()`). |
| `notifications_recipient` | recipient_id, done_at |  |  | A person's own notifications, open or done. |
| `sqlite_autoindex_notifications_1` | dedupe_key | yes (from UNIQUE) |  | Enforces the uniqueness rule; also serves look-ups by its leading column(s). |

#### 6.11.6 `notification_seen` — Notifications announced

| | |
|---|---|
| Purpose | Which deadlines and tasks each person has already been told about, so the bell and desktop announce each one once (and again when it falls overdue). `recipient` is `user:<id>` or `audience:everyone`, `audience:managers` or `audience:partners`; `seen_key` names the thing announced and its state (`deadline:42:2026-11-30:soon`). |
| Grain | One row per deadline or task announced to a person. |
| Created by | `1101_notification_seen` (`src/main/db/migrations/1100_insights/1101_notification_seen.ts`); triggers `notification_seen_instant_insert` and `notification_seen_instant_update` added by `1103_instant_shape` (`src/main/db/migrations/1100_insights/1103_instant_shape.ts`, OD-9): a new row, or a changed value, in `seen_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | insights |
| STRICT | yes |
| Primary key | (`recipient`, `seen_key`) (composite) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `recipient` | TEXT | yes |  | **PK**; not empty |  |
| `seen_key` | TEXT | yes |  | **PK**; not empty |  |
| `seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

_None._

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `notification_seen_time` | seen_at |  |  | Age-based tidying of the memory of announcements. |
| `sqlite_autoindex_notification_seen_1` | recipient, seen_key | yes (primary key) |  | Primary key look-ups. |

#### 6.11.7 `assistant_conversations` — Assistant conversations

| | |
|---|---|
| Purpose | Each person’s own conversations with the local assistant. Kept private to that person (managers can read them on the Assistant screen); never browsed here. The person's own notes, not records the practice must keep: they go with the person (CASCADE) and lose their client link if the client goes (SET NULL). |
| Grain | One row per conversation with the assistant. |
| Created by | `1202_assistant` (`src/main/db/migrations/1200_integrations/1202_assistant.ts`); altered by `1203_conversation_client` (adds index `assistant_conversations_client`, P1.34); triggers `assistant_conversations_instant_insert` and `assistant_conversations_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | `client_id` column exists, but the dictionary declares no client link |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `user_id` | INTEGER | yes |  | → `users.id` ON DELETE CASCADE |  |
| `client_id` | INTEGER |  |  | → `clients.id` ON DELETE SET NULL |  |
| `title` | TEXT | yes |  | not blank |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `user_id` | `users.id` | CASCADE | NO ACTION | The person's own notes go with them. |
| `client_id` | `clients.id` | SET NULL | NO ACTION | The conversation stays; its client link is cleared. The SET NULL finds a client's conversations through `assistant_conversations_client`. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `assistant_conversations_client` | client_id |  | `client_id IS NOT NULL` | Deleting a client: the SET NULL finds its conversations by index instead of scanning the table (1203; GAP-SC-03, R-11). `tests/main/schema.test.ts` (*the conversation index a client delete walks*) checks the query plan, that the delete's foreign-key action seeks the index and never scans the table, and that the conversation stays with its client link cleared. |
| `assistant_conversations_user` | user_id, updated_at |  |  | A person's conversations, newest first. |

#### 6.11.8 `assistant_messages` — Assistant messages

| | |
|---|---|
| Purpose | The messages of each assistant conversation and the look-ups the assistant made. Never browsed here. Messages in order, with the look-ups the assistant made (`tool_calls_json`) and the model that wrote each reply. |
| Grain | One row per message in an assistant conversation. |
| Created by | `1202_assistant` (`src/main/db/migrations/1200_integrations/1202_assistant.ts`); triggers `assistant_messages_instant_insert` and `assistant_messages_instant_update` added by `1233_instant_shape` (`src/main/db/migrations/1200_integrations/1233_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | integrations |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `conversation_id` | INTEGER | yes |  | → `assistant_conversations.id` ON DELETE CASCADE |  |
| `role` | TEXT | yes |  | one of `user`, `assistant` |  |
| `content` | TEXT | yes |  |  |  |
| `tool_calls_json` | TEXT |  |  | valid JSON (or null) |  |
| `model` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `conversation_id` | `assistant_conversations.id` | CASCADE | NO ACTION | Messages are part of the conversation. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `assistant_messages_conversation` | conversation_id, id |  |  | Messages of a conversation in order. |

#### 6.11.9 `sessions` — Sessions

| | |
|---|---|
| Purpose | One row per signed-in window, how it ended, and when its second-factor code was checked, if it was. The session id never leaves the main process (0001 comment; resolved per window in `src/main/ipc/context.ts`). |
| Grain | One row per signed-in window. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); altered by `0102_totp` (adds `second_factor_at`); triggers `sessions_instant_insert` and `sessions_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `started_at`, `last_seen_at`, `ended_at`, `created_at`, `second_factor_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | auth |
| STRICT | yes |
| Primary key | (`id`) (TEXT, with an automatic unique index) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | TEXT | yes |  | **PK**; at least 32 characters | random session id; never leaves the main process |
| `user_id` | INTEGER | yes |  | → `users.id` ON DELETE CASCADE |  |
| `started_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `last_seen_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `ended_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed) |
| `end_reason` | TEXT |  |  | one of `signed_out`, `idle`, `window_closed`, `expired`, `access_removed`, `app_restarted` (or null) |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `second_factor_at` | TEXT |  |  |  | instant, ISO 8601 UTC (not CHECKed): when this session's second-factor code was checked; null for a password-only sign-in. HMRC's `Gov-Client-Multi-Factor` header is sent, with this as its timestamp, only when it is set (P8.95e). Added by `0102_totp`. |

Table constraints:

- An ended session has its reason, and only an ended one. `CHECK ((ended_at IS NULL) = (end_reason IS NULL))`

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `user_id` | `users.id` | CASCADE | NO ACTION | A session is meaningless without its person. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sessions_open` | user_id |  | `ended_at IS NULL` | A person's open sessions (sign out everywhere, access removed). |
| `sessions_user` | user_id |  |  | A person's sessions; the CASCADE on person delete. |
| `sqlite_autoindex_sessions_1` | id | yes (primary key) |  | Primary key look-ups. |

#### 6.11.10 `sign_in_events` — Sign-in history

| | |
|---|---|
| Purpose | Every attempt to sign in and its outcome. Security → Sign-in history shows it. Written on every attempt by the auth channels, which are `audited: false` (ARCHITECTURE.md, IPC contract). |
| Grain | One row per attempt to sign in. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); altered by `0101_people` (adds index `sign_in_events_username`); triggers `sign_in_events_instant_insert` and `sign_in_events_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | auth |
| STRICT | yes |
| Primary key | `id` (INTEGER PRIMARY KEY, the rowid) |
| Client link (dictionary) | none |
| Data explorer | managers and partners |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | INTEGER | yes (rowid) |  | **PK** (rowid alias) |  |
| `username` | TEXT | yes |  |  |  |
| `user_id` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |
| `outcome` | TEXT | yes |  | one of `success`, `wrong_password`, `unknown_user`, `locked`, `access_off` | `wrong_password` covers a wrong authenticator code too, and one that had been used already: the CHECK has no value of its own for it, and none is added (OD-75 (b), no table rebuild). The two are told apart by `detail`: `auth/totp.ts` writes a detail that names the authenticator code, and `signInFailureLabel(outcome, detail)` in `src/shared/contracts/auth.ts` gives "Wrong authenticator code" for those and "Wrong password" otherwise. The lockout count is one count for both |
| `detail` | TEXT |  |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `user_id` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sign_in_events_time` | created_at |  |  | Security → Sign-in history by time. |
| `sign_in_events_user` | user_id, created_at |  |  | A person's sign-in history. |
| `sign_in_events_username` | username COLLATE NOCASE, created_at |  |  | Counting recent attempts by the username typed, for lockout warnings (0101 comment). |

#### 6.11.11 `settings` — Settings

| | |
|---|---|
| Purpose | Application settings as JSON values by group and key. Changed on the screens that own them. JSON values by `group` and `key`, read and written only through `src/main/db/settings.ts`. Secret settings are sealed with field-crypto before they are stored as JSON strings (see §8.3). The `hmrc` group (`src/main/integrations/hmrc/settings.ts`) holds `environment`; `sandbox_client_id`, `sandbox_client_secret_enc`, `production_client_id` and `production_client_secret_enc` (each secret sealed); `production_secret_generation` (the generation of the HMRC block the production secret came in, OD-32 (a)) and `production_secret_changed_at` (the instant an HMRC block last replaced it, shown on Settings → HMRC as "last changed {date}"; both null when the secret was typed in a development build or none came, P8.16e); `feeds_deadlines`, `feeds_deadlines_basis` and `feeds_deadlines_reset_at` (OD-47); and `vat_filers` (OD-49, OD-72 (b)): a JSON map from a VAT number's keyed fingerprint (64 hex digits, the HMAC `hmrc_relationships.identifier_fp` keeps, never the VRN) to the id of the client a manager named to file for a number that more than one live client holds; only that client is fed, and the others are flagged as VAT group members (07 §27.1). It stays in settings because it belongs to a VAT number, not to a relationship. The fingerprint does not depend on the environment, so one entry serves the sandbox and production. An entry is removed when its client is deleted or its VAT number changes (*target*, P8.59k; `src/main/integrations/hmrc/sync/facts.ts`). The map `identity_confirmations`, which the group held until `1231_hmrc_identity_fp`, is gone: the fingerprint an identity confirmation was given for is `hmrc_relationships.identity_confirmed_fp` (§6.8.7). The `companiesHouse` group (`src/main/integrations/companies-house/settings.ts`) holds `last_run`, the daily check's last run as `ChLastRun` (`src/shared/contracts/integrations.ts`): `finishedAt`, `checked`, `changes`, `problems`, `clientsUpdated` (clients whose company status the run brought in line with the register), `notFound` (companies Companies House answered with a 404) and `stoppedBecause`, written in the run's `finally` block; a value stored before `clientsUpdated` and `notFound` existed is read with both as 0 (`readLastRun`, P6.11). |
| Grain | One row per setting. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); triggers `settings_instant_insert` and `settings_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | core; each group is written by the domain that owns the setting |
| STRICT | yes |
| Primary key | (`group`, `key`) (composite) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `group` | TEXT | yes |  | **PK**; not empty |  |
| `key` | TEXT | yes |  | **PK**; not empty |  |
| `value` | TEXT | yes |  | valid JSON | JSON; secret settings hold a field-crypto sealed string (§8.3) |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_by` | INTEGER |  |  | → `users.id` ON DELETE SET NULL |  |

Foreign keys:

| Column | References | ON DELETE | ON UPDATE | Why |
|---|---|---|---|---|
| `updated_by` | `users.id` | SET NULL | NO ACTION | Who-did-it stamp; cleared if the person is ever removed, the row is kept. |

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_settings_1` | group, key | yes (primary key) |  | Primary key look-ups. |

#### 6.11.12 `app_meta` — Installation facts

| | |
|---|---|
| Purpose | Facts about this installation: its id, when it was created, the audit chain’s head, the last client code given. Key/value facts. Keys written by the code: `install_id` and `created_at` (seeded by 0001_core), `clients_last_code_number` (seeded by 0410, so a deleted client's code is never reused; `src/main/records/clients/codes.ts:14`), `audit_head` (the audit chain head, `src/main/access/audit.ts:82`), `conversion:<id>` for start-up step 4 conversions (`src/main/startup/conversions.ts`; the one defined is `conversion:stored-documents-at-rest-v1`, with `conversion:stored-documents-at-rest-v1:progress` holding the ids of the documents converted by a run not yet finished, P2.49), and `hmrc_open_minutes` (the minutes the app was open on each London day, the last 60 days, as JSON `{"YYYY-MM-DD": minutes}`; written by the HMRC sync's schedule so its staleness counts only working days the app was open, `src/main/integrations/hmrc/sync/schedule.ts`, P8.60). |
| Grain | One row per fact. |
| Created by | `0001_core` (`src/main/db/migrations/0001_core.ts`); triggers `app_meta_instant_insert` and `app_meta_instant_update` added by `0302_instant_shape` (`src/main/db/migrations/0300_backup/0302_instant_shape.ts`, OD-9): a new row, or a changed value, in `created_at`, `updated_at` must be NULL or a real instant shaped `YYYY-MM-DDTHH:MM:SS.mmmZ`; rows written before it are not checked (GAP-SC-06) |
| Owning domain | core (shared file; no domain edits it) |
| STRICT | yes |
| Primary key | (`key`) (TEXT, with an automatic unique index) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `key` | TEXT | yes |  | **PK** |  |
| `value` | TEXT | yes |  |  |  |
| `created_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |
| `updated_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

_None._

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_app_meta_1` | key | yes (primary key) |  | Primary key look-ups. |

#### 6.11.13 `schema_migrations` — Schema versions

| | |
|---|---|
| Purpose | The database changes applied, in order. Created by `ensureMigrationTable()` (`src/main/db/migrate.ts:58`), not by a migration. One row per applied migration id. |
| Grain | One row per database change applied. |
| Created by | `ensureMigrationTable()` in `src/main/db/migrate.ts:58` |
| Owning domain | core (`src/main/db/migrate.ts`) |
| STRICT | yes |
| Primary key | (`id`) (TEXT, with an automatic unique index) |
| Client link (dictionary) | none |
| Data explorer | **never** (described, not browsable) |

Columns:

| Column | Type | Not null | Default | Rules (CHECK, UNIQUE, references) | Notes |
|---|---|---|---|---|---|
| `id` | TEXT | yes |  | **PK** |  |
| `applied_at` | TEXT | yes | now (ISO 8601 UTC, ms) |  | instant, ISO 8601 UTC (not CHECKed) |

Foreign keys:

_None._

Indexes:

| Index | Columns | Unique | Partial (WHERE) | Serves |
|---|---|---|---|---|
| `sqlite_autoindex_schema_migrations_1` | id | yes (primary key) |  | Primary key look-ups. |

---

## 7. Data-access permissions (the Row-Level Security equivalent)

SQLite has no row-level security, no database roles and no grants. Every row a person reads or changes passes through a main-process handler, and the handler enforces who may do it. This section specifies those rules per table and says where each is enforced. The renderer's route guards (`minRole` in `src/renderer/src/navigation/routes.ts`) are presentation only (`docs/01_PRD.md`, GAP-05).

### 7.1 Enforcement layers, in the order a call meets them

| # | Layer | What it enforces | Where | Status |
|---|---|---|---|---|
| 1 | Preload bridge | Only channels in `CHANNELS` and events in `EVENTS` cross; nothing else is exposed | `src/preload/index.ts:29`, `:35`, `:53` | Current |
| 2 | Trusted sender | A call from any page but the app's own top frame is refused `forbidden` | `src/main/index.ts:134`; `src/main/ipc/registry.ts:144` | Current |
| 3 | Registry | Channel exists; the session is the one bound to the calling window (the renderer never holds a token); `unauthenticated` unless `auth: 'public'`; writes refused `read_only` while the licence gate says so, unless `allowWhenReadOnly` | `registry.ts:87`–`:103` | Current; the read-only gate is tested over every write channel (`tests/main/licence/handlers.test.ts:101`) |
| 4 | Role | `requireRole(actor, minimum, action)`: partner ≥ manager ≥ staff; refusal names who may | `src/main/access/policy.ts:21`; ranks in `src/shared/domain/roles.ts` | Current |
| 5 | Client scope (single record) | `assertClientAccess(db, actor, clientId)`: the client exists (`not_found`) and, for staff, `clients.assigned_to = actor.id` (`forbidden`) | `policy.ts:44` | Current |
| 6 | Client scope (lists) | `clientScopeSql(actor, alias)` returns `1 = 1` for managers and partners and `alias.assigned_to = ?` for staff; the alias is checked against `^[A-Za-z_][A-Za-z0-9_]*$` | `policy.ts:65` | Current |
| 7 | Partner-only deletes | `requirePartnerToDelete(actor, record)` for records the practice must keep | `policy.ts:31` | Current (§7.3) |
| 8 | Kept-record delete checks | A client is not deleted while kept records exist; the refusal names them | `src/main/records/clients/hooks.ts:53`, `:89` | Current (§7.4) |
| 9 | Person-link checks | A person is not removed while records name them; access is turned off instead | `src/main/auth/person-links.ts:34`, `:62` | Current (§7.5) |
| 10 | Recent re-authentication | The password re-entered on this window in the last 5 minutes (`docs/BUILDING.md`, auth) for: change the vault passphrase, print the passphrase sheet, set a temporary password, restore a backup, print the recovery sheet | `requireRecentReauth()` in `src/main/ipc/references.ts:120`, `:127`, `ipc/auth.ts:170`, `ipc/backup.ts:289`, `:345`, `:431` | Current |
| 11 | Vault unlocked | Vault secrets and posted authorisation codes open only with the vault key in main-process memory (manager+ to unlock; locks after 15 idle minutes) | `src/main/references/vault.ts:168`, `:341` | Current |
| 12 | Data explorer dictionary | Only described tables; `browse` level; hidden columns never leave the main process; sealed columns leave as `held` or null; staff limited to their clients' rows, including through a parent table, or through two (a tag on a file: the file's record names its folder, and the folder its client; `ClientLink`'s `through`, P11.29a); column names come from the database, never from the screen | `src/main/import/explorer.ts:26`, `:45`, `:79`, `:149`; `src/shared/contracts/import-dictionary.ts` | Current; tested (`tests/main/import/explorer.test.ts:46`, `:90`, `:114`) |
| 13 | Database constraints | Foreign keys refuse deleting a kept record's client or an attributed person; CHECKs refuse malformed values; triggers refuse audit edits | schema (§6) | Current |
| 14 | Audit | Every audited write must add an audit entry in the same transaction; the registry logs one that does not | `registry.ts:107`–`:115`; `src/main/access/audit.ts:140` | Current; in production a missed entry is logged, not refused (GAP-SC-12) |

### 7.2 The staff scoping rule and its variants

The base rule: **a member of staff sees and changes only clients whose `assigned_to` is them, and those clients' records; managers and partners see everything** (`policy.ts:1`–`:9`). A member of staff's quick-added client is assigned to them (`src/main/records/clients/clients.ts:384`). Variants, each in the owning module:

| Table | Staff see | Source |
|---|---|---|
| `tasks` | Tasks on their clients, tasks given to them, and client-less tasks they created | `src/main/records/work/tasks.ts:133` (`taskFor`) |
| `data_issues` | Issues on their clients; practice-wide issues (no client) are for managers and partners | `src/main/records/aml/issues.ts:145` |
| `notifications` | Their own and those of their audiences (`everyone`; `managers` and `partners` by rank) — scoped by recipient, not by client | `src/main/records/insights/notifications.ts:34`, `:42` |
| `audit_log` | Not the log itself (manager+). Activity → Today shows summaries of their own actions and their clients' entries, without the before/after values | `src/main/records/aml/audit-log.ts`; `src/main/records/insights/activity.ts:158` |
| `assistant_conversations`, `assistant_messages` | Their own conversations; managers and partners read anyone's | `src/main/integrations/assistant/chat.ts:107`, `:114` |
| `credential_vault` | Their clients' login metadata (platform, user id, address) on the reference sheet; no practice logins; no secrets | `src/main/references/sheet.ts:111`; `vault.ts:746`, `:751` |
| Forecast (and the assistant's Forecast briefing), Reports (and its PDF), Security (the overview, the sign-in history) | Refused, as their routes are (OD-3 (a)) | `src/main/ipc/analytics.ts`; `src/main/ipc/integrations.ts` (`assistant.briefing` with kind `forecast`, P1.51b); `docs/01_PRD.md` GAP-05 |
| The workbook import (every `import.*` channel but `import.status`) | Refused, as are managers, as the route and Settings → Import are (OD-4 (b)); `import.status` lists no imports for either | `src/main/import/service.ts`; `docs/01_PRD.md` GAP-08 |

### 7.3 Per-table access matrix

"Client access" means `assertClientAccess` for one record and `clientScopeSql` for lists (§7.1, rows 5–6): staff limited to their assigned clients, managers and partners unrestricted. "Manager+" means manager or partner. "Data explorer" is the dictionary's `browse` level for the read-only Data explorer (`src/main/import/explorer.ts`), separate from the screens that own the table. Every write named here is recorded in the audit log unless its channel is `audited: false` (`notifications.refresh`, `notifications.markRead`, `notifications.markDone`, `notifications.reopen`, `assistant.chat`, `assistant.deleteConversation`, `auth.signIn`, `auth.signOut`, `auth.activity`, `auth.reauth`, `setup.progress`, `backup.restartToRestore`, `unlock.submit`, `unlock.quit`, `appearance.set`; from `src/shared/contracts/*.ts`).

| Table | Data explorer | Read | Write | Delete | Enforced in (`src/main/…`) |
|---|---|---|---|---|---|
| `clients` | everyone | Everyone; staff only clients assigned to them | Create: everyone (a member of staff's new client is assigned to them, `clients.ts:384`). Update, status: anyone with access. Assign, change code: manager+ | Manager+, refused while kept records exist (§7.4) | `records/clients/clients.ts`, `list.ts` (assertClientAccess, clientScopeSql); `hooks.ts` kept-record checks |
| `client_services` | everyone | Client access | Client access | Client access | `records/clients/services.ts` (assertClientAccess) |
| `client_income_sources` | everyone | Client access | Client access | Client access | `records/clients/registers.ts` (assertClientAccess via the row's client) |
| `client_other_names` | everyone | Client access | Client access | Client access | `records/clients/registers.ts` |
| `client_links` | everyone | Client access to either side | Client access | Client access | `records/clients/registers.ts` |
| `client_contacts` | everyone | Client access | Client access | Client access | `records/clients/contacts.ts` (assertClientAccess) |
| `client_members` | everyone | Client access; NI number revealed only through `clients.reveal`, to a manager or a partner who entered their password in the last 5 minutes (OD-7), audited | Client access | Client access | `records/clients/registers.ts`, `clients.ts` `revealSealed` |
| `deadlines` | everyone | Client access (lists via clientScopeSql) | Mark filed / not needed / reopen: client access. Assign to someone, recheck all: manager+ | With the client (CASCADE); regenerated by the rules | `records/compliance/deadlines.ts` |
| `sa_registrations` | everyone | Client access | Client access | Client access | `records/clients/registers.ts` |
| `hmrc_submission_log` | everyone | Client access | Client access | **Partner only**; blocks client delete | `records/compliance/hmrc.ts` (requirePartnerToDelete) |
| `onboarding_marks` | everyone | Client access | Client access; *Recheck all clients* drops the marks the record now covers on the clients the person may see (staff: their own; P1.44a) | Client access (unmark) | `records/compliance/onboarding.ts` |
| `vat_obligations` | managers (the period key hidden) | Client access: `hmrcVat.client` (the obligations timeline, never a period key); the deadline planner, notices and preview read it in the main process | The VAT sync's store (`sync/store.ts`), main process only; rows are never deleted, only marked `gone_since`; `hmrcVat.submit` marks the obligation received (`integrations/hmrc/vat-return.ts`) | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `vat-return.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1214_vat_obligations.ts`
| `vat_liabilities` | managers | Client access: `hmrcVat.client` and `hmrcPay.journeys` (liabilities, with **Pay now**); the notices and risk reasons read it | The VAT sync's store (`sync/store.ts`), main process only; matched by the store, not by a key (P8.57) | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `payments-flow.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1215_vat_liabilities.ts`
| `vat_payments` | managers | Client access: `hmrcVat.client` (liabilities and payments) | The VAT sync's store (`sync/store.ts`), main process only | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1216_vat_payments.ts`
| `vat_penalties` | managers | Client access: `hmrcVat.client`; the notices and risk reasons read it | The HMRC sync (`sync/store.ts`), main process only | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1217_vat_penalties.ts`
| `vat_customer_info` | managers | Client access: `hmrcSync.identity` and `suggestions` (the previewed suggestions and the identity confirmation, `preview.ts`) | The VAT sync's store (`sync/store.ts`), main process only; one row per client and environment, replaced, except `business_name`, which a person's Check a UK VAT number writes (`vat-check-run.ts`) and the store only clears once the client's VAT number has changed; never writes `clients`, except a suggestion a person applies (`hmrcSync.applySuggestion`) | With the client (CASCADE) only | `integrations/hmrc/preview.ts`, `sync/store.ts`, `db/migrations/1200_integrations/1218_vat_customer_info.ts`
| `vat_returns` | managers | Client access: `hmrcVat.client` and `returnForm` (period choice, receipt, outcome unknown) | `hmrcVat.submit` and `hmrcVat.checkReturn`: manager+ with client access; written `sending` before the POST (`integrations/hmrc/vat-return.ts`) | Never: a kept record (a client with one can't be deleted) | `integrations/hmrc/vat-return.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1219_vat_returns.ts`
| `vat_return_drafts` | managers | Client access, through `hmrcVat.returnForm`, which carries each open period's draft with who prepared it and when (staff: their own clients; P8.45h) | `hmrcVat.saveDraft` (P8.45h), staff with client access, refused while read-only; never sent to HMRC; audited as prepared and on a change of preparer, never with a box figure | With the client or the obligation (CASCADE). Target (P8.45g): by `hmrcVat.submit`, in the transaction that records HMRC's acceptance | `db/migrations/1200_integrations/1230_vat_return_drafts.ts`; target `integrations/hmrc/vat-drafts.ts` (proposed name) |
| `hmrc_payment_journeys` | managers | Client access: `hmrcPay.journeys` (the journey's status on the client file's HMRC tab) | `hmrcPay.start` and `hmrcPay.check` (staff with client access), main process only: the row when HMRC starts the journey, then HMRC's status from the poll; never card or bank data | With the client (CASCADE) only | `integrations/hmrc/payments-flow.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1220_hmrc_payment_journeys.ts`
| `itsa_status` | managers | Client access: `hmrcItsa.client` (the previewed suggestion for the `mtd_income_tax` service and the tax return obligations) | The Income Tax sync, main process only; one row per client, tax year and environment, replaced; next year only once HMRC has set it; never writes `clients` | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1224_itsa_status.ts`
| `itsa_businesses` | managers | Client access: `hmrcItsa.client` (each business, its quarterly period type and "reporting annually until …") | The Income Tax sync, main process only; one row per client, business and environment, replaced; never writes `clients` | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1225_itsa_businesses.ts`
| `itsa_obligations` | managers | Client access: `hmrcItsa.client` (each business's quarters and the tax return); the `mtd_update` and `self_assessment` deadlines through `DeadlineFacts.hmrc` | The Income Tax sync, main process only; never deleted, `gone_since` instead; never writes `clients` or `deadlines` | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1226_itsa_obligations.ts`
| `itsa_calculations` | managers | Client access: `hmrcItsa.client` (the calculation viewer with HMRC's disclaimer, main agent only) | The Income Tax sync, main process only, for main agents only; never writes `clients` or `deadlines` | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1227_itsa_calculations.ts`
| `sa_account_snapshots` | managers | Client access: `hmrcItsa.client` (the Self Assessment balance, payments and allocations, main agent only) | The Income Tax sync, main process only, for main agents only; one row per client, part and environment, replaced; never writes `clients` or `deadlines` | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1228_sa_account_snapshots.ts`
| `sa_penalties` | managers | Client access: `hmrcItsa.client` (penalty points and late-payment penalties) and the risk reasons (main agent only) | The Income Tax sync, main process only, for main agents only; one row per client and environment, replaced; never writes `clients` or `deadlines` | With the client (CASCADE) only | `integrations/hmrc/sync/store.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1229_sa_penalties.ts`
| `itsa_biss` | managers | Client access, through `hmrcItsa.client` (P8.83h): this tax year's income, expenses and net and taxable profit or loss per business, with HMRC's as-at (`last_seen_at`) and the in-year disclaimer, for main and supporting agents; a business with no row carries nothing. Target (P8.83i): the Income Tax section shows it | The Income Tax sync (P8.83g), main process only, for main and supporting agents, once a London day while the relationship is `ok`; one row per client, business, tax year and environment, replaced; never writes `clients` or `deadlines` | With the client (CASCADE) only | `db/migrations/1200_integrations/1232_itsa_biss.ts`, `integrations/hmrc/sync/store.ts`, `integrations/hmrc/sync/service.ts` (`itsaSummaryCalls`), `ipc/hmrc.ts` (`clientItsa`)
| `payroll_schemes` | everyone | Client access | Client access | Client access | `records/clients/registers.ts` |
| `payroll_scheme_years` | everyone | Client access (via the scheme's client) | Client access | Client access | `records/clients/registers.ts` |
| `pension_schemes` | everyone | Client access | Client access | Client access | `records/clients/registers.ts` |
| `aml_checks` | everyone | Client access; ID number revealed only through `aml.reveal`, to a manager or a partner who entered their password in the last 5 minutes (OD-7), audited | Client access | **Partner only**, and only after five years from the relationship's end; blocks client delete | `records/aml/checks.ts` |
| `data_issues` | everyone | Client access; practice-wide issues (no client) managers+ only | Status and note: client access (system raises and resolves) | Never deleted by a channel (resolved or waived) | `records/aml/issues.ts` (`scopeFor`, line 145) |
| `tasks` | everyone | Staff: tasks on their clients, given to them, or their own client-less tasks; managers and partners: all | Same rule (`taskFor()` also guards `assignTasks()`) | Same rule | `records/work/tasks.ts` (`taskFor`, line 133) |
| `wip_entries` | everyone | Client access | Client access | **Partner only**; blocks client delete | `records/work/wip.ts` |
| `invoices` | everyone | Client access | Client access | Drafts: client access. Issued: **partner only**. Either is refused while credit notes point at it; blocks client delete | `records/work/invoices.ts` |
| `invoice_lines` | everyone | Client access (via the invoice) | With the invoice | With the invoice (CASCADE) | `records/work/invoices.ts` |
| `receipts` | everyone | Client access | Client access | **Partner only**; blocks client delete | `records/work/receipts.ts` |
| `communications` | everyone | Client access (lists via clientScopeSql) | Log: client access. Edit: the author or manager+ | The author or manager+ | `records/comms/communications.ts` |
| `email_templates` | everyone | Everyone (no client link) | Manager+ | Manager+ (built-in: reset, not delete) | `records/comms/templates.ts` |
| `documents` | everyone | Client access | Client access | **Partner only**; blocks client delete | `records/comms/documents.ts` |
| `file_folders` | everyone | Client access, through the files domain's channels (`files.list`, `files.search`; P11.33, P11.58) | Made with its client, and for any client found without one (P11.17, P11.19); kept in step with the disk by the scan's pass (P11.18, P11.24) | Never by the app; it goes with its client, and a folder with files keeps its client | `1301_client_files`; `files/folders.ts` |
| `client_files` | everyone | Client access (`files.list`, `files.search`; P11.33, P11.58) | The scan, through `fileIndex()` alone (P11.22, P11.24). Client access to add, rename, move, tag and seal (P11.36 to P11.46); unsealing manager+ (`files.unseal`, P11.46) | **Partner only**, and only a missing file's record (`files.forget`, P11.43); blocks client delete | `1301_client_files`; `files/index-store.ts`, `files/scan.ts` |
| `file_scans` | managers | The last run: managers and partners (`fileLocation.get`, P11.14). The run a person started with Scan now: that person, whatever their role (`files.scanNow`, P11.28). No row names a client, a file or a path | The scan only (P11.24) | The scan keeps the newest 200 (P11.24) | `1301_client_files`; `files/scan.ts`; `ipc/files.ts` |
| `file_tags` | everyone | Everyone: the practice's list, with counts of the files the person may see (`fileTags.list`; P11.30, P11.31) | `saveTag()`: anyone adds, renames, recolours and moves a tag of the practice's own; a ready-made tag changes colour only (`fileTags.save`; P11.30, P11.31). `taxYearTag()` makes a tax year's tag, under Tax year, the first time it is used (P11.32), for `files.tag` (P11.42) | `removeTag()`: manager+, and only a tag of the practice's own with no tags under it; its rows in `client_file_tags` go with it, and no file does (`fileTags.remove`; P11.30, P11.31) | `1302_file_tags`; `files/tags.ts` |
| `client_file_tags` | everyone (staff: their clients' files) | Client access, with the file (`files.list`, `files.search`) | `setTags()`, for the files it is given (P11.30); client access, checked by its channel (`files.tag`, P11.42) | `setTags()`, by taking the tag off; with the file's record, and with the tag | `1302_file_tags`; `files/tags.ts` |
| `client_identifiers` | everyone | Client access | Client access | Client access | `references/identifiers.ts` |
| `agent_authorisations` | everyone | Client access; code shown only through `references.revealAuthorisationCode`, with the vault unlocked, to a manager or a partner who entered their password in the last 5 minutes (OD-7), audited | Client access; setting a code needs the vault unlocked | Client access | `references/authorisations.ts`, `vault.ts` |
| `hmrc_relationships` | managers (the identifier fingerprint and the confirmation's fingerprint hidden) | Client access: `hmrcAgent.authorisation` (the client file's HMRC tab); the preview, risk reasons and sync read it in the main process | The Agent Authorisation channels `hmrcAgent.request`, `refresh`, `cancel`, `check` (client access) and `deauthorise` (partner with re-entered password), and the sync (`integrations/hmrc/relationships.ts`, `sync/facts.ts`, `sync/service.ts`) | With the client (CASCADE) | `integrations/hmrc/relationships.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1212_hmrc_relationships.ts`
| `hmrc_invitations` | managers | Client access: `hmrcAgent.authorisation` (the request tracker); the risk reasons read it in the main process | `hmrcAgent.request`, `refresh`, `cancel` and `check` (client access), main process only (`integrations/hmrc/relationships.ts`) | With the client (CASCADE) | `integrations/hmrc/relationships.ts`, `db/migrations/1200_integrations/1213_hmrc_invitations.ts`
| `credential_consents` | everyone | Client access (reference sheet) | Record / withdraw: manager+ with client access; bulk: partner | Never (history kept); blocks client delete | `references/vault.ts:562`, `:591`, `:635` |
| `credential_vault` | everyone | Client logins: client access (metadata only); practice logins: manager+ | Manager+ with client access | Manager+ | `references/vault.ts:746`, `:839`, `:901` |
| `credential_secrets` | never | Never listed; one secret revealed at a time, manager+, vault unlocked, audited | Manager+, vault unlocked | Manager+; withdrawal of permission deletes a client's sign-ins | `references/vault.ts:928`, `:946` |
| `vault_keys` | never | Main process only | Set up, change passphrase: partner (with re-entered password for the change) | Older versions deleted by a passphrase change after every secret is resealed (`vault.ts:444`) | `references/vault.ts:291`, `:398`; `ipc/references.ts:120` |
| `firm` | managers | Everyone (`firm.get`) | Manager+ (`firm.update`); `setup.saveFirm` only while nobody can sign in (`auth/setup.ts:35`) | Never | `auth/firm.ts` |
| `practice_identifiers` | managers | Everyone | Manager+ | Manager+ | `references/practice.ts:118`, `:193` |
| `users` | managers | `people.directory` (names for pickers): everyone. `people.list`: partner (`auth/people.ts:105`) | Partner (`manage people`); own password and idle time: self | Partner, refused while person-link checks find records (§7.5) | `auth/people.ts:92`, `person-links.ts` |
| `invites` | never | Partner (listed with `people.list`) | Create, renew: partner | Cancel (kept, `cancelled_at` set): partner | `auth/invites.ts:116`, `:153`, `:175` |
| `licence_keys` | managers | Any signed-in person (`licence.keys`, `ipc/licence.ts:71`) | Manager+ (enter key, choose trial) | Never | `ipc/licence.ts` |
| `licence_state` | never | Main process only | Licence service only | Never | `licence/store.ts` |
| `hmrc_connections` | managers (the refresh token hidden) | Manager+: `hmrcConnection.settings`, `status` and `diagnostics` (the refresh token never leaves the main process) | Partner with re-entered password: `hmrcConnection.connect` and `disconnect`; the token refresh (`integrations/hmrc/connections.ts`), main process only | Not yet: a disconnect keeps the row as `disconnected` | `ipc/hmrc.ts`, `integrations/hmrc/connections.ts`, `db/migrations/1200_integrations/1210_hmrc_connections.ts`
| `hmrc_api_log` | managers | Manager+: `hmrcApiLog.list` and `hmrcApiLog.export`, Diagnostics | `HmrcClient`, one row per attempt (`integrations/hmrc/api-log.ts`), main process only | Pruned after 24 months (OD-44); never changed | `integrations/hmrc/api-log.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1211_hmrc_api_log.ts`
| `hmrc_sync_runs` | managers | Manager+: `hmrcSync.status`, Diagnostics and `hmrcSync.report` | The HMRC sync (`sync/ledger.ts`), main process only: written at the start, its heartbeat moved, finished in `finally`; a held non-sync plan written once | Pruned after 400 days (OD-44) | `integrations/hmrc/sync/ledger.ts`, `ipc/hmrc.ts`, `db/migrations/1200_integrations/1221_hmrc_sync_runs.ts`
| `hmrc_sync_client_results` | managers | Manager+: `hmrcSync.report` (reconciliation), `hmrcSync.shadowDiff` (*What HMRC would change*) and the client's sync history | The HMRC sync (`sync/ledger.ts`), main process only: one row per client and service at the end of its part of the run; `sync/shadow.ts` marks a difference explained (`hmrcSync.markExplained`, partner) | With its run (400 days, OD-44) or its client | `integrations/hmrc/sync/ledger.ts`, `shadow.ts`, `db/migrations/1200_integrations/1222_hmrc_sync_client_results.ts`
| `hmrc_snapshots` | never (holds period keys) | Main process only: the sync's store (C10.7); never browsed, never in a DTO | The HMRC sync (`sync/store.ts`), main process only: stored `pending` in phase 1, accepted, held, rejected or superseded after; `hmrcSync.acceptHeld` and `rejectHeld` (partner) move a held one (`sync/shadow.ts`) | The latest accepted, the latest held and the two before per slot (OD-44); pending ones left by an unfinished look; with the client | `integrations/hmrc/sync/store.ts`, `shadow.ts`, `db/migrations/1200_integrations/1223_hmrc_snapshots.ts`
| `import_batches` | managers | Manager+ (explorer); the Import screen's list: partner | Choose, preview, save the report, load the passwords, commit, undo: **partner** (OD-4 (b)) | Never | `import/service.ts` |
| `import_links` | managers | Manager+ (explorer; snapshot hidden) | Import engine (partner commit) | Undo of the latest import | `import/service.ts`, `import/core/engine.ts` |
| `import_changes` | managers | Manager+ (explorer; snapshots hidden) | Import engine | Never (journal) | `import/service.ts` |
| `import_held_rows` | managers | Manager+ (explorer; `payload_enc` shown as "held"); the held-rows channels: partner (OD-19, P5.16 onward) | Import engine (partner commit, insert-only); attribute and discard: **partner**; expiry: the `import.heldExpiry` job | Undo of the import that held it; with the client it was attributed to | `src/main/db/migrations/1000_import/1003_import_held_rows.ts` today; the import service from P5.16 |
| `audit_log` | managers | Audit log screen, check and CSV export: manager+. Activity → Today: summaries, staff scoped to their own actions and their clients | `recordChange()` only (append-only triggers) | Never (trigger refuses) | `records/aml/audit-log.ts`, `records/insights/activity.ts:158` |
| `backups` | managers | Manager+ | Make, test, settings: manager+. Restore: partner with re-entered password | **Partner** (`requirePartnerToDelete`) | `ipc/backup.ts` |
| `backup_document_hashes` | never | Main process only | Backup creation | Backup maintenance | `backup/create.ts` |
| `recovery_sheets` | managers | Any signed-in person, as recovery status (`recovery.status`) | Save or print the sheet: partner with re-entered password | Never | `ipc/backup.ts:422`–`:439` |
| `notifications` | managers | Own and own audiences' (`mineSql`) | Mark read / done / reopen: own and audiences'. Practice notification settings: manager+ | Not by a channel; the scheduler deletes done notifications after 90 days (`services/scheduler.ts:286`) | `records/insights/notifications.ts:42` |
| `notification_seen` | never | Main process only | Scheduler | Scheduler, after 400 days (`services/scheduler.ts:287`) | `services/scheduler.ts` |
| `ch_company_state` | managers | Through the client file (client access); explorer: managers | System (daily check, stream) and manager-started checks | System | `integrations/companies-house/watch.ts`; `ipc/integrations.ts` (manager to start a check) |
| `ch_changes` | everyone | Client access | System (audited as the system actor) | With the client (CASCADE) | `integrations/companies-house/watch.ts` (assertClientAccess) |
| `assistant_conversations` | never | The person who had it, or manager+ | Started by the person; a client link needs client access | With the person (CASCADE) | `integrations/assistant/chat.ts:107`, `:151` |
| `assistant_messages` | never | As its conversation | `assistant.chat` on a conversation the person may open (owner or manager+, `chat.ts:104`) | With the conversation | `integrations/assistant/chat.ts` |
| `sessions` | never | Own session info; Security: manager+ see everyone | Auth channels (`audited: false`) | With the person | `auth/sessions.ts`, `records/analytics/security.ts:338` |
| `user_totp` | managers (secret, reference and last step hidden) | Whether a person's second factor is on: the person (`account.secondFactor`) and partners (`people.list`); the secret, reference and last step are never sent | The person's own channels (`account.beginSecondFactor`, `confirmSecondFactor`, `turnOffSecondFactor`) and a partner turning a person's off (`people.turnOffSecondFactor`) | With the person (CASCADE); turning it off deletes the row | `auth/totp.ts`, `auth/people.ts`, `ipc/auth.ts`
| `sign_in_events` | managers | Security → Sign-in history: manager+ see everyone | Auth channels (`audited: false`) | Never | `records/analytics/security.ts` |
| `settings` | never | Through the owning domain's channels | Per owning domain (email, Companies House, notification and billing settings: manager+; appearance: own) | Per owning domain | `db/settings.ts` and each domain |
| `app_meta` | never | Main process only | Main process only | Never | `access/audit.ts`, `records/clients/codes.ts` |
| `schema_migrations` | never | Main process only | `migrate()` only | Never | `db/migrate.ts` |

Every table in the database has a row above, and every table has an entry in the data dictionary (enforced by `tests/main/import/explorer.test.ts:14`). There is no table without an access rule. The rules are, however, enforced by each handler calling the policy functions, and no test yet walks every channel as each role to prove it (GAP-SC-09): the access matrix (`tests/main/access-matrix.test.ts`, P1.42) classifies every channel and proves client-scoped ones as their fixtures land (P1.43–P1.47d), holding the rest in a pending list that may only shrink.

### 7.4 Kept records: what stops a client being deleted

Deleting a client needs a manager or partner with access to it (`clients.ts:604`–`:606`) and is refused while any of these hold rows for it. Each domain registers its check from its own `register…Handlers()`; the refusal lists them in words and suggests "Former client" instead.

| Check id | Tables | Registered in |
|---|---|---|
| `work.invoices` | `invoices`, `invoice_lines` | `src/main/ipc/work.ts:62` |
| `work.receipts` | `receipts` | `src/main/ipc/work.ts:68` |
| `work.wip` | `wip_entries` | `src/main/ipc/work.ts:74` |
| `compliance.hmrcSubmissions` | `hmrc_submission_log` | `src/main/ipc/compliance.ts:64` |
| `aml.checks` | `aml_checks` | `src/main/ipc/aml.ts:34` |
| `comms.documents` | `documents` | `src/main/ipc/comms.ts:60` |
| `references.consents` | `credential_consents` | `src/main/ipc/references.ts:60` |
| `files.clientFiles` | `client_files`, each through its folder's record in `file_folders` | `src/main/ipc/files.ts` (`registerFilesHandlers()`), with or without the `clientFolders` switch |
| *schema fallback* | any table whose foreign key to `clients` is neither CASCADE nor SET NULL and is not covered above | `blockingReferences()`, `hooks.ts:69` |

Of the eight NO ACTION foreign keys to `clients` (§5.2), seven are the tables of the first seven checks above; the fallback catches the eighth, `vat_returns.client_id` (a VAT return filed through the CRM is kept, §4.3 rule 10). It exists so a new kept table cannot be missed.

A client's files are kept one step further down (P11.9a): `file_folders.client_id` is CASCADE, so the folder's record goes with its client, and `client_files.folder_id` is NO ACTION, so the database refuses the delete while the folder holds a file's record, present, missing or sealed. The fallback reads only keys that point at `clients` itself, so it doesn't see this one: `files.clientFiles` counts those records (P11.19, `countClientFiles()` in `src/main/files/folders.ts`), and the refusal reads "3 files in its client folder" whichever way a copy is switched. A client whose folder holds no file's record is deleted, and its folder's record goes with it, counted in the audit entry's `records_removed`; the folder on the disk is never touched. The stored document a sealed file became is counted by `comms.documents` as well. No code writes a file's record yet (the index, P11.22 onwards). Partner-only deletion of the kept records themselves:

| Record | Rule | Source |
|---|---|---|
| Invoice or credit note | A draft: anyone with client access. Issued: partner only. Draft or issued, refused while credit notes point at it | `src/main/records/work/invoices.ts` (`deleteInvoice`) |
| Receipt | Partner only | `src/main/records/work/receipts.ts` (`deleteReceipt`) |
| Work in progress | Partner only | `src/main/records/work/wip.ts` (`deleteWip`) |
| HMRC submission | Partner only | `src/main/records/compliance/hmrc.ts` (`deleteSubmission`) |
| AML check | Partner only, and only when the client is a former client and five years have passed since `relationship_ended_on` | `src/main/records/aml/checks.ts` (`deleteCheck`) |
| Document | Partner only | `src/main/records/comms/documents.ts` (`deleteDocument`) |
| Backup | Partner only | `src/main/ipc/backup.ts` (`backup.delete`) |
| Consent record | Never deleted; withdrawn (`withdrawn_on`, `withdrawn_by`) | `src/main/references/vault.ts:635` |

### 7.5 Person links: what stops a person being removed

Removing a person is a partner's action (`src/main/auth/people.ts:92`) and is refused while any check below counts rows naming them; the person's access is turned off instead, which keeps every record that names them. A removal the checks miss but a foreign key refuses is turned into the same answer (`person-links.ts:16`–`:18`).

| Check id | Counts | Registered in |
|---|---|---|
| `clients.assigned`, `clients.partner` | `clients.assigned_to`, `clients.partner_id` | built in, `src/main/auth/person-links.ts:45`; again in `src/main/ipc/clients.ts:46`, `:51` |
| `compliance.deadlines`, `compliance.deadlinesClosed`, `compliance.hmrcSubmissions` | `deadlines.assignee_id`, `deadlines.done_by`, `hmrc_submission_log.submitted_by` | `src/main/ipc/compliance.ts:49`–`:63` |
| `work.tasks`, `work.tasksClosed`, `work.wip`, `work.invoices`, `work.receipts` | `tasks.assignee_id`, `tasks.done_by`, `wip_entries.person_id`, `invoices.issued_by`, `receipts.recorded_by` | `src/main/ipc/work.ts:37`–`:61` |
| `aml.checkedBy` | `aml_checks.checked_by` | `src/main/ipc/aml.ts:40` |
| `comms.author`, `comms.followedUp`, `comms.documents` | `communications.author_id`, `communications.follow_up_done_by`, `documents.added_by` | `src/main/ipc/comms.ts:45`–`:59` |
| `references.consents` | `credential_consents.recorded_by` or `withdrawn_by` | `src/main/ipc/references.ts:66` |
| `import.batches` | `import_batches.committed_by` or `undone_by` | `src/main/ipc/import.ts:31` |
| `backup.backups`, `backup.recoverySheets` | `backups.made_by` or `tested_by`; `recovery_sheets.user_id` | `src/main/ipc/backup.ts:191`, `:196` |
| `licence.keys` | `licence_keys.entered_by` | `src/main/ipc/licence.ts:61` |
| `files.addedBy` | `client_files.added_by` | `src/main/ipc/files.ts` (`registerFilesHandlers()`), with or without the `clientFolders` switch |

The 18 NO ACTION foreign keys to `users` in the table's rows above `files.addedBy` are all covered, and so are `hmrc_payment_journeys.started_by` and `vat_returns.confirmed_by` (`hmrc.paymentJourneys` and `hmrc.vatReturns`, `src/main/ipc/hmrc.ts`). The twenty-first, `client_files.added_by` (P11.9a), is covered by `files.addedBy` since P11.19 ("2 client files they added", `countFilesAddedBy()`), before any code writes that column. `backups`, `recovery_sheets` and `licence_keys` are SET NULL in the schema but are still checked, so their history keeps naming a current person.

### 7.6 What never reaches the renderer

| Category | Tables or columns | Rule | Source |
|---|---|---|---|
| Never browsable in the Data explorer (13) | `credential_secrets`, `vault_keys`, `invites`, `licence_state`, `backup_document_hashes`, `notification_seen`, `assistant_conversations`, `assistant_messages`, `sessions`, `settings`, `app_meta`, `schema_migrations`, `hmrc_snapshots` | `browse: 'never'`; the list is pinned by a test | `import-dictionary.ts`; `tests/main/import/explorer.test.ts:46`–`:48` |
| Hidden columns (never leave the main process from the Data explorer) | `users.password_hash`; `agent_authorisations.code_enc`, `code_key_version`; `import_links.snapshot_json`; `import_changes.before_json`, `after_json`, `prev_link_json`; `audit_log.prev_hash`, `hash`; `ch_company_state.profile_json`; `ch_changes.change_key`, `detail`; `hmrc_relationships.identifier_fp`, `identity_confirmed_fp`; `vat_obligations.period_key` | `hidden` in the dictionary; filtered before the SELECT is built | `explorer.ts:79` |
| Sealed columns | every `*_enc` column | Shown as `held` or empty; not searchable or sortable | `explorer.ts:149`; `import-dictionary.ts` (`columnTreatment`) |
| Values that never leave the main process at all | `sessions.id`; `users.password_hash`; `invites.token_hash`; `vault_keys` (salt, verifier); `licence_state.sealed`; the vault key; the database key (except onto the recovery sheet, `src/main/security/recovery-sheet.ts:7`) | No channel's response type carries them (none of these names appears in `src/shared/contracts/` outside the dictionary) | `0001_core.ts:81`; contracts |
| Values released one at a time, each audited | NI numbers (`clients.reveal`, manager+, password re-entered within 5 minutes, OD-7) and the Companies House authentication code (`clients.reveal`, client access), ID document number (`aml.reveal`, manager+, password re-entered, OD-7), a vault secret (`vault.reveal`, manager+, vault unlocked, with "client present" for a government sign-in), a posted authorisation code (`references.revealAuthorisationCode`, manager+, password re-entered, vault unlocked, OD-7) | Explicit reveal channels writing `recordChange()` | `src/main/ipc/clients.ts`, `aml.ts`, `references.ts` |
| Never given to the local assistant | A client's tax references, NI number and authentication codes, and anything shaped like one | Replaced by `[withheld]` | `src/main/integrations/assistant/redact.ts` |

"Never browsable" is a Data explorer rule, not a claim that nothing from the table reaches a screen: `settings` values reach their owning screens (sealed secrets as held or not), a person's own assistant conversations reach them, invitations reach partners through `people.list`, and session and sign-in history reach Security.

**Gaps in this section:** none open for reveals: since P1.56–P1.58 (OD-7) an NI number, an ID document number and a posted authorisation code are shown only to a manager or a partner who entered their password in the last 5 minutes, refused `forbidden` with field `reauth` otherwise, and audited only once shown (GAP-SC-13, closed); notification visibility is by recipient and audience, not by client, so a notification carrying a `client_id` sent to an audience would reach staff not assigned to that client — no code sends one today (the audiences used are `managers` and `partners`), and since P1.49 `notify()` refuses an `everyone` notification that carries a `client_id` (GAP-SC-14, closed).


---

## 8. Encryption at rest

### 8.1 Layers

| Layer | Protects | Key | Cipher and format | Source | Status |
|---|---|---|---|---|---|
| Whole database | Every table, index and the WAL, against anyone reading the file without the key | 32 random bytes (`createDatabaseKey()`, `src/main/db/key-file.ts`), kept in `database-key.json` beside the database wrapped by the OS key store (§8.2), used as a raw key | SQLCipher 4 settings: `cipher = 'sqlcipher'`, `legacy = 4`, `key = "x'<hex>'"` | `src/main/db/connection.ts:52` | Current |
| Field-crypto | NI numbers, Companies House authentication codes, ID document numbers, and secret settings — so they never appear in screens, exports, logs or the audit log in clear, and a value copied into another column will not open | HKDF-SHA256 from the database key (salt `aeterna-crm/field-crypto`, info `v1 aes-256-gcm`), 32 bytes | AES-256-GCM, fresh 12-byte nonce per value, the column's *context* as associated data; stored `v1:` + base64(nonce ‖ tag ‖ ciphertext) | `src/main/security/field-crypto.ts:1`–`:92` | Current |
| Vault | Stored logins' secrets and posted HMRC authorisation codes, even against someone holding the database and its key | scrypt(passphrase NFKC, salt, 32 bytes) with N = 2^17, r = 8, p = 1 (`DEFAULT_KDF`, `src/main/references/vault.ts:88`); the passphrase is never stored; only an HMAC-SHA256 verifier of `aeterna-vault-verifier-v1` is (`vault_keys`) | AES-256-GCM, fresh 12-byte IV, AAD per item; stored `vault1:` + base64(iv ‖ tag ‖ ciphertext) | `vault.ts:1`–`:32`, `:138`–`:200` | Current |
| Licence markers | The trial and licence state, against editing or copying between PCs | HMAC keyed to this PC | HMAC seal on each copy (data folder, database row, beside the data folder, outside every app folder) | `src/main/licence/store.ts:1`–`:20` | Current |
| Backups | The database copy's header, the stored documents and the document index | HKDF-SHA256 from the database key: header, names and per-stream content keys (`backup-*-v3`) | AES-256-GCM in 1 MiB chunks, nonce = chunk number, chunk number, purpose and last-flag authenticated; header MAC; keyed document names | `src/main/backup/crypto.ts:1`–`:53` | Current. Backups never contain the key (`docs/ARCHITECTURE.md`, backup domain). |
| Stored documents (live) | Files under the data folder's `documents` folder, against anyone reading the folder without the database key | HKDF-SHA256 from the database key (`documentKeys()`, info `stored-document-content-v1`), one content key per file from its own random 16-byte salt; read from the key file and checked against the open database (`backupEnvironment()`) | The backup stream format with purpose `stored`: a 16-byte mark (`AETERNA-DOC-v1`), the salt, then AES-256-GCM in 1 MiB chunks, nonce = chunk number, chunk number, purpose and last-flag authenticated; written under a working name and renamed into place. Opening decrypts to a read-only copy in a private temporary folder, removed after 30 minutes, at the next opening after that, or when the app quits; changes to the copy aren't kept. Every copy is marked as from the internet before it is made read-only (`markFromInternet()`: on Windows a `Zone.Identifier` stream with `ZoneId=3`, P2.48c), since the store doesn't record where a file came from, so Office opens it in Protected View with its macros blocked and SmartScreen checks anything run from it; a copy that can't be marked is removed and not opened. The Mac's quarantine flag waits for the Mac build (OD-88). Backups copy the encrypted file unchanged and a restore puts it back, so the same database key opens it | `src/main/records/comms/documents.ts` (*At rest*), `src/main/backup/crypto.ts` | Current (P2.48, P2.49, OD-13). Plain files stored before P2.48 are encrypted once at start-up step 4 (`convertStoredDocuments()`, `src/main/startup/conversions.ts`): each under a working name beside it, read back and checked, made durable, then renamed over the plain file; each converted document is recorded in `app_meta` (`conversion:stored-documents-at-rest-v1:progress`) as it goes, so a run cut off part-way resumes, and the run is recorded as `conversion:stored-documents-at-rest-v1` once nothing is left. A file that can't be converted stays plain, still opens, is listed in the log and is tried again at the next start |

### 8.2 The database key

- Created once, only where no key file exists, written in full under a temporary name, flushed and linked into place (`createDatabaseKey()`, `writeDatabaseKey()` in `key-file.ts`); a key is never replaced (`docs/ARCHITECTURE.md`, Database).
- The file holds the key wrapped by the OS key store (Electron `safeStorage`: DPAPI on Windows; OD-11, P1.20): `{ "version": 2, "wrappedKey": "<base64>", "createdAt" }`. A plain file from an earlier build (`{ "version": 1, "key": "<64 hex>", … }`) still opens and is rewritten wrapped, atomically, on the first start that opens the database with it. A wrapped file opens only for the Windows account and PC that wrapped it; elsewhere the key comes from the recovery sheet through the unlock window (`docs/04_TRD.md` §9.3). On Windows and a Mac a key is never written unprotected (OD-141, P1.20b to P1.20d): without the key store, or with one that won't seal, a new key and the recovery sheet's key are refused with a message for the platform, nothing written (the unlock puts back the file it set aside); a restore that changes the key is refused before anything is staged, and at the start that applies it waits with nothing moved, or, if the seal is refused during the swap, with everything put back, to be tried again at the next start. A staged restore's request (`restore-pending.json`) carries the key sealed by the key store (`wrappedKey`), never in the clear on Windows or a Mac; a request from an earlier build with a plain key still applies, its key sealed as the request is written again. A plain file already there still opens. (11 Dec 2026, pass 364, K3 and K4.) Was: "a new key, the recovery sheet's key and a restore's new key are refused with a message for the platform, and nothing is written or moved"; the request held the key in the clear.
- A database that will not open with the key is never renamed, emptied or replaced; start-up stops with an explanation (`connection.ts:1`–`:22`).
- The recovery sheet holds the key in short groups with check characters, printable or saved as PDF by a partner who has just re-entered their password; each saving is recorded in `recovery_sheets` with the key's fingerprint, never the key (`src/main/security/recovery-sheet.ts`; `0301_backups.ts:12`).
- **Custody.** Closed by P1.20 for a copy of the folder taken off the PC or read by another Windows account: the wrapped key file doesn't open there (GAP-SC-11; `docs/01_PRD.md` GAP-14). What remains: a program running as the same Windows account can ask the key store to unwrap the file, and with the key open every field-crypto value, because field-crypto keys derive from the same database key. Only the vault resists that. Only a Linux PC without a key store, which no buyer runs, still writes a plain key, in the key file or in a staged restore's request; on Windows and a Mac no key is written without one, in either (OD-141, P1.20d). (11 Dec 2026, OD-141.) Was: "A PC without a key store keeps a plain key file." (11 Dec 2026, pass 364, K3.) Was: "still writes a plain key file; on Windows and a Mac no key is written without one (OD-141)", while a staged restore's request held the key in the clear on every platform.

### 8.3 Field-crypto inventory (every sealed column and setting)

| Where | Column or setting key | Context (associated data) | Sealed and opened in |
|---|---|---|---|
| `clients` | `nino_enc` | `clients.nino` | `src/main/records/clients/rows.ts:37`, `clients.ts:187`, `:669` |
| `clients` | `ch_auth_code_enc` | `clients.ch_auth_code` | `rows.ts:38` |
| `client_members` | `nino_enc` | `client_members.nino` | `rows.ts:39`; `src/main/records/clients/registers.ts:342`, `:916` |
| `aml_checks` | `id_number_enc` | `aml_checks.id_number` | `src/main/records/aml/checks.ts:83`, `:510`, `:637` |
| `settings` group `email` | `smtpPassword_enc`, `m365RefreshToken_enc`, `resendApiKey_enc` | `settings.email.<key>` | `src/main/email/service.ts:52`–`:63`, `:90`, `:97` |
| `settings` group `companiesHouse` | `api_key_enc`, `stream_key_enc` | `companies_house.api_key`, `companies_house.stream_key` | `src/main/integrations/companies-house/settings.ts:19`–`:24`, `:100`–`:101` |
| `import_held_rows` | `payload_enc` | `import_held_rows.payload` | Table and CHECK in `src/main/db/migrations/1000_import/1003_import_held_rows.ts` (P5.1); sealed by the import engine at commit as the other `$sealed` intents are (P5.4), opened by `import.revealHeld` (P5.17) and by attribution (P5.18), and cleared when the row leaves *held* |

The import engine seals and opens with the same contexts (`src/main/import/core/engine.ts:140`, `:420`). The assistant opens client values only to strip them from what it is given (`src/main/integrations/assistant/redact.ts:36`). Start-up step 4 runs one-time conversions for values sealed under an older scheme; the list is empty because this build began at `v1` (`src/main/startup/conversions.ts:1`–`:18`). A value that will not open (sealed under another database's key) is treated as absent rather than crashing (`companies-house/settings.ts:37`–`:44`; `email/service.ts:86`–`:93`).

### 8.4 The vault in the schema

| Rule | Where it shows in the schema | Source |
|---|---|---|
| One verifier per passphrase version | `vault_keys` (`kdf = 'scrypt'`, `salt`, `n`, `r`, `p`, `verifier`) | `0901_references.ts`; `vault.ts:127` |
| Every sealed item names its passphrase version | `credential_secrets.key_version` (NOT NULL), `agent_authorisations.code_key_version` (paired with `code_enc` by a CHECK) → `vault_keys(version)` | `0901_references.ts` |
| Secrets bound to their place | AAD `aeterna-vault:secret:<credential_id>:<field>:<label>` and `aeterna-vault:code:<authorisation id>` | `vault.ts:216`, `:222` |
| Passphrase change | Every secret and code opened with the old key and resealed with the new in one transaction; then older `vault_keys` rows deleted | `vault.ts:398`–`:444` |
| Key in memory only | Wiped after 15 idle minutes (`VAULT_IDLE_MINUTES`, `src/shared/domain/reference-types.ts:386`), on Lock and at exit; five wrong passphrases pause unlocking for 30 seconds | `vault.ts:1`–`:32`, `:148` |
| Government sign-ins only with permission | A client's `government_sign_in` logins require an active `credential_consents` row and the practice switch; withdrawal deletes that client's sign-ins at once, without the key | `vault.ts:786`, `:635` |
| Reveals audited, values never | `vault.reveal` writes an audit entry with "client present"; secret values never enter the log | `vault.ts:946`; `audit.ts:66` |

---

## 9. The audit log and its hash chain

### 9.1 Writing: `recordChange()`

`recordChange(db, actor, { action, entity, entityId?, clientId?, summary?, before?, after? }, now)` (`src/main/access/audit.ts:140`) runs inside the caller's transaction (or opens its own), so a write and its entry commit or roll back together (`tests/main/audit.test.ts:76`).

| Step | What happens | Line |
|---|---|---|
| 1 | Read the chain head from `app_meta.audit_head` (`{ id, hash }`), falling back to the newest row | `audit.ts:142`–`:144` |
| 2 | New id = max(head id, newest row id) + 1, so an id is never reused even if rows were removed outside the app | `:147` |
| 3 | Actor: a user (`actor_kind = 'user'`, id and name) or the system (`actor_id` null, name such as `AETERNA CRM` or `Companies House check`) | `:148`–`:150` |
| 4 | `before` and `after` redacted, then JSON (see 9.2) | `:156`–`:157` |
| 5 | `prev_hash` = the head's hash, or the genesis hash SHA-256(`aeterna-crm audit log v1`) for the first entry | `:46`, `:158` |
| 6 | `hash` = SHA-256(`prev_hash` ‖ `\n` ‖ canonical entry), where the canonical entry is the JSON array `[id, created_at, actor_kind, actor_id, actor_name, action, entity, entity_id, client_id, summary, before_json, after_json, prev_hash]` | `:113`–`:133`, `:161` |
| 7 | Insert the row, then write the new head to `app_meta` in the same transaction | `:162`–`:168` |

### 9.2 What is never written

`redact()` (`audit.ts:68`) walks `before` and `after` (to depth 6). A key ending `_enc` with a value becomes `[sealed <first 8 hex of its SHA-256>]`, so a change still shows without the value. A key matching `/(password|passphrase|secret|token|nino|ni_?number|auth_?code|recovery_?words|backup_?codes)/i` becomes `[not recorded]` (`:66`). Tested in `tests/main/audit.test.ts:22`.

### 9.3 Protecting it

| Protection | How | Source |
|---|---|---|
| No edits or deletions through SQL | Triggers `audit_log_append_only_update` (BEFORE UPDATE) and `audit_log_append_only_delete` (BEFORE DELETE) both `RAISE(ABORT, 'The audit log can only be added to.')` | `0001_core.ts:284`–`:287`; `tests/main/schema.test.ts:36` |
| No foreign keys | Entries outlive the people and clients they name | `0001_core.ts:263` (comment) |
| Uniqueness | `hash` is UNIQUE; `prev_hash` and `hash` are exactly 64 characters | schema (§6.11) |
| Every write audited | The registry compares `total_changes()` and the newest audit id before and after each write channel; a change without an entry is reported (`onUnauditedWrite`: a test failure under `createTestIpc`, a warning in the app's log otherwise) | `registry.ts:67`–`:71`, `:107`–`:115` |
| Detection: `verifyAuditChain()` | Walks every entry from the genesis hash and the head, and names the first entry that is `changed` (content no longer matches its hash), `missing_before` (a gap in ids), `reordered` (`prev_hash` does not follow), `missing_at_end` (head is beyond the last row) `added_outside` (rows after the head), `unkeyed` (the app holds the audit key but the keyed part, from the switch-over on, is gone or replaced) or `key_unavailable` (the chain is keyed and the key isn't on this PC) | `audit.ts:205`; tests `audit.test.ts:50`–`:139` |
| Who checks | Security → Audit log (`aml.*` audit channels: see, check, export CSV; manager+) and the Security overview | `src/main/records/aml/audit-log.ts`; `src/main/records/analytics/security.ts:125` |

### 9.4 Limits (targets)

- **Keyed from a switch-over entry (P2.46, OD-12).** Once the app holds the audit MAC key (`useAuditKey()`; a random key in `audit-key.json` in the data folder, sealed by the OS key store, loaded at start-up step 3 by `startAuditKey()`, P2.46a, which also keeps the switch-over id there), it records one system entry `audit.keyed` on entity `audit_log`, and from that entry on `hash` is HMAC-SHA256 under the key over the same text, not SHA-256. Entries before it are checked as before. `app_meta.audit_keyed_from` caches the switch-over's id for writes; the check never trusts it. With the switch-over's id recorded outside the database (`keyedFromId`), a chain rewritten without it reads `unkeyed` and no fresh switch-over is recorded. It goes on reading `unkeyed` there after the app has written to it (P9.52c): such a write is still keyed, and when the chain was cut back to before any switch-over the new entry sits where the check expects a SHA-256. The check sees that it carries this PC's MAC while the switch-over this PC recorded is not in the database as its own, and names that switch-over gone, not that entry `changed`. A row at the recorded id counts only when it is a switch-over under this PC's key: the walk stops before it, so a row there that merely has a switch-over's action (put there by someone without the audit key, or another key's switch-over that took the id once the rows and the head were cut back) leaves the answer `unkeyed`. The same holds with P9.8's flag and with P9.52's list of stretches, below; an entry there that carries no MAC of this PC's still reads `changed`. **Limit.** While nothing this PC recorded is missing, an entry of its own before any switch-over still reads `changed`, as before P9.52c: with an empty list of stretches, and once a switch-over of this PC's own stands at the recorded id again (a stretch it started later that took the id, as a local root's next start records one after keying an older database afresh; or the old row put back there outside the app). Start-up does not reach this today: on a local root `startAuditKey()` keys a database older than the switch-over afresh, and on a network folder it starts a stretch whenever the newest switch-over is not this PC's, as the opening after the folder is taken again at a sign-in does (P9.55c). The head is also anchored outside the file (P2.47): each backup's authenticated header holds it as `auditHead`, read from the copied database at the moment of the backup (`auditHeadIn()`, `src/main/backup/file.ts`), and restore refuses a database whose head differs from it (`anchoredHeadProblem()`, checked by `stageRestore()` before it migrates or records anything, and reported by `testBackup()`, P2.47a). Backups made before P2.47 hold no anchor and restore without the check.
- **Stretches keyed on other PCs (P9.8, OD-86, 07 §44.2).** `useAuditKey()` takes a third argument, the flag "the entries before my switch-over were keyed elsewhere". With it, `verifyAuditChain()` checks every link, the SHA-256 of every entry written before any key, and the MAC of this PC's switch-over (the one at `keyedFromId`, or without it the newest) and every entry after it; the entries from the chain's first switch-over up to this PC's are checked by their links only, and an `ok` result names them (`keyedElsewhere: { fromId, toId }`) instead of calling them `changed`. `startNewKeyedStretch()` records a further `audit.keyed` entry ("The audit log is keyed on this PC from this entry on") even when the chain already holds one, and sets the flag for the rest of the run; it refuses to run inside another transaction. Without the flag the check is as above. Limit: the content of the entries before this PC's stretch is not checked on this PC (it was checked against the backup's audit head at the restore), so someone holding the database key could rewrite them without the check noticing; 07 §44.2 accepts this. **After a restore from another PC (P9.8a).** When a restore that changed the database key has been applied and its database opens, `applyPendingRestore()` (`src/main/backup/restore.ts`) leaves the marker `audit-key.after-restore.json` and renames `audit-key.json` to `audit-key.json.before-restore-<stamp>`, the stamp of the safety copy (`setAuditKeyAsideAfterRestore()`); a restore that fails and is put back, or one that keeps the key, leaves both alone. With the marker, `startAuditKey()` makes a new key, records this PC's switch-over with `startNewKeyedStretch()`, keeps its id in `audit-key.json` with `"keyedElsewhereBefore": true`, shows one notice ("The audit log was keyed on another PC up to entry *n*. From entry *n + 1* it is keyed on this PC.") and removes the marker; a key file still there beside the marker is set aside as `audit-key.json.set-aside-<stamp>`, never written over. Later starts pass the flag to `useAuditKey()`, and a restored database older than this PC's switch-over gets a new stretch again. A file without the flag is read and written as before.
- **Stretches written in turn by several PCs (P9.52, OD-108, 07 §58.3, §44.3; unused until P9.52a).** `useAuditKey()` takes a fourth argument, the list of this PC's own stretches (the ids of the `audit.keyed` entries it recorded); with it, the list takes the place of `keyedFromId` and P9.8's flag. Each switch-over then starts a stretch that runs to the entry before the next one. `verifyAuditChain()` checks every link of the whole chain, the SHA-256 of every entry before the first switch-over and the MAC of every entry in this PC's stretches, and an `ok` result lists each other keyed stretch as `otherStretches: [{ from, to, pc }]`, with `pc` the computer name its switch-over's `after` names (`{ pcId, pc }`, as the lease names a PC; null when it names none), for "written on *PC-NAME*; checked there". A listed id that is not a switch-over in the chain, or that the chain no longer reaches, reads `unkeyed` there, also once this PC has written to a chain cut back to before any switch-over (P9.52c): with no new lease it starts no stretch, its write is keyed and records no switch-over, and the check names the first listed stretch that is gone, not that entry `changed`: the lowest listed id that is not a switch-over under this PC's key in the database, as the end of the walk names the lowest id the chain no longer reaches. `startNewKeyedStretch(db, now, pc)` writes `pc` into the switch-over's `after` when given, and adds the new stretch to the list; writes go into the newest of this PC's stretches, and with an empty list no switch-over is recorded by a write; the check then reads that entry `changed`, as it does whenever nothing this PC recorded is missing (start-up never leaves the list empty: `startNetworkAuditKey()` starts a stretch at once). **At each new lease (07 §58.3).** Start-up's step 3 starts this PC's stretch at the lease step 2 took (`startNetworkAuditKey()` with `newLease`), and so does the opening after the folder is let go at the last sign-out and taken again at a sign-in without a restart (`startNetworkStretchAgain()`, P9.55c, which the closing controller's builder runs once the reopened file has passed its checks, P9.55d): unless the newest switch-over is already one of this PC's, it records one naming the PC, adds it to the key file and to the list, and only then is anything of the session written. It uses the key start-up loaded, kept while the data is closed; with none (no key store, or a key file start-up couldn't open) it writes nothing, a switch-over that can't be written refuses the opening and leaves the log and the file as they were, and an opening refused before it (another PC has the folder, older data, a changed file) writes nothing. `audit_log` gets no new column and its hash rules don't change. Without the list everything is as above. **Limit.** Someone holding the database key can make an entry of this PC's stretch read as another PC's switch-over; the rest of that stretch is then reported as written elsewhere rather than checked, which shows but is weaker than `changed` (as §44.2 accepts for a restore).
- **A keyed log without its key file (P2.46b; pass 203, F8).** When `audit-key.json` is missing, the OS key store is available, there is no P9.8a marker (that path is checked first), and `audit_log` already holds a switch-over (found by `action = 'audit.keyed'` and `entity = 'audit_log'`, never through `app_meta.audit_keyed_from`), `startAuditKey()` makes no key and writes no file: a new key would adopt that switch-over, and from then on the check would report `changed` there on every start, a false alarm that also hides a real change after it. It leaves `useAuditKey(null)` in place, records nothing, returns `{ state: 'missing', keyedFromId: N }` with N the earliest switch-over's id, writes one start-up log line and shows one warning notice: "The audit log is keyed from entry *N* on, but its key file isn't in this data folder (it was made on another PC, or the file was removed). The audit log still works, but entries *N* on can't be checked here. No new key was made." `verifyAuditChain()` then reports `key_unavailable` at N, and each later start without the file does the same. This happens, for example, when a copied database is opened with the recovery sheet without its `audit-key.json` (07 §15.1, P6.6). Putting the original file back before any entry is written keys the chain again (`keyed`, `created: false`) and the check is `ok`. A log with no switch-over, empty or not, is keyed as before, with no notice. **Limit.** Entries written while the file is missing are hashed with SHA-256 inside the keyed part, as entries written while the file is `locked` are, so once the original file is put back the check reports the first of them as `changed`; starting a new stretch for them is left to P9.8's stretches. A chain rewritten as unkeyed with the file deleted reads as a log that was never keyed, and is keyed afresh: that stays a stated limit (07 §44.2: OD-12 never protected against someone with full control of the PC's files).
- **Before P2.46: the chain was unkeyed and its head lives in the same file.** Anyone who can open the database (§8.2) can drop the triggers, rewrite entries, recompute every hash from the genesis value and update `app_meta.audit_head`, and `verifyAuditChain()` will pass. The chain detects edits made by tools that do not know the scheme, not a deliberate rewrite. **Required:** anchor the head outside the database file (for example in each backup's authenticated header and in the licence markers kept outside the data folder) and key the chain with a MAC whose key is not derivable from the database file alone (GAP-SC-10).
- **A missing audit entry is logged, not refused, in production** (GAP-SC-12).
- **No retention or archiving.** The log grows for ever; nothing prunes or archives it, and the triggers forbid deletion. **Required:** a documented retention period and an archive-and-verify path that keeps the chain checkable (GAP-SC-16).

---

## 10. Gap register

| Id | Area | Current | Required (target) | Severity |
|---|---|---|---|---|
| GAP-SC-01 | Type safety | A schema description and one row type per table are generated from a freshly migrated database and checked in, with a staleness test (`schema.generated.ts`, P1.28), but the services still use ~60 hand-written `…Row` interfaces cast with `as`, so the compiler cannot see a renamed or retyped column (§3.4). | A schema description generated from a freshly migrated database, checked in, with a staleness test; row types derived from it or a typed query layer. | Medium |
| GAP-SC-02 | Type safety | Enum lists in migrations are module-private copies of TypeScript unions with no test that they agree. `0801_comms.ts` still imports `DEFAULT_TEMPLATES`; it is released, so it is left as it shipped (OD-59 (b)), and `tests/main/schema.test.ts` pins its seed against a literal copy (`tests/fixtures/email-templates-0801.json`), so a change to that constant fails the test rather than changing a fresh install's seed (P1.25; §3.4). | A test per CHECK list comparing it with its union; new migrations seed from data written into the migration; 0801's seed stays pinned by its test. | Low |
| GAP-SC-03 | Indexes | Two foreign keys that a client deletion walks had no index: `notifications.client_id` (CASCADE; indexed since P1.33 by `1102_notification_client`) and `assistant_conversations.client_id` (SET NULL; indexed since P1.34 by `1203_conversation_client`); a client delete now finds both by index. Several person-link counts scan unindexed columns (`tasks.done_by`, `communications.follow_up_done_by`, `credential_consents.recorded_by`/`withdrawn_by`, `backups.made_by`/`tested_by`, `recovery_sheets.user_id`, `licence_keys.entered_by`) — rare (person removal only); so does SQLite's own ON DELETE handling of the 68 unindexed `*_by` columns on `users` when a person is removed. `payroll_schemes.payroll_contact_id`, which every contact delete walks, has been indexed since P1.35 by `0411_payroll_contact_index`; `import_links.first_batch_id`/`last_batch_id`, `credential_secrets.key_version`, `agent_authorisations.code_key_version` are still unindexed (small tables or bulk paths). | Indexes on `notifications(client_id)` and `assistant_conversations(client_id)`; keep the rest under review with `EXPLAIN QUERY PLAN` at the 5,000-client scale used in `tests/main/clients/list.test.ts`. | Low |
| GAP-SC-04 | Indexes | Closed by P1.36: `tests/main/schema-fk-index.test.ts` lists every foreign key in a freshly migrated database with no index led by its columns and fails on one missing from its allow-list, each entry with its reason (74 today, the keys GAP-SC-03 names), or on an entry that has since been indexed or is gone (§6). | A schema test listing foreign keys without a leading index, against an allow-list with reasons (done, P1.36). A new unindexed key gets an index in its domain's next migration, or an allow-list entry with its reason. | Low |
| GAP-SC-05 | Orphans | `ch_company_state` (keyed by company number, no foreign key) keeps a row after the client is deleted or its number changes; polymorphic references (`audit_log`, `data_issues`, `import_links`, `import_changes`) have no referential check by design. | Decided (OD-9, P1.41): kept on purpose, as a former client's Companies House history (§6.1.6); no clean-up. | Low |
| GAP-SC-06 | Value checks | Instants (`*_at`) have no shape CHECK; `import_batches.plan_date` has no column CHECK, but since P1.37 two triggers (`1002_plan_date_check`) refuse a new plan date that is not a real calendar day, leaving rows written before alone; tax years check shape only in the schema (`2026-99` passes the CHECK), but since P1.38 triggers (`0412_tax_year_rule`) refuse a new tax year on the clients columns (`payroll_scheme_years.tax_year`, `sa_registrations.first_year_on_file`, `last_year_on_file`) whose second year does not follow the first, leaving rows written before alone, and since P1.39 triggers (`0502_tax_year_rule`) do the same on the compliance columns (`deadlines.tax_year`, `hmrc_submission_log.tax_year`), so every tax-year column checks the follow-on rule on new writes. | Decided (OD-9, P1.41): instants get a shape check by triggers on new writes, one migration per range (P1.41a to P1.41g); a column CHECK was not chosen, as it needs a table rebuild. Original proposal: `CHECK` on instants (`GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'`), `dateCheck('plan_date')`, and a tax-year rule that the second part is the first plus one, in a new migration (table rebuild with `foreignKeys: 'off'`). | Low |
| GAP-SC-07 | Value checks | `client_members.capital_pence` had no sign rule; OD-9 says it may not be below zero. Since P1.40a the client file refuses a new or changed capital below zero, and since P1.40 two triggers (`0413_capital_sign`) refuse one on any new write, leaving rows written before alone (the migration logs how many). There is still no column CHECK, so a capital saved below zero before 0413 stays until it is changed. (`hmrc_submission_log.amount_pence` and `receipts.amount_pence` may be negative on purpose.) | Decide and state the sign rule for `capital_pence`; add the CHECK if non-negative. | Low |
| GAP-SC-08 | Migrations | "Never edit a released migration" and "never drop user data" (no schema change outside a migration) are rules in `CLAUDE.md` (*Schema changes only through migrations*, since `acd6f22`), and "reference lower-numbered domains only" is a convention (§4.3 rules 3, 4 and 6). Since P1.26, `tests/main/migration-rules.test.ts` covers two of them: every foreign key in a freshly migrated database, traced migration by migration, points at a table created by the same or an earlier migration (rule 6); and each released migration's file matches the SHA-256 it shipped with in `tests/fixtures/released-migrations.json`, still holds its id and is still in `MIGRATIONS`, so editing, moving or renaming one fails CI (rule 3, and rule 4 for released migrations). Still untested: a new migration that drops data, DDL run from a script or a handler, and a change to what a released migration imports (the `sql.ts` helpers; 0801's seed has its own test, GAP-SC-02). | Each release adds the migrations it ships to the checksum list (§4.3). A new migration that drops data stays a review check. | Medium |
| GAP-SC-09 | Access | Row access is enforced by each handler calling `policy.ts`; tests cover each domain's own rules, but no test walks every channel as partner, manager and staff (the read-only gate has such a test; roles and client scope do not). | A contract-level access test: for every channel that takes a client or record id, a staff user not assigned to that client is refused `forbidden` or gets nothing. | Medium |
| GAP-SC-10 | Audit | The hash chain is unkeyed and its head is in the same file; a holder of the database key can rewrite it undetected (§9.4). | Anchor the head outside the file and key the chain with a MAC not derivable from the file alone. | Medium |
| GAP-SC-11 | Encryption | The database key file is beside the database, protected only by Windows account permissions; field-crypto keys derive from it (§8.2). | Wrap the key with the OS key store (DPAPI / Keychain), keeping the recovery sheet as the fallback (as `docs/01_PRD.md` GAP-14). **Closed by P1.20 and P1.20a (OD-11), §8.2.** | High |
| GAP-SC-12 | Audit | The registry's unaudited-write check only logs a warning in the app. | Fail the write (roll back) or raise a data issue that Security shows, so a missing `recordChange()` cannot pass silently in production. | Low |
| GAP-SC-13 | Access | `clients.reveal`, `aml.reveal` and `references.revealAuthorisationCode` need client access but no recent re-authentication; staff can reveal NI numbers and ID numbers for their own clients. Each reveal is audited. | Decide per value whether reveal needs `requireRecentReauth()` and/or manager+, and record it in 01 PRD. **Closed:** OD-7 (the owner, 12 Nov 2026) chose both for all three values; built by P1.56–P1.58 and recorded in `01_PRD.md` §3.2. | Low |
| GAP-SC-14 | Access | Notifications are scoped by recipient and audience, not by client; an audience notification carrying a client would reach staff not assigned to it. Today only `managers` and `partners` audiences are used. | Refuse in `notify()` an `everyone` notification that carries a `client_id`, or filter the bell by `clientScopeSql` for staff. | Low |
| GAP-SC-15 | Encryption | Stored documents in the data folder are plain files; only their copies in backups are encrypted. New documents are encrypted at rest since P2.48 (§8.1); documents stored before it are converted once at start-up (P2.49). **Closed** for the documents folder (OD-13). | Encrypt documents at rest with a key derived from the database key (reuse the chunked AES-256-GCM in `src/main/backup/crypto.ts`), or record the decision that OS account protection is sufficient. | Medium |
| GAP-SC-16 | Audit | No retention or archiving for `audit_log`; it grows without limit and cannot be pruned. | A retention period and an archive path that keeps the chain verifiable. | Low |
| GAP-SC-17 | Value checks | `dateCheck()`'s condition is NULL when SQLite's `date()` can't read a value of the right shape (a month or day out of range: `2026-13-01`, `2026-00-10`, `2026-01-32`), and a CHECK passes a NULL result, so every civil-date column built with it accepts such a value (found in P1.37; `import_batches.plan_date`'s triggers refuse it, §6.10.1). | Fixed in the helper (P1.40c): `dateCheck()` compares with `IS` (`date(c) IS c`), which is never NULL, so every table made with it from now on refuses these values. The columns 1.0.0's migrations made keep the old CHECK and are covered by the app's checks (P1.40d, choice (b)): every writer of them checks the value is a real calendar day first (§3.2, *Who writes a civil date made by 1.0.0*); the one that didn't, the Companies House client's `date()`, is fixed in P1.40e. No triggers and never a rebuild (§4.3 rule 4). | Low |
