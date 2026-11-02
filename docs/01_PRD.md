# 01 — Product Requirements Document (PRD)

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 · **Code baseline:** branch `docs/spec-driven-baseline`, written against `8a01ebf` and committed as `50457fa` (docs only; no code changed between them), when the last recorded pass was **19, on `17f12eb`**; what it says about the Import screen's passwords panel (§4.11, US-IMP-07, GAP-15) follows the code as at `bf2609b` (P3.94a), brought in line on 1 Nov 2026 (P1.16b); later passes are in `docs/PASSES.md` · **App version:** `1.0.0` (`package.json:4`)

> **How this document relates to the others.** This is the first of the numbered specification set named in `CLAUDE.md` (01 PRD, 02 AppFlow, 03 UI Spec, 04 TRD, 05 Schema, 06 Plan). It was written by reading the code: every statement of current behaviour cites the file it comes from. Until their content is folded into the numbered set, **`docs/ARCHITECTURE.md` (the build contract), `docs/BUILDING.md` (per-domain helpers) and `docs/DOMAINS.md` (the 15 domains and who owns what) remain the detailed references.** Where this PRD and the code disagree, the code describes what happens today and this PRD describes what is required.

## Status markers used throughout

| Marker | Meaning |
|---|---|
| **Current** | The code does this today. A path (and line where useful) says where. |
| **Target** | Required for production but not built, or built but not yet proven (e.g. only provable on real Windows). |
| **GAP-nn** | The code falls short of a production standard, or the code and the shipped documents disagree. Each is listed again in §10. |

---

## 1. Problem and product concept

### 1.1 The problem

Small UK accounting practices hold, for every client, a large and sensitive set of records: Companies House and HMRC references, statutory deadlines, AML due diligence, agent authorisations and government sign-ins, work in progress, invoices, and correspondence. In the practice this product was built for, that lived in a master Excel workbook of 14 data sheets keyed by `CLIENT_ID` (`src/main/import/adapters/master-workbook.ts:2`), with plain-text passwords in it (the import leaves them out: `docs/DOMAINS.md`, import). The release plan's own reading of that workbook found 337 overdue deadlines, the oldest 651 days late, and no person, fee or invoice on any client (`recovered-from-claude-chat/RELEASE_PLAN.md`, "Kept in mind for later").

The practice needs one place that works out deadlines from the statutory rules, shows who is responsible, keeps AML and the audit trail defensible, and keeps the data on the practice's own computer.

### 1.2 The concept

An **offline, local-first Electron desktop app** for Windows, sold per firm by a yearly licence.

