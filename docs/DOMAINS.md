# Domains: who owns what, and what each must do

The app is built as vertical slices. Each domain owns its contract file, its migration range,
its main-process code, its screens and its tests, so slices can be built side by side without
touching each other's files. The scaffold pre-wires every registry (contracts, handlers,
migrations, routes, settings sections, client-file tabs, setup steps) with stubs; a domain
fills in its own stubs and adds new files under its own paths.

**Shared files a domain must not edit** (ask for a change in your report instead):
`src/shared/ipc/*`, `src/shared/product.ts`, `src/shared/domain/{roles,dates}.ts`, `src/main/index.ts`,
`src/main/app/*` (except `menu.ts`, the release domain's), `src/main/startup/*`, `src/main/events.ts`,
`src/main/jobs.ts`, `src/main/ipc/{registry,context,errors,input,register-all}.ts`, `src/main/db/*.ts`
(`connection.ts`, `migrate.ts`, `key-file.ts`, `settings.ts`, `sql.ts`), `src/main/db/migrations/index.ts`,
`src/main/db/migrations/0001_core.ts`, `src/main/access/*`, `src/main/security/field-crypto.ts`,
`src/preload/*`, `src/renderer/index.html`, `src/renderer/src/{main.tsx,App.tsx}`, `src/renderer/src/lib/*`,
`src/renderer/src/demo/*`, `src/renderer/src/navigation/*` (`routes.ts`, `nav.ts`, `searchProviders.ts`),
`src/renderer/src/stores/router.ts`, `src/renderer/src/screens/settings/{SettingsScreen.tsx,sections.ts}`,
`tests/helpers/*`, `tests/contract.test.ts`, the core tests directly in `tests/main/`, `tests/shared/` and
`tests/renderer/`, `e2e/*`, `scripts/{electron-node,smoke,secret-scan}.mjs`, `.githooks/*`, the config files at the root, and
`package.json` (list a dependency you need in your report; the integrator adds it).
Exception: `src/shared/ipc/events.ts` — add your events inside the marked block for your domain, in both
places (the `ApiEvents` interface and the `EVENT_NAMES` table; the compiler checks they agree).

### Where a domain plugs in (every slot is pre-wired)

| Slot | Your file |
| --- | --- |
| IPC channels | `src/shared/contracts/<domain>.ts` (types and flags), handlers in `src/main/ipc/<domain>.ts` |
| Background jobs | `registerJob(...)` from `src/main/jobs.ts`, called in your `register<Domain>Handlers()` |
| Migrations | a file per migration in `src/main/db/migrations/<range>_<domain>/`, listed in that folder's `index.ts` |
| Screens | the screen files named in `src/renderer/src/navigation/routes.ts` |
| Settings sections | `src/renderer/src/screens/settings/<Name>Section.tsx` (listed in `sections.ts`) |
| Client file tabs | the tab files listed in `src/renderer/src/screens/clients/clientFileTabs.ts` (each gets `{ clientId }`) |
| Setup wizard steps | `src/renderer/src/screens/setup/<Name>Step.tsx` (listed in `steps.ts`) |
| Go to… results | your provider, listed in `navigation/searchProviders.ts`: clients `screens/clients/searchProvider.ts`, references `screens/practice/searchProvider.ts` (whose reference is this?), compliance `screens/compliance/searchProvider.ts`, work `screens/work/searchProvider.ts`, files `screens/files/searchProvider.ts` (the Files list; listed only while `clientFolders` is on) |
| Banners in the shell | `components/licence/LicenceBanner.tsx`, `components/system/DatabaseStatusBanner.tsx`, `components/recovery/RecoveryPrompt.tsx`, `components/session/IdleWarning.tsx`, `components/notifications/NotificationBell.tsx` |
| The splash (design) | `components/layout/Splash.tsx`, rendered by `App.tsx` over everything; render null when done |
| Start-up hooks (backup) | `src/main/backup/startup.ts`: `applyPendingRestore()` runs before the key is read; `recoverDatabaseKey()` runs when the key file is missing, damaged or wrong, and may open an unlock window on the app's page at `#/unlock`, where `App.tsx` shows `components/recovery/UnlockApp.tsx` |
| Crash reports (backup) | `src/main/system/crash-reports.ts`: `startCrashReports()` (start-up step 2) and `recordCrash()` (the page's process stopped) |
| Restore on a new PC (backup) | `components/recovery/RestoreOffer.tsx`, rendered by the setup wizard while nobody can sign in |
| The assistant's briefing (integrations) | `screens/assistant/AssistantBriefing.tsx`, rendered by `ForecastScreen.tsx` (analytics) and the client file's `OverviewTab.tsx` (clients): keep it when you replace those |
| Start-up step 5 (licence) | `startLicence()` in `src/main/licence/startup.ts`, which may be async (start-up waits) |
| Tests | `tests/main/<domain>/`, `tests/shared/<domain>/`, `tests/renderer/<domain>/` (renderer tests are type-checked with the renderer; start a DOM test with `// @vitest-environment jsdom`) |

A placeholder file says which domain owns it. Replace it whole; keep its export name (default export for
screens, tabs, sections and steps) and the props its registry passes.

Plan references below ("L3", "4C") are to `recovered-from-claude-chat/RELEASE_PLAN.md`.
"Port" means: read the recovered file, keep its tested logic and wording, adapt it to this
schema and these contracts.

---

## Wave A

### design — theme, design system, shell
- **Owns:** `src/shared/theme/**`, `src/renderer/src/theme/**`, `src/renderer/src/components/ui/**`,
  `src/renderer/src/components/layout/**`, `src/renderer/src/styles/**`, `tailwind.config.ts`,
  `src/shared/contracts/appearance.ts`, `src/main/ipc/appearance.ts`, `src/main/preferences/**`,
  `src/renderer/src/screens/settings/AppearanceSection.tsx`, `src/renderer/src/screens/system/DesignGallery.tsx`
  (the splash is `components/layout/Splash.tsx`, which `App.tsx` renders).
  Keep the props of every `components/ui` component (they are documented in each file) and the signatures
  of `readAppearance()` and `windowColours()` (start-up calls them).
- **Must:** Day, Night and Auto (Auto follows Windows through `nativeTheme`); the five colour
  themes from the brief — Burgundy & Slate (default), Sapphire, Emerald & Gold, Graphite &
  Copper, Indigo — plus the luxury themes the palette study recommends; every palette with a
  validated categorical chart scale and AA contrast in both modes; spatial-glass surfaces
  (layered translucency, inner highlight, soft depth, subtle grain), with Effects
  Full / Balanced / Lite, Reduce motion and Reduce transparency; Settings → Appearance laid out
  like the brief's screenshot (mode cards, colour-theme cards with gradient swatches, a check on
  the chosen one); the sidebar footer's sun / moon / half-circle mode switch; every component
  listed in ARCHITECTURE.md, polished, keyboard-complete and accessible; the grouped sidebar,
  title bar (licence holder's firm name, notification bell slot, assistant button), command
  palette (Ctrl+K) with a provider registry other domains add to; a short skippable splash
  (under a second, none under reduced motion); a design gallery screen showing every component
  in the current theme.
- **Inputs:** `docs/design/PALETTES.md` and `docs/design/palettes.json` (the palette study),
  the brief's screenshots (described in that study).
- **Tests:** contrast and chart-palette validation for every palette and mode; theme
  persistence; component behaviour (dialog focus trap, confirm, segmented, table sort).

### auth — sign-in, people, firm, setup
- **Owns:** `src/shared/contracts/auth.ts`, `src/main/auth/**`, `src/main/ipc/auth.ts`,
  migrations `0100`–`0199`, `src/renderer/src/screens/auth/**`, `src/renderer/src/screens/setup/**`
  (the wizard shell `SetupWizard.tsx`, `steps.ts`, and the `FirmStep`, `PartnerStep` and `DoneStep`; the
  Recovery, Vault, Licence and Import steps belong to backup, references, licence and import; keep the
  backup domain's `RestoreOffer` the wizard renders while nobody can sign in),
  `src/renderer/src/screens/settings/PeopleSection.tsx`,
  `src/renderer/src/screens/settings/FirmSection.tsx`, `src/renderer/src/screens/settings/AccountSection.tsx`
  (Your sign-in: change your own password, for everyone), `src/renderer/src/components/session/**`,
  `src/renderer/src/stores/session.ts`. The scaffold's minimal sign-in, first partner and setup finish
  (`auth.status`, `auth.signIn`, `auth.signOut`, `setup.createFirstPartner`, `setup.finish`) are yours to
  extend; keep `auth.status`'s fields, which `App.tsx` gates on. Replace the session resolver with
  `setSessionResolver()` (`src/main/ipc/context.ts`) for idle sign-out and last-seen times.
- **Must (L1, 4A, 4B):** username and password only, scrypt hashing (Node crypto), lockout after
  repeated failures with a partner unlock; sessions bound to the window, idle sign-out after a
  chosen time (30 minutes by default) with a one-minute warning; sign-out in the sidebar;
  re-entry of the password for sensitive actions (`auth.reauth`, used by recovery sheet and
  vault); change password for everyone; invites (single use, expiring, cancellable) with
  roles; change role, turn access off, unlock, reset password, remove (refused while clients
  or past work are under the person — turn access off instead); the first-run wizard in this
  order — firm details, first partner, recovery sheet, vault passphrase, trial or licence,
  workbook import — resuming where it stopped, each step a slot other domains fill; firm
  details (name, address, contact, company number, VAT number, UTR, PAYE reference) with
  Settings → Firm; a development-only first user (`dev.firstUser`, absent in packaged builds).
- **Port:** `project/src/main/setup/service.ts`, `project/src/main/ipc/setup.ts`,
  `project/src/main/ipc/session.ts`, `project/src/main/records/firm.ts`, `project/src/main/records/assignment.ts`.

### licence — trial, keys, read-only, vendor tool
- **Owns:** `src/shared/contracts/licence.ts`, `src/main/licence/**`, `tools/licence-generator/**`,
  migrations `0200`–`0299`, `src/renderer/src/screens/licence/**`,
  `src/renderer/src/screens/settings/LicenceSection.tsx`, `src/renderer/src/screens/setup/LicenceStep.tsx`,
  `src/renderer/src/components/licence/**`.
- **Must (L3 licence policy and loophole table):** one licence per firm on any number of its PCs,
  £175 a year; 60-day trial from first run; offline Ed25519-signed keys naming the firm and the
  days covered (every field signed); renewal stacks — a key starts at the later of the current
  expiry and its issue date, so paying early never loses time and paying after a lapse still
  gives a full year; reminder banner and one desktop notification a day from 30 days; 3 days'
  grace after expiry with a banner, then read-only (everything viewable; only the list in
  `01_PRD.md` §6.3 and the `licence.ts` header still open: sign-in, people and the firm's
  details, backups, licence entry, appearance and notifications, exports and prints, reveals;
  the other settings and every other write channel refused centrally); the latest time
  ever seen sealed, so winding the clock back adds nothing; trial state sealed in three places
  plus a marker outside the data folder (Windows registry, macOS Library), so deleting app data
  doesn't restart the trial; revocation list shipped with each release; the licensed firm's name
  in the title bar, About, every report and export file name; a Licence screen (status with the
  big validity date, key entry, key history on this PC, the reminder and grace notices only when
  they apply); the vendor tool: `init` (passphrase-encrypted signing key), `issue`, `renew`,
  `replace` (firm renamed; old key revoked next release), `revoke`, `trust-file --write`
  (writes `src/main/licence/public-keys.ts`), with a tamper-evident issue register.
- **Port:** `project/src/main/licence/{engine,format,service,public-keys}.ts`,
  `early-bundles/crm-import/src/main/licence/{store,format,engine,service}.ts`,
  `project/tools/licence-generator/*`, tests in `project/tests/licence/*`.
- **Gate API for others:** `src/main/licence/gate.ts` exports `isReadOnly()` (the registry
  calls it) and `licenceHolder()`. Start-up step 5 calls `startLicence()` in `src/main/licence/startup.ts`;
  keep its signature. `tools/licence-generator/cli.ts` is a placeholder for `npm run licence`.

### backup — database key, recovery sheet, backups, system
- **Owns:** `src/shared/contracts/backup.ts`, `src/shared/contracts/system.ts`, `src/main/backup/**`,
  `src/main/security/recovery-sheet.ts`, `src/main/system/**`, `src/main/ipc/backup.ts`, `src/renderer/src/screens/setup/RecoveryStep.tsx`,
  `src/main/ipc/system.ts`, migrations `0300`–`0399`, `src/renderer/src/screens/settings/BackupsSection.tsx`,
  `src/renderer/src/components/recovery/**` (with `UnlockApp.tsx` and `RestoreOffer.tsx`),
  `src/renderer/src/components/system/**`. Start-up notices
  (a damaged database set aside, data from an earlier build) are in `startupNotices()`
  (`src/main/app/notices.ts`) for the database status banner. Start-up step 3 calls the hooks in
  `src/main/backup/startup.ts` (a staged restore swapped in before the key is read; the key recovered
  from the recovery sheet when the key file is missing, damaged or wrong; write a key file only with
  `writeDatabaseKey()`, never over one) and step 2 calls `startCrashReports()` in
  `src/main/system/crash-reports.ts`; keep their signatures.
- **Must (L1, 3C, L4 Fortress):** recovery sheet for the database key — PDF and print, partners
  only with their password re-entered, never logged; the key in short groups with check
  characters so a typing slip is caught and its group named; offered the moment the first
  partner exists, at a partner's first sign-in after an upgrade and whenever the key changes, with
  a banner until saved or printed; backups that are verified copies of the encrypted database
  plus the stored documents, never the key; one automatic backup a day, the newest 14 kept; a
  backup folder on another drive; Test on any backup; restore swapped in at the next start with
  a safety copy; restore on a new PC from a backup and the key typed from the sheet; a lost key
  file unlocked with the sheet; the database status banner (locked, not saving, notices from
  start-up); crash reports saved on the PC only; `system.ping`, `system.info` (version, data
  folder, licence holder, platform); open the data folder; `data.location` (the data folder's
  root and kind, local or network) and, during setup, `data.chooseNetworkFolder` (make or open
  the practice in a shared network folder, behind `networkFolders`; P6.4, P6.5; the `data.*`
  register channels stay the import domain's); Windows file-lock retries for atomic writes.
- **Port:** `project/src/main/backup/*`, `project/src/main/ipc/backup.ts`, `project/tests/backup/*`.

### clients — clients, client file, registers
- **Owns:** `src/shared/contracts/clients.ts`, `src/shared/domain/references.ts`,
  `src/shared/domain/client-status.ts`, `src/main/records/clients/**`, `src/main/ipc/clients.ts`,
  migrations `0400`–`0499` (with `0415` `ceased_on` and `trading_ceased_on` on `clients`; the column
  `ceased_on` is the clients domain's, set only through compliance's *Stop deadlines…* and its undo,
  07 §36), `src/renderer/src/screens/clients/**` (Clients list, Client file shell
  and its Overview, Contacts and Registers tabs, edit dialog, quick add, paste import, the Go to…
  provider `searchProvider.ts`; `clientFileTabs.ts` is pre-wired with every domain's tab — keep the
  other domains' entries; keep the assistant's `<AssistantBriefing subject={{ kind: 'client', clientId }} />`
  on the Overview tab).
- **Must (3A, 4B, 4C, 4F, L5 decisions):** list with Current / No longer clients / Everyone
  (Current by default), search across names, trading names, other names, codes and company
  numbers, with "n matches among no-longer clients — show"; filters by type, status, assignee
  ("My clients", Unassigned); bulk assign with tick boxes; client types (company, LLP,
  partnership, sole trader, individual, trust, charity); statuses (Prospect, Onboarding,
  Active, Review required, Dormant, Former client, Ceased, Dissolved); codes `CL0001` given
  automatically, changeable but never removed; references checked as typed and kept with a
  warning when a check fails, each flagged as a data issue that resolves itself when corrected;
  sensitive fields encrypted; contacts (directors, PSCs, payroll and so on, primary contact,
  Companies House personal code); services with fees; partners, LLP members and trustees with
  UTR and NI checks; payroll schemes with a line per tax year; workplace pensions with duties
  start date; Self Assessment registration and income sources; linked clients read from both
  sides; other names (found by search and Go to…); the client file with a header (status,
  assignee, key references, quick actions) and tabs other domains fill; delete refused while
  records the practice must keep exist — suggest "Former client" instead; staff scoping.
- **Port:** `project/src/main/records/{clients,client-registers,assignment,reference-flags}.ts`,
  `early-bundles/crm-import/src/shared/references.ts`, `project/src/shared/client-status.ts`,
  `project/tests/records/{clients,client-registers,no-longer-clients,reference-flags}.test.ts`.

### compliance — deadlines, HMRC, onboarding gaps
- **Owns:** `src/shared/contracts/compliance.ts`, `src/shared/domain/deadlines.ts`,
  `src/shared/domain/vat-stagger.ts`, `src/shared/domain/deadline-plan.ts` (`planDeadlineChanges()`),
  `src/shared/domain/accounting-periods.ts`, the deadline records `manual.ts` (a deadline added by
  hand), `stop.ts` (stopping deadlines) and `periods.ts` (changing the accounting period) under
  `src/main/records/compliance/`, the table `accounting_periods` (migration `0504`, 07 §36),
  `src/main/records/compliance/**`, `src/main/ipc/compliance.ts`, migrations `0500`–`0599`,
  `src/renderer/src/screens/compliance/**` (Deadlines, Onboarding gaps, the client file's `ClientDeadlinesTab.tsx`, the Go to…
  provider `searchProvider.ts`) except `AmlScreen.tsx`, `AmlTab.tsx` and `ClientAmlTab.tsx`, which are
  the aml domain's.
- **Must (4B, 4C, 4F):** statutory rules from period ends — accounts (9 months after year end
  for private companies), CT600 (12 months), CT payment (9 months and 1 day), VAT (1 month and
  7 days after quarter end, by stagger), confirmation statement, Self Assessment (31 January),
  payroll year end, P11D (6 July), auto-enrolment re-declaration (within 5 months of each third
  anniversary of the duties start date); deadlines generated per client from their services and
  dates, with the basis shown; one open-deadline list used everywhere (Home, Deadlines,
  notifications, forecast, reports agree); overdue included; worklist by person, "my
  deadlines", filters and sort; Mark filed (with date and reference, optionally logging the
  HMRC submission) and Not needed (with reason), reopen; HMRC submissions log, partner-only
  delete; onboarding gaps by client type and service — individuals never asked company fields,
  no-longer clients skipped, contact records count, manual Provided / Waived (with reason)
  kept on recheck, clearing a field flags it again; practice-wide gaps worklist with chips per
  requirement and counts, Copy as table, Recheck all clients.
- **Port:** `early-bundles/crm-import/src/main/import/core/rules.ts` (due-date rules),
  `early-bundles/crm-import/src/main/onboarding/requirements.ts`, `project/src/main/ipc/compliance.ts`.

### work — tasks, work in progress, billing
- **Owns:** `src/shared/contracts/work.ts`, `src/shared/domain/money.ts`, `src/main/records/work/**`,
  `src/main/ipc/work.ts`, migrations `0600`–`0699`, `src/renderer/src/screens/work/**` (Tasks,
  Work in progress, Billing, the client file's `ClientWorkTab.tsx`, the Go to… provider `searchProvider.ts`).
- **Must (3A, 4C, 4F):** tasks with assignee, due date, priority, status (open, in progress,
  done, cancelled — cancelled is never open), linked client and deadline; time and work in
  progress entries with rate and value in pence; invoices numbered automatically, open, paid or
  cancelled, VAT, lines; receipts, optionally for a particular invoice; what is owed worked out
  one way everywhere (paid counts as settled), aged receivables; partner-only delete of kept
  records; Billing with invoices, receipts and the receivables summary.
- **Port:** `project/src/main/records/{receivables,work}.ts`, `project/src/main/ipc/ar.ts`,
  `project/tests/records/{receivables,work}.test.ts`.

### aml — AML, data issues, audit log
- **Owns:** `src/shared/contracts/aml.ts`, `src/main/records/aml/**`, `src/main/ipc/aml.ts`,
  migrations `0700`–`0799`, the AML screen (`src/renderer/src/screens/compliance/AmlScreen.tsx`)
  and its list (`src/renderer/src/screens/compliance/AmlTab.tsx`), the client file AML tab
  (`src/renderer/src/screens/compliance/ClientAmlTab.tsx`), `src/renderer/src/screens/data/IssuesScreen.tsx`,
  the client file Issues tab (`src/renderer/src/screens/data/ClientIssuesTab.tsx`),
  `src/renderer/src/screens/security/AuditLogTab.tsx`. The hash chain itself (`recordChange`,
  `verifyAuditChain`) is core, in `src/main/access/audit.ts`; build the log's screens and checks on it.
- **Must (3A, 4C, 4E):** AML checks per client (customer due diligence, risk level, enhanced
  due diligence required before a high-risk check can be saved, ID evidence type, number
  encrypted, expiry, electronic check reference, review date), kept five years after the
  relationship ends; data issue register (open, in progress, resolved, waived) with filters,
  severity and the record it concerns; the audit log browsable and filterable by person, action,
  record and date, changed fields named in words, export as CSV; the hash-chain check that names
  entries changed outside the app.
- **Port:** `project/src/main/records/{audit-seal,security}.ts`, `project/src/main/services/audit-sealer.ts`,
  `project/src/shared/audit-words.ts`, `project/tests/records/{audit-seal,security}.test.ts`.

### comms — communications, documents, templates, email
- **Owns:** `src/shared/contracts/comms.ts`, `src/main/records/comms/**`, `src/main/email/**`,
  `src/main/ipc/comms.ts`, migrations `0800`–`0899`, `src/renderer/src/screens/comms/**`
  (Communications, the client file's `ClientCommsTab.tsx` and `ClientDocumentsTab.tsx`),
  `src/renderer/src/screens/settings/EmailSection.tsx`.
- **Must (3C, 4C):** one Communications screen with each client's emails, WhatsApp messages,
  calls, meetings and notes as one conversation, with follow-ups; email opens in the PC's mail
  app by default (`mailto:`), with SMTP, Microsoft 365 (Graph, browser sign-in) and Resend as
  optional settings, off by default, and every email recorded with recipient and whether sent;
  WhatsApp via `https://wa.me/`; templates with merge fields, a Fee Payment Reminder among the
  defaults, and Suggest one choosing from the client's own records and saying why; documents
  stored in the documents folder per client (add, open, rename, category, partner-only delete),
  included in backups.
- **Port:** `project/src/main/email/*`, `project/src/main/ipc/{email,documents}.ts`,
  `project/src/main/records/{communications,documents,templates}.ts`, `project/src/main/startup/documents-folder.ts`,
  `project/tests/email/*`, `project/tests/records/documents-folder.test.ts`.

---

## Wave B

### references — references, authorisations, vault
- **Owns:** `src/shared/contracts/references.ts`, `src/main/references/**`, `src/main/ipc/references.ts`,
  migrations `0900`–`0999`, `src/renderer/src/screens/practice/**` (Practice details and
  references, the client file's `ClientReferencesTab.tsx`, the Go to… provider `searchProvider.ts`),
  `src/renderer/src/screens/setup/VaultStep.tsx`, `src/renderer/src/screens/settings/VaultSection.tsx`
  (the per-firm switch, passphrase change and sheet).
- **Must:** practice identifiers (21 firm reference types with renewal countdowns: ASA agent
  codes, AML supervisor, ICO, professional body, PI insurance, the firm's own VAT, UTR, PAYE,
  ACSP…); client reference types beyond the client record (CIS, EORI, TRS URN, CGT property
  account, SDLT UTRN, charity reference, NRL, ATED…), each with its own check; agent
  authorisations per client per service (SA, CT, PAYE/CIS, VAT, MTD ITSA…) with method,
  status, dates and postal code status; a "whose reference is this?" lookup; the vault —
  passphrase never stored, scrypt-derived key, AES-256-GCM, locks after 15 idle minutes, every
  reveal audited with a "client present" tick, government sign-ins (Gateway / One Login IDs,
  passwords, recovery words, backup codes, the agent's own password) stored only after that
  client's permission is recorded, a per-firm switch off on fresh installs, withdrawal deleting
  the client's sign-ins at once (even when locked or read-only), passphrase change resealing
  everything, the passphrase sheet printed once; login flags (no user ID, no password), reuse
  accepted; loading the master workbook's passwords (preview with no password shown, permission
  in one step for waiting clients, load exactly what was previewed).
- **Port:** `early-bundles/crm-import/src/main/references/{service,vault}.ts` (and `vault.ts.new`),
  `early-bundles/crm-import/src/shared/references.ts`, `project/src/main/security/vault-sheet.ts`,
  `project/tests/references/*`.

### import — workbook import, data explorer
- **Owns:** `src/shared/contracts/import.ts`, `src/main/import/**`, `src/main/ipc/import.ts`,
  migrations `1000`–`1099`, `src/renderer/src/screens/import/**`, `src/renderer/src/screens/data/DataExplorer.tsx`,
  `src/renderer/src/screens/setup/ImportStep.tsx`, `src/renderer/src/screens/settings/ImportSection.tsx`.
- **Must:** the master workbook adapter (14 sheets by `CLIENT_ID`) into this schema; a dry run
  that writes nothing and reports per-table counts, matches, issues, exclusions (plain-text
  passwords and unattributed emails left out); commit only of the exact previewed plan
  (fingerprint); re-import that changes nothing and keeps CRM edits; undo of the latest import,
  refused while an imported row has since been edited (naming it); an Import screen; the setup
  step; a Data explorer showing every register by domain, searchable and sortable.
- **Port:** `early-bundles/crm-import/src/main/import/**`, `early-bundles/crm-import/src/main/ipc/import.ts`,
  `early-bundles/crm-import/src/main/data/registers.ts`, `early-bundles/crm-import/src/shared/data-model.ts`.

### insights — Home, activity, notifications, calendar
- **Owns:** `src/shared/contracts/insights.ts`, `src/main/records/insights/**`, `src/main/services/scheduler.ts`,
  `src/main/services/notifier.ts`, `src/main/ipc/insights.ts`, migrations `1100`–`1149`,
  `src/renderer/src/screens/home/**`, `src/renderer/src/screens/activity/**`,
  `src/renderer/src/screens/calendar/**`, `src/renderer/src/components/notifications/**`,
  `src/renderer/src/screens/settings/NotificationsSection.tsx`. Raise notifications with the core
  `notify()` / `completeSubject()` (`src/main/access/notify.ts`); run the scheduler as jobs (`registerJob`).
- **Must (4A, 4D):** an honest, sophisticated Home: greeting, today's priorities (overdue and due
  this week, mine first), figures that are all real (live clients with the no-longer count beside
  it, overdue, due in 30 days, unbilled work, owed, AML and engagement gaps), a deadlines-by-month
  chart, my tasks, recent activity, licence and backup status, quick actions; Activity → Today
  (imports, edits, filings, deadlines, Companies House changes, system health); the bell with a
  count, the notifications list per person, toasts, desktop notifications, one summary for many,
  marked done automatically when the subject is dealt with, deadlines from the open-deadline list,
  people not set up routed to partners and managers; Calendar of deadlines and tasks by month and
  week.
- **Port:** `project/src/main/records/{pulse,notifications,dashboard}.ts`, `project/src/main/services/notifier.ts`,
  `project/src/main/ipc/pulse.ts`, `project/tests/records/{notifications,pulse}.test.ts`, `project/tests/services/notifier.test.ts`.

### analytics — risk, forecast, reports, security
- **Owns:** `src/shared/contracts/analytics.ts`, `src/main/records/analytics/**`, `src/main/ipc/analytics.ts`,
  migrations `1150`–`1199`, `src/renderer/src/screens/risk/**`, `src/renderer/src/screens/forecast/**`,
  `src/renderer/src/screens/reports/**`, `src/renderer/src/screens/security/**` (except `AuditLogTab.tsx`).
  Keep the assistant's `<AssistantBriefing subject={{ kind: 'forecast' }} />` on Forecast.
- **Must (4D, 4E, 4F):** Risk — every client scored out of 100 from reasons that can each be
  checked and opened (overdue deadlines, open issues, missing AML or engagement letter, missing
  or expiring authorisations, Companies House red flags); Forecast — deadlines by month, kind of
  work and person, tasks and work in progress, billing expected from service fees, money
  received and falling due, with charts following the dataviz rules and the assistant's
  briefing when available; Reports — practice report with real figures and Export PDF naming
  the licensed firm; Security — overview of database, licence, backups, recovery sheet, vault and
  audit log saying first what needs a look, sign-in history, who can sign in, the audit log tab.
- **Port:** `project/src/main/records/{risk,forecast,practice-report,security}.ts`,
  `project/src/main/ipc/{oracle,fortress,reports}.ts`, `project/tests/records/{risk,forecast,practice-report,security}.test.ts`.

### integrations — Companies House, HMRC and the assistant
- **Owns:** `src/shared/contracts/integrations.ts`, `src/main/integrations/**` (with the HMRC
  integration `src/main/integrations/hmrc/**`, 07 §26), `src/main/ipc/integrations.ts`,
  `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `src/shared/domain/hmrc/**`,
  `src/renderer/src/screens/hmrc/**` (the HMRC screen and its submissions log),
  `src/renderer/src/screens/settings/HmrcSection.tsx`, the tests under `tests/*/integrations/hmrc/`,
  migrations `1200`–`1299`, `src/renderer/src/screens/assistant/**` (with `AssistantBriefing.tsx`, which
  Forecast and the client file render), `src/renderer/src/screens/companies-house/**` (the client file's
  `ClientCompaniesHouseTab.tsx`: profile, officers, PSCs, filing history),
  `src/renderer/src/screens/settings/{CompaniesHouseSection,AssistantSection}.tsx`.
- **Must (4D, 4E):** Companies House REST (search, profile, officers, PSCs, filing history) with the
  firm's own API key, a daily check of every live client company two minutes after start, the
  optional stream with its own key that resumes after restart and sleep; updates recorded in the
  audit log as the system; the assistant — checks Ollama is installed, running and has the model,
  with the steps for this computer if not, a partner or manager can download the model in the
  app, chat with look-ups that work, briefings on Forecast and the client file, never given a
  client's tax references, NI number or codes, plain errors; reached from the title bar.
- **Port:** `project/src/main/records/ch-watch.ts`, `project/src/main/services/ch-watch.ts`,
  `project/src/main/system/{local-ai,tool-call}.ts`, `project/src/main/ipc/ai-chat.ts`,
  `project/src/main/records/ai-context.ts`, tests in `project/tests/{foundation,records,services}/*`.

### release — packaging and release documents
- **Owns:** `electron-builder.yml`, `build/**`, `scripts/release/**`, `.github/workflows/**`,
  `src/main/app/menu.ts`, `docs/{INSTALLING,RELEASING,USER-GUIDE,ADMIN-GUIDE}.md`, `docs/legal/**`,
  `src/renderer/src/screens/about/**` (About and help: version, guides, What's new, the support form).
- **Must (L5, L7):** NSIS x64 per-user installer with desktop and Start-menu shortcuts; uninstall
  keeps the data unless "remove my data" is ticked; unsigned for now with the signing step present
  and off; manual updates by full installer that keeps the data; a 1024 × 1024 PNG icon with
  `.ico` and `.icns` generated; `build/entitlements.mac.plist` and notarisation through
  environment variables, the macOS job present and off; Electron fuses (run as node off,
  NODE_OPTIONS off, inspect off, asar integrity on, only load from asar); the app menu without
  Reload or developer tools when packaged; a GitHub Actions workflow on a Windows runner (typecheck,
  test, build, installer, checksums); a Linux-hosted Windows build script for an unsigned test
  installer; the asar tamper check; release checksums; INSTALLING (SmartScreen steps), RELEASING,
  user guide, admin guide, EULA and privacy notice drafts (for a solicitor's review), Companies
  House API key instructions.
- **Port:** `project/electron-builder.yml`, `project/build/*`, `project/scripts/*`,
  `project/.github/workflows/build.yml`, `project/src/main/{app-menu,menu-template}.ts`,
  `project/docs/{INSTALLING,RELEASING}.md`, `project/tests/packaging/*`.

---

## Phase 11

Domains added for client files, messages and onboarding (`08_Client_Files_Messages_Onboarding.md`; OD-146).
Each is *proposed* until its block's tasks build it; the block's design task fixes the names here, and its
last task before the switch brings this entry in line with the code (P11.69 for block 11B).

### files — client folders, the index, tags (block 11B; proposed, P11.6)
- **Built so far (27 Dec 2026):** the switch, off (`src/shared/files-and-messages.ts`, P11.7); the contract, the handlers file and the switches the handlers read (P11.8); the domain's place in the
  composed contract and the registrars, sixteenth and last (P11.8a); its first channel, `fileLocation.get`, which answers `off` or `unset` (P11.8aa, P11.8ab); the page told which switches are on,
  through one argument to its process, the bridge's `info.switches` and `currentSwitches()` (P11.8b to P11.8c); its first migration, `1301_client_files`, with the tables `file_folders`,
  `client_files` and `file_scans`, their dictionary entries and the value lists in `src/shared/domain/files.ts` (P11.9 to P11.9b); this PC's folder named in the data paths (P11.10, `src/main/app/paths.ts`, the system's file); and the names of client folders and
  their sub-folders (`src/main/files/names.ts`, P11.11). Then the place the folders are kept (`src/main/files/location.ts`, P11.12 and P11.13): its marker, this PC's own path to it, where
  things stand on this PC, and which folders may be the place; the channels `fileLocation.get` in full, `fileLocation.choose`, `fileLocation.connect` and `fileLocation.open`
  (`src/main/ipc/files.ts`, P11.14 to P11.15b), with a question and a token for a folder that needs the person's word first; and Settings → Client folders
  (`screens/settings/ClientFoldersSection.tsx`, `useClientFoldersSection.ts`, `ClientFoldersSectionView.tsx`, P11.16), listed only while the switch is on (`sectionsFor()`, P11.16a).
  Then each client's folder (`src/main/files/folders.ts`, P11.17 to P11.19): its record, made inside the change that makes a client (the listener `files.folders`, with the switch on) and for any client found
  without one; the pass over the place that makes the folders, adopts ones already there, follows one a person renamed and records one that has gone (`makeFolders()`); a folder made when a person asks
  (`remakeFolder()`); every code a folder's name could be (`folderCodeReader()`, P11.17a) and a name within what a disk can hold (P11.18b); and the checks that keep a client whose folder holds a file's
  record and a person who added one (`files.clientFiles`, `files.addedBy`), registered whichever way a copy is switched.
  Then the index (P11.20 to P11.28c): a file's operating-system ID (`src/main/files/file-id.ts`); the walk of one client's folder (`walk.ts`), which follows no link, passes over what is not a document
  and calls a failed read unread, never gone; the one module that writes a file's record (`fileIndex()` in `index-store.ts`); the matching of what was found to the records (`matchFound()` in `match.ts`:
  by place, then by ID with size and time, then by content for a record known not to be at its place), with the files read later settled lot by lot (`openRecords()`, `settleRead()`); the scan
  (`scanLocation()` in `scan.ts`), which runs only against the practice's own marked place, makes and adopts the folders, records each run in `file_scans`, sends `files.changed`, and can be of the
  folders named only; the jobs `files.scan` (45 seconds after start-up, then hourly) and `files.watch` (after a change, on a local disk; `watch.ts`), registered only with the switch on; and Scan now,
  the channel `files.scanNow` with its button in Settings → Client folders, which stays open while the app is read-only (`01_PRD.md` §6.3). Since P11.33 the channels below list the files and act on them; no screen calls them yet (the Files tab, P11.49).
  Then tags (P11.29 to P11.32): migration `1302_file_tags`, with the tables `file_tags` and `client_file_tags`, the sixteen ready-made tags it seeds (Category with the ten sub-folders, Tax year, Source with Email, WhatsApp and Scan), their dictionary entries and the kinds and colours in
  `src/shared/domain/files.ts`; the one module that writes the two tables (`src/main/files/tags.ts`): the list as a tree with the files that carry each tag counted among the clients the person may see (`listTags()`), a tag added or changed (`saveTag()`), removed by a manager or a partner (`removeTag()`),
  put on files or taken off them (`setTags()`), and a tax year's tag made the first time it is used (`taxYearTag()`, with `taxYearsOffered()` for the years a screen offers); and the channels `fileTags.list` (client-scoped by its counts), `fileTags.save` and `fileTags.remove`. A tag is put on a file through `files.tag` (P11.42, below),
  and no screen shows a tag yet (the Files tab, P11.49, and the tag picker, P11.51). The Data explorer follows a client link through two tables for `client_file_tags` (`ClientLink`'s `through`, in the import domain's dictionary and explorer, P11.29a).
  Then what the app does with a file (P11.33 to P11.43c): the list of a client's files with its folder, its sub-folders and where the same content is filed (`src/main/files/listing.ts`); where a client's files are on this PC's disk and how a file is given a name there without replacing one
  (`place.ts`: `folderOnDisk()`, `subFolderOnDisk()`, `fileOnDisk()`, `takenIn()`, `freeName()`, `placeNew()`, `moveTo()`); files copied in (`add.ts`); a file opened where it is, shown, and the folder opened, with nothing run (`open.ts`); a file renamed, a note kept, files moved between sub-folders or clients,
  and a missing file's record forgotten (`change.ts`); the index's writes for those (`index-store.ts`: `insertAdded()`, `setNote()`, `followDocument()`, `forget()`); and the scan asking the disk again before it believes its walk against a record written meanwhile (`scan.ts`, P11.43b).
  The channels, all client-scoped and proved in `tests/main/access/files.test.ts`: `files.list`, `files.open`, `files.show` and `files.openFolder` (reads), `files.add`, `files.makeFolder`, `files.update`, `files.move`, `files.tag` and `files.forget` (writes; the last for partners). Every change is audited on the client's history, and `files.changed` is sent for the clients whose lists changed.
  A file is named by its record and a folder by its client: no channel takes a path, and the one that adds files shows the file dialog itself.
  Then the sealed store (P11.44 to P11.48a): a file sealed, which moves it from its folder into the comms domain's encrypted store, and unsealed, which a manager or a partner does to move it out again (`sealFiles()` and `unsealFiles()` in `seal.ts`). Each step is taken only when the one before it has held:
  the plain file goes only after its encrypted copy has read back and the records are written, and the encrypted file goes only after the plain one has read back, has its name in the folder and is recorded. The index's writes for those are `markSealed()`, `markUnsealed()` and `insertSealed()`.
  Every stored document is a sealed file of its client's: `reconcileSealed()` (`sealed-index.ts`) gives each its record, and each record its document's name and note, when a client's files are listed and at every full scan. Files are added sealed from the start by `addSealedFiles()` (`add.ts`), which is how an identity document is added.
  The channels `files.seal` and `files.unseal` (writes; the second for managers and partners), and `files.add` with `sealAs`. `clipboard.ts` reads what the clipboard holds that can be filed, behind the channel `files.paste`, and `files.addDropped` adds files dropped on a screen, by paths only the bridge may send (both writes, with `sealAs` too).
- **Owns:** `src/shared/contracts/files.ts`, `src/shared/domain/files.ts`, `src/shared/files-and-messages.ts`
  (the switches of Phase 11), `src/main/files/**`, `src/main/ipc/files.ts` (the handlers) and `src/main/ipc/files-jobs.ts` (the scan and the listening as jobs, P11.57a), migrations `1300`–`1399`
  (`src/main/db/migrations/1300_files/`), `src/renderer/src/screens/files/**` (the client file's
  `ClientFilesTab.tsx`, which takes the place of the comms domain's Documents tab when the switch is on, and
  the Files list shown as a tab of Clients, the Go to… provider `searchProvider.ts`), `src/renderer/src/screens/settings/ClientFoldersSection.tsx` with
  `useClientFoldersSection.ts` and `ClientFoldersSectionView.tsx`, `src/renderer/src/lib/switches.ts`, the tests under `tests/*/files/` and `tests/main/access/files.test.ts`,
  `e2e/flows/client-files.mjs`.
- **Uses, and does not own:** the comms domain's encrypted store, as the sealed store (`storeSealedFile`,
  `releaseSealedFile`, `syncFolder` and `GENERATED_ACTION` in `src/main/records/comms/documents.ts`; the `documents.*` channels still open, change
  and delete a sealed file); the backup domain's store and index, for the folders in a backup
  (`src/main/backup/client-folders.ts` is the backup domain's); the clients domain's change listener and
  delete check; this PC's folder (`src/main/app/paths.ts`).
- **Must (08 §5; OD-147):** one plain folder per client in a place the practice chooses, each PC with its own
  path to it; a live index of every file (place, size, date, the operating system's file ID, a SHA-256
  fingerprint) that never moves or rewrites a file by itself; a full scan at start-up and every hour,
  listening for changes in between, and Scan now; a renamed or moved file found again with its tags; a
  deleted file shown as missing; tags in the database (name, colour, parent), with category, tax year and
  source ready-made; the client file's Files tab and the Files list across clients (filter as you type,
  sort, group, act on many); add by file dialog, drop and paste, open where it is, show in folder, rename,
  move, tag, seal and unseal; a duplicate notice; no file path from a screen; nothing leaves the PC; backups
  that hold the folders and put them back.
- **Channels** (all current behind the `clientFolders` switch): `fileLocation.get`, `.choose`, `.connect`, `.open`;
  `files.list`, `.add`, `.addDropped`, `.paste`, `.open`, `.show`, `.openFolder`, `.makeFolder`, `.update`, `.move`, `.tag`, `.forget`, `.seal`,
  `.unseal`, `.search`, `.scanNow`; `fileTags.list`, `.save`, `.remove`; and the backup domain's
  `backup.restoreClientFolders`. Event `files.changed`. Jobs `files.scan` and `files.watch`.
- **Shared files it changes, each by a task of its own:** `src/shared/ipc/contract.ts`,
  `src/main/ipc/register-all.ts` and `src/main/db/migrations/index.ts` (the sixteenth domain);
  `src/shared/ipc/events.ts` (its block); `src/shared/ipc/bridge.ts`, `src/preload/index.ts` and
  `src/main/app/window.ts` (the switches the page is told, and dropped files); `src/renderer/src/lib/api.ts`;
  `src/renderer/src/screens/settings/sections.ts` and
  `src/renderer/src/screens/clients/{clientFileTabs.ts,ClientsScreen.tsx}`; `src/main/app/paths.ts`.

### intake — enquiries, and from block 11G onboarding (block 11C; behind `enquiries`)

- **Owns:** `src/shared/domain/intake.ts`, `src/shared/contracts/intake.ts`, `src/main/intake/**`, `src/main/ipc/intake.ts`,
  migrations 1400 to 1499 (`1400_intake/`), `src/renderer/src/screens/enquiries/**`, `tests/**/intake/**` and `tests/renderer/enquiries/**`.
- **Uses:** clients (adding one, `nameKey()`, contacts), comms (logging what a timeline held), files (an enquiry's folder), Companies House's look-up through its channels.
- **Must (08 §6; OD-154):** an enquiry apart from every client, with no code and in no count; staff see their own; its folder and its timeline from the first message; converted once, whole or not at all; a lost one erased on its day with its folder; nothing personal in the audit log.
- **Channels:** `enquiries.list`, `.get`, `.save`, `.duplicates`, `.setStatus`, `.timeline`, `.logEntry`, `.removeEntry`, `.convert`, `.erase`; `intake.settings`, `.saveSettings`. In the files domain: `enquiryFiles.list`, `.add`, `.addDropped`, `.paste`, `.open`, `.show`, `.openFolder`. Event `enquiries.changed`. Job `intake.erase`.
- **Block 11G (P11.297 to P11.327; behind `onboarding`):** onboarding a client: `src/shared/domain/onboarding.ts`, `src/shared/contracts/onboarding.ts`, `src/main/intake/onboarding/**`, `src/main/ipc/client-onboarding.ts`, `src/renderer/src/screens/onboarding/**`, `src/renderer/src/screens/settings/*Onboarding*`, `tests/main/intake/onboarding/**`, `tests/renderer/onboarding/**`.
  Channels `clientOnboarding.list`, `.get`, `.setStep`, `.addFiles`, `.removeFile`, `.finish`, `.chasers`, `.asked`, `.settings`, `.saveSettings`; event `clientOnboarding.changed`; job `intake.onboarding`; switch `onboarding`. It listens to the clients' change hook as *intake.onboarding*, and asks compliance for a client's gaps and AML for due diligence. The channels `onboarding.*` are compliance's, for Onboarding gaps.
- **Block 11H (P11.334 to P11.370; behind `letters`):** proposals and letters: `src/shared/domain/letters.ts`, `src/shared/contracts/letters.ts`, `src/main/intake/letters/**`, `src/main/ipc/letters.ts`, `src/renderer/src/screens/letters/**`, `src/renderer/src/screens/settings/*Letters*`, `*FeeDialog*` and `*WordingDialog*` there, `tests/main/intake/letters/**`, `tests/renderer/letters/**`.
  Channels `letters.settings`, `.saveSettings`, `.list`, `.get`, `.start`, `.preview`, `.save`, `.remove`, `.make`, `.move`, `.email`, `.send`; event `letters.changed`; switch `letters`, which does nothing without `clientFolders`. It holds a client's record as *intake.letters*, files through the files domain, sends through the email service, and changes the client's record, services and checklist through the functions of the domains that own them.

### messages — the review list, and from blocks 11D to 11F mailboxes, group reminders and the WhatsApp link (block 11C; behind `enquiries`)

- **Owns:** `src/shared/domain/messages.ts`, `src/shared/contracts/messages.ts`, `src/main/messages/**`, `src/main/ipc/messages.ts`,
  migrations 1500 to 1599 (`1500_messages/`), `src/renderer/src/screens/messages/**`, `src/renderer/src/screens/settings/{EnquiriesSection,EnquiriesSectionView}.tsx` and `useEnquiriesSection.ts`, `tests/**/messages/**`.
- **Uses:** intake, files, comms, clients; the documents store's format and keys for held files.
- **Must (08 §6; OD-151):** nothing from a sender the app can't place is filed by itself; one list for every channel; a new enquiry, attach to a client or an open enquiry, block, dismiss; held files encrypted, in backups, and gone when nobody has acted by their day; a program or a script never kept.
- **Channels:** `messages.held`, `.get`, `.candidates`, `.chooseFiles`, `.add`, `.openFile`, `.kept`, `.fileToClient`, `.fileToEnquiry`, `.dismiss`, `.block`, `.senders`, `.forgetSender`. Event `messages.changed`. Job `messages.tidy`.
- **Block 11D (P11.204 to P11.251; behind `mailboxes`):** the mailboxes: `src/shared/domain/mailboxes.ts`, `src/shared/contracts/mailboxes.ts`, `src/main/messages/mail/**`, `src/main/ipc/mailboxes.ts`, `src/renderer/src/screens/settings/Mailbox*.tsx`, `tests/main/messages/mail/**`.
  Channels `mailboxes.list`, `.status`, `.try`, `.save`, `.remove`, `.check`; event `mailboxes.changed`; job `messages.mail`; switch `mailboxes`, which needs `enquiries`. Sending with files stays in comms (`src/main/email/`), and reading a client's files for it in files (`src/main/files/for-email.ts`), handed over at start-up.
- **Block 11E (P11.258 to P11.290; behind `groupReminders`):** group reminders: `src/shared/domain/group-messages.ts`, `src/shared/contracts/group-messages.ts`, `src/main/messages/group/**`, `src/main/ipc/group-messages.ts`, `src/renderer/src/screens/messages/*Group*` with `groupKit.tsx`, `src/renderer/src/screens/settings/*GroupPace*`, `tests/main/messages/group/**`.
  Channels `groupMessages.preview`, `.start`, `.list`, `.get`, `.pause`, `.resume`, `.tryAgain`, `.stop`, `.savePace`, `.takes`, `.setTakes`; event `groupMessages.changed`; job `messages.group`; switch `groupReminders`. That an email came back is comms' (`src/main/records/comms/returns.ts`), told by the reading of a mailbox.
- **Block 11I (P11.377 to P11.397; behind `microsoftMailboxes`):** mailboxes at Microsoft 365: `src/main/messages/mail/graph.ts` and `microsoft-mailboxes.ts`, `src/renderer/src/screens/settings/*MicrosoftMailboxDialog*`, `tests/main/messages/mail/microsoft-*.ts` and `graph.test.ts`. Channel `mailboxes.signIn`; switch `microsoftMailboxes`, which does nothing without `mailboxes`. The sign-in itself is the email service's (`src/main/email/microsoft.ts`), asked for reading.
