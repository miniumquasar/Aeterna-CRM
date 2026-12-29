# Building a domain: practical notes

Read `ARCHITECTURE.md` and your section of `DOMAINS.md` first. These notes cover the details
the foundation settled while it was being built.

## Setting up a worktree

- Link the main checkout's packages instead of installing again:
  `ln -s /home/user/aterna-crm/node_modules node_modules`. If something fails to resolve
  through the link, run `npm ci` instead (postinstall rebuilds the native SQLite module for
  Electron).
- `npm test` runs vitest under Electron's own Node (`scripts/electron-node.mjs`).
- `npm run gate` (`scripts/gate.mjs`) is a task's check: typecheck, lint with a cache, and the
  tests related to the files that differ from the integration branch (`vitest related`; set
  `GATE_BASE` to compare with another branch). It prints one line for each check (pass or fail,
  the name, the seconds), and a failing check prints only its failing lines. `npm run gate -- --full`
  is a branch's check at its merge: first the two dependency audits by the audit gate, of the
  shipped dependencies and of the whole tree, and the secret scan over every tracked file, the
  commands of `build.yml`'s `checks` job (`node scripts/audit-gate.mjs --omit=dev`,
  `node scripts/audit-gate.mjs` and `node scripts/secret-scan.mjs --all`; TRD §2.7, §9.15; P1.16m),
  whose failing lines name each advisory or file that fails and what to do; an audit needs the npm
  registry and fails without it, whatever npm's own `offline` setting says, which each run
  overrides with `--offline=false` (P1.16q, 7 Dec 2026; until then that setting let both audits
  pass without asking the registry). Then typecheck, lint, the full `npm test` with `--coverage`, held to
  the floors in `vitest.config.ts` (TRD §12.2; P4.3a), the `electron-vite` build and, straight
  after it, the renderer's size budget (`npm run budget`, TRD §12.7; P4.28g), whose failing lines
  name the chunk over its budget, then Semgrep's scan of `src`, `scripts`, `tools` and the root's
  configuration files (`npm run semgrep`, TRD §12.8; P1.16l, P1.16n), whose failing lines name each
  finding and each file in scope it did not scan. The scan needs
  Semgrep CE 1.186.0 on the PATH (`python -m pip install semgrep==1.186.0`, or
  `pipx install semgrep==1.186.0`) and the network, for its rules; without either it refuses, and
  the Full check fails. The plain gate and the pre-commit hook don't run it, or the audits, or the
  scan over every tracked file (the hook scans the staged files). The exit code is 1 when a check
  fails. Type-checking is incremental; its build-info files and the lint
  cache live under `node_modules/.cache/`, which git ignores. `npm run build` and
  `npm run precommit` are unchanged.
- For the smoke test: `npx electron-vite build`, then `npm run smoke` (xvfb is used when there
  is no display); `npm run smoke -- --flows` runs it and then the end-to-end flows in
  `e2e/flows/` (P4.18, TRD §12.3), as CI's `checks` job does on Linux and on Windows (P4.23,
  P4.24). `AETERNA_SMOKE_EXE=<packaged program> npm run smoke` smoke tests a packaged build
  instead, as CI's `windows` job does with `release/win-unpacked/AETERNA CRM.exe` (P4.25, TRD
  §12.3); it stops, changing nothing, on a machine whose own AETERNA CRM folder holds a practice.
  On Linux run it as a user that isn't root: the packaged program is started with Chromium's
  sandbox on, never `--no-sandbox`, and Chromium won't start so as root.
  Never run `playwright install`.

## Handlers and contracts

- Declare each channel in `src/shared/contracts/<domain>.ts` with `kind: 'read' | 'write'`, plus
  `auth: 'public'` or `allowWhenReadOnly: true` where they apply. The contract test fails until
  every declared channel has a handler.
- Classify each new channel for client access (*public*, *no client data* or *client-scoped*, as
  `tests/helpers/access.ts` defines them) in the same commit. A client-scoped channel is
  classified by its fixture, a `proveClientScoping({ … })` table written inline in its domain's
  file under `tests/main/access/`, and takes no entry in `tests/main/access-matrix.test.ts`: it is
  declared, handled and proved in one task (the contract, `src/main/ipc/<domain>.ts` and that
  test file). A public or no-client-data channel is listed in the matrix's `ACCESS`. The pending
  list there is empty since P1.47d and may only shrink, so a client-scoped channel without a
  fixture fails.
- In `src/main/ipc/<domain>.ts`, call `handle('area.verb', (req, ctx) => ...)`. `ctx` gives `db`,
  `actor`, `requireActor()`, `now()`, `emit(event, payload)`, `session` and `log`.
- Validate requests with the helpers in `src/main/ipc/input.ts` (`record`, `requiredText`,
  `optionalDate`, `optionalPence`, `oneOf`, `requiredId`…). For anything a person can fix, throw
  `new UserFacingError(code, 'Plain sentence.', field)`. Any other error becomes `internal`, is
  logged and is never shown.
- Every write calls `recordChange(db, ctx.actor, { action, entity, entityId, clientId, summary, before, after })`
  from `src/main/access/audit.ts` inside the same `db.transaction`. `createTestIpc(db)` fails a
  call when a write channel changes rows without it. Mark a channel `audited: false` only for
  writes like sessions or this PC's preferences. Fields named like password, token or secret are
  never stored; `*_enc` values are stored as a fingerprint; NI numbers, authentication codes,
  recovery words and backup codes are recorded as `[not recorded]`. Never write the `audit_head`
  key in `app_meta` yourself.
