# 01 — Product Requirements Document (PRD)

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 · **Code baseline:** branch `docs/spec-driven-baseline`, written against `8a01ebf` and committed as `50457fa` (docs only; no code changed between them), when the last recorded pass was **19, on `17f12eb`**; what it says about the Import screen's passwords panel (§4.11, US-IMP-07, GAP-15) follows the code as at `bf2609b` (P3.94a), brought in line on 1 Nov 2026 (P1.16b); Part C of `docs/07_Onboarding_Corrections.md` (the HMRC integration, the deadline horizon, deadlines by hand, stopping deadlines and accounting periods) brought in on 2 Nov 2026 under the owner's decisions OD-30 to OD-53 (P8.101), all of it **Target**; later passes are in `docs/PASSES.md` · **App version:** `5.1.0` (`package.json:4`; `1.0.0` until P1.23, OD-1 (a))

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

Small UK accounting practices hold, for every client, a large and sensitive set of records: Companies House and HMRC references, statutory deadlines, AML due diligence, agent authorisations and government sign-ins, work in progress, invoices, and correspondence. Many keep them in a master Excel workbook. The one this product imports first, the practice's master workbook, has 14 data sheets keyed by `CLIENT_ID` (`src/main/import/adapters/master-workbook.ts:2`), and such a workbook can hold passwords as well (the import leaves them out: `docs/DOMAINS.md`, import). The release plan's own reading of the practice's master workbook found many deadlines long overdue and no person, fee or invoice on any client (`recovered-from-claude-chat/RELEASE_PLAN.md`, "Kept in mind for later").

The practice needs one place that works out deadlines from the statutory rules, shows who is responsible, keeps AML and the audit trail defensible, and keeps the data on the practice's own computer.

### 1.2 The concept

An **offline, local-first Electron desktop app** for Windows, sold per firm by a yearly licence.