| Principle | What the code does | Source |
|---|---|---|
| Everything stays on the PC | One encrypted SQLite database (SQLCipher, `cipher = 'sqlcipher'`, `legacy = 4`) in `%APPDATA%\AETERNA CRM`, per Windows account | `src/main/db/connection.ts:54-55`; `docs/ARCHITECTURE.md` (Database); `src/main/app/paths.ts`; `docs/INSTALLING.md` |
| Nothing goes online unless switched on | Outbound calls exist only for Companies House (firm's own key), email through a provider the firm sets up, Microsoft 365 sign-in, and the local assistant on `127.0.0.1:11434` | `src/main/integrations/companies-house/client.ts:18`, `stream.ts:17`, `src/main/email/microsoft.ts`, `src/main/email/transports.ts:84`, `src/main/integrations/assistant/ollama.ts` |
| Spelling checker offline | en-GB dictionary bundled; Chromium's download address pointed at this PC | `src/main/release/spellcheck.ts`, `electron-builder.yml` (`extraResources`) |
| One firm per installation | The `firm` table holds exactly one row (`CHECK (id = 1)`) | `src/main/db/migrations/0001_core.ts:126` |
| Deadlines from rules, not typing | Statutory due-date rules as pure, unit-tested functions; each deadline carries its basis sentence and rule | `src/shared/domain/deadlines.ts` |
| One number everywhere | One open-deadline list and one receivables rule feed Home, Deadlines, Billing, Forecast, Reports and notifications | `src/main/records/compliance/deadlines.ts` (header), `src/shared/domain/money.ts` (`computeReceivables`) |
| Every change accountable | Every write channel not flagged `audited: false` is expected to call `recordChange()` in the same transaction, and the registry reports one that changed rows without it; entries are hash-chained and tamper-evident. 15 write channels are flagged `audited: false` (sign-in and sign-out, which go to `sign_in_events`; `auth.reauth`, `auth.activity`; `appearance.set`; the four own-list `notifications.*` actions; `setup.progress`; `assistant.chat` and `assistant.deleteConversation`; `backup.restartToRestore`; `unlock.submit`, `unlock.quit`) | `src/main/access/audit.ts`, `src/main/ipc/registry.ts:107-113`, `src/shared/contracts/*.ts` |
| References kept, never refused | A reference that fails its check is saved as typed, with a note and a data issue that resolves itself when corrected | `src/main/records/clients/reference-issues.ts` |

### 1.3 Product facts

From `src/shared/product.ts` (the only place they are defined):

| Fact | Value |
|---|---|
| Name / data folder | `AETERNA CRM` |
| App ID | `uk.co.bitopi.aeternacrm` |
| Vendor (as named in code) | `Bitopi`; support `info@bitopi.co.uk`, `07555 221010`; download page `https://bitopi.co.uk/` |
| Platforms built | Windows 10 and 11 (64-bit) |
| Locale / time zone / currency | `en-GB` / `Europe/London` / `GBP` |

**GAP-01.** The vendor's legal entity is not recorded anywhere in the repository. The code says `Bitopi`; the draft EULA marks the legal name, company number and address **[REVIEW]** (`docs/legal/EULA.md`). The brief for this document names *Bitopi Services Limited*. **Required:** record the contracting entity in `src/shared/product.ts` and the legal documents once confirmed.

---

## 2. Access and isolation, mapped honestly from web standards

There is no web server, no HTTP API and no multi-tenant database. The equivalents are these:

| Web-centric standard | Equivalent here | Status |
|---|---|---|
| Row-Level Security (database engine) | **None in SQLite.** Data-access rules are enforced in the main process by `src/main/access/policy.ts`: `requireRole()` (line 21), `requirePartnerToDelete()` (31), `assertClientAccess()` (44) and `clientScopeSql()` (65), called from each domain's service | Current |
| API gateway / middleware | The IPC registry `src/main/ipc/registry.ts` `dispatch()`: channel must exist in `CHANNELS`; session resolved from the calling window (the renderer never holds a token); `unauthenticated` unless the channel is `auth: 'public'`; writes refused with `read_only` while the licence gate says so, unless `allowWhenReadOnly` (line 99); thrown `UserFacingError` returned, anything else logged and returned as `internal`; a write that changed rows without an audit entry is reported | Current |
| Endpoint allow-list | 278 typed channels declared in `src/shared/contracts/*.ts`, composed into `CHANNELS` (`src/shared/ipc/contract.ts:87`); one of them, `dev.firstUser`, refuses in packaged builds (`src/main/ipc/auth.ts:58-59`); the preload refuses any channel or event not listed (`src/preload/index.ts:28-35`) | Current |
| CORS / origin check | **No CORS.** Instead: `installIpc()` refuses calls from anything but the app's own top frame (`src/main/index.ts:134`, `isTrustedSender`); a strict Content-Security-Policy with `connect-src 'self'`, `object-src 'none'`, `frame-src 'none'`, `form-action 'none'` (`src/renderer/index.html:6-7`), so the page itself cannot reach the network | Current |
| Client SDK surface | One bridge, `window.aeterna` (`invoke`, `on`, `info`), via `contextBridge.exposeInMainWorld` (`src/preload/index.ts:53`); `contextIsolation`, `sandbox`, no Node in the page, `webSecurity` on (`src/main/app/window.ts:125-129`) | Current |
| Outbound link policy | `isAllowedExternalUrl()` (`src/main/app/external-links.ts`): `mailto:`, `https://wa.me/`, and HTTPS to `gov.uk`, `ollama.com`, `bitopi.co.uk`, `login.microsoftonline.com` and their subdomains; no credentials or ports in the URL | Current |
| Egress allow-list for server calls | Each integration hard-codes its own host (Companies House, Microsoft Graph, Resend, Ollama); SMTP goes to the host the firm enters. There is no single egress register | Current (by construction); see `04_TRD` |
| Route guards | Each route and settings section has a `minRole` (`src/renderer/src/navigation/routes.ts`, `screens/settings/sections.ts`). These are **presentation only**; the main process is authoritative and, for Forecast, Reports and Security, serves a member of staff a view scoped to their own clients rather than refusing (`src/main/records/analytics/forecast.ts:99`, `practice-report.ts:37`, `security.ts:220`) | Current (see GAP-05) |

---

## 3. Personas and permissions

### 3.1 Personas

| Persona | Who | Primary jobs | Role in code |
|---|---|---|---|
| **Partner** | Principal of a small UK practice; usually the person who installs and sets up | Owns the practice's data, people, the vault, restores and the recovery sheet; the only role that deletes records the practice must keep | `partner` (`src/shared/domain/roles.ts`) |
| **Manager** | Senior accountant or practice manager | Sees every client; assigns work; runs backups, email, Companies House, the assistant, the licence key, billing numbering | `manager` |
| **Staff** | Accountant or bookkeeper | Works the clients assigned to them: their deadlines, tasks, AML checks, communications, WIP and billing | `staff` |
| **Vendor** | Bitopi (§1.3, GAP-01) | Issues, renews, replaces and revokes licence keys offline; ships releases with the revocation list | Not a user of the app; operates `tools/licence-generator/` (`README.md`) |
| **The practice's clients** (data subjects) | Companies, LLPs, partnerships, sole traders, individuals, trusts, charities (`CLIENT_TYPES`, `src/shared/contracts/clients.ts:25`) | Never sign in. Their permission is recorded before their government sign-ins are stored | — |

Rank: partner ≥ manager ≥ staff (`roleAtLeast`, `src/shared/domain/roles.ts`). Staff see and change only clients whose `assigned_to` is them, and those clients' records; managers and partners see everything (`src/main/access/policy.ts:36-73`).

### 3.2 Permission matrix (as enforced in the main process)

"Own" means clients assigned to the person (`assertClientAccess` / `clientScopeSql`).

| Capability | Staff | Manager | Partner | Enforced at |
|---|---|---|---|---|
| See and change clients and their registers, contacts, services | Own | All | All | `src/main/records/clients/clients.ts`, `registers.ts` |
| Add a client (becomes theirs if staff) | Yes | Yes | Yes | `clients.ts` header |
| Assign clients; change a client code; bulk-add pasted clients | — | Yes | Yes | `clients.ts:461`, `clients.ts:173`, `paste-import.ts:182` |
| Delete a client (refused while kept records exist) | — | Yes | Yes | `clients.ts:605` |
| Reveal NI number / Companies House auth code (audited) | Own | All | All | `clients.reveal`, `clients.ts` header |
| Mark deadlines filed / not needed / reopen | Own | All | All | `src/main/records/compliance/deadlines.ts` |
| Assign deadlines; recheck every client's deadlines | — | Yes | Yes | `deadlines.ts:818`, `:589` |
| Log HMRC submissions | Own | All | All | `hmrc.ts` |
| Delete an HMRC submission | — | — | Yes | `hmrc.ts:364` |
| Record AML checks | Own | All | All | `src/main/records/aml/checks.ts` |
| Delete an AML check (only after 5-year retention) | — | — | Yes | `checks.ts:597`, `:183` |
| Work data issues | Own clients' | All, incl. practice issues | All | `src/main/records/aml/issues.ts` |
| Read, check and export the audit log | — | Yes | Yes | `audit-log.ts:209`, `:237`, `:292` |
| Tasks: see/assign | Own clients', own tasks; assign only on own clients | All | All | `src/main/records/work/tasks.ts` (header, `:543`) |
| WIP, invoices, receipts: record and change | Own | All | All | `wip.ts`, `invoices.ts`, `receipts.ts` |
| Delete a draft invoice | Own | All | All | `invoices.ts:591` |
| Delete an issued invoice / credit note, a receipt, a WIP entry | — | — | Yes | `invoices.ts:591`, `receipts.ts:204`, `wip.ts:306` |
| Change invoice numbering and billing defaults | — | Yes | Yes | `work/settings.ts:108` |
| Communications: log, edit others' items | Own clients; own items | All | All | `comms/communications.ts:306`, `:358` |
| Change, delete or reset email templates | — | Yes | Yes | `comms/templates.ts:99-149` |
| Add and rename documents | Own | All | All | `comms/documents.ts` |
| Delete a document | — | — | Yes | `documents.ts:319` |
| Email settings, test email, Microsoft 365 sign-in | — | Yes | Yes | `src/main/email/service.ts:134-450` |
| Practice identifiers (firm references) | View | Change | Change | `src/main/references/practice.ts:118`, `:193` |
| Vault: unlock, store and reveal logins, record or withdraw a client's permission | — | Yes | Yes | `src/main/references/vault.ts:341`, `:563`, `:636`, `:840-947` |
| Vault: set up, switch government sign-ins on/off, change passphrase, print passphrase sheet, bulk permission | — | — | Yes | `vault.ts:292`, `:360`, `:399`, `:472`, `:592` |
| People: invite, change role, access, unlock, reset password, remove, idle policy | — | — | Yes | `src/main/auth/people.ts:92`, `invites.ts:116-175` |
| Firm details | View | Change | Change | `src/main/auth/firm.ts:127` |
| Backups: see, make, test, change settings and folder | — | Yes | Yes | `src/main/ipc/backup.ts:212-276` |
| Delete a backup; restore; save or print the recovery sheet | — | — | Yes (restore and sheet need the password re-entered within 5 minutes) | `backup.ts:244`, `:288-289`, `:430-431`; `REAUTH_MINUTES` |
| Enter a licence key; choose the trial | — | Yes | Yes | `src/main/ipc/licence.ts:78-95` |
| Companies House settings, key test, start a check | — | Yes | Yes | `src/main/ipc/integrations.ts:172-192` |
| Assistant model choice and download | — | Yes | Yes | `integrations.ts:260-273` |
| Read others' assistant conversations | — | Yes | Yes | `assistant/chat.ts:107` |
| Preview an import; save the report; load workbook passwords | — | Yes | Yes | `src/main/import/service.ts:81-161` |
| Commit or undo an import | — | — | Yes | `import/service.ts:108`, `:124` |
| Practice notification settings | — | Yes | Yes | `insights/notifications.ts:224` |
| Open the data folder; read crash reports | — | Yes | Yes | `src/main/ipc/system.ts:93`, `:102` |
| Finish setup | — | — | Yes | `src/main/auth/service.ts:276` |

Password re-entry (`auth.reauth`, valid `REAUTH_MINUTES = 5`, `src/shared/contracts/auth.ts:463`) is required to restore a backup, print the recovery sheet, change the vault passphrase, print the passphrase sheet and set a temporary password (`src/main/ipc/backup.ts:289,431`, `references.ts:120,127`, `auth.ts:170`).

**GAP-02 (documents disagree with code on roles).** `ROLE_DESCRIPTIONS.partner` says the partner owns "the licence" (`src/shared/contracts/auth.ts:475`) and `docs/ADMIN-GUIDE.md` §1 and §4 present the licence and the vault as partner matters; the code lets managers enter licence keys and unlock, read and add to the vault (table above), while Settings → Vault itself is `minRole: 'partner'` (`src/renderer/src/screens/settings/sections.ts:51`). **Required:** decide which is intended, then make the code, `ROLE_DESCRIPTIONS` and the admin guide say the same.

**GAP-05 (route guards versus handler rules).** Forecast, Reports and Security are `minRole: 'manager'` in navigation, but their handlers serve staff a scoped view. Nothing leaks (data is scoped), but the specification must say which behaviour is intended. **Required:** either refuse in the handler, or lower the route's `minRole`; one rule, tested.

---

**Owner decisions (2 Nov 2026, `06_Plan.md`):** OD-3 (a), Forecast, Reports and Security stay manager-only and their handlers refuse staff; OD-4 (b), Import stays partner-only and the main process refuses managers; OD-5 (a), partners and managers own the licence and the vault, as the code does, and the words follow.

## 4. MVP scope: user stories by domain

Grouped by the 15 domains in `docs/DOMAINS.md` (Wave A: design, auth, licence, backup, clients, compliance, work, aml, comms; Wave B: references, import, insights, analytics, integrations, release). Acceptance criteria describe what the code does today; each is **Current** unless marked otherwise. Story IDs are stable for `06_Plan`.

### 4.1 design — theme, design system, shell

| ID | Story |
|---|---|
| US-DES-01 | As anyone, I want Day, Night or Auto (follows Windows) and a choice of colour theme, so the app is comfortable all day. |
| US-DES-02 | As someone on a modest PC, I want lighter effects and less motion, so the app stays responsive. |
| US-DES-03 | As anyone, I want to reach any screen or client from the keyboard, so I don't hunt through menus. |

Acceptance criteria:
- Eight palettes ship: Burgundy & Slate (default), Sapphire, Emerald & Gold, Graphite & Copper, Indigo, Onyx & Champagne, Aubergine & Rose Gold, Petrol & Pearl, each with Day and Night tokens (`src/shared/theme/palettes.ts`; `docs/design/palettes.json`). The palette study's validator reports 920 checks passing across 8 palettes × 2 modes (`docs/design/PALETTES.md`).
- Settings → Appearance offers mode, colour theme, Effects (Full / Balanced / Lite), Reduce motion and Reduce transparency; the choice is saved for the user on this PC and works signed out (`appearance.set`: `auth: 'public'`, `allowWhenReadOnly`, `audited: false`).
- The window background matches the saved theme at start (no white flash) (`docs/ARCHITECTURE.md`, Main process).
- Go to… opens with Ctrl K (⌘K on macOS) and finds clients by name, code, trading name, company number, references, tasks, deadlines and screens (`src/renderer/src/navigation/searchProviders.ts`; `docs/USER-GUIDE.md` §3).
- Every screen that loads data shows Loading, an empty state with a next step, or a load problem with Try again (`docs/ARCHITECTURE.md`, Copy and UX rules).
- The design gallery route exists only in development builds (`routes.ts`, `devOnly: true`).
- **GAP-03.** There is no automated accessibility check (no axe-core in `e2e/`, `scripts/` or `package.json`). **Target:** an automated WCAG 2.2 AA check on every route in Day and Night in the smoke run, failing the build on a serious violation.
- **GAP-04 (minor).** What's new for 1.0.0 says "five colour themes" (`src/renderer/src/screens/about/guides.ts:135`); eight ship. **Required:** correct the text.

### 4.2 auth — sign-in, people, firm, setup

| ID | Story |
|---|---|
| US-AUTH-01 | As a new practice, I want a guided first run, so the firm, my account and the safety steps are done in order. |
| US-AUTH-02 | As anyone, I want my own username and password, and to be signed out when I walk away. |
| US-AUTH-03 | As a partner, I want to invite people with a role and manage their access without losing their history. |
| US-AUTH-04 | As a partner, I want repeated wrong passwords to lock an account, without the practice locking itself out. |

Acceptance criteria:
- The wizard's steps, in order: Firm details, First partner, Recovery sheet, Vault passphrase, Trial or licence, Import, Ready; it resumes at the first step not done; Recovery, Vault, Licence and Import can be deferred, each naming where to do it later (`src/renderer/src/screens/setup/steps.ts`). A *Restore from a backup* offer is shown while nobody can sign in (`components/recovery/RestoreOffer.tsx`; `docs/DOMAINS.md`).
- Passwords: 10 to 200 characters (`MIN_PASSWORD_LENGTH`, `MAX_PASSWORD_LENGTH`, `src/shared/contracts/auth.ts:443-444`), hashed with scrypt and stored as `scrypt$N$r$p$salt$hash` (`src/main/auth/passwords.ts`).
- Lockout: 5 wrong passwords in a row lock the account, with a warning from the 3rd; a partner unlocks it in Settings → People; a lock no other partner could lift lifts by itself after 15 minutes (`LOCK_AFTER_FAILURES`, `WARN_FROM_FAILURE`, `SELF_UNLOCK_MINUTES`, `src/shared/contracts/auth.ts:447-450`; applied in `src/main/auth/lockout.ts`).
- Idle sign-out after 5, 10, 15, 30 (default), 60, 120 or 240 minutes, with a warning 60 seconds before; the main process allows a further 60 seconds so the renderer's sign-out comes first (`IDLE_CHOICES`, `DEFAULT_IDLE_MINUTES`, `IDLE_WARNING_SECONDS`, `IDLE_GRACE_SECONDS`; job `auth.idleSignOut` every 30 s, `src/main/auth/sessions.ts:155-161`).
- Invitations: single-use codes of 12 characters from an unambiguous alphabet, lasting 1, 3, 7 (default), 14 or 30 days, cancellable and renewable; after 10 codes that don't match within 10 minutes, the window must wait (`INVITE_CODE_LENGTH`, `INVITE_ALPHABET`, `INVITE_EXPIRY_CHOICES`, `DEFAULT_INVITE_DAYS`, `src/shared/contracts/auth.ts:471-472`, `:587-588`; `INVITE_ATTEMPT_LIMIT`, `INVITE_ATTEMPT_WINDOW_MS`, `src/main/auth/invites.ts:41-42`).
- Removing a person is refused while clients or past work are under them; turning access off is offered instead (`docs/DOMAINS.md`, auth; `people.removalCheck`).
- Firm details (name required; trading name, address, email, phone, website, company number, VAT number, UTR, PAYE reference) in Settings → Firm details (`FIRM_FIELDS`, `src/shared/contracts/auth.ts:605-621`).
- Every sign-in attempt is recorded with an outcome of `success`, `wrong_password`, `unknown_user`, `locked` or `access_off` (`sign_in_events`, `0001_core.ts:114-121`).
- **GAP-06.** Username and password only; no second factor, passkey or OS account integration (no TOTP, WebAuthn or passkey code in `src/`). **Target:** an optional second factor for partners and managers, at minimum for vault, restore and people management.

### 4.3 licence — trial, keys, read-only, vendor tool

| ID | Story |
|---|---|
| US-LIC-01 | As a new practice, I want 60 days with every feature before paying. |
| US-LIC-02 | As a partner or manager, I want to paste the key from Bitopi's email, see what it covers, and enter it on every PC. |
| US-LIC-03 | As a practice whose licence lapsed, I want to keep reading and exporting my records. |
| US-LIC-04 | As the vendor, I want to issue, renew, replace and revoke keys offline, with a tamper-evident register. |

Acceptance criteria: see §6 for the full licensing specification. In summary: `TRIAL_DAYS = 60`, `REMINDER_DAYS = 30`, `GRACE_DAYS = 3`, `LICENCE_PRICE_PENCE = 17_500`, `LICENCE_TERM_MONTHS = 12` (`src/shared/contracts/licence.ts:25-31`); keys checked offline with Ed25519 against `TRUSTED_KEYS` (`src/main/licence/public-keys.ts`); `licence.activate` and `licence.chooseTrial` stay open while read-only.

### 4.4 backup — database key, recovery sheet, backups, system

| ID | Story |
|---|---|
| US-BAK-01 | As a partner, I want a printed recovery sheet for the encryption key, so a backup can be opened on another PC. |
| US-BAK-02 | As a manager, I want a verified automatic backup every day to another drive. |
| US-BAK-03 | As a partner, I want to restore on this PC or a new one, with a way back if it goes wrong. |
| US-BAK-04 | As anyone, I want to be told when the database is locked, not saving, or was set aside at start. |

Acceptance criteria:
- The key is never stored, logged or shown except on the sheet; only its fingerprint (`XXXX-XXXX`) is recorded (`src/main/backup/recovery.ts`; `backups.key_fingerprint` CHECK in `0301_backups.ts:28`). The sheet prints the key in 13 groups of 5 characters (`RECOVERY_GROUPS`, `RECOVERY_GROUP_LENGTH`, `src/shared/contracts/backup.ts:323-327`). Partners only, with the password re-entered (`src/main/ipc/backup.ts:430-431`). A banner stays for partners until the current key's sheet is saved or printed (`recovery.ts`).
- Automatic backup once a day at a chosen time (default `12:30`, half-hour choices), or off; a missed one is made at the next start; the newest 14 automatic backups are kept; manual backups are kept until a partner deletes them (`src/main/backup/schedule.ts`; `KEEP_AUTOMATIC_BACKUPS`, `DEFAULT_BACKUP_TIME`).
- A backup is a WAL-checkpointed copy of the encrypted database, reopened and checked, plus each stored document encrypted once into the backup folder; the file (`AETBAK03`) is written under a temporary name, read back, checked, then named and audited; never the key file (`src/main/backup/create.ts`, `file.ts`).
- *Test* is a full trial restore that changes nothing: integrity check, counts against the header, every document against its fingerprint (`src/main/backup/restore.ts`); the result is stored (`backups.tested_at`, `test_ok`).
- Restore is staged, then swapped in at the next start before the key is read; the live database is kept as a safety copy; a document already present with different content is kept aside, never overwritten (`restore.ts`). A backup this version can't take is refused with nothing changed.
- A missing, damaged or wrong key file opens an unlock page at `#/unlock` where the key is typed from the sheet (`src/main/backup/startup.ts`, `components/recovery/UnlockApp.tsx`).
- A database that cannot be opened is never renamed, emptied or replaced; only one that opens but fails `quick_check` is set aside (`docs/ARCHITECTURE.md`, Database).
- No automatic backup is made while nobody can sign in (`docs/ADMIN-GUIDE.md` §3).
- Crash reports are saved on this PC only, newest 50 kept, never uploaded (`src/main/system/crash-reports.ts`).

### 4.5 clients — clients, client file, registers

| ID | Story |
|---|---|
| US-CLI-01 | As anyone, I want a client list that shows current clients first and finds anyone by name, code, company number or reference. |
| US-CLI-02 | As a manager, I want to assign clients to people in bulk. |
| US-CLI-03 | As anyone, I want one client file with everything about the client in tabs. |
| US-CLI-04 | As anyone, I want references checked as I type but never refused. |
| US-CLI-05 | As anyone, I want the registers (payroll, pensions, Self Assessment, income sources, links, other names, members) on the file. |

Acceptance criteria:
- Types: company, LLP, partnership, sole trader, individual, trust, charity (`CLIENT_TYPES`). Statuses: Prospect, Onboarding, Active, Review required, Dormant, Former client, Ceased, Dissolved; the last three, and dissolved at Companies House, are "no longer clients" (`src/shared/domain/client-status.ts`; `docs/DOMAINS.md`).
- Views Current (default) / No longer clients / Everyone; filters by type, status, service and who looks after the client ("My clients", "Unassigned"); search across names, trading names, other names, codes, company numbers and references (`src/main/records/clients/list.ts`; `ClientsScreen.tsx`). Page size 50 by default, 200 at most (`DEFAULT_PAGE_SIZE`, `MAX_PAGE_SIZE`).
- Bulk assign and bulk status change with tick boxes, up to 5,000 at once (`MAX_BULK`, `src/shared/contracts/clients.ts:621`).
- Codes `CL0001` are given automatically from the highest ever given, so a deleted client's code is never reused; changeable by a manager or partner, never removed; unique ignoring case (`src/main/records/clients/codes.ts`).
- A failing reference is saved as typed and raises one data issue per place (dedupe key such as `reference:client:42:utr`); the issue names what fails, never the number, and resolves itself when corrected, cleared or removed (`reference-issues.ts`).
- NI number and Companies House authentication code are sealed (AES-256-GCM, `*_enc` columns) and shown only on request, each look audited (`SENSITIVE_FIELDS`; `clients.ts` header; `src/main/security/field-crypto.ts`).
- Moving a client to Former client, Ceased or Dissolved records the day the relationship ended (AML retention counts from it); bringing them back clears it (`clients.ts` header).
- Delete is refused while records the practice must keep exist (invoices, receipts, HMRC submissions, AML checks, documents, WIP, a recorded vault permission), or any row in a table whose foreign key to `clients` is neither `CASCADE` nor `SET NULL`, and *Former client* is suggested instead (`clients.ts` header; `hooks.ts:69-105`; checks registered in `src/main/ipc/{work,aml,comms,compliance,references}.ts`).
- Client-file tabs: Overview, Contacts, Registers, Deadlines, Work, AML, Communications, Documents, References, Companies House, Issues (`src/renderer/src/screens/clients/clientFileTabs.ts`).
- Paste a short list from a spreadsheet: preview writes nothing and explains every row; adding re-runs the preview and adds exactly the rows marked ready; at most 500 rows (`paste-import.ts`; `MAX_IMPORT_ROWS`).
- Links between clients are read from both sides; spouse or partner, group member and connected-to are symmetric (`SYMMETRIC_LINKS`).
- **GAP-07.** A client's own fee (`clients.fee_pence`, used by Forecast when services have no fees) cannot be set through the clients handlers: `ClientInput` has no fee field (`src/shared/contracts/clients.ts:736`); only service fees are editable. **Required:** add it to `ClientInput`, or drop the fallback.

### 4.6 compliance — deadlines, HMRC log, onboarding gaps

| ID | Story |
|---|---|
| US-CMP-01 | As anyone, I want each client's statutory deadlines worked out for me, with why each falls when it does. |
| US-CMP-02 | As anyone, I want one deadline list, with the same counts everywhere. |
| US-CMP-03 | As anyone, I want to mark a deadline filed (with date and reference) or not needed (with a reason), and reopen it. |
| US-CMP-04 | As anyone, I want a log of what was filed with HMRC and what HMRC said. |
| US-CMP-05 | As a manager, I want to see what each client still owes us before work starts. |

Acceptance criteria:
- Rules (`src/shared/domain/deadlines.ts` header): accounts 9 months after year end (first accounts for a period over 12 months: the later of 21 months after incorporation and 3 months after the period end, line 166; such a period is split in two for Corporation Tax, lines 472-484); CT600 12 months; CT payment 9 months and 1 day; VAT return 1 month and 7 days; confirmation statement 14 days; Self Assessment 31 January; P11D 6 July; payroll year end 19 April; auto-enrolment re-declaration within 5 months of each third anniversary; MTD for Income Tax quarterly updates by the 7th of the month after the quarter, only from 6 April 2026 (`mtdUpdateDue`, `MTD_INCOME_TAX_START`, lines 250, 407).
- Each deadline stores its `basis` sentence and `rule` (`deadlines` table, `0501_compliance.ts:63-66`). Generated from a month back to a year ahead; open ones are updated or removed when their basis changes; filed and not-needed ones are never touched; no-longer clients are left alone; runs on every client change and every few hours (`src/main/records/compliance/deadlines.ts` header).
- One open-deadline list (`openDeadlines`) for Home, Deadlines, notifications, Forecast and Reports; current clients only; staff see their own (`deadlines.ts` header).
- Filters: overdue, 7, 30, 90 days or all (`DUE_WINDOWS`, `DUE_WINDOW_DAYS`); by kind and by person; filed ones under Done.
- Filed requires a date; Not needed requires a reason (database CHECKs, `0501_compliance.ts:80-81`); each change is audited and marks the deadline's notifications done.
- A deadline's assignee starts as the client's and follows the client when reassigned.
- HMRC log: kind (`HMRC_SUBMISSION_KINDS`, `src/shared/domain/deadlines.ts:55`), period, reference, outcome (`accepted`, `pending`, `rejected`, `SUBMISSION_OUTCOMES`); logging against an open deadline marks it filed; partner-only delete (`hmrc.ts`). **The log is a record of a filing made elsewhere: the app makes no HMRC API call** (no HMRC host in `src/main`; see §7).
- Onboarding gaps: rules by client type and service (email, phone, engagement letter, AML due diligence, 64-8, named contact, company number, incorporation date, director, year end, auth code, UTRs, NI number, partners, trustees, charity number, VAT number and periods, PAYE reference, pension duties start date: `src/main/records/compliance/onboarding.ts`); individuals are never asked company fields; contact records count; Provided / Waived (with reason) marks are kept until the record itself has the item; clearing a field flags it again; gaps are computed on read.

### 4.7 work — tasks, work in progress, billing

| ID | Story |
|---|---|
| US-WRK-01 | As anyone, I want tasks with an assignee, due date and priority, linked to a client and deadline. |
| US-WRK-02 | As anyone, I want to record time and fixed fees and bill them onto an invoice. |
| US-WRK-03 | As anyone, I want invoices numbered automatically and never reused, and credit notes to put mistakes right. |
| US-WRK-04 | As a partner, I want what each client owes worked out the same way on every screen, aged. |

Acceptance criteria:
- Task statuses open, in progress, done, cancelled (cancelled is never open); priorities urgent, high, normal, low; grouped overdue, today, next 7 days, later, no date (`TASK_STATUSES`, `TASK_PRIORITIES`, `TASK_GROUPS`, `src/shared/contracts/work.ts:40-67`). A member of staff can only be given a task on a client they look after; open tasks follow a reassigned client (`tasks.ts` header). Mark done offers Undo (`screens/work/TaskTable.tsx`).
- WIP: time (minutes at an hourly rate) or fixed fee, in whole pence, billable or not; views unbilled, billed, not billable, all; an entry on an invoice can't be changed (`wip.ts`; `WIP_KINDS`, `WIP_VIEWS`).
- Invoices: draft → issued (number from the practice's prefix and next number, never reused) → open → paid or cancelled; issued lines are fixed; cancelled keeps its number and unbills its WIP; an invoice with an issued credit note against it can't be cancelled (`invoices.ts` header). VAT rates standard 20 %, reduced 5 %, zero, exempt (`VAT_RATE_PERCENT`). Print and save as PDF, both open while read-only (`invoices.print`, `invoices.savePdf`).
- Receipts: optionally for one invoice; below zero for a refund; methods bank transfer, card, direct debit, cheque, cash, other (`receipts.ts`; `RECEIPT_METHODS`).
- Receivables, one rule (`computeReceivables`, `src/shared/domain/money.ts:253-279`): drafts and cancelled don't count; credit notes reduce their invoice first; money on account pays open invoices oldest first by due date; paid means settled; aged into Not yet due, 1–30, 31–60, 61–90, over 90 days (`AGED_BUCKETS`, line 199). Staff see their own clients' figures.
- Billing settings (prefixes, next numbers, days to pay, default VAT rate) are manager-only (`work/settings.ts`).

### 4.8 aml — AML checks, data issues, audit log

| ID | Story |
|---|---|
| US-AML-01 | As anyone, I want to record customer due diligence and reviews, with the review date set by risk. |
| US-AML-02 | As a partner, I want high-risk clients to have enhanced due diligence before the check can be saved. |
| US-AML-03 | As anyone, I want one register of data issues to work through. |
| US-AML-04 | As a manager, I want an audit log I can filter, export and prove has not been altered. |

Acceptance criteria:
- Check kinds: due diligence, review, event (`AML_CHECK_KINDS`). Risk low / medium / high; next review 36 / 24 / 12 months unless given (`REVIEW_MONTHS_BY_RISK`, `src/shared/contracts/aml.ts:55`).
- A high-risk check can't be saved without EDD done and described; a PEP, associate, sanctions match or potential match requires EDD (`SCREENING_NEEDS_EDD`, line 111; `checks.ts` header).
- ID evidence type, number (sealed, never sent back; `aml.reveal` shows it and is audited), expiry, verification method (`ID_EVIDENCE_TYPES`, `VERIFICATION_METHODS`).
- Standing per client: overdue, due soon (30 days), none, not verified, pending, in date, retained (`AML_STATES`, `REVIEW_SOON_DAYS`).
- Kept 5 years after the relationship ends; only then can a partner delete a check (`AML_RETENTION_YEARS`; `checks.ts:183`, `:597`).
- Review notices to the client's person (managers if none) when overdue or due within 30 days; a new check marks them done.
- Data issues: open, in progress, resolved, waived (with reason); severity Needs fixing / Needs a look / For information; bulk status changes; notes; a waived issue stays waived, a resolved one reopens if the problem returns (`aml.ts:406-428`; `issues.ts`).
- Audit log: newest first, filter by dates, person, action, record kind, client and words; changed fields in words with before and after; CSV export, itself audited; chain check names entries changed, removed or added outside the app (`audit-log.ts`; `src/main/access/audit.ts`). Secret-named fields are never written; sealed values appear only as a short fingerprint.
- **Target:** a notification when an ID document is about to expire (reported missing: §9, KL-11).

### 4.9 comms — communications, documents, templates, email

| ID | Story |
|---|---|
| US-COM-01 | As anyone, I want every email, WhatsApp message, call, meeting and note with a client in one conversation, with follow-ups. |
| US-COM-02 | As anyone, I want email to open in my own mail app by default. |
| US-COM-03 | As a manager, I want to send from the practice's own address through SMTP, Microsoft 365 or Resend. |
| US-COM-04 | As anyone, I want templates that fill in the client's details and suggest the right one. |
| US-COM-05 | As anyone, I want the client's documents stored with them and in every backup. |

Acceptance criteria:
- Channels email, WhatsApp, call, meeting, note; direction to/from the client; statuses logged, opened, pending, sent, failed; the author is the person signed in, whatever a screen sends (`COMM_CHANNELS`, `COMM_STATUSES`; `communications.ts`).
- Email methods: mail app (default; recorded as "opened in the mail app"), SMTP, Microsoft 365 (Graph, browser sign-in), Resend; the three senders are off until a partner or manager sets one up; secrets sealed and never shown again; each email recorded before sending and then as sent (with message id) or not sent (with why) (`src/main/email/service.ts`). Nothing is sent without a person pressing Send (`docs/ADMIN-GUIDE.md` §6).
- WhatsApp opens `https://wa.me/` (`src/main/records/comms/whatsapp.ts`).
- Twelve default templates including *Fee Payment Reminder* (`DEFAULT_TEMPLATES`, `src/shared/contracts/comms.ts:237-403`); defaults can be reset, never deleted; merge fields from the client, main contact, receivables, next deadline, firm and sender; *Suggest one* chooses and says why (`templates.ts`).
- Documents: one folder per client named from the code with unsafe characters replaced; the file is copied in, never moved; opened by id, never by a path from the screen; only document types open in their app, anything else is shown in its folder; categories (`DOCUMENT_CATEGORIES`); up to 200 MB each (`MAX_DOCUMENT_BYTES`); partner-only delete (`documents.ts`).

### 4.10 references — references, authorisations, vault

| ID | Story |
|---|---|
| US-REF-01 | As a manager, I want the firm's own registrations (agent codes, AML supervisor, ICO, PI insurance…) with renewal reminders. |
| US-REF-02 | As anyone, I want a client's further references (CIS, EORI, TRS, SDLT, ATED…) checked by their own rules. |
| US-REF-03 | As anyone, I want agent authorisations per client per service, with codes and dates. |
| US-REF-04 | As anyone, I want to type a reference and find whose it is. |
| US-REF-05 | As a partner, I want clients' government sign-ins sealed under a passphrase the app never stores, and only with the client's permission. |

Acceptance criteria:
- Practice identifiers: manager or partner saves; failing values kept with a note and an issue; renewal notices to managers and partners when overdue or due within 60 days (`src/main/references/practice.ts`).
- Client identifiers each with their own check; staff see their own clients' (`identifiers.ts`).
- Authorisations: marking active fills the authorised date; posting a code fills the posted date and suggests a 30-day expiry; a request suggests 21 days; the posted code is stored only while the vault is unlocked, shown only with the look audited, and cleared once active; any active authorisation answers the 64-8 onboarding requirement; expiry notices (`authorisations.ts`).
- Lookup from 4 characters (`LOOKUP_MIN_LENGTH`).
- Vault: scrypt-derived key from the passphrase; only an HMAC verifier stored; each secret sealed separately with AES-256-GCM, authenticated against its login, field and label; key held in main-process memory, wiped after 15 idle minutes, on Lock and at exit; five wrong passphrases pause unlocking for 30 seconds (`vault.ts` header; `VAULT_IDLE_MINUTES = 15`, `src/shared/domain/reference-types.ts:386`).
- Storing government sign-ins is a per-firm switch, off on a fresh install; a client's sign-in is stored only while their permission is recorded; withdrawing permission deletes that client's sign-ins at once, with no key needed and even while read-only (`vault.withdrawConsent`, `allowWhenReadOnly`).
- Every reveal is audited, with a "client present" tick for a client's government sign-in; secret values never enter the log.
- The passphrase sheet can be printed once, shortly after the passphrase is chosen; a lost passphrase means the stored secrets are gone (by design).

### 4.11 import — master workbook, data explorer

| ID | Story |
|---|---|
| US-IMP-01 | As a partner, I want to bring in the master workbook and see exactly what will happen before anything is written. |
| US-IMP-02 | As a partner, I want to undo an import that went wrong. |
| US-IMP-03 | As a manager, I want to browse every register read-only. |
| US-IMP-04 | **Target (Phase 5).** As a partner, I want what the import held back — email addresses it could not attribute, logins with no matching client — kept for a set time behind my password, so I can attach each to a client or discard it. |
| US-IMP-05 | **Target (Phase 5).** As a partner, I want periods the workbook listed with no outcome kept on each client's file as history, hidden from the worklist, so nothing shows as overdue that isn't and nothing is lost. |
| US-IMP-06 | **Target (Phase 5).** As a partner, I want to leave chosen clients or sheets out of an import and bring them in later by running the import again. |
| US-IMP-07 | **Current in part (P3.94a); target (Phase 5) for the rest.** As a partner, I want to load the workbook's logins into the vault at any time, not only right after an import. On the Import screen, once an import is in place, a workbook chosen again can have the logins of the clients already linked to it (brought in by an earlier import, or holding its client id as their workbook reference; `src/main/import/pipeline.ts:109-111`) loaded from under its report, without importing again (P3.94a); the logins of clients the import would add or match for the first time show as “No client matched” until it is imported. Loading them from any workbook with no import preview is P5.29. |
| US-IMP-08 | **Target (Phase 5).** As anyone working through the data issues, I want to see them by kind, act on a whole kind at once, go straight to the record, and fix a two-value issue in one click. |

Acceptance criteria:
- Recognised only with the sheets Clients, Contacts, Deadline_Calendar and Self_Assessment (`REQUIRED_SHEETS`, `master-workbook.ts:42`).
- Preview is read-only and reports per-table counts, matches, issues and exclusions (plain-text passwords and unattributed emails left out). Commit re-plans inside one transaction and writes only if the plan's fingerprint equals the reviewed one, then works out deadlines for every client written (`src/main/import/pipeline.ts`). The chosen file is held behind a token that lasts 30 minutes from its last use (`IMPORT_TOKEN_MINUTES`; `src/main/import/selections.ts:41-47`), in memory only.
- Re-import that changes nothing keeps CRM edits (`docs/DOMAINS.md`, import).
- Undo applies to the most recent import only, and is refused while an imported row has since been edited, naming it (`src/main/import/core/engine.ts:22`, `:585`).
- Workbook passwords go into the vault only through its loader: preview shows outcomes and counts, never a password; permission for waiting clients in one step; load exactly what was previewed (`src/main/references/workbook.ts`). On the Import screen the loader shows after a commit and, once an import is in place, under the report of a recognised workbook before Import (not while Import runs); a new file or a commit starts it afresh (P3.94a). The setup step shows it only after its own commit.
- Data explorer: only tables in the data dictionary; hidden columns never leave the main process; sealed columns leave as "held" or null; masked columns leave as their last two characters and can't be searched or sorted; staff see their own clients' rows (`src/main/import/explorer.ts`).
- **Target (Phase 5; `docs/07_Onboarding_Corrections.md`).** Held rows live in `import_held_rows`, sealed, with a retention date (OD-20) and the states held / attributed / discarded / expired; showing one needs a recent password re-entry and is audited without the value; discarding works while read-only. Historic periods are `deadlines` rows with `historic = 1`, hidden by `openWhere()`. An omission set (clients, optional sheets) is bound into the plan fingerprint and recorded on the batch. The workbook's logins can be loaded from any workbook, with no import preview (P5.29). Security model: `07_Onboarding_Corrections.md` §10.
- **GAP-15.** Of what the import leaves out, two kinds (unattributed email addresses, historic open periods) are dropped with no way to recover them in the app, and two (passwords, login IDs) were reachable only in the render after a commit (since P3.94a, also under the report before Import once an import is in place) while the report says they are "never part of the import" (`src/main/import/adapters/master-workbook.ts:775-776`, `:808-819`; `src/main/import/core/project.ts:216-219`; `src/renderer/src/screens/import/ImportFlow.tsx:184-201`). **Required:** the correction area of `07_Onboarding_Corrections.md` (Phase 5) and the wording fixes P3.111a and P3.111b (the reachability fix, P3.94a, is done).
- **GAP-08.** The Import route and Settings → Import are partner-only (`routes.ts`, `sections.ts`), while preview and report are allowed to managers in the main process (`import/service.ts:81-131`); managers cannot reach a capability the code grants them. **Required:** one rule.

### 4.12 insights — Home, activity, notifications, calendar

| ID | Story |
|---|---|
| US-INS-01 | As anyone, I want a Home screen of today's priorities and real figures, each opening the screen behind it. |
| US-INS-02 | As anyone, I want to be told once about deadlines and tasks coming due, and for the notice to clear itself when the work is done. |
| US-INS-03 | As anyone, I want a calendar of deadlines and tasks by month and week. |
| US-INS-04 | As a manager, I want to see today's changes across the practice. |

Acceptance criteria:
- Home figures (`HomeSummary`, `src/shared/contracts/insights.ts:210-241`): live clients with the no-longer count and mine; deadline and task summaries; owed, overdue, overdue invoices, clients owing, unbilled WIP; AML no check / overdue / due soon; live clients with no engagement letter (`engagementGaps`); open issues; follow-ups; priorities; my tasks (first 8); deadlines by month; recent activity; notification counts; licence; backup (partners and managers only, null for staff); database health. Staff see their own clients' figures (`home.ts`).
- Deadlines are announced to the deadline's person (else the client's) once on entering the alert window (30 days by default; 7/14/30/60/90 choices) and once on becoming overdue; unassigned or not-signing-in go to partners and managers; tasks on their due date; more than the threshold at once (default 5) arrive as one summary (`src/main/services/scheduler.ts`; `DEFAULT_NOTIFICATION_SETTINGS`, `insights.ts:153`).
- A notice stays until marked done, or until its subject is dealt with; never merely because time passed (`scheduler.ts`). Working one's own list is unaudited and open while read-only (`notifications.*` flags).
- Desktop notifications only when the app isn't in front, and never while nobody is signed in (`src/main/services/notifier.ts`).
- Activity → Today: the day's audited changes with client and person, and this PC's, licence's and backups' standing; staff see their own and their clients' (`activity.ts`).

### 4.13 analytics — risk, forecast, reports, security

| ID | Story |
|---|---|
| US-ANA-01 | As a manager, I want every client scored for risk from reasons I can check and open. |
| US-ANA-02 | As a partner, I want a forecast of deadlines, work and money for the months ahead. |
| US-ANA-03 | As a partner, I want a practice report as a PDF naming the licensed firm. |
| US-ANA-04 | As a manager, I want one Security screen that says first what needs attention. |

Acceptance criteria:
- Risk score out of 100 from fixed points (`RISK_POINTS`, `src/shared/contracts/analytics.ts:40-62`): overdue deadlines 15 + 5 each more (35 max) + 10 if the oldest is over 90 days; strike-off 35; non-active company status 30; Companies House accounts overdue 15, confirmation overdue 10; fees overdue 10 (+6 over 90 days); AML missing 8, incomplete 6, review overdue 6, high risk 8; no engagement letter 5; no 64-8 3; authorisation expired 6, expiring 3; issues 3 per error, 1 per warning (8 max). Bands: high ≥ 45, medium ≥ 25, low > 0, clear 0 (`RISK_THRESHOLDS`). Each reason links to where it is dealt with. CSV export, audited, open while read-only (`src/main/ipc/analytics.ts`).
- Forecast over 3, 6 or 12 months (`FORECAST_MONTH_CHOICES`): deadlines by month, kind and person; tasks; unbilled WIP; expected fees from active services by frequency (spread so twelve months add up exactly); owed now, falling due, received (`forecast.ts`). Staff see their own clients.
- Practice report from real records only; PDF names the licensed firm on every page (`practice-report.ts`); file name carries the holder (`licensedFileName`).
- Security overview: database, licence, backups, recovery sheet, vault, audit chain (check cached ten minutes), your sign-in, people, sign-in history over 7, 30, 90 or 365 days (staff their own; partners and managers everyone's) (`security.ts`; `SIGN_IN_DAY_CHOICES`).

### 4.14 integrations — Companies House and the assistant

| ID | Story |
|---|---|
| US-INT-01 | As anyone, I want to search Companies House and see a company's profile, officers, PSCs and filing history. |
| US-INT-02 | As a manager, I want every live client company checked daily, with red flags raised. |
| US-INT-03 | As anyone, I want an assistant that runs on this PC and never sees clients' tax references. |

Acceptance criteria:
- REST look-ups with the firm's own key, stored sealed; *Check and save* tests the key (`companies-house/client.ts`, `settings.ts`; `docs/ADMIN-GUIDE.md` §7).
- Daily check: first run two minutes after start; about one company a second; each company again once its last check is 20 hours old; resumes after closing (`companies-house/service.ts`).
- Optional streaming key: events about the practice's clients kept; the last timepoint saved so it resumes after sleep or restart (`stream.ts`).
- Red flags (strike-off proposal, insolvency, non-active status, accounts or confirmation overdue) feed Risk and notifications; the client's company status follows the register automatically, audited as the system; other fields (name, number, status, incorporation date, year end, address) are applied only through the update dialog (`watch.ts`; `CH_UPDATE_FIELDS`).
- Nothing is written while read-only; the stream's place stays put so events are caught up later (`service.ts`).
- Assistant: Ollama on `127.0.0.1:11434` only; checks it is installed, running and has the model (default `llama3.1:8b`), with steps for this PC; a partner or manager can download the model in-app; at most three look-ups per question; conversations kept per owner; never given tax references, NI numbers or authentication codes, nor anything shaped like one (`assistant/ollama.ts`, `chat.ts`, `redact.ts`; `DEFAULT_MODEL`). The person sees the exact text the briefing was given (`context.ts`).
- **Current behaviour, recorded as a decision:** the assistant chat is refused while read-only (`assistant.chat` is a write without `allowWhenReadOnly`); the review judged this deliberate (scratchpad `known-issues.md`).

### 4.15 release — packaging and release documents

| ID | Story |
|---|---|
| US-REL-01 | As a partner, I want to install for myself without an administrator, and upgrade without losing data. |
| US-REL-02 | As the vendor, I want a tamper-resistant build and a checksum for every installer. |
| US-REL-03 | As anyone, I want About and help with the version, guides, what's new and a way to contact support. |

Acceptance criteria:
- NSIS x64 installer, per user by default, directory choice, desktop and Start-menu shortcuts; uninstall keeps data unless *Also remove my data* is ticked; no differential packages (`electron-builder.yml`, `nsis`).
- Fuses: `runAsNode` off, `NODE_OPTIONS` off, `--inspect` off, embedded asar integrity on, only load from asar (`electron-builder.yml`, `electronFuses`). No Reload or developer tools in packaged builds (`src/main/release/menu-template.ts:80`, installed by `src/main/app/menu.ts`; `devTools: !isPackaged`, `src/main/app/window.ts:134`).
- Installers recorded with SHA-256: pass 17 (`ef91e660…`, 89.4 MB) and pass 19 (`4b53af94…`, 89.4 MB, carrying public key id 0) (`docs/PASSES.md`).
- About and help: the support form composes a `mailto:` to `info@bitopi.co.uk` with this copy's version and system for the PC's mail app (`src/renderer/src/screens/about/support.ts:65`).
- **Target:** install, upgrade, uninstall and the asar-integrity refusal proven on real Windows 10 and 11 (`docs/RELEASING.md` §3; reported unproven in scratchpad `known-issues.md`).

---

## 5. Success metrics

Measurable in a local-first app with no telemetry. "Source" says where the number comes from today; **Target** rows need instrumentation or a process that does not exist yet. Thresholds marked *proposed* are requirements set by this PRD, not values found in code.

### 5.1 Build and release quality (vendor-side)

| # | Metric | How measured | Threshold | Status |
|---|---|---|---|---|
| M-01 | Tests passing | `npm test`; recorded per pass in `docs/PASSES.md` | 100 % pass; 1,500 of 1,500 at pass 33, the full check of the merged branches; 1,491 at pass 18, the full check before it | Current |
| M-02 | Every route renders in Day and Night with no renderer error | `npm run smoke` (`e2e/smoke.mjs`, `scripts/smoke.mjs`) | 0 errors | Current |
| M-03 | Every channel has a handler, every handler a channel | `tests/contract.test.ts`; start-up wiring report (`wiringReport()`, `registry.ts`) | 0 missing | Current |
| M-04 | Every audited write records an audit entry | `createTestIpc` fails the test; in production a warning line in `logs/app.log` (`registry.ts`) | 0 | Current in tests; **Target** in production (no count is surfaced to anyone) |
| M-05 | Lint warnings | `npm run lint` | 0 (passes 14, 16, 18) | Current |
| M-06 | Installer integrity | SHA-256 in `SHA256SUMS.txt` and `docs/PASSES.md`; fuses and asar tamper check (`scripts/release/`) | Recorded for every release | Current |
| M-07 | Automated accessibility violations | None measured (GAP-03) | 0 serious (proposed) | **Target** |
| M-08 | Start-up time and largest lists on a modest PC with 940 clients | Per-step durations in `logs/startup.log` (`src/main/startup/steps.ts`); release plan Level 6 | Proposed: start-up under 10 s, lists under 1 s | **Target** (no measurement recorded) |
| M-09 | Client search at scale | `tests/main/clients/list.test.ts:105`: search across 5,000 clients | < 1,500 ms | Current |

### 5.2 Practice outcomes (per installation, from the practice's own database)

| # | Metric | How measured | Status |
|---|---|---|---|
| M-10 | Open overdue deadlines, and the oldest | `deadlines.summary` / Home (`openDeadlines`) | Current |
| M-11 | Deadlines filed on time | `deadlines` rows with `status = 'filed'` and `done_on <= due_date` (`0501_compliance.ts`) | Data **Current**; no in-app figure → **Target** |
| M-12 | Live clients with an in-date AML check | `aml.summary`; Home `aml` | Current |
| M-13 | Onboarding gaps outstanding | `onboarding.gaps`; Home `engagementGaps` counts only live clients with no engagement letter, not every onboarding gap (`src/shared/contracts/insights.ts:225-226`) | Current |
| M-14 | Open data issues needing fixing | `issues.summary`; Home `issues.needFixing` | Current |
| M-15 | Money overdue, aged | `billing.summary` (`AGED_BUCKETS`) | Current |
| M-16 | Clients scored high risk | `risk.report` | Current |
| M-17 | Hours since last successful backup; last test result | `backups.created_at`, `tested_at`, `test_ok` (`0301_backups.ts`); Home and Security | Current |
| M-18 | Recovery sheet saved for the current key | `recovery.status` (`recovery_sheets`) | Current |
| M-19 | Audit chain intact | `audit.check` (`verifyAuditChain`) | Current |
| M-20 | Failed sign-ins and lockouts | `sign_in_events.outcome` | Current |
| M-21 | Restore drill on a spare PC succeeded | Manual (`docs/ADMIN-GUIDE.md` §3; release plan Level 6) | **Target** (no record kept) |
| M-22 | Crashes | `crash-reports/` in the data folder (newest 50) | Current per PC; no fleet view (GAP-09) |

### 5.3 Commercial (vendor-side)

| # | Metric | How measured | Status |
|---|---|---|---|
| M-23 | Keys issued, renewed, replaced, revoked | `register.jsonl` in the vendor's licensing folder (`tools/licence-generator/README.md`) | Current |
| M-24 | Renewal rate | Renewals in `register.jsonl` against keys reaching their end date | Derivable; **Target** (no report) |
| M-25 | Trial-to-paid conversion | **Not measurable**: trials start offline and are never reported to the vendor | **Target** (needs a sales record outside the app) |

**GAP-09.** Stability and usage cannot be seen across installations: crash reports and logs stay on each PC, and the earlier build's emailed problem reports were not ported (scratchpad `known-issues.md`, release). **Target:** an opt-in "save a support bundle" (logs, crash reports, version, no client data) that the support form can attach.

---

## 6. Release levels and licensing

### 6.1 Commercial terms

| Term | Value | Source |
|---|---|---|
| Who | One licence per firm, on any number of the firm's PCs | `src/shared/contracts/licence.ts` header; `tools/licence-generator/README.md` |
| Price | £175 a year (`LICENCE_PRICE_PENCE = 17_500`) | `licence.ts:30` |
| Term | 12 months (`LICENCE_TERM_MONTHS`) | `licence.ts:31` |
| Trial | 60 days from the first run **on each PC**, every feature (`TRIAL_DAYS`) | `licence.ts:25`; `src/main/licence/engine.ts:13` |
| Reminders | From 30 days before the end: banner, one desktop notification a day, an in-app notification for partners and managers (`REMINDER_DAYS`) | `licence.ts:27`; `src/main/licence/reminders.ts` |
| Grace | 3 days after a licence ends, everything works with a banner; **the trial has no grace** (`GRACE_DAYS`) | `licence.ts:29` |
| After grace / trial | Read-only (§6.3) | `src/main/licence/gate.ts`; `registry.ts:99` |
| Renewal | Starts on the later of the day after the current licence ends and the issue date | `tools/licence-generator/README.md` |
| Refunds | Policy not set | `RELEASE_PLAN.md`, Release decisions (GAP-10) |

### 6.2 Licence states (runtime levels)

From `LicenceState` (`src/shared/contracts/licence.ts:42`). The label is `licenceLabel()` (`src/shared/contracts/licence.ts:292-296`); the banner is `bannerFor()` (`src/renderer/src/components/licence/words.ts:39-82`).

| State | Meaning | Writes | Label / banner |
|---|---|---|---|
| `trial` | Within 60 days of first run | Allowed | Label "Free trial"; quiet banner "Free trial: N days left"; warning banner "The free trial ends in N days" in the last 30 days |
| `licensed` | A key covers today | Allowed | Label "Licensed to {firm}"; no banner until the last 30 days, then a reminder |
| `grace` | Licence ended within 3 days | Allowed | Label "Licensed to {firm}"; danger banner "The licence ended on {date}", saying when read-only starts |
| `trial_expired` | Trial over, no key covers today | **Read-only** | Label "Trial ended"; banner "The free trial has ended, so AETERNA CRM is read-only" |
| `expired` | Licence and grace over | **Read-only** | Label "Licensed to {firm}" (or "Licence ended" when no holder is known); banner "The licence ended on {date}, so AETERNA CRM is read-only" |

The clock job runs every 5 minutes and switches read-only on or off without a restart (`licence.changed` event); the reminder job runs hourly (`licence.clock` and `licence.reminder`, `src/main/ipc/licence.ts:66-67`; `reminders.ts`).

### 6.3 Read-only behaviour

Every write channel is refused centrally with `read_only` unless flagged `allowWhenReadOnly` (`registry.ts:99`). Reads are unaffected.

| Still allowed while read-only (flag in contracts) | Refused while read-only |
|---|---|
| Sign-in, sign-out, invitations, password changes, setup (`auth.*`, `account.*`, `setup.*`) | Every client, deadline, HMRC, AML, task, WIP, invoice, receipt, communication, document and template change |
| People management (`people.*`) | Email settings, test email, Microsoft 365 sign-in (`email.*`) |
| Firm details (`firm.update`) | Companies House settings and checks (`companiesHouse.*`) |
| Backups and restore (`backup.*`), recovery sheet (`recovery.*`) | Assistant chat, settings and model download (`assistant.*`) |
| Licence entry and trial (`licence.activate`, `licence.chooseTrial`) | Billing numbering (`billing.saveSettings`) |
| Appearance, notifications and notification settings | Practice identifiers (`practice.*`) |
| Exports and prints: audit CSV, risk CSV, practice report PDF, invoice print/PDF, import report | Vault set-up, storing logins, printing the passphrase sheet |
| Reveals: `clients.reveal`, `aml.reveal`, `vault.reveal`, `references.revealAuthorisationCode`; vault unlock, passphrase change, permission withdrawal | Import commit and undo |

**Target (Phase 5, P5.23).** `import.revealHeld` (a look) and `import.discardHeld` (deleting held personal data) join the allowed-while-read-only list; `import.attributeHeld`, `deadlines.setHistoric` and `deadlines.sweep` are refused (`docs/07_Onboarding_Corrections.md` §10).

**GAP-11 (policy versus code).** The policy says "sign-in, backups, settings and licence entry keep working" (`src/shared/contracts/licence.ts` header; `tools/licence-generator/README.md`; `docs/ADMIN-GUIDE.md` §5). In code, several settings are refused: email, Companies House, assistant, billing numbering, practice identifiers and vault set-up. **Required:** either flag those settings `allowWhenReadOnly` or change the policy text to list exactly what stays open.

**Owner decision OD-6 (2 Nov 2026, `06_Plan.md`): (b).** The policy text lists exactly what stays open while read-only (GAP-11); the settings the code refuses stay refused.

### 6.4 Keys and loophole defences

| Mechanism | Current behaviour | Source |
|---|---|---|
| Key format | Crockford base32, about 170 characters, shown in groups of 8; case, spaces and dashes ignored; O read as 0, I and L as 1; 136–293 characters; 128-character first-format keys refused with a replacement offer | `licence.ts` (`KEY_ALPHABET`, `KEY_MIN_CHARS`, `KEY_MAX_CHARS`, `OLDER_KEY_CHARS`, `keyShapeProblem`) |
| Signature | Every field signed with Ed25519; the app holds only public keys | `src/main/licence/ed25519.ts`, `format.ts` |
| Trusted keys | Production key id 0 (`ROXwuGuMM11822uu5DUkAHPhJ5jqHUsM_NpiBmSwQ-8`); the development key is trusted only by copies run from source | `src/main/licence/public-keys.ts`; `dev-key.ts` |
| Revocation | `REVOKED` set shipped in each release; currently empty | `public-keys.ts` |
| Optional machine binding | A key may be locked to one PC's machine code (Windows `MachineGuid`) | `src/main/licence/machine.ts` |
| Clock rollback | Latest time seen is sealed by the `licence.clock` job every 5 minutes, kept to the hour; winding the clock back adds nothing; a clock-reset key exists for a corrected clock | `store.ts`; `src/main/ipc/licence.ts:66`; `reminders.ts` header; `README.md` (`clock-reset`) |
| Trial restart | State sealed in four places (data-folder file, database row, file beside the data folder, `HKCU\Software\Bitopi\AETERNA CRM`) with a per-PC HMAC; tampered copies forfeit the trial | `src/main/licence/store.ts` |
| Firm name visible | Licensed firm in the title bar, Licence screen, reports and export file names | `gate.ts` (`licenceHolder`, `licensedFileName`) |
| Accepted residual risks | Patching the binary; a VM snapshot rewind; PCs that never install a new release keep revoked keys | `RELEASE_PLAN.md`, Loophole defences |

### 6.5 Vendor operations

`npm run licence -- <command>`: `init`, `issue`, `renew`, `replace`, `revoke`, `clock-reset`, `verify`, `show`, `list`, `trust-file --write` (`tools/licence-generator/README.md`). The register `register.jsonl` is hash-chained; the tool refuses to issue if it was edited. The sealed private key and its passphrase are kept offline and never committed (`CLAUDE.md`). The tool never ships in the app (`electron-builder.yml`, `files`).

### 6.6 Release levels (the release plan)

From `recovered-from-claude-chat/RELEASE_PLAN.md`; status from code and `docs/PASSES.md`, not from the plan's checkboxes (several are stale).

| Level | Scope | Status |
|---|---|---|
| 1 | Builds from a clean checkout; core handlers; encryption; recovery sheet | Current (passes 1–19) |
| 2 | Remove what shouldn't ship (DID, ZK, experimental code) | Current |
| 3 | Security, data integrity, licence | Current; vendor key id 0 trusted (pass 18) |
| 4 | UX a practice needs (navigation, people, edit flows, notifications, risk, forecast, security, registers) | Current (passes 2–16) |
| 5 | Windows build; Mac configured | Windows x64 installer built on Linux (passes 17, 19), unsigned. **Target:** CI workflow `.github/workflows/build.yml` run (reported never run); real-Windows install, upgrade and uninstall checks; macOS configured, not built (GAP-12) |
| 6 | Prove it: pilot on the practice's real data, performance with 940 clients, restore / licence / vault drills | **Target**: no record of the pilot or drills in the repository (GAP-13) |
| 7 | Release essentials: EULA, privacy notice, sales and renewal process, download page, support, guides, Companies House instructions | Guides and Companies House instructions written (`docs/`); EULA and privacy notice are **DRAFT for a solicitor's review** (`docs/legal/`); download page not in the repository. **Target:** solicitor review and publication (GAP-01, GAP-10) |

The plan states that the pilot (Level 6) gates the public release.

### 6.7 Distribution

| Item | Current | Source |
|---|---|---|
| Updates | Manual: each release is a full installer that upgrades in place and keeps the data; `publish: null`, no update feed | `electron-builder.yml:52`; `docs/RELEASING.md` |
| Code signing | Off; SmartScreen "More info → Run anyway"; signing activates when `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` exist | `electron-builder.yml` (`win`); `docs/INSTALLING.md` |
| Architecture | Windows x64 only | `electron-builder.yml:71-72` |
| Earlier builds | Data left by earlier builds is **not** moved: start-up step 2 leaves it in place and adds the info start-up notice "Data from an earlier version of the app was found at {path}. It has been left where it is." (the code's reason: earlier builds used another schema and cipher, and the import domain reads them); `comms.startup` copies documents found in an earlier build's folder into the current one. `docs/ARCHITECTURE.md` (start-up step 2, "moving data left by earlier builds") says otherwise and needs correcting. `AETBAK02` backups from the earlier build are refused | `src/main/index.ts:90-93`; `src/main/ipc/comms.ts:72-90`; `src/main/backup/file.ts:24` |

---

## 7. Out of scope (non-goals)

None of these is built. Each is a deliberate non-goal for this release unless `06_Plan` adopts it.

| Non-goal | Evidence it is absent |
|---|---|
| **Cloud storage or sync** of any kind | No cloud host in `src/main`; `docs/ARCHITECTURE.md` "Never add a cloud service" |
| **Multi-office or multi-PC shared database / server mode** | One database per Windows account per PC (`app.getPath('appData')`, `src/main/app/paths.ts`); single-instance lock (`src/main/index.ts:62`); data moves between PCs only by backup and restore (`docs/ADMIN-GUIDE.md` §10). A licence covers many PCs, but each PC holds its own data |
| **HMRC filing or MTD submission through HMRC APIs** | No HMRC API host anywhere in `src/main`. The HMRC log (`hmrc_submission_log`) records a filing made elsewhere; MTD quarterly updates are computed as deadlines only (`src/shared/domain/deadlines.ts:250`) |
| **Companies House filing** | Companies House use is read-only REST and streaming (`companies-house/client.ts`, `stream.ts`) |
| **Online payments, card collection, payment links, bank feeds** | Receipts are recorded by hand (`receipts.ts`); no payment provider code |
| **Bookkeeping, accounts production, tax-return or payroll calculation** | Not present; the app tracks deadlines, filings and billing only |
| **Client portal, e-signature, client self-service** | Clients never sign in (§3.1); the engagement letter is a template and an onboarding item only |
| **Mobile apps; a browser-hosted version** | Only Electron targets in `electron-builder.yml`; `src/renderer/src/demo/backend.ts` is a development demo, not a product |
| **Automatic updates / update feed** | `publish: null` (`electron-builder.yml:52`) |
| **Code signing (this release)** | Signing step present and off (`electron-builder.yml`, `win`) |
| **Windows ARM64; macOS release; Linux release** | `arch: x64` only; macOS configured, not built; no Linux target |
| **Cloud or hosted AI** | Assistant is Ollama on `127.0.0.1` only (`ollama.ts`) |
| **Telemetry, analytics, crash or problem-report upload** | Crash reports saved locally, uploading off (`crash-reports.ts`); problem-report emailing not ported |
| **Single sign-on, second factor, passkeys** | Username and password only (GAP-06) |
| **OS keychain protection of the database key** | Key file `database-key.json` beside the database (`docs/ARCHITECTURE.md`; `RELEASE_PLAN.md`, "What can't be verified") (GAP-14) |
| **More than one firm per installation; multi-currency** | `firm` has one row (`CHECK (id = 1)`); currency `GBP` (`product.ts`) |
| **Per-practice invoice template or logo** | Reported (scratchpad `known-issues.md`, work) |
| **Languages other than UK English** | `locale: 'en-GB'`; `electronLanguages: en-GB, en-US` |

---

## 8. Platform and data assumptions

| Assumption | Source |
|---|---|
| Windows 10 or 11, 64-bit, about 600 MB free; no administrator for a per-user install; no internet needed | `docs/INSTALLING.md` |
| UK civil dates in `Europe/London`, never UTC slips; money in whole pence | `src/shared/domain/dates.ts`; `docs/ARCHITECTURE.md` |
| The PC, its Windows account and the printed sheets are physically protected: the database key file is readable by anyone signed in to that Windows account | `docs/ADMIN-GUIDE.md` §8 |
| Companies House allows 600 requests per five minutes per key; the daily check paces at about one a second | `docs/ADMIN-GUIDE.md` §7; `companies-house/service.ts` |

---

## 9. Known limitations (product-visible)

From the scratchpad `known-issues.md` (domain reports and review passes 12–16). "Verified" means confirmed by reading the cited code for this document; "Reported" means taken from the report and not settled by reading.

| ID | Area | Limitation | Check |
|---|---|---|---|
| KL-01 | Backup | Backups from the earlier build (`AETBAK02`) are refused | Verified: `src/main/backup/file.ts:24` |
| KL-02 | Backup | Restore relaunch not exercised on real Windows | Reported |
| KL-03 | Backup | Backups read every file in the documents folder, not only recorded documents | Reported |
| KL-04 | Compliance | Annual VAT returns are assumed to follow the year end | Reported |
| KL-05 | Compliance | Go to… deadline results open the client file's Deadlines tab; there is no per-deadline route | Verified: `screens/compliance/searchProvider.ts:53` |
| KL-06 | Work | Owed by client and the client Work tab tables scroll horizontally at 1440 px | Reported |
| KL-07 | Work | Credit notes are deliberately simple; no per-practice invoice template or logo | Reported |
| KL-08 | Work | Credit notes whose invoice was deleted by an older version lost their link (`ON DELETE SET NULL`) and count as money on account; the original invoice isn't recorded | Foreign key verified (`invoices.credits_invoice_id` → `invoices`, `ON DELETE SET NULL`, `0601_work.ts:78`); behaviour reported |
| KL-09 | Work | An older database whose next invoice number had been raised reports "highest used or set aside" as that value minus 1 (safe side) | Reported |
| KL-10 | AML | The AML list is computed over every visible client in memory: fine for thousands, not tens of thousands | Reported |
| KL-11 | AML | No notification for an expiring ID document | Reported |
| KL-12 | AML | Audit CSV export is built in memory | Reported |
| KL-13 | Comms | Email settings, test email and Microsoft 365 sign-in are refused while read-only | Verified: channel flags in `src/shared/contracts/comms.ts` (see GAP-11) |
| KL-14 | Comms | The `{greeting}` merge field uses a first name or "Dear Sir or Madam", never a title | Verified: `src/main/records/comms/templates.ts:247-264` |
| KL-15 | Comms | SMTP, Microsoft 365 and Resend sending tested only against stand-ins | Reported |
| KL-16 | Comms | No drag-and-drop for adding documents | Reported |
| KL-17 | References | The vault's idle lock is checked lazily; the lock is recorded in the audit log only at the next touch | Reported |
| KL-18 | Import | Import route is partner-only, so managers can't reach preview | Verified: `routes.ts` (GAP-08) |
| KL-19 | Import | Historic periods without a filing date are left out; "filed" with no date is imported as filed on the due date | Reported; the first half is retired by P5.5 (`docs/07_Onboarding_Corrections.md` §6) |
| KL-20 | Import | Data explorer shows client id, not name | Reported |
| KL-21 | Import | Only the most recent import can be undone | Verified: `src/main/import/core/engine.ts:585` |
| KL-22 | Insights | Home's code chunk is about 850 kB because the chart library is bundled there | Reported |
| KL-23 | Insights | Desktop notifications only for the person signed in on the main window | Reported; consistent with `notifier.ts` |
| KL-24 | Analytics | Practice report PDF has no page numbers | Reported |
| KL-25 | Analytics | A client's own fee can't be set (GAP-07) | Verified: `ClientInput`, `src/shared/contracts/clients.ts:736` |
| KL-26 | Analytics | Two chart systems: one on Home, a hand-built SVG kit on Forecast | Reported |
| KL-27 | Integrations | Real Companies House streaming and real Ollama never reached from the build sandbox | Reported |
| KL-28 | Integrations | The daily check updates only company status automatically; other fields go through the update dialog | Verified: `watch.ts` header; `CH_UPDATE_FIELDS` |
| KL-29 | Integrations | The assistant is refused while read-only (judged deliberate) | Verified: `assistant.chat` flags |
| KL-30 | Release | Problem reports emailed to support (earlier build) not ported | Reported |
| KL-31 | Release | Windows ARM64 not built | Verified: `electron-builder.yml:71-72` |
| KL-32 | Release | Asar-integrity refusal and install / upgrade / uninstall only provable on real Windows | Reported |
| KL-33 | Release | GitHub Actions workflow present but never run | Reported (file exists: `.github/workflows/build.yml`) |
| KL-34 | Release | App version is `1.0.0`, while the earlier build was 5.0.0 | `1.0.0` verified: `package.json:4`; 5.0.0 reported (the earlier build is not in this repository) |

---

## 10. Gap register

| ID | Gap | Required |
|---|---|---|
| GAP-01 | Vendor legal entity not recorded; EULA and privacy notice are drafts | Confirm entity; record it; solicitor review |
| GAP-02 | Admin guide and `ROLE_DESCRIPTIONS` say licence and vault are partner matters; code allows managers | One rule in code and documents |
| GAP-03 | No automated accessibility check | WCAG 2.2 AA check in the smoke run |
| GAP-04 | What's new says five colour themes; eight ship | Correct `guides.ts` |
| GAP-05 | Forecast, Reports, Security: manager route, staff-scoped handlers | One rule, tested |
| GAP-06 | No second factor | Optional 2FA for partners and managers |
| GAP-07 | Client fee not settable through handlers | Add to `ClientInput` or drop the fallback |
| GAP-08 | Import route partner-only; preview manager-allowed | One rule |
| GAP-09 | No cross-installation view of crashes or problems | Opt-in support bundle |
| GAP-10 | Refund policy not set | Decide and publish |
| GAP-11 | Read-only refuses several settings the policy says stay open | Align flags or policy text |
| GAP-12 | CI never run; real-Windows install checks not done; unsigned | Run CI; Windows 10/11 checks; signing when a certificate exists |
| GAP-13 | Level 6 pilot, performance and drills not recorded | Run and record before public release |
| GAP-14 | Database key protected only by Windows account access | Evaluate DPAPI / OS keychain wrapping |
| GAP-15 | The import drops unattributed email addresses and historic open periods with no way back, and says passwords are never imported while it loads them; the passwords panel showed only after a commit until P3.94a | The correction area (`docs/07_Onboarding_Corrections.md`, Phase 5) and P3.111a, P3.111b (P3.94a is done) |

---

## 11. Sources read for this document

`CLAUDE.md`; `docs/ARCHITECTURE.md`, `BUILDING.md`, `DOMAINS.md`, `PASSES.md`, `USER-GUIDE.md`, `ADMIN-GUIDE.md`, `INSTALLING.md`, `RELEASING.md`, `ASSISTANT.md`, `docs/legal/*`, `docs/design/PALETTES.md`, `docs/design/palettes.json`; `recovered-from-claude-chat/RELEASE_PLAN.md`; `tools/licence-generator/README.md`; `src/shared/product.ts`, `src/shared/domain/{roles,deadlines,money}.ts`, `src/shared/contracts/*.ts`; `src/main/access/policy.ts`, `audit.ts`; `src/main/ipc/registry.ts`, `analytics.ts`, `backup.ts`, `licence.ts`, `integrations.ts`; `src/main/app/external-links.ts`, `window.ts`; `src/main/licence/*`; `src/main/auth/*`; `src/main/backup/*`; `src/main/records/**`; `src/main/references/*`; `src/main/import/*`; `src/main/integrations/**`; `src/main/services/{scheduler,notifier}.ts`; `src/main/db/migrations/**`; `src/renderer/index.html`; `src/renderer/src/navigation/routes.ts`; `src/renderer/src/screens/{clients/clientFileTabs.ts,settings/sections.ts,setup/steps.ts}`; `electron-builder.yml`; `package.json`; scratchpad `known-issues.md`.