- Access: `requireRole(actor, 'manager', 'assign clients')`, `assertClientAccess(db, actor, clientId)`,
  `clientScopeSql(actor, 'c')` (returns `{ sql, params }` to AND into list queries),
  `requirePartnerToDelete(actor, 'an invoice')` for records the practice must keep.
- Sensitive values: `encryptField(value, 'table.column')` and `decryptField(stored, 'table.column')`
  from `src/main/security/field-crypto.ts`. The context string is bound into the encryption.
  Columns are named `*_enc`, with `encryptedCheck()` as their CHECK.
- Settings: `getSetting` / `setSetting` from `src/main/db/settings.ts`. The settings table's
  `"group"` column is a reserved word; quote it in raw SQL.
- Data issues: `raiseIssue`, `resolveIssue`, `resolveIssuesNotIn` (`src/main/access/issues.ts`),
  keyed by `dedupeKey`. Notifications: `notify` and `completeSubject` (`src/main/access/notify.ts`),
  keyed by `subjectKey` and `dedupeKey`.
- External links open only through the allow-list in `src/main/app/external-links.ts` (gov.uk and
  subdomains, ollama.com, bitopi.co.uk, login.microsoftonline.com, `mailto:`, `wa.me`). Ask the
  integrator for another host.
- Every place the main process calls, listens on or hands to the OS is in the egress register,
  `src/main/app/egress.ts`, and a row of `04_TRD.md` §10.1. `tests/main/egress.test.ts` fails on a
  network call, URL or host the register doesn't list for that module: ask the integrator to add
  the destination before the code that calls it.

## Migrations

- One file per migration in `src/main/db/migrations/<range>_<domain>/`, added to that folder's
  `index.ts` array, with ids inside your range (a test enforces this; a shared number is refused).
- Use STRICT tables and the helpers in `src/main/db/sql.ts`: `NOW`, `TIMESTAMPS`, `dateCheck`,
  `boolCheck`, `encryptedCheck`. Money is `INTEGER *_pence`, dates `TEXT`. Reference core tables
  and lower-numbered domains only (`tests/main/migration-rules.test.ts` fails on a foreign key to a
  table a later migration creates). Read `0001_core.ts` before writing SQL against the core tables.
- A migration may set `foreignKeys: 'off'` for a table rebuild; every key is checked before commit.
- Never edit or rename a released migration; write a new one. The same test checks each file listed
  in `tests/fixtures/released-migrations.json` against the SHA-256 it shipped with.
- After every migration, regenerate the schema description and row types in
  `src/main/db/schema.generated.ts` with `UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts`
  and commit it with the migration; never edit it by hand. Without the variable the test fails
  while the file is stale. Each table's row type is `<Table>Row` (`client_contacts` →
  `ClientContactsRow`), also reachable as `Tables['client_contacts']`.

## Background jobs and events

- `registerJob(intervalJob('domain.what', { firstRunAfterMs, everyMs }, (ctx) => ...))` in your
  register function. Jobs start at step 9 and never run in tests. Names are unique.
- Events go in your block of `src/shared/ipc/events.ts`, in both the `ApiEvents` interface and
  the `EVENT_NAMES` table. In the renderer: `useApiEvent(name, fn)` or `onEvent` from `lib/api.ts`.
  Emitting `licence.changed` makes the renderer re-read every query.

## Tests

- `tests/helpers/db.ts`: `createTestDb()` (in memory, every migration, partner, manager and staff
  seeded with `TEST_PASSWORD`), `actorFor(role)`, `addClient(db, {...})`.
- `tests/helpers/ipc.ts`: `createTestIpc(db)` calls channels through the real registry, with
  `signInAs(role)`, `ok()`, `call()` and `auditCount()`.
- Put tests in `tests/main/<domain>/`, `tests/shared/<domain>/` or `tests/renderer/<domain>/`.
  A DOM test starts with `// @vitest-environment jsdom`.
- `tests/renderer/slots.test.tsx` draws every route, settings section, client-file tab and setup
  step, so a placeholder you replace must render without `console.error` under jsdom (stub
  `matchMedia` as that test does if you need it).

## Renderer

- Screens default-export a component taking `{ params }` (`ScreenProps`). Use
  `useApiQuery(channel, req)` and `useApiMutation(channel, { invalidates: [...] })` from
  `@renderer/lib/api`. Every screen that loads data shows `Loading`, `EmptyState` (with the next
  step) or `LoadProblem` (error, `onRetry`). Never touch `window.aeterna` (lint enforces it).
- Navigation: `navigate(id, params, { replace: true })` and `useRoute()` from `stores/router`.
  The person signed in is `useActor()` from `stores/session`.
- Design system: only components from `@renderer/components/ui`; each prop is documented in its
  file. Colours come from Tailwind theme classes only (`bg-surface`, `glass`, `glass-raised`,
  `text-fg`, `text-fg-muted`, `text-fg-subtle`, `bg-accent`, `text-accent-text`, `text-accent-fg`,
  `success`, `warning`, `danger`, `info`, `line`, `chart-1`…`chart-8`). Tailwind's default palette
  is replaced, so `bg-red-500` does not exist. Opacity modifiers use the default scale or an
  arbitrary value like `/[0.12]`. Confirm destructive actions with `useConfirm()` from
  `stores/confirm`; messages with `toast.success()` / `toast.error()` from `stores/toast` (app-wide
  stores, not part of the design system's index; OD-121 (a)).
- Lint: react-hooks v7 recommended rules are errors — no synchronous setState in an effect body,
  no reading `ref.current` during render, no reassigning variables inside JSX map callbacks. The
  renderer cannot import electron, `@main/*` or `node:*`. Shared code imports neither process.
  jsx-a11y's recommended rules are errors on the renderer (P4.12): React's `autoFocus` is
  refused, so a surface marks its first control `data-autofocus` (`lib/focus.ts`). The renderer
  and shared code can't import a Node built-in by its bare name (`fs` as well as `node:fs`), the
  preload imports neither main nor the renderer (P4.14), and an import cycle in `src/main` is an
  error (`tools/lint/import-cycles.mjs`; P4.14, P4.14b).
- Smoke expectations: every route renders an h1 (`PageHeader`) inside `main` and settles any
  `role=status` Loading within 8 seconds, with zero `console.error`; a stat tile stops counting
  within 3 seconds; the made-up client is saved; the client file's tab strip offers *Show more
  tabs*; Settings can be shown from the top; no route's axe scan, in Day or Night, finds a
  violation of impact serious or critical (P4.13) or leaves anything undecided but colour
  contrast (P4.13d; every scan's results in `test-results/smoke/axe.json`, and the pass line
  counts them by rule); and the run doesn't stop (`e2e/smoke.mjs`'s header, TRD §12.3). `clientFile` is visited with
  `clientId=1`, which may not exist: a missing client shows a not-found state without logging.