| Principle | What the code does | Source |
|---|---|---|
| Everything stays on the PC | One encrypted SQLite database (SQLCipher, `cipher = 'sqlcipher'`, `legacy = 4`) in `%APPDATA%\AETERNA CRM`, per Windows account | `src/main/db/connection.ts:54-55`; `docs/ARCHITECTURE.md` (Database); `src/main/app/paths.ts`; `docs/INSTALLING.md` |
| Nothing goes online unless switched on | Outbound calls exist only for Companies House (firm's own key), email through a provider the firm sets up, Microsoft 365 sign-in, and the local assistant on `127.0.0.1:11434`. **Target (OD-30):** HMRC's APIs join them, through the practice's own agent services account, only once a partner connects it (§4.14) | `src/main/integrations/companies-house/client.ts:19`, `stream.ts:17`, `src/main/email/microsoft.ts`, `src/main/email/transports.ts:231`, `src/main/integrations/assistant/ollama.ts` |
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
| Endpoint allow-list | 279 typed channels declared in `src/shared/contracts/*.ts`, composed into `CHANNELS` (`src/shared/ipc/contract.ts:87`); one of them, `dev.firstUser`, refuses in packaged builds (`src/main/ipc/auth.ts:58-59`); the preload refuses any channel or event not listed (`src/preload/index.ts:28-35`) | Current |
| CORS / origin check | **No CORS.** Instead: `installIpc()` refuses calls from anything but the app's own top frame (`src/main/index.ts:134`, `isTrustedSender`); a strict Content-Security-Policy with `connect-src 'self'`, `object-src 'none'`, `frame-src 'none'`, `form-action 'none'` (`src/renderer/index.html:6-7`), so the page itself cannot reach the network | Current |
| Client SDK surface | One bridge, `window.aeterna` (`invoke`, `on`, `addDropped`, `info`), via `contextBridge.exposeInMainWorld` (`src/preload/index.ts:53`); `contextIsolation`, `sandbox`, no Node in the page, `webSecurity` on (`src/main/app/window.ts:125-129`) | Current |
| Outbound link policy | `isAllowedExternalUrl()` (`src/main/app/external-links.ts`): `mailto:`, `https://wa.me/`, and HTTPS to `gov.uk`, `ollama.com`, `bitopi.co.uk`, `login.microsoftonline.com` and their subdomains; no credentials or ports in the URL | Current |
| Egress allow-list for server calls | Each integration hard-codes its own host (Companies House, Microsoft Graph, Resend, Ollama); SMTP goes to the host the firm enters. One register, `src/main/app/egress.ts`, lists every destination, and a test fails on a network call or host it doesn't list (P2.7) | Current (by construction and test); see `04_TRD` §10.1 |
| Route guards | Each route and settings section has a `minRole` (`src/renderer/src/navigation/routes.ts`, `screens/settings/sections.ts`). These are **presentation only**; the main process is authoritative. Forecast (and the assistant's Forecast briefing), Reports and Security refuse a member of staff in the main process, as their routes do (`src/main/ipc/analytics.ts`, `src/main/ipc/integrations.ts`, OD-3 (a), P1.51, P1.51a, P1.51b); Import refuses a manager and a member of staff, as its route and Settings → Import do (`src/main/import/service.ts`, OD-4 (b), P1.52) | Current (GAP-05 and GAP-08 closed) |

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
| Reveal an NI number, a client's or a member's (audited; OD-7) | — | Yes, re-auth | Yes, re-auth | `clients.reveal` (`src/main/ipc/clients.ts`) |
| Reveal a client's Companies House authentication code (audited) | Own | All | All | `clients.reveal`, `clients.ts` header |
| Mark deadlines filed / not needed / reopen | Own | All | All | `src/main/records/compliance/deadlines.ts` |
| Assign deadlines; recheck every client's deadlines | — | Yes | Yes | `deadlines.ts:818`, `:589` |
| Log HMRC submissions | Own | All | All | `hmrc.ts` |
| Delete an HMRC submission | — | — | Yes | `hmrc.ts:364` |
| Record AML checks | Own | All | All | `src/main/records/aml/checks.ts` |
| Reveal an AML check's ID document number (audited; OD-7) | — | Yes, re-auth | Yes, re-auth | `aml.reveal` (`src/main/ipc/aml.ts`) |
| Delete an AML check (only after 5-year retention) | — | — | Yes | `checks.ts:597`, `:183` |
| Work data issues | Own clients' | All, incl. practice issues | All | `src/main/records/aml/issues.ts` |
| Read, check and export the audit log | — | Yes | Yes | `audit-log.ts:209`, `:237`, `:292` |
| Tasks: see/assign | Own clients', own tasks; assign only on own clients | All | All | `src/main/records/work/tasks.ts` (header, `:589`) |
| WIP, invoices, receipts: record and change | Own | All | All | `wip.ts`, `invoices.ts`, `receipts.ts` |
| Delete a draft invoice | Own | All | All | `invoices.ts:647` |
| Delete an issued invoice / credit note, a receipt, a WIP entry | — | — | Yes | `invoices.ts:647`, `receipts.ts:220`, `wip.ts:338` |
| Change invoice numbering and billing defaults | — | Yes | Yes | `work/settings.ts:108` |
| Communications: log, edit others' items | Own clients; own items | All | All | `comms/communications.ts:306`, `:358` |
| Change, delete or reset email templates | — | Yes | Yes | `comms/templates.ts:99-149` |
| Add and rename documents | Own | All | All | `comms/documents.ts` |
| Delete a document | — | — | Yes | `documents.ts:319` |
| Email settings, test email, Microsoft 365 sign-in | — | Yes | Yes | `src/main/email/service.ts:134-450` |
| Practice identifiers (firm references) | View | Change | Change | `src/main/references/practice.ts:118`, `:193` |
| Vault: unlock, store and reveal logins, record or withdraw a client's permission (OD-5 (a)) | — | Yes | Yes | `src/main/references/vault.ts:341`, `:563`, `:636`, `:840-947` |
| Reveal a posted agent authorisation code (audited, vault unlocked; OD-7) | — | Yes, re-auth | Yes, re-auth | `references.revealAuthorisationCode` (`src/main/ipc/references.ts`) |
| Vault: set up, switch government sign-ins on/off, change passphrase, print passphrase sheet, bulk permission | — | — | Yes | `vault.ts:292`, `:360`, `:399`, `:472`, `:592` |
| People: invite, change role, access, unlock, reset password, remove, idle policy | — | — | Yes | `src/main/auth/people.ts:92`, `invites.ts:116-175` |
| Firm details | View | Change | Change | `src/main/auth/firm.ts:127` |
| Backups: see, make, test, change settings and folder | — | Yes | Yes | `src/main/ipc/backup.ts:212-276` |
| Delete a backup; restore; save or print the recovery sheet | — | — | Yes (restore and sheet need the password re-entered within 5 minutes) | `backup.ts:244`, `:288-289`, `:430-431`; `REAUTH_MINUTES` |
| Enter a licence key; choose the trial; paste a key from the clipboard (OD-5 (a)) | — | Yes | Yes | `src/main/ipc/licence.ts:77-104` |
| Companies House settings, key test, start a check | — | Yes | Yes | `src/main/ipc/integrations.ts:172-192` |
| Assistant model choice and download | — | Yes | Yes | `integrations.ts:260-273` |
| Read others' assistant conversations | — | Yes | Yes | `assistant/chat.ts:107` |
| Choose and preview an import, save its report, load the workbook's passwords; commit or undo an import (OD-4 (b)) | — | — | Yes | `src/main/import/service.ts` (every `import.*` channel but `import.status`, which tells a manager or staff they can do nothing and lists no imports) |
| Leave clients or optional sheets out of an import (the omission bound into the preview's fingerprint and recorded on the batch; current, 07 §5, §10) | — | — | Yes | `import.preview`, `import.commit` with `omit` (`src/main/import/service.ts`) |
| See what the import held back: counts, masked rows and where each came from (current, 07 §10) | — | — | Yes | `import.heldSummary`, `import.heldList` (`src/main/import/held.ts`) |
| Show one held email address or user ID (audited, never the value; open while read-only, §6.3; current, 07 §10) | — | — | Yes, re-auth | `import.revealHeld` (`src/main/ipc/import.ts`, `held.ts`) |
| Attach a held row to a client (client access on the chosen client; audited; refused while read-only; current, 07 §10) | — | — | Yes | `import.attributeHeld` (`held.ts`) |
| Discard held rows (audited per row, with a summary of the counts; open while read-only, §6.3; current, 07 §10) | — | — | Yes | `import.discardHeld` (`held.ts`) |
| Held values deleted at the retention date (OD-20): the app, audited as the system, not a person (current, 07 §7.4, §10) | — | — | — | the `import.heldExpiry` job (`src/main/ipc/import.ts`), `expireHeld` (`held.ts`) |
| Treat an open deadline as history or as live work (audited; refused while read-only; current, 07 §6, §10) | — | Yes | Yes | `deadlines.setHistoric` (`src/main/records/compliance/deadlines.ts`, `setHistoric`) |
| Sweep old open imported periods in bulk: file them on their due date or treat them as history (audited per row, with a summary; refused while read-only; current, 07 §6, §10) | — | — | Yes | `deadlines.sweep` (`src/main/records/compliance/sweep.ts`) |
| Practice notification settings | — | Yes | Yes | `insights/notifications.ts:224` |
| Open the data folder; read crash reports | — | Yes | Yes | `src/main/ipc/system.ts:93`, `:102` |
| See the Forecast and its assistant briefing; see the practice report and save it as a PDF (OD-3 (a)) | — | Yes | Yes | `src/main/ipc/analytics.ts` (`forecast.get`, `reports.practice`, `reports.exportPdf`); `src/main/ipc/integrations.ts` (`assistant.briefing` with kind `forecast`, P1.51b) |
| See Security: its overview and the sign-in history (OD-3 (a)) | — | Yes | Yes | `src/main/ipc/analytics.ts` (`security.overview`, `security.signIns`) |
| Finish setup | — | — | Yes | `src/main/auth/service.ts:276` |

Password re-entry (`auth.reauth`, valid `REAUTH_MINUTES = 5`, `src/shared/contracts/auth.ts:463`) is required to restore a backup, print the recovery sheet, change the vault passphrase, print the passphrase sheet, set a temporary password and reveal a sealed value: an NI number, an AML ID document number or a posted authorisation code, each shown only to a manager or a partner (OD-7, the owner, 12 Nov 2026; P1.56–P1.58, `src/main/ipc/clients.ts`, `aml.ts`, `references.ts`; a refusal for want of the password is `forbidden` with field `reauth`, and the screen asks for the password and tries once more) (`src/main/ipc/backup.ts:289,431`, `references.ts:120,127`, `auth.ts:170`). Showing a held email address or user ID the import kept back needs it too, for a partner only (OD-23; `import.revealHeld`, P5.17a). Loading the workbook's passwords into the vault, which `07_Onboarding_Corrections.md` §10 gives to managers and partners, is the import's row above: a partner's alone (OD-4 (b)).

**HMRC, the second factor and the new deadline actions (OD-36, OD-53; `docs/07_Onboarding_Corrections.md` §30.7).** The HMRC channels are in `src/main/ipc/hmrc.ts`, `src/main/integrations/hmrc/vat-return.ts` and `src/main/integrations/hmrc/sync/shadow.ts` and `facts.ts`; the second-factor channels are in `src/main/ipc/auth.ts`. Each is enforced in the main process, declared, handled and classified in the access matrix in one task, and refused while read-only unless §6.3 lists it. "Re-auth" means password re-entry within `REAUTH_MINUTES`. The re-authenticated actions are: HMRC settings and the licence secret, connect, disconnect, de-authorise a client, filing a VAT return, the feed, pilot, shadow and held decisions, and setting up or turning off a second factor (your own or, for a partner, someone else's).

| Capability | Staff | Manager | Partner | Channels |
|---|---|---|---|---|
| See a client's HMRC data (authorisation, VAT, Income Tax) | Own | All | All | `hmrcAgent.*`, `hmrcVat.*`, `hmrcItsa.*` reads (P8.27, P8.42, P8.82) |
| Refresh one client from HMRC | Own | All | All | `hmrcSync.refreshClient` (P8.63b) |
| Sync every client now | — | Yes | Yes | `hmrcSync.syncNow` |
| Request, cancel or check a client's authorisation | Own | All | All | `hmrcAgent.*` (P8.27) |
| Confirm a client's identity at HMRC; choose the filing client for a shared VAT number | — | Yes | Yes | P8.62a |
| De-authorise a client | — | — | Yes, re-auth | `hmrcAgent.*` |
| Prepare a VAT return | Own | All | All | `hmrcVat.*` (P8.42) |
| File a VAT return | — | Yes, re-auth | Yes, re-auth | `hmrcVat.*` |
| Override a return blocked as *sending* or *unknown* | — | — | Yes, re-auth | `hmrcVat.*` |
| Pay now (open HMRC's own payment page) | Own | All | All | `hmrcPay.*` (P8.42) |
| See Settings → HMRC | — | Yes | Yes | `hmrcConnection.settings`, `.status`, `.diagnostics` (P8.14) |
| Connect, reconnect, disconnect; the client secret (development builds); the environment; *HMRC may update deadlines* and the pilot list; the shadow sign-off; accept or reject held changes | — | — (held changes read-only) | Yes, re-auth | `hmrcConnection.*` (P8.14), `hmrcSync.*` (P8.63b) |
| Read and export the HMRC API log | — | Yes | Yes | `hmrcApiLog.list`, `hmrcApiLog.export` (P8.16b) |
| Sandbox tools | — | — | Yes, development builds only | `hmrcSandbox.*` (P8.18a) |
| Set up or turn off your own second factor (re-auth) | Yes | Yes | Yes | `account.secondFactor`, `account.beginSecondFactor`, `account.confirmSecondFactor`, `account.turnOffSecondFactor` (P8.95–P8.95d) |
| Turn off someone's second factor (re-auth) | — | — | Yes | `people.turnOffSecondFactor` (P8.95d) |
| Add a deadline by hand (another person as assignee needs a manager); edit a manual deadline; remove an open manual deadline one added | Own | All (and remove any) | All (and remove any) | `deadlines.add`, `deadlines.edit`, `deadlines.remove` (P7.35) |
| Change a worked-out or imported deadline's due date (with a reason); return it to the worked-out date | — | Yes | Yes | `deadlines.edit`, `deadlines.revertToRules` (P7.35) |
| Stop a client's deadlines from a date; undo the stop | — | Yes | Yes | `deadlines.previewStop`, `deadlines.stop`, `deadlines.undoStop` (P7.43) |
| Change the accounting period | — | Yes | Yes; a period over 18 months, or a second extension within 5 years, partner only with the recorded exception | `accountingPeriods.*` (P7.49) |
| Set or clear `ceased_on` and `trading_ceased_on` | — | Only through *Stop deadlines…* and its undo | Same | Refused by `clients.update` (P7.39) |

**Enquiries and the review list (block 11C, OD-151, OD-154; current behind `enquiries`).** Each row names the channel that enforces it.

| Capability | Staff | Manager | Partner | Enforced at |
|---|---|---|---|---|
| Add an enquiry; see it, change it, move it on, log on its timeline, use its folder, convert it | Own | All | All | `enquiries.save`, `.list`, `.get`, `.setStatus`, `.logEntry`, `.convert`; `enquiryFiles.*` |
| Give an enquiry to someone else | — | Yes | Yes | `enquiries.save` |
| Erase a lost enquiry before its day (password again) | — | — | Yes | `enquiries.erase` |
| See the review list; make an enquiry from a message, attach it, block, dismiss, add one | — | Yes | Yes | `messages.*` |
| See the two periods / change them | — / — | Yes / — | Yes / Yes | `intake.settings` / `intake.saveSettings` |

**Email in and out (block 11D, OD-150, OD-151; current behind `mailboxes`).** Each row names the channel that enforces it.

| Capability | Staff | Manager | Partner | Enforced at |
|---|---|---|---|---|
| Add a mailbox, change it, try it, stop reading it | — | — | Yes | `mailboxes.save`, `.try`, `.remove` |
| Sign in to one at Microsoft 365, and again (block 11I) | — | — | Yes | `mailboxes.signIn` |
| See the mailboxes and where the mail stands; check now | — | Yes | Yes | `mailboxes.list`, `.status`, `.check` |
| Read a client's emails with their files; answer one; send files | Own | All | All | `comms.timeline`, `files.open`, `email.send` |
| Set how much files may come to with one email | — | Yes | Yes | `email.saveSettings` |

**Proposals and letters (block 11H, OD-158; current behind `letters`).** Each row names the channel that enforces it.

| Capability | Staff | Manager | Partner | Enforced at |
|---|---|---|---|---|
| Write, make, send and mark a client's letters | Own | All | All | `letters.start`, `.preview`, `.save`, `.remove`, `.make`, `.email`, `.send`, `.move` |
| The same for an enquiry's proposals | Own | All | All | the same, by who works on the enquiry |
| See them, and the list of all | Own | All | All | `letters.list`, `.get` |
| Read the fee table and the wording | Yes, when writing | Yes | Yes | `letters.settings` |
| Change them | — | — | Yes | `letters.saveSettings` |

**Onboarding (block 11G, OD-155; current behind `onboarding`).** Each row names the channel that enforces it.

| Capability | Staff | Manager | Partner | Enforced at |
|---|---|---|---|---|
| See a checklist, settle its steps, put files on them, ask the client again | Own | All | All | `clientOnboarding.list`, `.get`, `.setStep`, `.addFiles`, `.removeFile`, `.chasers`, `.asked` |
| Make a client Active when every required step is settled | Own | All | All | `clientOnboarding.finish`, and every other way of changing a status, by the clients' change hook |
| Make one Active before that, with a reason | — | Yes, with an AML check on file | Yes | `clientOnboarding.finish` |
| See the practice's list of steps | — | Yes | Yes | `clientOnboarding.settings` |
| Change it, and the days between two reminders | — | — | Yes | `clientOnboarding.saveSettings` |

**Group reminders (block 11E, OD-152, OD-153; current behind `groupReminders`).** Each row names the channel that enforces it.

| Capability | Staff | Manager | Partner | Enforced at |
|---|---|---|---|---|
| See, start, pause, go on with, try again and stop a group reminder; set the pace | — | Yes | Yes | `groupMessages.preview`, `.start`, `.list`, `.get`, `.pause`, `.resume`, `.tryAgain`, `.stop`, `.savePace` |
| Say whether a client takes them | Own | All | All | `groupMessages.takes`, `.setTakes` |

**Client files (block 11B, OD-147; current behind `clientFolders`).** Each row names the channel that enforces it.

| Capability | Staff | Manager | Partner | Enforced at |
|---|---|---|---|---|
| See a client's files; add (file dialog, drop, paste), open, show in folder, make the folder, rename, move between sub-folders, tag, seal | Own | All | All | `files.list`, `.add`, `.addDropped`, `.paste`, `.open`, `.show`, `.openFolder`, `.makeFolder`, `.update`, `.move`, `.tag`, `.seal` |
| Move a file to another client's folder | Between own clients | Any | Any | `files.move` |
| Search files across clients | Own clients' files | All | All | `files.search` |
| Unseal a file (an identity document asks twice) | — | Yes | Yes | `files.unseal` |
| Change what a sealed file is filed under | Own | All | All | `documents.update` |
| Delete a sealed file | — | — | Yes | `documents.delete` |
| Forget the record of a file that is gone | — | — | Yes | `files.forget` |
| Add a tag to the practice's list, or change one | Yes | Yes | Yes | `fileTags.save` |
| Remove a tag from the practice's list (never a file) | — | Yes | Yes | `fileTags.remove` |
| Choose where client folders are kept | — | — | Yes | `fileLocation.choose` |
| Connect another PC to that place; see its path; open it | — | Yes | Yes | `fileLocation.connect`, `fileLocation.get`, `fileLocation.open` |
| Scan now | Yes | Yes | Yes | `files.scanNow` |
| Put the client folders back from a backup (password again) | — | — | Yes | `backup.restoreClientFolders` |
| Delete a file from a client's folder | Not in the app: in Finder or File Explorer, by whoever can open the folder | | | — |

**GAP-02 (documents disagree with code on roles).** `ROLE_DESCRIPTIONS.partner` said the partner owns "the licence" (`src/shared/contracts/auth.ts:475` before P1.53) and `docs/ADMIN-GUIDE.md` §1 and §4 presented the licence and the vault as partner matters; the code lets managers enter licence keys and unlock, read and add to the vault (table above), while Settings → Vault itself is `minRole: 'partner'` (`src/renderer/src/screens/settings/sections.ts:51`). **Required:** decide which is intended, then make the code, `ROLE_DESCRIPTIONS` and the admin guide say the same. **Decided (OD-5 (a)) and done (P1.53): the words follow the code.** Partners and managers enter licence keys, choose the trial and use the vault (unlock it, store, reveal and remove logins, record or withdraw a client's permission, on a client's References tab and Practice details); setting the vault up, its passphrase and sheet and the government sign-in switch are a partner's, and with where the vault stands they are what Settings → Vault holds, so its `minRole: 'partner'` stays; so is recording permission for several clients at once (Import's passwords panel). `ROLE_DESCRIPTIONS` gives a manager "enters licence keys and uses the vault" and a partner "setting up the vault" (`src/shared/contracts/auth.ts`), and the admin guide §1, §4 and §5 say the same. `tests/main/licence/handlers.test.ts` pins every way a key is entered by role, with the role words; `tests/main/references/vault.test.ts` pins the vault's split.

**GAP-05 (route guards versus handler rules).** Forecast, Reports and Security are `minRole: 'manager'` in navigation, but their handlers serve staff a scoped view. Nothing leaks (data is scoped), but the specification must say which behaviour is intended. **Required:** either refuse in the handler, or lower the route's `minRole`; one rule, tested. **Decided (OD-3 (a)) and done: the handlers refuse staff.** Security's do (P1.51, pinned by `tests/main/analytics/security.test.ts`), and so do Forecast's and Reports' (P1.51a, pinned by `tests/main/analytics/practice-report.test.ts` and the scoping fixtures in `tests/main/access/other.test.ts`, which refuse both members of staff), and the assistant's Forecast briefing, `assistant.briefing` with kind `forecast`, shown only on the Forecast screen (P1.51b, pinned by `tests/main/integrations/assistant.test.ts` and its scoping fixture in `other.test.ts`); the client-file briefing stays open to anyone who may see that client. The records functions keep their own-scope branch for staff (`forecast.ts:99`, `practice-report.ts:37`, `security.ts:220`), unreachable through the registry.

---

**Owner decisions (2 Nov 2026, `06_Plan.md`):** OD-3 (a), Forecast, Reports and Security stay manager-only and their handlers refuse staff; OD-4 (b), Import stays partner-only and the main process refuses managers; OD-5 (a), partners and managers own the licence and the vault, as the code does, and the words follow.

## 4. MVP scope: user stories by domain

Grouped by the 15 domains in `docs/DOMAINS.md` (Wave A: design, auth, licence, backup, clients, compliance, work, aml, comms; Wave B: references, import, insights, analytics, integrations, release). *(25 Dec 2026, P11.6)* Phase 11 adds three more: *files* (§4.16), *intake* and *messages* (from §4.17), each block of them behind its switch. Acceptance criteria describe what the code does today; each is **Current** unless marked otherwise. Story IDs are stable for `06_Plan`.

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
- **GAP-03 (closed).** There was no automated accessibility check (no axe-core in `e2e/`, `scripts/` or `package.json`). **Target:** an automated WCAG 2.2 AA check on every route in Day and Night in the smoke run, failing the build on a serious violation. **Closed by P4.13:** the smoke run scans every route in Day and in Night with axe-core (`@axe-core/playwright`, WCAG 2.0, 2.1 and 2.2 at A and AA) and fails on a serious or critical violation; CI's `checks` job runs it (`docs/04_TRD.md` §12.3). Its first run found two serious violations, both in the app's frame, cleared by P4.13a (the sidebar's group headings, target size) and P4.13b (the Go to… button's name).
- **GAP-04 (closed).** What's new for 1.0.0 said "five colour themes"; eight ship. Corrected in `src/renderer/src/screens/about/guides.ts` (P1.23), which also added the entry for 5.1.0.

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
- **GAP-06 (closed).** The app signed in with a username and password only. **Owner decision OD-33 (b) (2 Nov 2026, `06_Plan.md`):** the target is an optional TOTP sign-in factor, in place of the earlier "at minimum for vault, restore and people management". **Built (P8.95–P8.95e; commits 9bbcb40, 3ecd55d, d06ab2a, eacce46, e4b5493, 43de1f0, 45804d7, 6de700c, e92784e):** anyone can set up an optional second factor (`src/main/auth/totp.ts`, `account.*` in `src/main/ipc/auth.ts`); a partner can turn off someone else's (`people.turnOffSecondFactor`, re-auth); HMRC's `Gov-Client-Multi-Factor` header is sent only after a second-factor sign-in (`src/main/integrations/hmrc`). Passkeys and OS account integration stay out of scope (§7). GAP-21 closes with it (§4.14).

### 4.3 licence — trial, keys, read-only, vendor tool

| ID | Story |
|---|---|
| US-LIC-01 | As a new practice, I want 60 days with every feature before paying. |
| US-LIC-02 | As a partner or manager, I want to paste the key from Bitopi's email, see what it covers, and enter it on every PC. |
| US-LIC-03 | As a practice whose licence lapsed, I want to keep reading and exporting my records. |
| US-LIC-04 | As the vendor, I want to issue, renew, replace and revoke keys offline, with a tamper-evident register. |
| US-LIC-05 | As the vendor, I want to do that from a window on my own Windows PC or Mac, without a command line, with the same rules and the same register. *(Current since P4.43, OD-164: the Licence Desk, §6.5. The Windows program has not yet been run on Windows, and the Mac app has not yet been built.)* |

Acceptance criteria: see §6 for the full licensing specification. In summary: `TRIAL_DAYS = 60`, `REMINDER_DAYS = 30`, `GRACE_DAYS = 3`, `LICENCE_PRICE_PENCE = 17_500`, `LICENCE_TERM_MONTHS = 12` (`src/shared/contracts/licence.ts:25-31`); keys checked offline with Ed25519 against `TRUSTED_KEYS` (`src/main/licence/public-keys.ts`); `licence.activate` and `licence.chooseTrial` stay open while read-only.

### 4.4 backup — database key, recovery sheet, backups, system

| ID | Story |
|---|---|
| US-BAK-01 | As a partner, I want a printed recovery sheet for the encryption key, so a backup can be opened on another PC. |
| US-BAK-02 | As a manager, I want a verified automatic backup every day to another drive. |
| US-BAK-03 | As a partner, I want to restore on this PC or a new one, with a way back if it goes wrong. |
| US-BAK-04 | As anyone, I want to be told when the database is locked, not saving, or was set aside at start. |
| US-SYS-01 | As the first partner, I want to choose at first run where the practice's data lives: this PC, a folder I choose (another drive or a shared folder), or this PC with automatic backups to a folder I choose (OD-25; 07 §15.2, §15.5). |
| US-SYS-02 | As a partner, I want to see where the data folder is, whether it is on this PC or a shared folder, and move it later from Settings → Backups, with a restart (07 §15.5). |
| US-SYS-03 | As anyone, I want the app to refuse to open a shared data folder another PC has open, telling me which PC and since when, and to let me take it over only when that PC has stopped (07 §15.3, §15.5). |

Acceptance criteria:
- The key is never stored, logged or shown except on the sheet; only its fingerprint (`XXXX-XXXX`) is recorded (`src/main/backup/recovery.ts`; `backups.key_fingerprint` CHECK in `0301_backups.ts:28`). The sheet prints the key in 13 groups of 5 characters (`RECOVERY_GROUPS`, `RECOVERY_GROUP_LENGTH`, `src/shared/contracts/backup.ts:323-327`). Partners only, with the password re-entered (`src/main/ipc/backup.ts:430-431`). A banner stays for partners until the current key's sheet is saved or printed (`recovery.ts`).
- Automatic backup once a day at a chosen time (default `12:30`, half-hour choices), or off; a missed one is made at the next start; the newest 14 automatic backups are kept; manual backups are kept until a partner deletes them (`src/main/backup/schedule.ts`; `KEEP_AUTOMATIC_BACKUPS`, `DEFAULT_BACKUP_TIME`). Whether backups made with another key, listed after a restore of another installation's backup, count for the next automatic backup and the newest 14 is OD-129, open.
- A backup is a WAL-checkpointed copy of the encrypted database, reopened and checked, plus each stored document encrypted once into the backup folder; the file (`AETBAK03`) is written under a temporary name, read back, checked, then named and audited; never the key file (`src/main/backup/create.ts`, `file.ts`).
- *Test* is a full trial restore that changes nothing: integrity check, counts against the header, every document against its fingerprint (`src/main/backup/restore.ts`); the result is stored (`backups.tested_at`, `test_ok`).
- Restore is staged, then swapped in at the next start before the key is read; the live database is kept as a safety copy; a document already present with different content is kept aside, never overwritten (`restore.ts`). A backup this version can't take is refused with nothing changed.
- A missing, damaged or wrong key file opens an unlock page at `#/unlock` where the key is typed from the sheet (`src/main/backup/startup.ts`, `components/recovery/UnlockApp.tsx`).
- A database that cannot be opened is never renamed, emptied or replaced; only one that opens but fails `quick_check` is set aside (`docs/ARCHITECTURE.md`, Database).
- No automatic backup is made while nobody can sign in (`docs/ADMIN-GUIDE.md` §3).
- Crash reports are saved on this PC only, newest 50 kept, never uploaded (`src/main/system/crash-reports.ts`).
- **The data folder (US-SYS-01 to US-SYS-03; OD-25, OD-26; 07 §15).** *Current* (P6.1, P6.2, P6.2a): start-up step 2 reads the pointer `data-location.json` after the `AETERNA_DATA_DIR` override and reports the root as local or network; a lease `data-lease.json` (`{ version, pc, user, since, heartbeat }`, refreshed every minute, removed at exit) is held on the folder; a network root opens with `journal_mode = DELETE` and `synchronous = FULL`, never WAL. *Target* (P6.3–P6.8): the `#/in-use` window (PC, person, since; **Try again**, **Take over** only for a stale lease, **Quit**), the `data.*` channels, wizard step 0 *Where the data lives*, and the Settings → Backups block *The data folder*. The copy says "one PC at a time" in those words. The key file is never copied onto the share: each PC keeps its own, given once from the recovery sheet (OD-26 (a)). Moving the folder is audited, from → to. GAP-16.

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
- **Target (OD-46; `docs/07_Onboarding_Corrections.md` §36.5; P7.38–P7.39a).** Two stop dates on the client (clients migration 0415):
  - **`ceased_on`**: the day the business ceased to exist (struck off or dissolved; for an unincorporated business, its final cessation), with no further returns expected. No deadline whose period opens after it is made, for any kind. Not before incorporation and at most 366 days ahead. For a company or LLP, Companies House's cessation date is offered, never applied automatically (OD-27 (a)).
  - **`trading_ceased_on`**: the day trading stopped while the company is still on the register. It proposes the final Corporation Tax period and offers to stop VAT, PAYE, CIS and MTD deadlines from that date, but never stops accounts or confirmation statements, which stay due until the company is dissolved; for an individual it never stops the Self Assessment return for the tax year containing the date.
  - Both are separate from the relationship end date (AML retention) and from `company_status`. Neither is part of `clients.update`, which refuses them with "Use *Stop deadlines…* on the client file to set or clear this date"; they are written only by *Stop deadlines…* and its undo (§4.6, US-CMP-08) and shown read-only in the client edit dialog. Choosing Ceased or Dissolved in that dialog offers *Stop deadlines…*.
- **GAP-07.** A client's own fee (`clients.fee_pence`, used by Forecast when services have no fees) cannot be set through the clients handlers: `ClientInput` has no fee field (`src/shared/contracts/clients.ts:736`); only service fees are editable. **Required:** add it to `ClientInput`, or drop the fallback.

### 4.6 compliance — deadlines, HMRC log, onboarding gaps

| ID | Story |
|---|---|
| US-CMP-01 | As anyone, I want each client's statutory deadlines worked out for me, with why each falls when it does. |
| US-CMP-02 | As anyone, I want one deadline list, with the same counts everywhere. |
| US-CMP-03 | As anyone, I want to mark a deadline filed (with date and reference) or not needed (with a reason), and reopen it. |
| US-CMP-04 | As anyone, I want a log of what was filed with HMRC and what HMRC said. |
| US-CMP-05 | As a manager, I want to see what each client still owes us before work starts. |
| US-CMP-06 | As anyone, I want each period on the list from the day it starts, and the next deadline on the list as soon as one is filed, so nothing drops off between years. (**Target**, OD-46) |
| US-CMP-07 | As anyone, I want to add a deadline the rules don't make; as a manager, I want to change a due date by hand, with a reason, and return it to the worked-out date. (**Target**, OD-46, OD-53) |
| US-CMP-08 | As a manager, I want to stop a client's deadlines from the date the business ceased, or record the date it stopped trading, keeping what is still owed, and undo it. (**Target**, OD-46, OD-53) |
| US-CMP-09 | As a manager, I want to change a company's accounting period (shortened, extended, one-off or final) and have its deadlines follow. (**Target**, OD-46, OD-53) |

Acceptance criteria:
- Rules (`src/shared/domain/deadlines.ts` header): accounts 9 months after year end (first accounts for a period over 12 months: the later of 9 months from the first anniversary of incorporation and 3 months after the period end, CA 2006 s442(3), `accountsDue`; such a period is split in two for Corporation Tax, lines 472-484); CT600 12 months; CT payment 9 months and 1 day; VAT return 1 month and 7 days; confirmation statement 14 days; Self Assessment 31 January; P11D 6 July; payroll year end 19 April; auto-enrolment re-declaration within 5 months of each third anniversary; MTD for Income Tax quarterly updates by the 7th of the month after the quarter, only from 6 April 2026 (`mtdUpdateDue`, `MTD_INCOME_TAX_START`, lines 250, 407).
- Each deadline stores its `basis` sentence and `rule` (`deadlines` table, `0501_compliance.ts:63-66`). Today generated from a month back to a year ahead (the due date between today − 31 days and today + 365 days; OD-46 changes this, below); open ones are updated or removed when their basis changes; filed and not-needed ones are never touched; no-longer clients are left alone; runs on every client change and every few hours (`src/main/records/compliance/deadlines.ts` header).
- One open-deadline list (`openDeadlines`) for Home, Deadlines, notifications, Forecast and Reports; current clients only; staff see their own (`deadlines.ts` header).
- Filters: overdue, 7, 30, 90 days or all (`DUE_WINDOWS`, `DUE_WINDOW_DAYS`); by kind and by person; filed ones under Done. The search reads the client's name, trading name and code, the deadline's name and short name, its period and the filing's reference. Both views are filtered, searched, counted and paged in SQL, so no more than the page's rows is read: `total` counts every match, the kind and person chips are one `GROUP BY` over every match, and `limit` and `offset` choose the page; Done (filed and not needed) is newest first (`listDeadlines`, P2.18). The open view is soonest first, current clients only as `openDeadlines` gives them, and each due window, and its count on the window chips (shown in both views, with the search, kind and person applied), is worked out in SQL by `date()` arithmetic against today in the UK (`todayInLondon(now)`, passed in): due on or before today plus the window's days, so every window but Overdue includes the overdue ones (`listDeadlines`, P2.19).
- Filed requires a date; Not needed requires a reason (database CHECKs, `0501_compliance.ts:80-81`); each change is audited and marks the deadline's notifications done.
- A deadline's assignee starts as the client's and follows the client when reassigned.
- HMRC log: kind (`HMRC_SUBMISSION_KINDS`, `src/shared/domain/deadlines.ts:55`), period, reference, outcome (`accepted`, `pending`, `rejected`, `SUBMISSION_OUTCOMES`); logging against an open deadline marks it filed; partner-only delete (`hmrc.ts`). Today every entry records a filing made elsewhere. **Target (OD-30, OD-31):** a VAT return filed through HMRC's API from the CRM is logged here too, with the form bundle number as its reference, by `recordApiSubmission()` (P8.40); the log keeps compliance's `hmrc.*` channels, and the integration uses its own channel areas (§4.14).
- Onboarding gaps: rules by client type and service (email, phone, engagement letter, AML due diligence, 64-8, named contact, company number, incorporation date, director, year end, auth code, UTRs, NI number, partners, trustees, charity number, VAT number and periods, PAYE reference, pension duties start date, and a VAT service where a VAT number or a VAT return is on file but no VAT service runs, in the deadline note's words (`VAT_EVIDENCE_WITHOUT_SERVICE`, C6.4a, DC-3): `src/main/records/compliance/onboarding.ts`); individuals are never asked company fields; contact records count; Provided / Waived (with reason) marks are kept until the record itself has the item; clearing a field flags it again; gaps are computed on read.
- **Target: the horizon (US-CMP-06; OD-46; `docs/07_Onboarding_Corrections.md` §36.2–§36.3; P7.21, P7.28–P7.28b).** A deadline is stored when it is due within a year, **or** its period has started, **or** it is the first of its chain (kind and source) after the latest one closed. So the list holds every period that has started, everything due within a year, and the next period after each one closed. VAT, CIS and MTD keep the due-within-a-year rule alone. The due date must still be on or after today − 31 days, except for the successor of a row a person or HMRC has just closed, which is stored live whatever its date and shows as overdue if it is. The range asked of the rules runs from the earlier of today − 2 years and the oldest open period end to the later of today + 42 months and the latest open period end, so no row is removed only because time passes. Storing a row creates no task, reminder or notice: it is assigned to the client's person at once, but notices still follow the practice's alert window. Overdue still means past the row's own due date, so Home's figures, the forecast and the 7-, 30- and 90-day windows are unchanged.
- **Target: the next deadline after a filing (US-CMP-06; §36.4; P7.25–P7.25c, P7.29–P7.29b).** Marking a deadline filed or not needed, or saving an HMRC submission against it, reruns the client's rules in the same transaction, and the result names the next one ("Next: {kind} for {period}, due {date}, is on the list"), says it is overdue or held for a partner, or says why there is none; it never says a row is on the list when none was written. The next one is made while the client gets deadlines, its service runs and its period opens on or before `ceased_on` (§4.5); Dormant, a recorded trading stop and a Companies House insolvency or strike-off proposal do not stop it. Marking filed is refused before the period ends for accounts, CT600, VAT returns, SA100, SA800, SA900 and P11D ("This period ends on {date}; it can't be filed yet"); filing a confirmation statement asks for its made-up-to date, and the next one runs from that date (CA 2006 s853A).
- **Target: touched rows are kept (DC-17, DC-18; §36.1; P7.22–P7.24).** An open generated row the rules stop giving is deleted only if untouched. A row with a note, a hand assignment, a task link or an HMRC submission, or one that is overdue, is retired instead (status `not_needed`, rule `retired:{old rule}`, with the reason) and comes back on the same id if the rules give it again. A reopened row the rules no longer give reopens as a manual row. *Current since P7.23*, except the task link (P7.23b) and the reopen (P7.24): a note, a hand assignment (a row given to someone other than the client's person), a linked HMRC submission or an overdue date keeps the row; open accounts, CT600, CT payment and confirmation statement rows move in place onto the period that replaces theirs (same kind and source, one to one by the largest overlap, never onto a key already stored), keeping their id, assignee, note and links; a change of the rules' version alone is one practice-wide audit line (`deadlines.reversion`), not a "moved" on each client.
- **Target: how they show (§36.3; P7.14, P7.30–P7.33, P7.41).** The worklist's windows become Overdue, Next 7, 30 and 90 days (the default), *Later* (due more than 90 days ahead) and All open; a row whose period has not ended carries *Period in progress*; the client file groups open deadlines into *Due within 12 months* and *Later: periods under way*. Winding-down clients (Ceased or Dissolved, or dissolved at Companies House) stay on every deadline list until their open rows are closed; only former clients are hidden.
- **Target: deadlines by hand (US-CMP-07; §36.6; P7.34–P7.37).** *Add a deadline*: kind, title (required for *other*), period, due date (at most 5 years ahead; a past date warns), why and assignee. It is refused when the exact deadline already exists in any status ("There is already a {kind} for {period} ({status}). Open it instead.") and needs a confirmation for a near duplicate; when the rules give that exact deadline, it is stored as theirs with the rule's date, or as an override with another date (a manager, with a reason). *Change the due date…* on a worked-out or imported row is for a manager with a reason: the row becomes a manual one, keeps its id, assignee, note and links, and its basis states the worked-out date; *Return to the worked-out date* restores its origin and rule. Only an open manual row with no HMRC link can be removed. The rules never insert beside, update or remove a manual row, and plan notes flag a manual row the rules no longer give or give with another date.
- **Target: stopping deadlines (US-CMP-08; §36.5; P7.40–P7.44a, P7.51).** *Stop deadlines…* on the client file records `ceased_on`, `trading_ceased_on` or both (§4.5), previews the effect, then in one transaction records the final Corporation Tax period if chosen (it ends when trading stops or winding up begins, never on dissolution: CTA 2009 s10(1)(c), s12), sets the dates, marks the chosen imported and manual rows not needed and, for a date today or earlier, may set the status to Ceased or Dissolved. The cycle containing the date is kept, with a note to check whether the final one is needed; later rows are deleted if untouched and retired if touched. *Undo* clears the dates, puts back the status the stop changed and brings the rows back on their own ids.
- **Target: accounting periods (US-CMP-09; §36.7; P7.45–P7.52e).** A compliance table `accounting_periods` (migration 0504) records periods of account and Corporation Tax periods, each with its change (`shortened`, `extended`, `one_off`, `first`, `final`, `correction`), the AA01 notice date, a reason and its origin. Accounts due dates follow CA 2006 s442 and CT600 dates FA 1998 Sch 18 para 14(1); a period of account over 12 months splits into Corporation Tax periods of at most 12 months (CTA 2009 s10(1)(a)). Validation refuses an overlap, a change to a filed period, more than 18 months or a second extension within 5 years without a partner's recorded exception (CA 2006 s392), and a person's shortened or extended change with no AA01 date. Saving previews first; open rows move in place, keeping their ids, assignee, note and links; filed rows never change. A bare year-end edit never invents an overdue period or deletes a real ended Corporation Tax row (DC-17). Annual VAT stays on its VAT year, with a warning (OD-56). Where Companies House's period or due date differs, a note offers it; it is never applied automatically. The statutory readings are signed off under OD-54 before P7.27 and P7.46 start.
- **GAP-19 (no current-period deadlines from the workbook).** With the old data imported, clients show historic deadlines but not the latest or next period (`docs/07_Onboarding_Corrections.md` §23.2, *confirmed*): VAT periods text the importer cannot read gives no stagger, so no VAT deadline (DC-1); some spellings give the wrong quarters (DC-2); a VAT client with no ticked VAT service gets no VAT deadline and nothing says so (DC-3); the stagger is never inferred from the workbook's own period ends (DC-4); the periods between the workbook's last row and a month ago are never made (DC-5); imported open history is never reconciled (DC-6); the default views hide the next period behind overdue history (DC-7); and the year in progress is not made at all (DC-8). **Required:** the corrections of Phase 7A (P7.1–P7.20; OD-29 (a) runs the ones that fix today's behaviour early) and the year in progress with roll-forward (7B, OD-46), then a re-import; HMRC's VAT and Income Tax obligations then add the periods HMRC holds (GAP-20).

### 4.7 work — tasks, work in progress, billing

| ID | Story |
|---|---|
| US-WRK-01 | As anyone, I want tasks with an assignee, due date and priority, linked to a client and deadline. |
| US-WRK-02 | As anyone, I want to record time and fixed fees and bill them onto an invoice. |
| US-WRK-03 | As anyone, I want invoices numbered automatically and never reused, and credit notes to put mistakes right. |
| US-WRK-04 | As a partner, I want what each client owes worked out the same way on every screen, aged. |

Acceptance criteria:
- Task statuses open, in progress, done, cancelled (cancelled is never open); priorities urgent, high, normal, low; grouped overdue, today, next 7 days, later, no date (`TASK_STATUSES`, `TASK_PRIORITIES`, `TASK_GROUPS`, `src/shared/contracts/work.ts:40-67`). A member of staff can only be given a task on a client they look after; open tasks follow a reassigned client (`tasks.ts` header). Mark done offers Undo (`screens/work/TaskTable.tsx`). The Tasks list is filtered (view, client, priority, person), searched (title, notes, client name and code, the deadline as the screen names it), sorted, counted and paged in SQL: `total` counts every match, the chips' counts are `GROUP BY` queries over every match, and `limit` and `offset` choose the page (`listTasks`, P2.15).
- WIP: time (minutes at an hourly rate) or fixed fee, in whole pence, billable or not; views unbilled, billed, not billable, all; an entry on an invoice can't be changed (`wip.ts`; `WIP_KINDS`, `WIP_VIEWS`). The list is filtered, searched (description, client name and code, service label, who did it, invoice number), counted and paged in SQL: `total` counts every match, and `limit` and `offset` choose the page (`listWip`, P2.14).
- Invoices: draft → issued (number from the practice's prefix and next number, never reused) → open → paid or cancelled; issued lines are fixed; cancelled keeps its number and unbills its WIP; an invoice with an issued credit note against it can't be cancelled (`invoices.ts` header). VAT rates standard 20 %, reduced 5 %, zero, exempt (`VAT_RATE_PERCENT`). Print and save as PDF, both open while read-only (`invoices.print`, `invoices.savePdf`). The Invoices list is filtered (chip, kind, client, dates), searched (the number, or "draft" until issued, the client's name and code, the reference, the invoice a credit note is against), counted and paged in SQL, each invoice's standing worked out in SQL from what `receivables.ts` says is still owed on it: `total` counts every match, the chips' counts are one `GROUP BY` over every match, and `limit` and `offset` choose the page (`listInvoices`, P2.16).
- Receipts: optionally for one invoice; below zero for a refund; methods bank transfer, card, direct debit, cheque, cash, other (`receipts.ts`; `RECEIPT_METHODS`). The Receipts list is filtered (client, invoice, dates), searched (the client's name and code, the reference, the invoice's number, the notes), counted, added up and paged in SQL: `total` and `totalPence` cover every match, and `limit` and `offset` choose the page (`listReceipts`, P2.17).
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
- Twelve default templates including *Fee Payment Reminder* (`DEFAULT_TEMPLATES`, `src/shared/contracts/comms.ts:59-225`); defaults can be reset, never deleted; merge fields from the client, main contact, receivables, next deadline, firm and sender; *Suggest one* chooses and says why (`templates.ts`).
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
- Vault: scrypt-derived key from the passphrase; only an HMAC verifier stored; each secret sealed separately with AES-256-GCM, authenticated against its login, field and label; key held in main-process memory, wiped after 15 idle minutes, on Lock, at exit and whenever the session that is using it ends (sign-out, the idle sign-out, access removed, the window closing, someone else signing in), so the next person always finds the vault locked (P2.50a); five wrong passphrases pause unlocking for 30 seconds (`vault.ts` header; `VAULT_IDLE_MINUTES = 15`, `src/shared/domain/reference-types.ts:386`).
- Storing government sign-ins is a per-firm switch, off on a fresh install; a client's sign-in is stored only while their permission is recorded; withdrawing permission deletes that client's sign-ins at once, with no key needed and even while read-only (`vault.withdrawConsent`, `allowWhenReadOnly`).
- **GAP-18 (the two gates at first run).** The workbook's logins are all government sign-ins, so the wizard's import refuses them: the practice's switch is off on a fresh install, and no client's permission is on record; the vault itself is open for 15 minutes after the Vault step (`docs/07_Onboarding_Corrections.md` §17.1). **Required (OD-28 (b), *Target*):** the Vault step asks about the switch, default *Store them*, saved with the partner's name in the audit log (P6.21); the idle lock is paused while the wizard is open (P6.22); the import step says how logins reach the vault (P6.23).
- Every reveal is audited, with a "client present" tick for a client's government sign-in; secret values never enter the log.
- The passphrase sheet can be printed once, shortly after the passphrase is chosen; a lost passphrase means the stored secrets are gone (by design).
- Roles (OD-5 (a), §3.2): partners and managers unlock the vault, store, reveal and remove logins and record or withdraw a client's permission; only a partner sets the vault up, changes its passphrase, prints its sheet and switches government sign-ins on or off (Settings → Vault, `minRole: 'partner'`), and records permission for several clients at once (Import's passwords panel); staff see no stored logins.

### 4.11 import — master workbook, data explorer

| ID | Story |
|---|---|
| US-IMP-01 | As a partner, I want to bring in the master workbook and see exactly what will happen before anything is written. |
| US-IMP-02 | As a partner, I want to undo an import that went wrong. |
| US-IMP-03 | As a manager, I want to browse every register read-only. |
| US-IMP-04 | **Current (Phase 5; `src/main/import/held.ts`, `screens/import/HeldEmailsTab.tsx`).** As a partner, I want what the import held back — email addresses it could not attribute, logins with no matching client — kept for a set time behind my password, so I can attach each to a client or discard it. |
| US-IMP-05 | **Current (Phase 5; `screens/import/HistoryTab.tsx`, `src/main/import/core/project.ts:225-227`).** As a partner, I want periods the workbook listed with no outcome kept on each client's file as history, hidden from the worklist, so nothing shows as overdue that isn't and nothing is lost. |
| US-IMP-06 | **Current (Phase 5; `screens/import/LeaveOutPanel.tsx`, `LeftOutTab.tsx`).** As a partner, I want to leave chosen clients or sheets out of an import and bring them in later by running the import again. |
| US-IMP-07 | **Current (P3.94a; Phase 5, `screens/import/LoginsTab.tsx`).** As a partner, I want to load the workbook's logins into the vault at any time, not only right after an import. On the Import screen, once an import is in place, a workbook chosen again can have the logins of the clients already linked to it (brought in by an earlier import, or holding its client id as their workbook reference; `src/main/import/pipeline.ts:109-111`) loaded from under its report, without importing again (P3.94a); the logins of clients the import would add or match for the first time show as “No client matched” until it is imported. Loading them from any workbook with no import preview is P5.29. |
| US-IMP-08 | **Current (Phase 5; `screens/import/IssuesTab.tsx`, `issues.applyValue` (`src/shared/contracts/aml.ts:532`)).** As anyone working through the data issues, I want to see them by kind, act on a whole kind at once, go straight to the record, and fix a two-value issue in one click. |

Acceptance criteria:
- Recognised only with the sheets Clients, Contacts, Deadline_Calendar and Self_Assessment (`REQUIRED_SHEETS`, `master-workbook.ts:42`).
- Preview is read-only and reports per-table counts, matches, issues and exclusions (plain-text passwords and unattributed emails left out). Commit re-plans inside one transaction and writes only if the plan's fingerprint equals the reviewed one, then works out deadlines for every client written (`src/main/import/pipeline.ts`). The chosen file is held behind a token that lasts 30 minutes from its last use (`IMPORT_TOKEN_MINUTES`; `src/main/import/selections.ts:41-47`), in memory only.
- Re-import that changes nothing keeps CRM edits (`docs/DOMAINS.md`, import).
- Undo applies to the most recent import only, and is refused while an imported row has since been edited, naming it (`src/main/import/core/engine.ts:22`, `:585`).
- Workbook passwords go into the vault only through its loader: preview shows outcomes and counts, never a password; permission for waiting clients in one step; load exactly what was previewed (`src/main/references/workbook.ts`). On the Import screen the loader shows after a commit and, once an import is in place, under the report of a recognised workbook before Import (not while Import runs); a new file or a commit starts it afresh (P3.94a). The setup step shows it only after its own commit.
- Data explorer: only tables in the data dictionary; hidden columns never leave the main process; sealed columns leave as "held" or null; masked columns leave as their last two characters and can't be searched or sorted; staff see their own clients' rows (`src/main/import/explorer.ts`).
- **Target (Phase 5; `docs/07_Onboarding_Corrections.md`).** Held rows live in `import_held_rows`, sealed, with a retention date (OD-20) and the states held / attributed / discarded / expired; showing one needs a recent password re-entry and is audited without the value; discarding works while read-only. Historic periods are `deadlines` rows with `historic = 1`, hidden by `openWhere()`. An omission set (clients, optional sheets) is bound into the plan fingerprint and recorded on the batch. The workbook's logins can be loaded from any workbook, with no import preview (P5.29). Security model: `07_Onboarding_Corrections.md` §10.
- **GAP-15.** Of what the import leaves out, two kinds (unattributed email addresses, historic open periods) are dropped with no way to recover them in the app, and two (passwords, login IDs) were reachable only in the render after a commit (since P3.94a, also under the report before Import once an import is in place) while the report says they are "never part of the import" (`src/main/import/adapters/master-workbook.ts:775-776`, `:808-819`; `src/main/import/core/project.ts:216-219`; `src/renderer/src/screens/import/ImportFlow.tsx:184-201`). **Closed (P5.38):** the correction area is built (`src/renderer/src/screens/import/CorrectionsScreen.tsx`); held rows are kept 90 days (`HELD_RETENTION_DAYS`). Was required: the correction area of `07_Onboarding_Corrections.md` (Phase 5) and the wording fixes P3.111a and P3.111b (the reachability fix, P3.94a, is done).
- **GAP-08.** The Import route and Settings → Import are partner-only (`routes.ts`, `sections.ts`), while preview and report were allowed to managers in the main process (`import/service.ts:81-131`); managers could not reach a capability the code granted them. **Required:** one rule. **Decided (OD-4 (b)) and done (P1.52):** Import is for partners. Choosing a workbook, its preview, saving the report and loading its passwords refuse a manager as commit and undo do, before any dialog opens, and `import.status` gives a manager no imports and nothing to do, as it does staff (pinned by `tests/main/import/ipc.test.ts` and the import fixtures in `tests/main/access/other.test.ts`). The references domain's own loader keeps its manager floor (`src/main/references/workbook.ts`), reached only through Import. The contract's `can.preview` and the Import flow's words for anyone but a partner say the same (P1.52a).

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
- Risk score out of 100 from fixed points (`RISK_POINTS`, `src/shared/contracts/analytics.ts:41-65`, the only set: the integrations domain says which Companies House flags a client has, Risk alone what each is worth): overdue deadlines 15 + 5 each more (35 max) + 10 if the oldest is over 90 days; strike-off 35; non-active company status 30; Companies House accounts overdue 15, confirmation overdue 10, insolvency history 10, company number not found 5; fees overdue 10 (+6 over 90 days); AML missing 8, incomplete 6, review overdue 6, high risk 8; no engagement letter 5; no 64-8 3; authorisation expired 6, expiring 3; issues 3 per error, 1 per warning (8 max). Bands: high ≥ 45, medium ≥ 25, low > 0, clear 0 (`RISK_THRESHOLDS`). Each reason links to where it is dealt with. CSV export, audited, open while read-only (`src/main/ipc/analytics.ts`).
- Forecast over 3, 6 or 12 months (`FORECAST_MONTH_CHOICES`): deadlines by month, kind and person; tasks; unbilled WIP; expected fees from active services by frequency (spread so twelve months add up exactly); owed now, falling due, received (`forecast.ts`). For managers and partners; staff are refused (OD-3 (a)).
- Practice report from real records only; PDF names the licensed firm on every page (`practice-report.ts`); file name carries the holder (`licensedFileName`). For managers and partners; staff are refused (OD-3 (a)).
- Security overview: database, licence, backups, recovery sheet, vault, audit chain (check cached ten minutes), your sign-in, people, sign-in history over 7, 30, 90 or 365 days, everyone's (`security.ts`; `SIGN_IN_DAY_CHOICES`). For managers and partners; staff are refused (OD-3 (a)).

### 4.14 integrations — Companies House, HMRC and the assistant

| ID | Story |
|---|---|
| US-INT-01 | As anyone, I want to search Companies House and see a company's profile, officers, PSCs and filing history. |
| US-INT-02 | As a manager, I want every live client company checked at each start of the app and every four hours after, with red flags raised (OD-66). |
| US-INT-03 | As anyone, I want an assistant that runs on this PC and never sees clients' tax references. |
| US-INT-04 | As a manager, I want a Companies House watch screen listing every client company with a red flag as last seen, every change, and every company the check could not find, so a flag does not vanish once its notification is done (07 §16.2). |
| US-INT-05 | As a manager, I want to be told when a Companies House check finishes, by a notification and, while I am in the app, a toast, saying what it checked, found and updated, or why it stopped (07 §16.3). |

Acceptance criteria:
- REST look-ups with the firm's own key, stored sealed; *Check and save* tests the key (`companies-house/client.ts`, `settings.ts`; `docs/ADMIN-GUIDE.md` §7).
- The check (OD-66): first look two minutes after start, taking every company last checked over an hour ago; then a look every hour, taking each company last checked over four hours ago; about one company a second, so 2,000 companies take about 37 minutes, inside Companies House's limit; resumes after closing (`companies-house/service.ts`, `watch.ts` `DUE_AT_START_HOURS`, `DUE_HOURS`).
- Optional streaming key: events about the practice's clients kept; the last timepoint saved so it resumes after sleep or restart (`stream.ts`).
- Red flags (strike-off proposal, insolvency, non-active status, accounts or confirmation overdue) feed Risk and notifications; the client's company status follows the register automatically, audited as the system; other fields (name, number, status, incorporation date, year end, address) are applied only through the update dialog (`watch.ts`; `CH_UPDATE_FIELDS`).
- Nothing is written while read-only; the stream's place stays put so events are caught up later (`service.ts`).
- **The watch screen (*current*: route `companiesHouseWatch`, `screens/companies-house/WatchScreen.tsx`; US-INT-04; P6.12–P6.16b).** Tabs *Red flags* (`companiesHouse.flagged`), *Changes* (`companiesHouse.changes`) and *Not found* (`companiesHouse.notFoundList`); managers and partners, staff see their own clients' rows; reached from Settings → Companies House's tiles, Activity → Today and Go to…; it says how many clients differ from the register (P6.14c). The check changes only the company status; name, year end and address are applied through *Update from Companies House* (OD-27 (a)). GAP-16 closes with it.
- **Confirming a check (*current*: P6.11, P6.11a, P6.13, P6.17, P6.17d; US-INT-05).** A `companiesHouse.checkFinished` notification to managers, opening the watch screen; a toast when a running check ends (*The check finished*, or a warning *The check stopped* with why); the status line names what was updated (clients updated, not found) and says both counts when checked and watched differ. GAP-17 closes with it.
- Assistant: Ollama on `127.0.0.1:11434` only; checks it is installed, running and has the model (default `llama3.1:8b`), with steps for this PC; a partner or manager can download the model in-app; at most three look-ups per question; conversations kept per owner; never given tax references, NI numbers or authentication codes, nor anything shaped like one (`assistant/ollama.ts`, `chat.ts`, `redact.ts`; `DEFAULT_MODEL`). The person sees the exact text the briefing was given (`context.ts`).
- **Current behaviour, recorded as a decision:** the assistant chat is refused while read-only (`assistant.chat` is a write without `allowWhenReadOnly`); the review judged this deliberate (scratchpad `known-issues.md`).

**HMRC.** The owner lifted the non-goal on 2 Nov 2026 (OD-30, §7). The bullets below marked *current* are built, with their code path; those marked *Target* are not yet. The design is `docs/07_Onboarding_Corrections.md` Part C (§25–§30), the tasks are Phase 8 of `06_Plan.md`, and the roles are §3.2's table.

| ID | Story |
|---|---|
| US-HMRC-01 | As a partner, I want to connect the practice's agent services account to HMRC once, in my own browser, and see whether it is connected, in which environment and until when. |
| US-HMRC-02 | As anyone, I want to request a client's authorisation for MTD VAT or MTD Income Tax, send them the link, track it, and see HMRC's status on the client file. |
| US-HMRC-03 | As anyone, I want each VAT client's open and filed periods, liabilities, payments and penalties from HMRC on the client file, with when HMRC said so. |
| US-HMRC-04 | As a manager, I want to file a client's VAT return through HMRC once the client has approved it, and keep HMRC's receipt. |
| US-HMRC-05 | As anyone, I want HMRC's own periods and dates to keep the deadline list right, so the latest and next VAT periods are there and a filed return closes its deadline with the date HMRC received it. |
| US-HMRC-06 | As a partner, I want HMRC's changes to deadlines shown to me first, then applied to a few clients, then to everyone, each step signed off, with large changes held until I accept them. |
| US-HMRC-07 | As anyone, I want to open HMRC's own payment page for a VAT liability or a Self Assessment balance, with the amount filled in, and see whether it was paid, without the CRM handling money. |
| US-HMRC-08 | As anyone, I want to check a client's VAT number with HMRC when I take them on. |
| US-HMRC-09 | As anyone, I want a client's MTD Income Tax status, businesses, quarterly updates and tax return obligation from HMRC, read-only. |
| US-HMRC-10 | As a manager, I want to see that the HMRC sync is working: when it last ran, what it changed, what is stale, which clients lack a latest or next period, and a log of every call. |

Acceptance criteria (each bullet's status is given in it):
- **Scope (OD-31; 07 §25.1).** Release 1: Agent Authorisation 2.0, VAT (MTD) 1.0, Check a UK VAT number 2.0, Initiate payment 1.0 (subject to HMRC's answer on agent use, owner action A4 e), with the sync and its verification. Release 2: Income Tax read-only (Self Assessment Individual Details, Business Details reads, Obligations, Individual Calculations, Self Assessment Accounts, Business Income Source Summary), built in the sandbox now and switched on in production only after HMRC's Software Developer Support Team confirms access (KL-36). The Business Income Source Summary stays in Release 2 (OD-73 (a)): the sync stores HMRC's year-to-date summary per business and tax year, and the client file's HMRC tab shows it in the Income Tax section, as the year-to-date profit or loss beside each business, for supporting agents as well as main agents (07 §25.1, §30.2). Income Tax filing and the rest are later. Corporation Tax, PAYE/RTI, P11D and CIS have no HMRC REST API, so their deadlines stay rule-based; accounts and confirmation statements come from Companies House.
- **Connecting (*current*: `hmrcConnection.*` in `src/main/ipc/hmrc.ts`; US-HMRC-01; 07 §26.2, §25.3; P8.1–P8.6, P8.14, P8.16).** A partner presses **Connect to HMRC** in Settings → HMRC and re-enters their password; HMRC's sign-in opens in the system browser (OAuth 2.0 with PKCE, a one-shot loopback listener on port 8095, path `/hmrc-callback`), and HMRC's pages are never automated or filled in. The connect screen asks for the agent services account user ID, in the words of 07 §25.4. Every scope is asked for up front. The refresh token is sealed with `field-crypto` in the database; the access token stays in memory; refreshing is single-use under a per-connection lock; `invalid_grant` means *Reconnect to HMRC*. **Disconnect** forgets the tokens and links to HMRC's *Manage authority* page. A practice with several agent services accounts holds one connection each. The card shows the environment, the agent reference number, the scopes and "Authority ends on {date}" (18 months).
- **Environments and the licence (OD-37; 07 §26.5).** Sandbox and production are separate profiles, every HMRC table has an `environment` column, and every HMRC screen shows the environment badge (*Sandbox*, *Production*). A production connection needs an entered licence; the trial connects to the sandbox only. Sandbox tools exist only in development builds, against the sandbox.
- **Every call (07 §26.3–§26.4; P8.7–P8.12, P8.19).** Calls are made only from the main process, through one pipeline: the waiting limiter (about one request a second in the background, with a token kept for a person's own action; KL-35), the token, the fraud-prevention headers, the pinned `Accept` version and a 30-second timeout. One retry policy covers every HMRC answer; a failed POST is never retried, and a submission's outcome is *unknown* until the obligations are read again. Fraud-prevention headers go on every VAT and Income Tax call, `DESKTOP_APP_DIRECT` for what a person starts and `BATCH_PROCESS_DIRECT` for the background sync (OD-39); a value that cannot be collected is never faked, and a header is left out only where HMRC has agreed it in writing. The renderer never receives a token, the secret, a period key or a raw HMRC body. HMRC's Income Tax words are used ("Making Tax Digital for Income Tax", "quarterly update", "tax return"); HMRC's mandatory texts are held verbatim as constants in `src/shared/contracts/hmrc.ts`.
- **Authorisation (*current*: `hmrcAgent.*` in `src/main/ipc/hmrc.ts`; US-HMRC-02; 07 §30.2, §30.4; P8.21–P8.29a).** Per client and service (VAT; Income Tax as main or supporting agent): HMRC's status with "checked at", the connection it is under, *Request authorisation* (the client's link, **Copy**, **Email it to the client**, "Expires on {date}", 21 days), the CRM's own request history, cancel, check, and de-authorise (partner, re-auth). HMRC's refusal of a wrong VAT number, VAT registration date (clients migration 0414, `vat_registered_on`, OD-35), NINO or postcode is shown as a sentence and raises a data issue on the record. References stays the owner of authorisation records (`applyHmrcRelationship()`).
- **VAT (*current*: `hmrcVat.*`, `src/main/integrations/hmrc/vat-return.ts`; US-HMRC-03, US-HMRC-04, US-HMRC-08; 07 §30.2–§30.3; P8.31–P8.48).** The client file's HMRC tab shows the obligations (open and filed periods with start, end and due, *Received by HMRC {date}*, *Late*, *Projected* beyond HMRC's horizon; never a period key), liabilities and payments, penalty points and late-payment penalties with HMRC's prompts, and customer information, each "as at" its time. The VAT return dialog: an open period that has ended (`TAX_PERIOD_NOT_ENDED` prevented), nine boxes with live checks, review, **the client's approval recorded first** (date, method, optional document; OD-51), HMRC's agent declaration word for word with a tick, password re-entry, then *Sending*; the receipt (processing date, form bundle number, how to pay) marks the deadline filed, is logged in the HMRC log (§4.6) and is saved as a document. A return whose outcome is unknown blocks a new one for that period until the check settles or a partner overrides. *Check a UK VAT number* is a person's action at onboarding (P8.48).
- **Pay now (*current*: `hmrcPay.*` in `src/main/ipc/hmrc.ts`; US-HMRC-07; OD-38; P8.46–P8.47).** **Pay now** ("Open HMRC's payment page (you will be paying)") starts HMRC's Initiate payment journey, opens HMRC's own page in the browser with the amount filled in, and records HMRC's status (in progress, completed, failed) until HMRC's ledger catches up. The CRM never takes card or bank details and never moves money. *Send the payment link to the client* is offered only if HMRC confirms agent use and how long a journey stays valid.
- **Deadlines from HMRC (*current*: `src/main/integrations/hmrc/sync/facts.ts`; US-HMRC-05; OD-40, OD-48 to OD-50; 07 §27; P8.54–P8.59).** Compliance stays the only writer of deadlines: HMRC's obligations reach `applyFacts` as facts through a registered fact source, so the background check and the sync always agree. Up to the latest period HMRC holds, HMRC is the authority and its due date wins; beyond it the rules project, and the projected row is adopted in place when HMRC creates the obligation. HMRC's *received* date closes open generated, imported and historic rows (manual rows only on the exact deadline). The stagger, registration date, Flat Rate Scheme and the VAT and MTD services change only after a person applies a preview, and HMRC never adds a service by itself. When the feed stops, nothing HMRC confirmed is deleted: open rows are frozen, marked *HMRC, stale*, and a person decides (OD-48). A VAT number feeds at most one live client, chosen by a person; the others are flagged as VAT group members (OD-49). A client's feed starts only after a person confirms that the business HMRC returns is this client. Filed periods from before the practice took the client on are labelled as HMRC's record from before its time and kept out of the practice's figures (OD-50).
- **Shadow mode, the pilot and the breaker (*current*: `src/main/integrations/hmrc/sync/shadow.ts`; US-HMRC-06; OD-42, OD-47; 07 §27.1, §29.4; P8.63–P8.63d).** *HMRC may update deadlines* is `off` (shadow mode: what HMRC would change is shown and explained, nothing is written), `pilot` (a partner-kept list of clients) or `all`; each step needs a partner's recorded sign-off with password re-entry, and an environment switch, a different agent reference number, a parser change or a change to the HMRC rules returns it to `off`. A two-phase circuit breaker counts destructive steps per client and per run, for every trigger; a held **run** keeps every staged snapshot held and applies nothing, while a held **client** has its answers accepted and only the counted destructive steps wait as `hmrc_change_held` issues, until a partner accepts them (managers see held changes read-only; P8.105a).
- **When it runs (*current*: `hmrcSync.*`; OD-66; 07 §27.5, §26.7; P8.60).** One job looks once an hour: at each start, whatever was last fetched over an hour ago is fetched; after that, whatever was fetched over four hours ago; *Refresh from HMRC* on a client file at most every 5 minutes per client. After a filing, HMRC is checked again until it shows the return received. A look stops at 600 calls or 60 minutes. Nothing starts while the licence is read-only, while the connection needs reconnecting, without the data folder's lease on a shared folder (OD-43), or when the database health check fails.
- **Seeing it work (*current*: `hmrcApiLog.*`, `hmrcConnection.diagnostics`; US-HMRC-10; 07 §29.8; P8.61, P8.64–P8.64b, P8.16b–P8.17a).** Every HMRC value carries "as at {time}"; HMRC-confirmed deadlines carry the HMRC chip. Settings → HMRC shows the status line ("Synced 312 of 318 clients at 07:42; …"), the reconciliation report, the coverage of clients with a latest and next period, diagnostics (*Test connection*, the fraud-prevention header check) and the API log (time, person, client, API, status, error code; never a token, a body, a VAT number or a NINO), which managers and partners read and export. Managers get a run-finished notification and staleness alarms counted in working days over time the app was open; partners and managers are told when the connection needs reconnecting and 60, 30 and 7 days before the authority ends.
- **Income Tax, read-only (*current*: `src/main/integrations/hmrc/`, `hmrcItsa.*` in `src/main/ipc/hmrc.ts`; US-HMRC-09; OD-45; 07 §25.1; P8.71–P8.83).** Status for this year and, when HMRC has set it, next year; businesses; the quarterly updates and tax return obligation, which replace the rule-made `mtd_update` rows; the in-year estimate with HMRC's disclaimer and the account balance (main agent only); a *Supporting agent* chip where it applies.
- **Data protection (07 §26.6; OD-34).** Tokens and the client secret are sealed in the encrypted database; HMRC data is deleted with the client, except filed-return receipts, which, like the HMRC log, stop a client being deleted. The HMRC module never reads the vault (a boundary test, P8.19), and OAuth replaces stored sign-ins for MTD VAT and Income Tax.
- **Channels.** The integration's areas are `hmrcConnection.*`, `hmrcAgent.*`, `hmrcVat.*`, `hmrcItsa.*`, `hmrcPay.*`, `hmrcApiLog.*`, `hmrcSync.*` and `hmrcSandbox.*`; `hmrc.*` stays compliance's HMRC log (§4.6).
- **GAP-20 (no HMRC data).** The app holds nothing from HMRC: no obligations, received dates, liabilities, payments, penalties, authorisation status or Income Tax status, so the latest and next VAT and MTD Income Tax periods, and whether a return was received, are known only from the rules and what people type (`docs/07_Onboarding_Corrections.md` §22, §25.2). **Required:** Phase 8 (8A to 8E) under OD-30 to OD-45 and OD-47 to OD-51, then HMRC's approvals (P8.97, P8.99) and the production pilot (P8.100).
- **GAP-21 (closed).** `Gov-Client-Multi-Factor` could not be sent truthfully while the CRM signed in with a password only (GAP-06, §4.2), and HMRC requires the header on every VAT and Income Tax call unless it agrees an omission in writing. **Built (OD-33 (b); P8.95–P8.95e, commit e92784e):** the optional TOTP sign-in, and the header sent only when the person signed in with it; a person without a second factor sends no header, which in the sandbox is allowed.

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

### 4.16 files — client folders, the index, tags (block 11B; current behind its switch)

Filed by P11.6 on 25 Dec 2026 from the owner's decisions OD-147 and OD-156 (`08_Client_Files_Messages_Onboarding.md` §5). **Current** throughout since P11.66 (each story and criterion read against the code by P11.69), but only with the `clientFolders` switch on: a released copy shows none of it until P11.71 turns the switch on, which closes GAP-29.

| ID | Story |
|---|---|
| US-FIL-01 | As a partner, I want to choose once where the practice's client folders are kept, on a PC, an external drive or a network share. |
| US-FIL-02 | As anyone, I want each client to have a folder I can open from the app and from Finder or File Explorer, and to save files there either way. |
| US-FIL-03 | As anyone, I want the app to know every file in a client's folder, and to keep its record and tags when I rename or move it outside the app. |
| US-FIL-04 | As anyone, I want to tag files, and to find any client's files by tag, name, type and date. |
| US-FIL-05 | As anyone, I want to add a file by choosing it, dropping it or pasting it, and to open it in its own program so my edits are kept. |
| US-FIL-06 | As a manager, I want identity documents, and any file I choose, kept encrypted in the app, and only a manager or partner able to take one out. |
| US-FIL-07 | As a partner, I want backups to hold the client folders, and a way to put them back. |
| US-FIL-08 | As anyone, I want to be told when the file I am adding is already filed. |

Acceptance criteria (each current behind the switch):
- **The place.** A partner chooses it once in Settings → Client folders, from the main process's own folder dialog. Each PC keeps its own path to it; a marker file in the place lets a PC tell the practice's folders from another folder. Refused: the app's own data folder, a folder that contains it, and a folder a cloud sync program keeps (OneDrive, iCloud Drive, Dropbox, Google Drive, Box). A network share and an external drive are allowed. The screen says, before the choice, that files there are plain files anyone who can open the folder can read (P11.12 to P11.16a). When the client folders are lost, a partner can start them again in an empty folder (P11.64c).
- **The folders.** One folder per client, named by code and name, recognised by the code at the start of its name, so a folder renamed by hand is still the client's. A new folder has the sub-folders Accounts, Tax returns, VAT, Payroll, Companies House, Engagement and letters, Correspondence, Bank and finance, General, Other and Incoming; none for identity documents. The app never renames, moves or deletes a folder (P11.11, P11.17 to P11.19).
- **The index.** Each file's place, size, date, operating-system file ID and SHA-256 fingerprint. A full scan 45 seconds after start-up and every hour; between scans the app listens for changes on a local disk; **Scan now** for a share. A file renamed or moved outside the app keeps its record, tags and note: found by file ID, then by fingerprint. A file deleted outside the app is shown as missing, with who added it and when. A scan never runs against a place that can't be reached, so nothing is marked missing because a drive was unplugged (P11.20 to P11.28).
- **Tags.** A name, a colour (one of the six tones) and an optional parent; any number on a file; Category, Tax year and Source ready-made; removing a tag never removes a file (P11.29 to P11.32).
- **Working with files.** In the app: add, open where it is, show in folder, open the folder, rename, move between sub-folders or to another client, tag, seal, and act on many at once; filter as you type, sort, and group by folder, tag, type or month. A screen never sends a file path: it names a file by its record, and the main process checks that the path lies inside the place. Only document types open in their own program; anything else is shown in its folder. Up to 500 files are added at a time, by the dialog or dropped; paste takes one copied file, or a picture. The app deletes no file from a client's folder, except the plain copy of one it has just sealed (P11.33 to P11.43a, P11.49 to P11.62).
- **The sealed store.** Identity documents, and any file a person seals, are encrypted in the app's data folder (AES-256-GCM, as every stored document is today) and open as a read-only copy removed after 30 minutes. Sealing removes the plain file only after the encrypted copy has read back with the same fingerprint. Unsealing needs a manager or partner. Both are audited. Documents stored before the switch stay sealed (P11.44 to P11.48).
- **Duplicates.** Adding a file whose content is already filed says where, without naming a client the person may not see; a row whose content is filed twice under the client says *Copy* (P11.33, P11.55).
- **Backups.** A backup holds the folders' files, encrypted and once per content, and says so; one made while the place couldn't be reached, or with no room for them on the backup folder's drive, says that instead. *Test this backup* checks them. *Put the client folders back* (a partner, with the password entered again; from the list or a chosen file; also while the app is read-only) writes them into the place the PC is connected to, with their dates, and overwrites nothing: a different file of the same name stays, and the one put back takes a number (P11.63 to P11.65l).
- **What stays out.** No preview pane, no folder sizes, no export of the tag list, no Finder tags (08 §5.4, §11). Nothing leaves the PC, and no package is added.

### 4.17 intake — enquiries (block 11C; current behind its switch)

Filed by P11.72 on 30 Dec 2026 from the owner's decision OD-154 (`08_Client_Files_Messages_Onboarding.md` §6). **Current** throughout since P11.197 (each story and criterion read against the code by P11.200), but only with the `enquiries` switch on, which P11.203 turns on. With §4.18 it closes the first half of GAP-32; the onboarding checklist and gate (block 11G) close the rest.

| ID | Story |
|---|---|
| US-ENQ-01 | As anyone, I want to note down a person or a business that has asked about our services, without making them a client. |
| US-ENQ-02 | As anyone, I want to see my open enquiries, and as a manager everyone's, and find one by name, status, source or owner. |
| US-ENQ-03 | As anyone, I want to move an enquiry on (contacted, proposal sent, lost with a reason) and to be told what happens to its details if it is lost. |
| US-ENQ-04 | As anyone, I want an enquiry to have its own timeline of messages, calls and notes from the first one. |
| US-ENQ-05 | As anyone, I want an enquiry to have a folder for what it sends, which I can open from the app and from File Explorer or Finder. |
| US-ENQ-06 | As anyone, I want to turn an enquiry into a client once, with its details, its timeline and its folder. |

Acceptance criteria (each current behind the switch):
- **The record.** A name; a client type or none yet; a contact, an address and a number; a company number, looked up at Companies House; where it came from and who referred it; what they want; an owner. A likely duplicate among the clients and the open enquiries is shown, and never refuses (P11.90 to P11.102).
- **Who sees it.** Staff see the enquiries they own; managers and partners see all, and those with no owner. An enquiry has no client code, no deadlines, no risk score and no place in any count of clients.
- **Its folder.** `Enquiries/<name>` in the practice's client folders, with *Incoming* and *General*, scanned with the clients' folders. It is made with the enquiry, or when it is first opened or added to. Tags and sealing come with the client; until then an attachment that must not lie in the open is kept encrypted with the enquiry (P11.103 to P11.115).
- **Converting.** Once: a client with the next code and the status Onboarding, the contact, the owner as who looks after it, what they asked for as the client's notes, the timeline as its communications, the folder renamed as the client's, and the kept attachments as sealed documents. All of it or none of it (P11.118, P11.169).
- **Losing one.** A lost enquiry's details, timeline, messages and folder are erased 90 days after it is marked lost; the period is a setting; a partner can erase one sooner. The screens say the day. The audit log holds which fields of an enquiry changed and never what they held, so nothing personal is left behind in it; a backup made before still holds it until that backup goes, and the guide says so; putting files back from one leaves an erased enquiry's out. One opened again before its folder goes keeps it (P11.112, P11.114, P11.122 to P11.125a).

### 4.18 messages — the review list (block 11C; current behind the same switch)

Filed by P11.72 on 30 Dec 2026 from OD-151. Block 11C builds the list and what a person does with it, filled by hand; block 11D's mailboxes and block 11F's WhatsApp link then feed it. **Current** throughout since P11.197 (read against the code by P11.200), with the same switch on.

| ID | Story |
|---|---|
| US-MSG-01 | As a manager, I want every message from someone the app doesn't know to wait in one list, whichever way it came. |
| US-MSG-02 | As a manager, I want to attach one to a client or an open enquiry, and have the app remember that sender for next time. |
| US-MSG-03 | As a manager, I want one click to make an enquiry and its folder from a message. |
| US-MSG-04 | As a manager, I want to block a sender, or dismiss a message, and know that nothing of it is kept. |
| US-MSG-05 | As a manager, I want to add a message that reached us another way. |

Acceptance criteria (each current behind the switch):
- **Held, not filed.** A held message's files are encrypted in the app's documents folder, open only as read-only copies marked as from the internet, and are in backups. A message nobody acts on is deleted after 90 days; the period is a setting (P11.155 to P11.178).
- **Never a guess.** The clients and enquiries a sender may be are offered, each with why; a person chooses.
- **Four actions.** New enquiry; attach to a client, or to an open enquiry; block the sender; dismiss. For each file the person says where it goes: the folder's *Incoming*, encrypted under a category, or nowhere. On a client's record it takes the ready-made tag for how it came, *Source / Email* or *Source / WhatsApp* (P11.178a, P11.178b). A program or a script is never saved and never opened.
- **Nothing left behind.** Dismissing deletes the text, the sender and the files at once; a blocked sender's later messages are not stored. The audit log names no sender.
- **Who.** Managers and partners.
- **What stays out.** Nothing is sent, and nothing is read from a mailbox or a phone, before blocks 11D and 11F. No package is added and nothing leaves the PC.

### 4.19 messages — email in and out (block 11D; current behind its switch)

Filed by P11.202 on 31 Dec 2026 from the owner's decisions OD-150 and OD-151 (`08_Client_Files_Messages_Onboarding.md` §7). **Current** throughout since P11.251 (each story and criterion read against the code by P11.254), but only with the `mailboxes` switch on, which P11.257 turns on, and with the switch on nothing is read until a partner adds a mailbox.

| ID | Story |
|---|---|
| US-MAIL-01 | As a partner, I want the app to read the practice's mailbox by IMAP, and to try the settings before I save them. |
| US-MAIL-02 | As a manager, I want the mail checked every hour, or when I ask, and to see when it last was and what stands in the way. |
| US-MAIL-03 | As anyone, I want an email from my client, and what we sent them, on their record with its files, without anyone filing it. |
| US-MAIL-04 | As a manager, I want an email nobody can place to wait on the review list and to say why. |
| US-MAIL-05 | As anyone, I want to send my client's files with an email. |
| US-MAIL-06 | As anyone, I want to answer a client's email from their record. |
| US-MAIL-08 | As a partner, I want the same for our mailboxes at Microsoft 365, our own and those we share, by signing in at Microsoft. (Block 11I, current behind `microsoftMailboxes`.) |

Acceptance criteria (each current behind the switch):
- **Read, never changed.** The Inbox and the Sent folder are read; nothing on the server is moved, marked or deleted (P11.209). A new mailbox is read from the day it is added, or from 7, 30 or 90 days before.
- **When.** Two minutes after somebody signs in, every hour after that, and by **Check now**. Only on the PC that has the data open, and only while somebody is signed in, since the data is closed after the last sign-out (07 §53): the mail waits on the server (P11.229).
- **Whose it is goes by the address alone.** Exactly one client or open enquiry has it: the email is theirs at once, its files in *Incoming*, the email itself in *Correspondence*, dated as it was sent. More than one: it is theirs whose email it answers, or it waits. Nobody: it waits. The app never guesses (P11.222).
- **Left on the server, and not kept:** what the practice's own people send each other, what a blocked sender sends, newsletters from people nobody knows, and what was sent to people who aren't clients.
- **Never twice, never lost.** An email read again, or sent from the app and found in the Sent folder, isn't filed again; the app can stop at any moment and the next check goes on from there (P11.223).
- **Sending files.** By the SMTP server, up to 20 files and 20 MB together to start with (1 to 50, *Settings → Email*). With the mail app the files are shown to drag in; Microsoft 365 and Resend take none. Only the files of the client the email is for. A copy of what was sent is kept in *Correspondence* (P11.235, P11.236).
- **An answer** goes to whoever wrote, quotes what it answers, and says so in the way every mail program understands. An email read from a mailbox can't be reworded; its follow-up can be set.
- **Without client folders** the files go in the encrypted store and no copy of the email is kept: its words are in the conversation.
- **What stays out.** No tracking, no signature or HTML editor, no rules, no folders other than those two.

**Mailboxes at Microsoft 365 (block 11I; filed by P11.375 on 1 Jan 2027, OD-150).** Microsoft no longer takes a password for reading, so they are read through its own sign-in. **Current** throughout since P11.397 (each criterion read against the code by P11.400), but only with the `microsoftMailboxes` switch on, which P11.402 turns on, and everything above holds for them too.
- **Signing in** is in the PC's own browser, at Microsoft, with the practice's own app registration, the one it sends with. The app never sees the password, and asks for reading and nothing else (P11.382, P11.388).
- **One's own mailbox, or a shared one** such as info@, read by somebody it is shared with.
- **Tried before it is kept.** One that can't be read is refused with what to put right.
- **When Microsoft wants a new sign-in** (a password changed, somebody left), the list says so, a partner signs in again, and reading goes on from where it was.
- **An email sent from the app** through Microsoft 365 is known when its copy in *Sent Items* is read, and isn't filed again (P11.383).
- **What stays out.** Files still can't be sent by Microsoft 365, and Google's mailboxes are still read by IMAP with an app password.

### 4.20 messages — group reminders by email (block 11E; current behind its switch)

Filed by P11.256 on 31 Dec 2026 from the owner's decisions OD-152 and OD-153 (`08_Client_Files_Messages_Onboarding.md` §7.5). **Current** throughout since P11.290 (each story and criterion read against the code by P11.293), but only with the `groupReminders` switch on, which P11.296 turns on.

| ID | Story |
|---|---|
| US-GRP-01 | As a manager, I want to choose a group of clients by service, type, status or who looks after them, and write them one message. |
| US-GRP-02 | As a manager, I want to see who gets it, who doesn't and why, and what any one of them gets, before anything goes. |
| US-GRP-03 | As a manager, I want to press Send once, and have each client get an email of their own at a steady pace. |
| US-GRP-04 | As a manager, I want to see how far it has come and what went wrong, and to pause it, go on with it or stop it. |
| US-GRP-05 | As a manager, I want to set the pace, so that our mail service doesn't refuse us. |
| US-GRP-06 | As anyone, I want to know when an email I sent came back, and why. |
| US-GRP-07 | As anyone, I want to say that my client takes no group reminders. |

Acceptance criteria (each current behind the switch):
- **Nothing goes by itself.** A person starts each one, and a person goes on with one that stopped (P11.266).
- **An email of their own.** Nobody sees who else got it. It is filled in from the client's record, goes to their address or the first contact's who has one, and is in their conversation like any other (P11.265).
- **Left out, with why:** ticked off by hand, takes none, no address, a blank their record can't fill in, no longer a client. An email that says "{vat_number}" is never sent.
- **What was looked at is what goes.** When an address, a name or who is in the group has changed since, sending is refused and the list is shown again.
- **At a pace.** One every 20 seconds to start with, from 5 to 300 (*Settings → Email*), while the app is open and somebody is signed in; at most 500 clients.
- **It stops when something is wrong:** three in a row that can't be sent, email that can't be sent from the app, a sender who no longer may, or the app closed, or everybody signed out, before the end. Whoever hasn't had theirs waits for a person. One that was on its way when the app closed isn't sent again.
- **Those that couldn't be sent** can be tried once more, to the address the client has now.
- **It needs a way of sending from the app:** SMTP, Microsoft 365 or Resend. The mail app on the computer can't send one to each client, and the screen says so.
- **An email that came back** says so on the client's conversation and in the group reminder, when the practice's mailbox is read (§4.19) and the mail server reported it (P11.273).
- **What stays out.** Newsletters and marketing (OD-153), files with a group reminder, a day or an hour to send it on, and any count of who opened it.

### 4.21 intake — onboarding a client (block 11G; current behind its switch)

Filed by P11.295 on 31 Dec 2026 from the owner's decision OD-155 (`08_Client_Files_Messages_Onboarding.md` §9). **Current** throughout since P11.327 (each story and criterion read against the code by P11.330), but only with the `onboarding` switch on, which P11.333 turns on. With §4.17 it closes GAP-32.

| ID | Story |
|---|---|
| US-ONB-01 | As anyone, I want a client who is being onboarded to have a checklist, so that I see what is done, what is open and what waits for what. |
| US-ONB-02 | As a partner, I want that checklist to be our own: its steps, their order, whom each waits for and how long it usually takes. |
| US-ONB-03 | As anyone, I want to mark a step received, verified or not needed, with why, and to have the app settle by itself what our records already say. |
| US-ONB-04 | As a partner, I want nobody to become an active client before the required steps are settled, unless a manager or a partner says so with a reason that is kept. |
| US-ONB-05 | As anyone, I want to put the files a client sends on the step they are for. |
| US-ONB-06 | As anyone, I want to see whom to ask again, with the reminder written, and send it myself. |
| US-ONB-07 | As a manager, I want to see everyone being onboarded, and be told when a step has stalled. |

Acceptance criteria (each current behind the switch):
- **The checklist** starts when a client's status becomes Onboarding, by whichever way, with a copy of the practice's steps as they are then (P11.306). Clients already in Onboarding get one when the switch goes on (P11.309).
- **A step** is Outstanding, Received, Verified or Not needed, the last with a reason. Its days count from when its turn came, not from when the checklist started.
- **What the app settles itself:** the engagement letter, by its date on the record; AML, by due diligence on file; the agent authorisation, by one that is active; and the record's details, by Onboarding gaps. Nobody can verify one of these by hand, and when the record changes back, so does the step.
- **The gate.** A client can't be made Active from any screen while a required step is neither Verified nor Not needed; the refusal names the first three that are left and says where to settle them. A manager or a partner can with a reason; with no AML check on file, only a partner. The reason and what was left are on the checklist and in the audit log.
- **Files.** Any of the client's files can be put on a step, which is then Received and still has to be looked at. What they sent by email or WhatsApp since onboarding started, or since they first got in touch as an enquiry, and is on no step is offered first.
- **Asking again.** A client who owes something is due two days after its turn came, and two days after each reminder (1 to 60, a setting), with everything they owe in one reminder. A person sends it, by email or WhatsApp, or says that they asked some other way (P11.322).
- **Stalled:** open for more than one and a half times its usual days. Whoever looks after the client is told once, or the managers where nobody does.
- **It ends** when the client becomes Active, or is no longer a client; and it stays on their file.
- **What stays out.** Anything sent by itself, anything verified by itself from a file, a portal where the client uploads, and an electronic signature (OD-158).

### 4.22 intake — proposals and letters (block 11H; current behind its switch)

Filed by P11.332 on 1 Jan 2027 from the owner's decision OD-158 (`08_Client_Files_Messages_Onboarding.md` §10). **Current** throughout since P11.370 (each story and criterion read against the code by P11.373), but only with the `letters` switch on, which P11.376 turns on, which closes GAP-33.

| ID | Story |
|---|---|
| US-LET-01 | As a partner, I want our own fee table and our own wording for proposals, engagement letters and clearance letters, so that every one says what we have settled. |
| US-LET-02 | As anyone, I want to write a proposal for an enquiry or a client, and an engagement or clearance letter for a client, filled in from the record, and see how it reads before it is made. |
| US-LET-03 | As anyone, I want it made into a PDF that is filed with their other files and no longer changes. |
| US-LET-04 | As anyone, I want to email it from here with the PDF, having read the message first. |
| US-LET-05 | As anyone, I want to record what came of it: sent, accepted, declined, signed with the signed copy, answered, or withdrawn. |
| US-LET-06 | As a manager, I want what follows to be done with it: the engagement date and that onboarding step, the services and fees that were accepted on the client's record. |
| US-LET-07 | As anyone, I want one list of them all, with what is still to be sent, answered or has passed its day. |

Acceptance criteria (each current behind the switch):
- **No wording is the app's own.** It ships headings, merge fields and the line `[Your own wording]` under each heading. A letter with one of those left, or with a field no record fills, can't be made; it says which (P11.345).
- **The fee table** has up to 60 services, each one of the app's own services with the practice's name for it, what it includes, a usual fee or *To be agreed*, and how often it is charged (P11.341). A line can be changed in the letter without changing the table.
- **An engagement letter** starts with the services running on the client's record, at the fees there.
- **A proposal** is open for 30 days unless the practice set another number (1 to 365). One that was sent and has passed its day says so; nothing happens by itself.
- **The PDF** is filed under *Engagement and letters*. After that the letter no longer changes: a new one is written and the old one withdrawn.
- **Sending** is one person sending one email. By the SMTP server the PDF goes with it and the letter is marked as sent; in the mail app the person drags the PDF in, sends it and marks it. By Microsoft 365 or Resend, which take no files from here, the app says what to do instead.
- **Signed** needs the signed copy, one of the client's files, or a word on where it is kept. The day goes on the client's record as the engagement letter date.
- **Accepted:** for a client, the services and fees go on the record if the person leaves that ticked; for an enquiry, when it is made a client.
- **Deleting a client** is refused while letters that were made for them are on file.
- **What stays out.** An electronic signature and a portal (OD-158), a letter sent by itself, and any wording given as advice.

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
| M-07 | Automated accessibility violations | `npm run smoke`: an axe scan of every route in Day and Night, WCAG 2.0, 2.1 and 2.2 at A and AA, failing on serious or critical (P4.13; `test-results/smoke/axe.json`); none measured before (GAP-03) | 0 serious (proposed); 0 serious or critical on 54 route scans on 5 Dec 2026 (P4.13a, P4.13b) | Current |
| M-08 | Start-up time and largest lists on a modest PC with a practice's full client list (1,000 clients) | Per-step durations in `logs/startup.log` (`src/main/startup/steps.ts`); release plan Level 6 | Proposed: start-up under 10 s, lists under 1 s | **Target** (no measurement recorded) |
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
| Sign-in, sign-out, invitations, password changes, setup (`auth.*`, `account.*`, `setup.*`), with making or opening a new practice in a shared network folder (`data.chooseNetworkFolder`; P6.4) | Every client, deadline, HMRC, AML, task, WIP, invoice, receipt, communication, document and template change |
| People management (`people.*`) | Email settings, test email, Microsoft 365 sign-in (`email.*`) |
| Firm details (`firm.update`) | Companies House settings and checks (`companiesHouse.*`) |
| Backups and restore (`backup.*`), recovery sheet (`recovery.*`), the start-up unlock window (`unlock.*`) | Assistant chat, settings and model download (`assistant.*`) |
| Licence entry and trial (`licence.activate`, `licence.chooseTrial`) | Billing numbering (`billing.saveSettings`) |
| Appearance (`appearance.set`), notifications and notification settings (`notifications.*`) | Practice identifiers (`practice.*`) |
| Exports and prints: audit CSV (`audit.exportCsv`), risk CSV (`risk.exportCsv`), practice report PDF (`reports.exportPdf`), invoice print/PDF (`invoices.print`, `invoices.savePdf`), import report (`import.saveReport`), HMRC API log CSV (`hmrcApiLog.export`) | Vault set-up, its government sign-in switch, storing logins, printing the passphrase sheet (`vault.setUp`, `vault.setGovernmentSignIn`, `vault.saveLogin`, `vault.printSheet`, `vault.saveSheetPdf`) |
| Reveals: `clients.reveal`, `aml.reveal`, `vault.reveal`, `references.revealAuthorisationCode`; vault unlock, passphrase change, permission withdrawal (`vault.unlock`, `vault.changePassphrase`, `vault.withdrawConsent`) | Import commit and undo (`import.commit`, `import.undo`) |
| What the import held back: showing one held email address or user ID, a look after the password is entered again (`import.revealHeld`), and discarding held rows, which deletes held personal data (`import.discardHeld`) | Attaching a held row to a client (`import.attributeHeld`); treating a period as history or as live work, and sweeping old open periods (`deadlines.setHistoric`, `deadlines.sweep`) |
| HMRC: disconnecting, which forgets the practice's HMRC tokens on this PC (`hmrcConnection.disconnect`) | HMRC connect and reconnect, its settings and environment (`hmrcConnection.connect`, `hmrcConnection.saveSettings`) |
| Error reports from the window's page, saved as crash reports on this PC and never sent anywhere (`system.reportRendererError`; P2.4) | — |
| Client folders: scanning them, which records what the folders hold and changes no client's record (`files.scanNow`; P11.28a; behind the `clientFolders` switch) | Choosing where client folders are kept and connecting a PC to them (`fileLocation.choose`, `fileLocation.connect`); every other change to a client's files, tags and folders joins this cell as its task declares it (block 11B) |

**Pinned (P1.55).** `tests/main/licence/handlers.test.ts` reads this table. The channels and families (`area.*`: every write channel of the area) named in code in the left column are exactly the channels flagged `allowWhenReadOnly`, row by row as the test's pinned list groups them, and read-only lets each of them past the gate and refuses every other write. Nothing named in the right column is flagged, and each name there is a write channel the code has. A flag added or taken away changes this table, the pinned list and the `licence.ts` header in the same task; a target below joins the table when its task flags the channel.

**Current (Phase 5, P5.23).** `import.revealHeld` (a look, still behind a recent password) and `import.discardHeld` (deleting held personal data, as `vault.withdrawConsent` does) are flagged `allowWhenReadOnly` (`src/shared/contracts/import.ts`), pinned and in the table's row for what the import held back; `import.attributeHeld`, `deadlines.setHistoric` and `deadlines.sweep` are refused, named in that row's right column (`docs/07_Onboarding_Corrections.md` §10). `tests/main/import/ipc.test.ts` shows a reveal after `auth.reauth` and a discard served while read-only, and an attachment refused `read_only`. The `licence.ts` header names both in P5.23a (a fourth code file).

**Current (block 11B, P11.28a; behind the `clientFolders` switch).** `files.scanNow` is flagged `allowWhenReadOnly` (`src/shared/contracts/files.ts`), pinned and in the table's last row; `tests/main/files/scan-now.test.ts` shows a scan served while read-only where connecting a PC is refused `read_only`. The reason: while the app is read-only everything stays viewable, a client's files among it, and what the app shows of a folder is only true while the index follows the disk; a scan records what is there and changes no client's record. The owner kept it so on 27 Dec 2026 (OD-160 (a)). The scan's two jobs are no channels and pass no gate: the hourly scan and the scan after a change (`files.scan`, `files.watch`; `02_AppFlow.md` §3.4) run while read-only as they do otherwise. Every other write of the files domain is refused, as other writes are. The `licence.ts` header names the scan since P11.28b (a fourth code file). The firm's guides say nothing of client folders until the switch is on, so `docs/ADMIN-GUIDE.md` §5 and `tools/licence-generator/README.md` gain the scan with P11.67.

**Target (OD-37; P8.14a, P8.16c).** Two HMRC channels join the allowed-while-read-only list, and P1.55's pinned list in `tests/main/licence/handlers.test.ts`: **`hmrcConnection.disconnect`** (forgetting the practice's HMRC tokens on this PC) and **`hmrcApiLog.export`** (the HMRC API log, an export like the audit CSV). **Done (P8.14a):** `hmrcConnection.disconnect` is flagged, pinned and in the table's last row. **Done (P8.16c):** `hmrcApiLog.export` is flagged, pinned and in the exports row. Every other HMRC write is refused: connect and reconnect, the settings and environment, syncing and refreshing, the feed setting, sign-off and held changes, requesting, cancelling or withdrawing an authorisation, preparing or filing a VAT return, and Pay now. No HMRC sync starts while read-only; a look already running finishes the call in flight, saves a refresh token HMRC has already rotated, and stops. The new deadline writes (`deadlines.add`, `.edit`, `.revertToRules`, `.remove`, `.stop`, `.undoStop`) and `accountingPeriods.save` and `.remove` are refused too (§4.6). On the trial, HMRC connects to the sandbox only; a production connection needs an entered licence.

**GAP-11 (policy versus code).** The policy said "sign-in, backups, settings and licence entry keep working" (`src/shared/contracts/licence.ts` header; `tools/licence-generator/README.md`; `docs/ADMIN-GUIDE.md` §5, before P1.54). In code, several settings are refused: email, Companies House, assistant, billing numbering, practice identifiers and vault set-up. **Required:** either flag those settings `allowWhenReadOnly` or change the policy text to list exactly what stays open.

**Owner decision OD-6 (2 Nov 2026, `06_Plan.md`): (b).** The policy text lists exactly what stays open while read-only (GAP-11); the settings the code refuses stay refused. **Done (P1.54): the words follow the code.** The `licence.ts` header lists what stays open, as the table above does, with each channel or channel family, and names the settings that are refused (email with its test email and Microsoft 365 sign-in, Companies House, the assistant, billing numbering and defaults, practice identifiers, and the vault's set-up, government sign-in switch and passphrase sheet); `tools/licence-generator/README.md` and `docs/ADMIN-GUIDE.md` §5 say the same in the firm's words, and `src/main/licence/gate.ts` points to the header. **Done (P1.55):** the test above pins the flagged channels against this table. `docs/legal/EULA.md` §2.4 still says settings keep working: it is a draft left for the solicitor's review (GAP-01).

### 6.4 Keys and loophole defences

| Mechanism | Current behaviour | Source |
|---|---|---|
| Key format | Crockford base32, about 170 characters, shown in groups of 8; case, spaces and dashes ignored; O read as 0, I and L as 1; 136–293 characters; 128-character first-format keys refused with a replacement offer | `licence.ts` (`KEY_ALPHABET`, `KEY_MIN_CHARS`, `KEY_MAX_CHARS`, `OLDER_KEY_CHARS`, `keyShapeProblem`) |
| Signature | Every field signed with Ed25519; the app holds only public keys | `src/main/licence/ed25519.ts`, `format.ts` |
| Trusted keys | Production key id 0 (`ROXwuGuMM11822uu5DUkAHPhJ5jqHUsM_NpiBmSwQ-8`); the development key is trusted only by copies run from source | `src/main/licence/public-keys.ts`; `dev-key.ts` |
| Revocation | `REVOKED` set shipped in each release; currently empty | `public-keys.ts` |
| Optional machine binding | A key may be locked to one PC's machine code (Windows `MachineGuid`) | `src/main/licence/machine.ts` |
| Clock rollback | Latest time seen is sealed by the `licence.clock` job every 5 minutes, kept to the hour; winding the clock back adds nothing; a clock-reset key exists for a corrected clock | `store.ts`; `src/main/ipc/licence.ts:66`; `reminders.ts` header; `README.md` (`clock-reset`) |
| Trial restart | State sealed in four places (data-folder file, database row, file beside the data folder, `HKCU\Software\Bitopi\AETERNA CRM`) with a per-PC HMAC. A copy that fails its seal is ignored; the trial counts as used up only when some copy failed and no valid copy holds a trial start (`store.ts` `merge()`). When this PC's identity fell back to its host and user names, unsealed copies still give their dates | `src/main/licence/store.ts` |
| Firm name visible | Licensed firm in the title bar, Licence screen, reports and export file names | `gate.ts` (`licenceHolder`, `licensedFileName`) |
| Accepted residual risks | Patching the binary; a VM snapshot rewind; PCs that never install a new release keep revoked keys. Three more, each accepted because a firm buys one licence for any number of PCs (£175 a year) and each takes effort comparable to the binary patch already accepted: (1) *Re-sealing*: anyone who can read the machine id and the app's code can seal a copy with any dates; the database copy also needs the database key, which the OS key store releases to the same Windows account, so that account, or a local administrator who changes MachineGuid, can start a fresh trial with the data kept. Limit: it gains only another trial on that PC, never a licence. (2) *A new machine identity*: a restore onto a new PC or VM keeps the data and starts that PC's own trial (07 §46, by design); in way 3 the practice's trial start travels with the data (OD-87, OD-109). Limit: one trial per PC. (3) *MachineGuid binding*: the optional machine binding rests on MachineGuid, which disk and VM clones carry and an administrator can set, or on the host and user names when MachineGuid can't be read (`machine.ts`). Limit: a binding stops casual copying only; seats and a binding to the practice wait on A16/OD-109 | `RELEASE_PLAN.md`, Loophole defences |

### 6.5 Vendor operations

`npm run licence -- <command>`: `init`, `issue`, `renew`, `replace`, `revoke`, `clock-reset`, `verify`, `show`, `list`, `trust-file --write` (`tools/licence-generator/README.md`). The register `register.jsonl` is hash-chained; the tool refuses to issue if it was edited. The sealed private key and its passphrase are kept offline and never committed (`CLAUDE.md`). The tool never ships in the app (`electron-builder.yml`, `files`).

**The Licence Desk (OD-164, 29 Dec 2026; current since P4.43).** The same commands from a window: *AETERNA Licence Desk*, a separate small app for Bitopi only (`tools/licence-desk/`), for Windows (one portable `.exe`, `npm run desk:win`) and the Mac (Apple silicon, `npm run desk:mac`). It reads and writes the same licensing folder as the commands, calls the same code, and so refuses what they refuse. One Desk issues keys for the Windows and the Mac versions alike. It is never put on a download page and never ships inside AETERNA CRM (`licence-desk.yml` packs only `dist/desk/`; `electron-builder.yml` never reads it). The runbook's *The Licence Desk* section has each page against its command. Built and driven end to end on Linux; **the Windows program has not been run on Windows, and the Mac app has not been built** (it waits for the owner's yes on his Mac, OD-132 (4)).

### 6.6 Release levels (the release plan)

From `recovered-from-claude-chat/RELEASE_PLAN.md`; status from code and `docs/PASSES.md`, not from the plan's checkboxes (several are stale).

| Level | Scope | Status |
|---|---|---|
| 1 | Builds from a clean checkout; core handlers; encryption; recovery sheet | Current (passes 1–19) |
| 2 | Remove what shouldn't ship (DID, ZK, experimental code) | Current |
| 3 | Security, data integrity, licence | Current; vendor key id 0 trusted (pass 18) |
| 4 | UX a practice needs (navigation, people, edit flows, notifications, risk, forecast, security, registers) | Current (passes 2–16) |
| 5 | Windows build; Mac app built (9G), signed and notarised after A13 | Windows x64 installer built on Linux (passes 17, 19), unsigned. **Target:** CI workflow `.github/workflows/build.yml` run (reported never run); real-Windows install, upgrade and uninstall checks (GAP-12); the Mac app for Apple silicon, built by block 9G and signed ad hoc for the owner's own Mac (OD-132; GAP-28), then signed and notarised with an Apple Developer ID before any buyer gets it (A13). *(9 Dec 2026)* Was: "Windows build; Mac configured" and "macOS configured, not built (GAP-12)". *(9 Dec 2026, pass 347, R5)* "(GAP-12)" is back after the CI run and the real-Windows checks, which are that gap (§10). Was: "real-Windows install, upgrade and uninstall checks; the Mac app" |
| 6 | Prove it: pilot on the practice's own data, performance at a practice's full size (1,000 clients), restore / licence / vault drills | **Target**: no record of the pilot or drills in the repository (GAP-13) |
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
| **A cloud service of the app's own; a live database in a synced folder** | No cloud host in `src/main`; `docs/ARCHITECTURE.md` "Never add a cloud service". A OneDrive or iCloud Drive folder may hold encrypted backups and snapshots, never a live database (OD-81, OD-82, OD-100; GAP-22) |
| **Two PCs writing one database file at once; a host run by the vendor** | A shared folder is opened by one PC at a time, never two at once, enforced by a lease (OD-25; 07 §15.3; US-SYS-03). Before that: one database per Windows account per PC (`app.getPath('appData')`, `src/main/app/paths.ts`); single-instance lock (`src/main/index.ts:62`); data moves between PCs only by backup and restore (`docs/ADMIN-GUIDE.md` §10). A licence covers many PCs, but each PC holds its own data. Several PCs come by the four ways of OD-100 (below), each with its limit; the vendor never hosts (OD-110) |
| **Corporation Tax, PAYE/RTI, P11D and CIS filing with HMRC** | HMRC offers no REST API for them: they use the XML Transaction Engine (`docs/07_Onboarding_Corrections.md` §25.2). Their deadlines stay rule-based, and the HMRC log records filings made elsewhere. HMRC's MTD VAT and Income Tax APIs are no longer a non-goal (below) |
| **Companies House filing** | Companies House use is read-only REST and streaming (`companies-house/client.ts`, `stream.ts`) |
| **Taking payments: card or bank details, moving money, a payment provider, the app's own payment links, bank feeds** | Receipts are recorded by hand (`receipts.ts`); no payment provider code. The app may start HMRC's own payment journey and read its status (OD-38, below) |
| **Bookkeeping, accounts production, tax-return or payroll calculation** | Not present; the app tracks deadlines, filings and billing only |
| **Client portal, e-signature, client self-service** | Clients never sign in (§3.1); the engagement letter is a template and an onboarding item only. *(25 Dec 2026, OD-158)* The owner confirmed it: documents come in by email and WhatsApp, and a letter's acceptance is recorded with the signed copy |
| **Mobile apps; a browser-hosted version** | Only Electron targets in `electron-builder.yml`; `src/renderer/src/demo/backend.ts` is a development demo, not a product |
| **Automatic updates / update feed** | `publish: null` (`electron-builder.yml:52`) |
| **Code signing (this release)** | Signing step present and off (`electron-builder.yml`, `win`) |
| **Windows ARM64; an Intel or universal macOS build; Linux release** | `arch: x64` only on Windows; macOS on Apple silicon only, built by block 9G (OD-132) and signed ad hoc until A13, with no Intel (x64) and no universal build; no Linux target. *(9 Dec 2026)* Was: "**Windows ARM64; macOS release; Linux release**", "`arch: x64` only; macOS configured, not built; no Linux target" |
| **Cloud or hosted AI** | Assistant is Ollama on `127.0.0.1` only (`ollama.ts`) |
| **Telemetry, analytics, crash or problem-report upload** | Crash reports saved locally, uploading off (`crash-reports.ts`); problem-report emailing not ported |
| **Single sign-on and passkeys** | Not built. Sign-in is a password with an optional second factor (TOTP), built under OD-33 (b), below (GAP-06, closed) |
| **OS keychain protection of the database key** | Key file `database-key.json` beside the database (`docs/ARCHITECTURE.md`; `RELEASE_PLAN.md`, "What can't be verified") (GAP-14) |
| **More than one firm per installation; multi-currency** | `firm` has one row (`CHECK (id = 1)`); currency `GBP` (`product.ts`) |
| **Per-practice invoice template or logo** | Reported (scratchpad `known-issues.md`, work) |
| **Languages other than UK English** | `locale: 'en-GB'`; `electronLanguages: en-GB, en-US` |

**Lifted or reworded by the owner on 2 Nov 2026 (`06_Plan.md`; `docs/07_Onboarding_Corrections.md` §31 items 1, 2 and 5):**
- **OD-30 (with OD-31's tiers).** "HMRC filing or MTD submission through HMRC APIs" is no longer a non-goal. Release 1 connects the practice's agent services account and uses Agent Authorisation, VAT (MTD) including filing a VAT return, Check a UK VAT number and Initiate payment; release 2 reads MTD Income Tax; Income Tax filing comes later (§4.14). Until it is built, no HMRC API host is in `src/main`, and the HMRC log records filings made elsewhere.
- **OD-38.** The payments row is reworded: the app may start HMRC's own payment journey in the browser (*Pay now*, Initiate payment) and read its status, but never takes card or bank details and never moves money.
- **OD-33 (b).** "Single sign-on, second factor, passkeys" becomes "Single sign-on and passkeys": an optional TOTP sign-in is in scope (GAP-06, GAP-21; P8.95–P8.95e).

- **OD-25.** The shared-folder non-goal is lifted to "one PC at a time on a shared folder, enforced by a lease": two people on two PCs at the same time stays out of scope, and the screen copy says "one PC at a time" (07 §15.3, §19).

**Reworded by the owner's decisions of 15 and 16 Nov 2026 (`06_Plan.md` OD-81 to OD-114; `docs/07_Onboarding_Corrections.md` Parts D to F):**
- **OD-100.** "Multi-PC shared database", "server mode" and "cloud storage or sync" become four ways to keep the practice's data, chosen per practice, from one installer and one code base:
  1. **This PC only.** Fully offline, as today; a second PC only by backup and restore.
  2. **A shared network folder (a NAS).** Any office PC opens it, **one PC at a time**, behind a strict lease (OD-106). A connection lost in the middle of a save can damage the file, so the practice needs wired PCs, a UPS and nightly backups to another disk.
  3. **OneDrive or iCloud Drive.** Each PC keeps its live database on its own disk and the cloud folder carries encrypted, signed snapshots written once. Everyone can look at once; one PC edits at a time, and the others see changes minutes later. A business cloud account with a data-processing agreement; iCloud Drive only once the firm's adviser approves the account (OD-112).
  4. **Everyone at once, through the practice's host.** An always-on office PC holds the one live database; the other PCs hold no data and no key. Nothing works on a PC that can't reach the host; the host needs disk encryption and a person to sign in to Windows after a restart; HMRC actions a person starts are made at the host's screen until HMRC confirms the arrangement in writing (OD-110). The vendor never hosts.
  Built in the order of 07 §61, each way switched off until its Installer pass: blocks 9A and 9B now (OD-113), the rest as the owner says yes to each. Until a way is switched on, the rows above describe the app.

**Reworded by the owner's decisions of 25 Dec 2026 (`06_Plan.md` OD-146 to OD-158; `docs/08_Client_Files_Messages_Onboarding.md`):**
- **OD-147.** Stored documents are no longer all kept in the app's own encrypted store. From block 11B, everyday files are plain files in each client's folder, in a place the practice chooses, which Finder and File Explorer can use; identity documents, and files a person seals, stay encrypted in the app (GAP-29).
- **OD-148 to OD-150.** Two more things may go online, each only when a partner switches it on: reading the practice's mailboxes (by IMAP, and for Microsoft 365 through Microsoft's own sign-in), and a WhatsApp link through whatsapp-web.js, which WhatsApp does not authorise. Neither is a cloud service of the app's own: the app calls the practice's mail server and WhatsApp from the PC (GAP-30, GAP-31).
- **OD-152 and OD-153.** Nothing is sent automatically: a person sends each message and starts each group reminder. Newsletters and marketing mailings stay out of scope.
- **OD-154 and OD-155.** An enquiry is kept on a separate list until it is converted, and a client is held in Onboarding until its checklist is complete or a manager or partner overrides with a reason (GAP-32).
- **OD-158.** "Client portal, e-signature, client self-service" stays a non-goal.

Each is built in the order of 08 §11, switched off until its own task. Until a block is switched on, the rows above describe the app.

---

## 8. Platform and data assumptions

| Assumption | Source |
|---|---|
| Windows 10 or 11, 64-bit, about 600 MB free; no administrator for a per-user install; works offline; HMRC and Companies House are optional connections | `docs/INSTALLING.md`; OD-30 (`docs/07_Onboarding_Corrections.md` §31 item 1) |
| UK civil dates in `Europe/London`, never UTC slips; money in whole pence | `src/shared/domain/dates.ts`; `docs/ARCHITECTURE.md` |
| The PC, its Windows account and the printed sheets are physically protected: the database key file is wrapped by the Windows key store (OD-11), so it opens for anyone signed in to that Windows account, and for no one else | `docs/ADMIN-GUIDE.md` §8 |
| Companies House allows 600 requests per five minutes per key; the daily check paces at about one a second | `docs/ADMIN-GUIDE.md` §7; `companies-house/service.ts` |
| **Target.** HMRC allows 3 requests a second per application, shared by every installation of the product at every firm; each installation paces itself at about one a second, with a short burst for a person's own action (KL-35) | `docs/07_Onboarding_Corrections.md` §25.3, §26.7 |
| **Target.** HMRC is reached through the practice's own agent services account, which a partner connects; HMRC's authority lasts 18 months, and the practice can withdraw it at HMRC at any time | `docs/07_Onboarding_Corrections.md` §25.3, §26.2 |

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
| KL-08 | Work | Credit notes whose invoice was deleted by an older version lost their link (`ON DELETE SET NULL`) and count as money on account; the original invoice isn't recorded | Foreign key verified (`invoices.credits_invoice_id` → `invoices`, `ON DELETE SET NULL`, `0601_work.ts:78`); behaviour reported. A daily check raises a data issue for each issued one, so a partner can review it (`work.creditNotes`, P2.30) |
| KL-09 | Work | An older database whose next invoice number had been raised reports "highest used or set aside" as that value minus 1 (safe side) | Reported |
| KL-10 | AML | The AML list is computed over every visible client in memory: fine for thousands, not tens of thousands | Reported |
| KL-11 | AML | No notification for an expiring ID document | Reported |
| KL-12 | AML | Audit CSV export is built in memory | Reported |
| KL-13 | Comms | Email settings, test email and Microsoft 365 sign-in are refused while read-only | Verified: channel flags in `src/shared/contracts/comms.ts` (see GAP-11) |
| KL-14 | Comms | The `{greeting}` merge field uses a first name or "Dear Sir or Madam", never a title | Verified: `src/main/records/comms/templates.ts:247-264` |
| KL-15 | Comms | SMTP, Microsoft 365 and Resend sending tested only against stand-ins | Reported |
| KL-16 | Comms | No drag-and-drop for adding documents | Reported |
| KL-17 | References | The vault's idle lock is checked lazily; the lock is recorded in the audit log only at the next touch | Reported |
| KL-18 | Import | Import is for partners only: a manager can't preview the workbook or load its passwords (OD-4 (b)) | Verified: `routes.ts`, `import/service.ts` (GAP-08 closed, P1.52) |
| KL-19 | Import | Historic periods without a filing date are left out; "filed" with no date is imported as filed on the due date | Retired: historic periods are imported as history on each client's file (P5.5, `src/main/import/core/project.ts:225-227`; `docs/07_Onboarding_Corrections.md` §6) |
| KL-20 | Import | Data explorer shows client id, not name | Reported |
| KL-21 | Import | Only the most recent import can be undone | Verified: `src/main/import/core/engine.ts:585` |
| KL-22 | Insights | Home's code chunk is about 850 kB because the chart library is bundled there | Retired: since P3.43–P3.47 Home's chart is drawn by the shared kit and loaded only when it is drawn, so Home's own chunk is 36,223 bytes and Home's first load, with every file preloaded with it, 173,856 bytes; the bundle budget holds both (P4.28, P4.28d; `docs/04_TRD.md` §12.7, R-14) |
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
| KL-34 | Release | Closed by OD-1 (a) (11 Nov 2026; P1.23): the app version is `5.1.0`, continuing the earlier build's line (5.0.0). It was `1.0.0` | `5.1.0` verified: `package.json:4`; 5.0.0 verified: `package.json:4` on the branch `archive/earlier-build-5.0.0`, the earlier build's history, kept here unmerged from 3 Nov 2026 |
| KL-35 | Integrations (HMRC, **Target**) | HMRC's rate limit is 3 requests a second per application, and one production application serves every installation at every firm. A desktop limiter paces only its own PC, so throttling starts whenever four or more installations sync at once: a ceiling of about 10 live firms until HMRC raises the limit (owner action A4 b) or a vendor relay is built (OD-32 (b)) | Known limitation of the design: `docs/07_Onboarding_Corrections.md` §26.7, §31 item 7 |
| KL-36 | Integrations (HMRC, **Target**) | The Income Tax market window: HMRC "is no longer accepting production credential access requests for new 2026–27 quarterly update products". Release 2 (Income Tax read-only) is built in the sandbox; production waits for HMRC's answer on read-only agent access and on 2027-28 (owner action A4 a; P8.99) | Known limitation of the design: `docs/07_Onboarding_Corrections.md` §25.3, §31 item 8 |
| KL-37 | Security | **Closed is not locked** (07 §53, P9.32). Three seconds after the last sign-out the app closes the practice's data: one whole encrypted file on the disk, the background jobs stopped (the theme listener and the automatic backup's check go on) and the keys it held in memory forgotten. The database key file is still beside it and still opens it for this Windows account, so anyone who can sign in to that account can open the data, as before; locking, where a person's password brings the key, is a later stage (07 §53.16). A `keep-open` file in the data folder keeps the data open, as before (`ADMIN-GUIDE.md`) | Verified: `src/main/startup/auto-close.ts`, `src/main/index.ts` step 3; smoke run both ways |

---

## 10. Gap register

| ID | Gap | Required |
|---|---|---|
| GAP-01 | Vendor legal entity not recorded; EULA and privacy notice are drafts | Confirm entity; record it; solicitor review |
| GAP-02 | Admin guide and `ROLE_DESCRIPTIONS` said licence and vault are partner matters; code allows managers | One rule in code and documents: done, the words follow the code (OD-5 (a); P1.53) |
| GAP-03 | No automated accessibility check | Closed: the smoke run's axe scan of every route in Day and Night fails on serious or critical (P4.13; P4.13a and P4.13b cleared the two violations it found) |
| GAP-04 | What's new said five colour themes; eight ship | Closed: `guides.ts` says eight (P1.23) |
| GAP-05 | Forecast, Reports, Security: manager route, staff-scoped handlers | One rule, tested: done, the handlers refuse staff, the Forecast briefing too (OD-3 (a); P1.51, P1.51a, P1.51b) |
| GAP-06 | No second factor | Closed: optional TOTP sign-in built (OD-33 (b); P8.95–P8.95d); with P8.95e it also closed GAP-21 |
| GAP-07 | Client fee not settable through handlers | Add to `ClientInput` or drop the fallback |
| GAP-08 | Import route partner-only; preview manager-allowed | One rule: done, main refuses managers (OD-4 (b); P1.52) |
| GAP-09 | No cross-installation view of crashes or problems | Opt-in support bundle |
| GAP-10 | Refund policy not set | Decide and publish |
| GAP-11 | Read-only refused several settings the policy said stay open | Align flags or policy text: done, the policy text lists what stays open (OD-6 (b); P1.54), and a test pins the flagged channels against §6.3 (P1.55) |
| GAP-12 | CI never run; real-Windows install checks not done; unsigned | Run CI; Windows 10/11 checks; signing when a certificate exists |
| GAP-13 | Level 6 pilot, performance and drills not recorded | Run and record before public release |
| GAP-14 | Database key protected only by Windows account access | Evaluate DPAPI / OS keychain wrapping. **Closed by P1.20 and P1.20a (OD-11):** the key file is wrapped with the OS key store, the recovery sheet the fallback (`04_TRD.md` §9.3) |
| GAP-15 | The import drops unattributed email addresses and historic open periods with no way back, and says passwords are never imported while it loads them; the passwords panel showed only after a commit until P3.94a | Closed: the correction area is built (`screens/import/CorrectionsScreen.tsx`, Phase 5, recorded by P5.38); P3.111a, P3.111b and P3.94a |
| GAP-16 | The data folder can't be chosen or shared, and Companies House red flags have no list: a flag from months ago has nowhere to appear once its notification is done (§4.4, §4.14) | The data folder (P6.1–P6.8, OD-25, OD-26) and the watch screen's Red flags tab (P6.12–P6.16b, OD-27); the watch screen is built |
| GAP-17 | No confirmation after a Companies House check: no notification or toast when it finishes, and the status line says what was found, not what was updated (§4.14) | Closed: the check-finished notification, the toast and the status line's counts (P6.11–P6.11a, P6.13, P6.17, P6.17d) |
| GAP-18 | The workbook's logins are refused at first run by two gates: the practice's government sign-in switch is off, and no client's permission is on record (§4.10) | Ask about the switch in the Vault step, default on (OD-28 (b)); keep the vault open through the wizard; say in the import step how logins reach the vault (P6.21–P6.23) |
| GAP-19 | Imported clients show historic deadlines but not the latest or next period: DC-1 to DC-8 (§4.6) | Phase 7A's corrections and 7B's year in progress and roll-forward (OD-29 (a), OD-46), then a re-import |
| GAP-20 | No HMRC data: obligations, received dates, liabilities, payments, penalties, authorisation and Income Tax status (§4.14) | Phase 8 under OD-30 to OD-45 and OD-47 to OD-51; HMRC's approvals and the production pilot |
| GAP-21 | No second factor for HMRC's `Gov-Client-Multi-Factor` header (§4.14; linked to GAP-06) | Closed: optional TOTP sign-in built, and the header sent with it (OD-33 (b); P8.95–P8.95e) |
| GAP-22 | A live database in a folder a sync program keeps (OneDrive, iCloud Drive, Dropbox, Google Drive) is opened with no warning; two PCs' sync copies can then overwrite each other (§7) | Recognise the folder and stop before opening it (OD-82, OD-104; P9.3, P9.4, P9.6, P9.9, switched on by P9.10) |
| GAP-23 | A restore on another PC reports the audit log as changed: that PC's audit key did not key the restored entries | Check a log whose earlier part was keyed elsewhere, and start a new keyed stretch after such a restore (OD-86; P9.8–P9.8b) |
| GAP-24 | The data folder's lease is taken by reading then writing, so two PCs on a network share can both take it | An exclusive create and a counter, behind the network-folder switch (OD-106; P9.43, P9.44, block 9D) |
| GAP-25 | A NAS's second PC forfeits its trial: it counts the shared folder's licence copies as tampered | Shared licence copies carry keys only (OD-109; P9.47, P9.47a, block 9D) |
| GAP-26 | A second PC on a network root appends audit entries the first PC reports as changed | Each PC keys its own audit stretches with a key in its PC folder (OD-108; block 9D) |
| GAP-27 | A share mounted on a Mac counts as a local folder, so none of the network folder's rules apply to it | Count a mounted share as a network folder (P9.45, block 9D) |
| GAP-28 | No Mac app: the Mac build is configured but never built, lists an Intel image the owner's Apple-silicon Mac doesn't need, and nothing checks a Mac app or recognises a Mac's displays (opened 9 Dec 2026, OD-132) | Block 9G (P9.60–P9.69): one Apple-silicon app, signed ad hoc until A13. Open until P9.69's Mac Installer pass on the owner's M4 Max passes its lines 1 to 7 and 9 to 13 |
| GAP-29 | No client folders a person can use outside the app: every stored document is encrypted in the app's own store, is added only through the app and opens as a read-only copy, and nothing indexes or tags files (opened 25 Dec 2026, OD-147) | Block 11B: plain client folders with a live index and tags, and a sealed store for identity documents. Open until 11B's switch-on task. *(25 Dec 2026, P11.6)* Designed: §4.16, US-FIL-01 to US-FIL-08; P11.7 to P11.71 build it, and P11.71 switches it on |
| GAP-30 | The app reads no mailbox, files no incoming message or attachment, and sends no attachment (opened 25 Dec 2026, OD-150, OD-151, OD-153) | Blocks 11D, 11E and 11I: mailboxes read every hour, messages and attachments filed under the client, a review list for unknown senders, sending with attachments, group reminders. Open until their switch-on tasks |
| GAP-31 | WhatsApp is a link that opens WhatsApp: the app reads and files nothing from it (opened 25 Dec 2026, OD-148, OD-149) | Block 11F, after the trial of 08 §8.4. Open until 11F's switch-on task, or closed by the owner's decision if the trial fails |
| GAP-32 | There is nowhere to keep a person who is not yet a client; Prospect and Onboarding are labels only; nothing holds a client until onboarding is complete (opened 25 Dec 2026, OD-154, OD-155) | Blocks 11C and 11G: the Enquiries list, the onboarding checklist, Chasers due and the gate. Open until their switch-on tasks |
| GAP-33 | No proposal, no engagement letter produced from the practice's own wording, and no clearance letter (opened 25 Dec 2026, OD-146) | Block 11H. Open until its switch-on task |

GAP-16 to GAP-18 come from Part B of `docs/07_Onboarding_Corrections.md` (the data folder, the Companies House watch and the vault at first run; P6.31).

---

## 11. Sources read for this document

`CLAUDE.md`; `docs/ARCHITECTURE.md`, `BUILDING.md`, `DOMAINS.md`, `PASSES.md`, `USER-GUIDE.md`, `ADMIN-GUIDE.md`, `INSTALLING.md`, `RELEASING.md`, `ASSISTANT.md`, `docs/legal/*`, `docs/design/PALETTES.md`, `docs/design/palettes.json`; `recovered-from-claude-chat/RELEASE_PLAN.md`; `tools/licence-generator/README.md`; `src/shared/product.ts`, `src/shared/domain/{roles,deadlines,money}.ts`, `src/shared/contracts/*.ts`; `src/main/access/policy.ts`, `audit.ts`; `src/main/ipc/registry.ts`, `analytics.ts`, `backup.ts`, `licence.ts`, `integrations.ts`; `src/main/app/external-links.ts`, `window.ts`; `src/main/licence/*`; `src/main/auth/*`; `src/main/backup/*`; `src/main/records/**`; `src/main/references/*`; `src/main/import/*`; `src/main/integrations/**`; `src/main/services/{scheduler,notifier}.ts`; `src/main/db/migrations/**`; `src/renderer/index.html`; `src/renderer/src/navigation/routes.ts`; `src/renderer/src/screens/{clients/clientFileTabs.ts,settings/sections.ts,setup/steps.ts}`; `electron-builder.yml`; `package.json`; scratchpad `known-issues.md`. For P8.101 (2 Nov 2026): `docs/07_Onboarding_Corrections.md` Part C (§22–§36) and the owner decisions OD-30 to OD-66 in `docs/06_Plan.md`.