## Domain-specific hooks

- **design:** keep the CSS variable names in `src/shared/theme/variables.ts`, every component's
  props, and the signatures of `readAppearance()` and `windowColours()`; you may extend the
  `ModeTokens` shape if you update every use. `components/layout/Splash.tsx` is the splash slot
  App.tsx renders over everything (render null when done). Effects levels and Reduce transparency
  are wired through data attributes on `<html>` and `styles/index.css` / `glass.css`.
  What the design system now offers every screen (all from `@renderer/components/ui` unless
  named): `<Amount pence={n} />` for money (tabular, small £, quiet pence, negatives in
  brackets; `whole`, `symbol={false}`, `negative='minus'`); `<Reference label="UTR">…</Reference>`
  or the `ref-figures` class for references (slashed zero), and `tabular` for any column of
  figures; `<GlassBadge tone="success" dot>Paid</GlassBadge>` for a status (never colour a whole
  row); `RadioCards`, `Skeleton`; chart colours from `useTheme().tokens.chart` (8),
  `chartSequential` and `chartDiverging` (5 each), or the Tailwind colours `chart-1…8`,
  `seq-1…5`, `div-1…5` (a series meaning good or bad wears the success / danger tokens);
  soft tints `bg-success-soft` and friends; opaque `bg-surface*` for sticky bars; `font-serif`
  only for page titles, client-file headers and empty-state headlines (PageHeader and EmptyState
  already use it); `data-print="hide"` and `data-print-flow` for print; `<ThemeScope>` from
  `@renderer/theme` to draw a subtree in another palette; `useReducedMotion()` /
  `useFullEffects()` from `@renderer/theme` for anything that animates. The font licences
  (`src/renderer/src/assets/fonts/*-OFL.txt`, sources in `SOURCES.txt`) must be shown in the
  app's notices (release, About).
- **auth:** App.tsx gates on `auth.status`'s `setupNeeded`, `setupComplete`, `signedIn`, `actor`
  and `firmName`; keep those fields. Replace session resolution with `setSessionResolver()` in
  `src/main/ipc/context.ts` (idle sign-out, last-seen times). Sessions are bound to the window and
  end when it closes; open sessions are closed as `app_restarted` at start-up. Settings → Your
  sign-in is `screens/settings/AccountSection.tsx`. Keep the backup domain's `RestoreOffer` that
  SetupWizard renders while `setupNeeded`. `auth.signIn` and `auth.signOut` are `audited: false`.
  What auth offers the other domains. Main process, from `src/main/auth`:
  `requireRecentReauth(ctx, 'print the recovery sheet')` in a protected handler (refuses with
  `{ code: 'forbidden', field: 'reauth' }` unless the password was entered on this window in the
  last 5 minutes); `registerPersonLinkCheck({ id, count(db, userId), describe(n) })` for every
  table whose rows name a person, so removing that person is refused with your records named;
  `registerSetupProbe('recovery' | 'vault' | 'licence' | 'import', (db) => boolean | null)` from
  your register function, so the first-run wizard knows whether your step's work is done (null:
  it doesn't apply); `activePeople(db)`, `readFirm(db)` and `firmName(db)`. Renderer:
  `withReauth()` / `ensureRecentReauth()` from `components/session/reauth.ts` (the dialog is
  already mounted by the shell, through IdleWarning, and by the setup wizard); `PasswordField`
  from `components/session/PasswordField.tsx` for any password or passphrase box; the channel
  `people.directory` for person pickers and `firm.get` for the firm's details.
- **licence:** replace `src/main/licence/gate.ts`, keeping `isReadOnly()` and `licenceHolder()`.
  Fill `startLicence()` in `src/main/licence/startup.ts` (step 5; may return a Promise) and the tool
  in `tools/licence-generator/`. The tool's window, the Licence Desk (`tools/licence-desk/`,
  `04_TRD.md` §12.9), has no licence rules of its own: a new command or option goes in
  `commands.ts`, then in `contract.ts`'s `ACTIONS` as data (its fields and the secret it needs),
  and the window draws it. Its views are presenters (`*View.tsx`); `useDesk.ts` holds the state
  and `desk.ts` is the only file that names `window.desk`. Run it with `npm run desk:start` and
  drive it with `npm run desk:smoke`.
  Others use: `<WriteButton>` (`components/licence/WriteButton.tsx`) for every save button — it stays
  focusable and explains itself while read-only — `useReadOnly()` (`components/licence/useLicence.ts`),
  `<ReadOnlyNote what="add clients" />`, and in the main process `licenceHolder()` and
  `licensedFileName(title, ext, firmName?)` from `src/main/licence/gate.ts` for report, export and
  backup file names. `licence.status` is public. Writes are refused centrally while read-only; mark a
  channel `allowWhenReadOnly` only where the plan says it stays open.
- **clients:** `registerClientDeleteCheck({ id, count, describe })` (records the practice must keep
  block a delete) and `registerClientChangeListener({ id, onChange })` (created, updated, assigned,
  status, services, contacts, registers, deleting — runs inside the change's transaction) from
  `src/main/records/clients`; `liveClientsSql('c')`, `clientViewSql(view, alias)`, `isNoLongerClient`
  and `clientDisplayName` from `@shared/domain/client-status`; reference checks (`checkUtr`,
  `checkVatNumber`, `checkReference(kind, raw)`…) in `@shared/domain/references`; the sealed
  field-crypto contexts `clients.nino`, `clients.ch_auth_code`, `client_members.nino`; the
  `clients.search` channel and `ClientPicker` (`screens/clients/kit/fields.tsx`) for pickers. The
  client file's quick actions open `communications` with `{ clientId, compose: 'email' }` or
  `{ clientId, log: 'call' }` and `tasks` with `{ clientId, new: 'task' }`; the clients route accepts
  `{ assignee: 'me' | 'unassigned' | id, status, type, service, view, search }`.
- **backup:** built. Backups are verified copies of the encrypted database plus every file under
  `dataPaths().documents` (never the key); one automatic backup a day, the newest 14 kept; restore
  is staged and swapped in at the next start by `applyPendingRestore()` before the key is read; a
  lost key file opens the unlock page (`#/unlock`) where the key is typed from the recovery sheet.
  What backup offers the other domains. Main process: `writeFileAtomic(path, data, { mode })`,
  `renameWithRetry`, `removeWithRetry`, `withRetry(fn)` and `isTransientLock(err)` from
  `src/main/system/atomic-write.ts` for every file a domain writes (exports, reports, settings
  files) so Windows' brief locks never leave half a file; `backupPlatform()` from
  `src/main/backup/platform.ts` (`chooseFolder`, `chooseBackupFile`, `chooseSavePath`, `openPath`,
  `renderPdf(html)` for an A4 PDF from HTML in a hidden script-free window, `printHtml(html)`,
  `notify`, `relaunch`; `setBackupPlatform(fake)` in tests) which reports and exports should reuse
  rather than touching `dialog` or `BrowserWindow` themselves; `keyFingerprint(hexKey)` ('4415-DECD')
  from `src/main/security/recovery-sheet.ts`; `recoveryStatus(db, actor, fingerprint)` and
  `sheetSavedFor(db, fingerprint)` from `src/main/backup/recovery.ts`; `backupOverview(db, actor,
  env, now)`, `listBackups(db, env)` and `backupProblem(db, env, now)` from `src/main/backup/service.ts`
  with `backupEnvironment(db)` from `src/main/backup/environment.ts` for Home's and Security's tiles;
  `databaseHealth(db, dataDir)` from `src/main/system/health.ts`; `writeCrashReport(kind, detail)` and
  `listCrashReports()` from `src/main/system/crash-reports.ts`; `statusNotices()` and
  `databaseStatus(db, manager, now)` from `src/main/ipc/system.ts`. Shared: `parseRecoveryKey`,
  `recoveryGroups`, `checkRecoveryGroup`, `normaliseRecoveryText`, `parseBackupTime`,
  `BACKUP_TIME_CHOICES`, `KEEP_AUTOMATIC_BACKUPS` in `@shared/contracts/backup`. Renderer:
  `<Banner tone icon title body actions label onDismiss urgent>` (`components/system/Banner.tsx`)
  is the shell's banner style for any domain's notice; `formatBytes(n)` (`components/system/format.ts`);
  `<RecoveryKeyInput>` and `useRecoverySheet()` / `<RecoverySheetActions>` (`components/recovery/`)
  for Security → Overview's "save or print again"; `<RestoreDialog open onClose mode>`.
  Events: `backup.progressed`, `backup.changed`, `recovery.changed`, `system.statusChanged` (Home and
  Security tiles invalidate on the last three). Notification kind `backup.failed` (managers,
  subjectKey `backup:automatic`). The documents folder is read whole: comms must keep documents
  inside `dataPaths().documents` with stable relative paths so a restore puts them back.
  `tests/renderer/backup/screenshots.mjs` proves unlock-with-sheet and restore-on-a-new-PC in the
  built app (`npx electron-vite build && xvfb-run -a node tests/renderer/backup/screenshots.mjs`).
- **navigation:** the sidebar holds at most 16 entries (OD-67; the brief said 14), which with
  its 32px rows fit the default 1360 × 860 window unscrolled. Activity, Onboarding gaps
  and Practice details have no sidebar entry: insights links to Activity from the bell and
  Home, clients and compliance link to Onboarding gaps from Clients and Home, and Settings →
  Firm details already links to Practice details. All three are in Go to….
- **references:** built. The catalogue of reference types is the clients domain's (`@shared/domain/references`);
  this domain adds to it in `@shared/domain/reference-types` (`ALL_REFERENCE_TYPES`, `referenceTypesFor(scope)`,
  `checkReferenceType(kind, raw)`, `renewalFor`, the authorisation services, statuses, methods and `codeStatusFor`,
  the consent methods, `SECRET_FIELDS`, `loginFlags`, `isGovernmentSignIn`, `passphraseProblem`). What references
  offers the other domains, from `src/main/references/index.ts`: `authorisationsProvided(db, clientIds)` (the
  'signed_64_8' onboarding evidence, registered with compliance), `waitingAuthorisations(db, actor, now)` and
  `authorisationSubjectKey(id)` (Risk's "missing or expiring authorisations"), `practiceIdentifiers(db, now)` with
  each renewal's countdown and `practiceIdentifierSubjectKey(id)`, `vaultStatus(db, actor, now)` / `vaultSetUp(db)` /
  `vaultUnlocked(db, now)` (Security's vault tile), `activeConsent(db, clientId)` / `clientsWithConsent`,
  `lookupReferences(db, actor, { query })` (never a sealed value), and for the import domain the workbook password
  loader: `previewWorkbookLogins(db, actor, { sha256, rows }, now)` (one outcome per row, no password shown, a
  fingerprint), permission in one step through the `vault.recordConsents` channel, then
  `loadWorkbookLogins(db, actor, source, fingerprint, now)` (exactly the preview; `WorkbookLoginRow` in
  `@shared/contracts/references` is a Credentials-sheet row). Notification kinds `references.renewalDue`,
  `references.renewalOverdue` (managers, route `practice`) and `references.authorisationOverdue` (the client's
  assignee, route `clientFile { tab: 'references' }`); event `vault.changed`. Tables: `practice_identifiers`,
  `client_identifiers`, `agent_authorisations`, `vault_keys`, `credential_consents` (kept: no CASCADE),
  `credential_vault`, `credential_secrets`. Renderer kit in `screens/practice/kit.tsx` (`REFERENCE_QUERIES`,
  `VAULT_QUERIES`, `useVaultStatus`, `VaultLine`, `VaultUnlock`, `SecretReveal` with the 30-second clipboard
  clearing, `RenewalBadge`, `AuthorisationStatusBadge`, `CodeStatusBadge`, `LoginFlagBadges`), `VaultPanel`
  (stored logins for a client or the practice), `IdentifierDialog`, `AuthorisationDialog`, `ConsentDialog`,
  `LoginDialog`. `vault.withdrawConsent`, `vault.changePassphrase`, and the looks that only record themselves (`vault.unlock`,
  `vault.reveal`, `references.revealAuthorisationCode`) stay open while read-only; `vault.lock` is a
  read (it changes nothing stored). Screenshots: `npx electron-vite build && xvfb-run -a node
  tests/renderer/references/screenshots.mjs`.
- **compliance:** built. The statutory rules live in `src/shared/domain/deadlines.ts`
  (`DEADLINE_KINDS`, `DEADLINE_KIND_INFO`, `deadlineOccurrences`, `deadlinePeriod`, `dueInWords`,
  `deadlineUrgency`, `HMRC_SUBMISSION_KINDS`), imported from `@shared/domain/deadlines`;
  `@shared/contracts/compliance` passes on only its types, with the contract's own. What compliance offers the other domains, all from
  `src/main/records/compliance/index.ts`: `openDeadlines(db, actor, { withinDays?, assignee?,
  includeOverdue, clientId?, kind?, now? })` is THE open-deadline list (Home, notifications,
  forecast, reports never re-derive it), with `countOpenDeadlines` and `deadlineSummary(db, actor,
  now)`; `regenerateDeadlines(db, clientId, { actor, now }, closed?)` and `regenerateAllDeadlines` (import
  calls these after writing clients without announcing changes; a deadline the rules give is added
  once, when due no more than 31 days ago and due within the year, its period under way (the year in
  progress), or the next of its kind after the latest one filed or not needed, VAT, CIS and MTD within
  the year only, each named in the client's audit entry as `due_within_year`, `period_started` or
  `next_after_closed`; given `closed`, the row a person or HMRC has just closed, its successor is
  added whatever its due date and put back on the worklist if kept as history, P7.28); `deadlineSubjectKey(id)` is the
  notification subjectKey (`deadline:<id>`) that filing completes; `registerDeadlineFactSource({ id,
  supply(db, clientIds, today) })` lets another domain supply a fact the deadline rules use (integrations,
  Companies House's `csMadeUpTo`, `chAccountsNextDue` and `chAccountingReferenceDate`), read once per source for every client `loadFacts`
  loads, with `today` the London day of the deadline read's or recheck's own `now`, the day the
  rules plan to (so a fact that holds only while fresh is judged on that day), and compliance never
  reads the other domain's tables; the last made-up-to date the rules take is the later of the
  supplied `csMadeUpTo` and the period end of the client's latest confirmation statement marked
  filed (`deadlines.markFiled`'s `madeUpTo`, C15.5c), then the workbook's, by
  `confirmationMadeUpTo()`, while `supplied` keeps Companies House's own for the health check; the
  client's VAT number and whether a VAT return is on file, open or filed (`vatNumber`, `hasVatHistory`,
  each given only when present), are record facts no source may supply, and with no running VAT service
  they give the plan problem `VAT_EVIDENCE_WITHOUT_SERVICE` (C6.4, DC-3); the accounts on file
  (`accountsOnFile`: the period ends of ended accounts rows that are filed, from any origin, or were made
  by the rules and not retired) are a record fact too, the anchors `periodsOfAccount()`
  (`src/shared/domain/accounting-periods.ts`) ends a period of account on, so a bare year-end edit keeps
  the ended period and its CT rows and takes the period after it as shortened (`period_change_assumed`,
  in the basis only until C15.30; C15.6, DC-17);
  `registerDeadlineLinkSource({ id, count(db, deadlineIds), describe(n) })` lets another domain say
  which deadlines its records link to (work registers `tasks.deadline_id` from `ipc/work.ts`), so a
  linked row counts as touched and is retired, never deleted, when the rules stop giving it, its
  reason naming the link ("has a task linked to it", C15.3b);
  `registerOnboardingEvidence({ id,
  requirement, provided(db, clientIds) })` lets aml register `aml_check` and references
  `signed_64_8`, with `REQUIREMENTS` and `requirementLabel(key)`. The `deadlines.summary` channel
  (overdue, dueToday, dueThisWeek, dueIn30Days, mine, next) feeds Home's tiles. The deadlines route
  accepts `{ due: 'overdue' | 'week' | 'month' | 'quarter' | 'all', kind, assignee: 'me' |
  'unassigned' | id, search, view: 'done' }`. Renderer kit in `screens/compliance/kit.tsx`
  (`DeadlineStatusBadge`, `DueCell`, `Chip`, `useDeadlineActions`), `DeadlineTable.tsx`,
  `DeadlineDialog.tsx` and `SubmissionDialog.tsx` (takes `clientId`/`clientName`/`clientCode` from a
  client file). The HMRC table is `hmrc_submission_log`, listed on the HMRC screen
  (`screens/compliance/HmrcScreen.tsx`, its log `HmrcTab.tsx`). The AML screen
  (`screens/compliance/AmlScreen.tsx`, its list `AmlTab.tsx`) and the client file's
  `ClientAmlTab.tsx` belong to aml.
- **work:** built. One receivables rule, `computeReceivables(invoices, receipts, today)` in
  `src/shared/domain/money.ts` (drafts and cancelled excluded, credit notes and receipts reduce
  what is owed oldest-first, a credit note against a cancelled or missing invoice counts for
  nothing, marked paid = settled, aged buckets `AGED_BUCKETS`), with
  `invoiceTotals(lines)` and `timeValue(minutes, ratePencePerHour)`. What work offers the other
  domains, from `src/main/records/work/index.ts`: `receivablesSummary(db, actor, now?)` (owed,
  overdue, credit, unbilled WIP, aged buckets, counts) and `invoiceOwed(db, actor, clientId?, now?)`
  for Home, Forecast and Reports — never re-derive money with your own SQL; `clientReceivables`,
  `allClientReceivables`, `unbilledWip(db, actor, clientId?)`, `openTasks(db, actor, opts)`,
  `taskSummary(db, actor, now)` and `taskSubjectKey(id)` (`task:<id>`). Vocabulary in
  `@shared/contracts/work` (`TASK_STATUSES`, `isOpenTaskStatus`, `taskDueWords`,
  `INVOICE_STANDINGS`, `invoiceStanding`, `invoiceNumber`, `parseMinutes`, `formatMinutes`,
  `VAT_RATES`). Renderer kit in `screens/work/kit.tsx` (`WORK_QUERIES` to invalidate after work
  writes, `StandingBadge`, `TaskStatusBadge`, `PriorityBadge`, `TaskDueCell`, `ClientCell`,
  `ClientFilter`, `useToday`); `TaskTable` + `useTaskStatus` (mark done with Undo) for Home and
  Calendar lists; `TaskDialog`, `InvoiceDialog`, `ReceiptDialog` and `WipDialog` open with a
  prefill (`{ clientId, deadlineId, invoiceId }`). Route params: `tasks` `{ clientId, assignee,
  view, new: 'task', deadlineId, task }`, `billing` `{ tab: 'invoices' | 'receipts' | 'owed',
  invoice, new: 'invoice' | 'receipt', clientId }`, `wip` `{ clientId, view, new: 'wip' }`.
  Invoice numbers are taken on issue from billing settings and never reused; `invoices.savePdf`
  and `invoices.print` go through `backupPlatform()`. Tables: `tasks`, `invoices`,
  `invoice_lines`, `receipts`, `wip_entries`.
- **aml:** built. From `src/main/records/aml/index.ts`: `amlSummary(db, actor, now)` (reviews
  overdue, due soon, no check, high risk, not verified) for Home and Risk; `standingFor(latestCheck,
  checks, today, noLonger)` and `retentionFor(client, today)` are the one AML standing and
  retention rule; `cddProvided(db, clientIds)` (Risk's "missing AML" reason); `reviewSubjectKey
  (clientId)` (`aml:review:<id>`), notification kinds `aml.reviewDue` / `aml.reviewOverdue` with
  route `clientFile { clientId, tab: 'aml' }`; `SEALED_ID_NUMBER` (`aml_checks.id_number`) is the
  field-crypto context; `issueTarget(entity, entityId, clientId)` and `issueSummary(db, actor,
  now)` for Home's *Data issues* status line; `auditPage`, `checkAuditChain`, `exportAuditCsv`, `changesOf`
  (Security's overview shows the chain result and fingerprint). `csvCell`, `csvLine` and `CSV_BOM`
  in `src/main/records/aml/csv.ts` make Excel-safe cells for any export. Shared words in
  `@shared/contracts/aml` (`fieldWords`, `entityWords`, `actionWords`, `auditWho`, `fingerprintOf`,
  `RISK_LEVELS`, `CDD_OUTCOMES`, `reviewDateFor`, `retentionEndsOn`, `amlStateFor`). Renderer kit
  in `screens/aml/kit.tsx` (`AmlStateBadge`, `RiskBadge`, `IssueStatusBadge`, `SeverityBadge`,
  `SealedIdNumber`, `AML_QUERIES`, `ISSUE_QUERIES`), `AmlCheckDialog`, `IssueDialog` and
  `IssuesTable` (`BulkBar`, `WaiveDialog`, `useIssueActions`). Routes: `issues` `{ view, severity,
  source, search, clientId }`, `aml`, `security { tab: 'audit' }`, client-file
  tabs `aml` and `issues`. Tables: `aml_checks`; `data_issues` gained `note`, `status_by`,
  `status_at`. A `GlassModal` taller than the window now scrolls from its top (Dialog centres with
  auto margins), so long forms need no inner scroll of their own.
- **comms:** built. From `src/main/records/comms/communications.ts`: `commsSummary(db, actor, now)`
  (open, due today and overdue follow-ups, mine, recent) and the `comms.summary` channel for Home;
  `followUpSubjectKey(id)` (`followup:<id>`), notification kinds `comms.followUpDue` /
  `comms.followUpOverdue` with route `communications { clientId }`, for whoever looks after the
  client (P1.46a; core `handOverSubject()` in `src/main/access/notify.ts` marks done a notice
  about a subject raised for anyone else); `recordMessage` /
  `settleMessage` to record a message another domain sends. `sendEmail(db, actor, input,
  { platform: commsPlatform() }, now)` and `emailStatus(db, actor)` in `src/main/email/service.ts`
  for any domain that emails (About's support form, invoices by email). Templates:
  `mergeContext`, `mergeTemplate`, `suggestTemplates` in `src/main/records/comms/templates.ts`;
  `fillMergeFields`, `unfilled`, `MERGE_FIELDS`, `DEFAULT_TEMPLATES`, `whatsappNumber`,
  `whatsappLink` in `@shared/domain/comms` (`DEFAULT_TEMPLATES` is written out in
  `@shared/contracts/comms`, where the released migration 0801 imports it, and handed on by the
  domain module). Documents: `countDocuments(db, clientId)`,
  `listDocuments`, `folderFor`, `absolutePath`, `isInside`, `opensDirectly` in
  `src/main/records/comms/documents.ts` (files live under `dataPaths().documents/<client code>/`).
  `commsPlatform()` / `setCommsPlatform(fake)` (`src/main/records/comms/platform.ts`) wraps
  chooseDocuments, openPath, showInFolder, openExternal (mailto, wa.me), openBrowser and the
  clipboard. Renderer: `ComposeDialog({ clientId, mode, templateKey })`, `LogDialog`, `Timeline`,
  `ClientConversation` in `screens/comms/`; `COMMS_QUERIES`, `useEmailStatus`, `MergeFieldPicker`,
  `StatusBadge`, `FollowUpBadge` in `screens/comms/kit.tsx`. Route params: `communications
  { clientId, compose: 'email' | 'whatsapp', log: 'call' | 'meeting' | 'note', tab: 'templates' }`;
  client-file tabs `communications` and `documents`. Tables: `communications`, `email_templates`,
  `documents`.
- **analytics:** built. Risk, Forecast, Reports and Security → Overview read the owning domains'
  helpers (openDeadlines, allClientReceivables, the AML standing, the onboarding gaps, backupOverview,
  the licence status, checkAuditChain), so every figure matches the screen it links to. What
  analytics offers the other domains, from `src/main/records/analytics/index.ts`:
  `registerRiskReasonSource({ id, reasons(db, clientIds, now) })` adds reasons to each client's
  risk score — integrations registers Companies House red flags (codes `ch_strike_off`, `ch_status`,
  `ch_accounts`, `ch_confirmation`), references its authorisations (`authorisation_missing`,
  `authorisation_expired`, `authorisation_expiring`) — each reason `{ clientId, code, points, label,
  target? }` with points on the `RISK_POINTS` scale (`@shared/contracts/analytics`) and a target
  `{ route, params?, label }`; one reason per code per client, the higher points winning, so a
  source's `ch_status` supersedes the client record's. `registerVaultStatusSource((db, actor, now)
  => SecurityVaultTile | null)` lets references describe the vault on Security → Overview (until
  then the tile says it isn't set up yet). `riskReport`, `forecast`, `practiceReport` and
  `securityOverview` give the figures behind each screen (for Home's tiles or the assistant's
  briefing). Renderer: the chart kit in `screens/forecast/charts/` (`ColumnChart`, `StackedBars`,
  `HeatTable`, `FiguresToggle`, `FiguresTable`; `scale.ts` for `niceScale`, `compactPounds`,
  `heatFill`) draws in the theme's tokens for any screen that needs a chart. Forecast keeps
  `<AssistantBriefing subject={{ kind: 'forecast' }} />`. Exports (`risk.exportCsv`,
  `reports.exportPdf`) stay open read-only and are audited.
- **cross-domain:** `src/main/app/cross-domain.ts`, registered by `registerAllHandlers()` after every
  domain, is where domains built side by side meet: Risk reads Companies House red flags
  (integrations) and agent authorisations past or within a week of expiry (references), and
  Security → Overview's vault tile reads `vaultStatus` (references). Each domain keeps its own
  rule; the bridge only translates shapes.
- **integrations:** built. Companies House and the local assistant, all re-exported from
  `src/main/integrations/index.ts`. Risk: `companiesHouseRiskReasons(db, clientIds)` alone
  (strike-off, not active, accounts or confirmation statement overdue at Companies House,
  insolvency history, number not found), each reason a code, a label and a route to the client's
  Companies House tab, with no points: `cross-domain.ts` scores them from `RISK_POINTS` and adds
  them to analytics' registry, the only one (P2.28, P2.28a). Deadline facts: `COMPANIES_HOUSE_FACT_SOURCE` (`companies-house/facts.ts`,
  `companiesHouseDeadlineFacts(db, clientIds, today)`), registered with compliance's
  `registerDeadlineFactSource` from `registerIntegrationsHandlers()`, gives each client whose company
  was checked the last made-up-to date (`csMadeUpTo`), the accounts next due date
  (`chAccountsNextDue`) and the accounting reference date (`chAccountingReferenceDate`, `{ month, day }`
  from the profile kept), each only while the check is under 30 days old on the London day the rules
  plan to (`companiesHouseFresh`), and nothing for a company the last check didn't find; a check that
  couldn't reach Companies House keeps what was read before. Activity: `listChanges(db, actor, { days?, clientId?, redFlagsOnly? }, now)`,
  `companyStateFor(db, companyNumber)`, `watchCounts(db)`, `companiesHouseWatch().status()` /
  `.checkNow()` / `.companiesChanged()` (import calls the last after writing clients);
  notification kind `companiesHouse.redFlag`; events `companiesHouse.changed`,
  `companiesHouse.checkProgressed`, `assistant.pullProgressed`. `companyNumber(value)` in
  `@shared/contracts/integrations` is the one normaliser. The assistant: `forecastContext`,
  `clientContext` (`assistant/context.ts`) and `withholdIdentifiers(text, references)` /
  `referencesOf(db, clientId)` (`assistant/redact.ts`), the one redaction rule for anything that
  must never carry a tax reference. Renderer: `<AssistantBriefing subject={{ kind: 'forecast' |
  'client', clientId }} />` renders null until the assistant is ready; kits in
  `screens/assistant/kit.tsx` and `screens/companies-house/kit.tsx`. Routes: `assistant
  { conversation, clientId }`, `settings { section: 'companiesHouse' | 'assistant' }`,
  `clientFile { tab: 'companiesHouse' }`. Unpackaged builds honour
  `AETERNA_COMPANIES_HOUSE_BASE` and `AETERNA_OLLAMA_PORT` for stand-ins; an installed app
  never reads them.
- **release:** built. `npm run dist:win:linux` builds the unsigned Windows x64 installer on Linux
  (stages a copy, fetches the win32 prebuild of the native module, packages with electron-builder,
  proves the fuses, architecture and unpacked `.node`, writes `SHA256SUMS.txt`); `npm run dist:win`
  on a Windows runner; `npm run icons` regenerates `build/icon.*` from `build/icon.svg`;
  `release:checksums`, `release:tamper-check`. Fuses are electron-builder's `electronFuses`.
  The tamper check asks a packaged copy its start-up probe (`src/main/app/startup-probe.ts`:
  `--aeterna-startup-probe=<token>` is answered with one line before step 1, and the app stops), so
  it opens no data folder. Check a packaged copy that way, never with `AETERNA_DATA_DIR`: an
  installed copy ignores it and would use the PC's own data folder.
  The menu is `src/main/release/menu-template.ts`; the offline spelling checker is
  `src/main/release/spellcheck.ts` (called in start-up step 8). About lives in `screens/about/`
  with `guides.ts` (`GUIDES`, `WHATS_NEW`: add a release at the top when the version changes) and
  `support.ts`. Docs: INSTALLING, RELEASING, USER-GUIDE, ADMIN-GUIDE, `docs/legal/` drafts.
  Only `dependencies` are packed, so a package the main process loads must not sit in
  devDependencies. Problem reports emailed to support (the earlier build's `problem-report`)
  are not ported yet.
- **insights:** built. Raise a notification with core `notify()` (`src/main/access/notify.ts`), naming
  its `subjectKey` so `completeSubject()` marks it done once that is dealt with, and `kind` as
  `<area>.<what>` (`aml.reviewDue`, `backup.failed`): the bell, the list, toasts and desktop
  notifications follow by themselves — the notifier (`src/main/services/notifier.ts`) announces
  anything raised since its last five-minute tick, and `notificationGroup(kind)` in
  `@shared/contracts/insights` files it under Deadlines, Tasks, Follow-ups, AML, Backups and licence
  or People by the area. Deadline and task notices are the scheduler's (`src/main/services/scheduler.ts`:
  `refreshNotifications(db, now)`, once each, overdue replacing the first, a summary for many, nobody's
  routed to managers); `notification_seen` remembers what was told. From `src/main/records/insights`:
  `notificationCounts`, `listNotifications`, `audiencesOf`, `practiceSettings` / `personalSettings`
  (the `notifications` settings group), `homeSummary(db, actor, now, liveFacts)`, `recentActivity`,
  `activityDay`, `activityHealth`, `calendarRange`. Events: `notifications.changed` (the bell re-reads),
  `notifications.raised` (toasts), `notifications.openRequested` (a desktop notification was clicked).
  Renderer: `NotificationItem` and `NOTIFICATION_QUERIES`, `openNotification`, `groupNotifications`,
  `useBellStore` in `components/notifications/`. Routes: `activity { tab: 'today' | 'notifications' }`,
  `calendar { month: 'YYYY-MM', day: 'YYYY-MM-DD', view: 'week' }`; Settings → Notifications is
  `section: 'notifications'`. Channels: `home.summary`, `activity.day`, `activity.health`,
  `notifications.*` (list, count, refresh, markRead, markDone, reopen, settings, saveSettings),
  `calendar.range`. Table: `notification_seen`.
- **import:** built. From `src/main/import/index.ts`: `importDone(db)`, `importStatus(db, actor)`,
  `listImportBatches(db)`, `catalogue(db, actor)` and `readRegister(db, actor, query)` (the data
  explorer, scoped to the person), and the pipeline (`previewImport`, `commitPreviewed`,
  `undoImport`, `describeFile`, `workbookLogins`). The data dictionary is
  `@shared/contracts/import-dictionary` (`DICTIONARY_TABLES`, `tableSpec`, `columnLabel`,
  `columnTreatment`): every table must be described there or `tests/main/import/explorer.test.ts`
  fails, so a new migration adds its table's entry. Passwords from the workbook go only to the
  vault, through the references domain's loader. Imported deadlines have origin `imported` and
  compliance's regeneration leaves them alone. A commit or undo tells the Companies House check
  its companies changed. A fabricated workbook for tests and screenshots: `tests/fixtures/workbook.ts`
  (`npx electron-vite build && xvfb-run -a node tests/renderer/import/screenshots.mjs`).
