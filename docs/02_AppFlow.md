# 02 — Application flow

The screen-by-screen state machine of AETERNA CRM: how the process starts, how the window decides what to show, every route, its states and transitions, and the dialogs that change stored data.

> **Status of this document.** Specification, reverse-engineered from the code on branch `docs/spec-driven-baseline` (the last pass then: 19, on `17f12eb`; later passes are in `docs/PASSES.md`); §11.18's passwords row follows P3.94a (`758d029`, `bf2609b`), brought in line on 1 Nov 2026 (P1.16b); §11.1 and the diagram follow P3.94f (`189cacf`) and P3.94p, brought in line on 22 Nov 2026 (P3.94s); §11.20's *Actions* row and §11.22's *Empty* row were completed on 2 Nov 2026 (P3.94y) with a bar and a line the code already drew at `8a01ebf`. The HMRC and deadline screens and flows (§3.4's HMRC job, §11.6's windows and badges, §11.17a, §12.1, §13.2's additions and §13.6 to §13.11, §14's HMRC notices) were added on 10 Nov 2026 (P8.102) from 07 §30 and §36: what the code already does is *current*, with its file; the rest is *target*. Every statement names the file it comes from. Where the code falls short of a production standard the requirement is written as a **target** and marked **GAP-AF-nn**; the consolidated register is in §15.
>
> `docs/ARCHITECTURE.md` (the build contract), `docs/BUILDING.md` (per-domain helpers) and `docs/DOMAINS.md` (the 15 domains and ownership) remain the detailed references until they are folded into the numbered documents. This document does not repeat them; it points to them.

**Status vocabulary used in every table**

| Value | Meaning |
|---|---|
| current | The code does this today (file cited). |
| target | Required for production; not in the code. |
| gap | The code does something, but short of the target; a GAP-AF number says what is missing. |

---

## Contents

1. [Personas and roles](#1-personas-and-roles)
2. [Where access is enforced (no RLS, no CORS)](#2-where-access-is-enforced-no-rls-no-cors)
3. [Process start-up: the nine steps](#3-process-start-up-the-nine-steps)
4. [The window's root gate](#4-the-windows-root-gate)
5. [First-run setup wizard](#5-first-run-setup-wizard)
6. [Authentication and the session](#6-authentication-and-the-session)
7. [Licence and the read-only state](#7-licence-and-the-read-only-state)
8. [The signed-in shell](#8-the-signed-in-shell)
9. [Top-level navigation map](#9-top-level-navigation-map)
10. [Route catalogue](#10-route-catalogue)
11. [Per-route detail](#11-per-route-detail)
12. [Settings sections](#12-settings-sections)
13. [Dialogs that change stored data](#13-dialogs-that-change-stored-data)
14. [Notifications and the bell](#14-notifications-and-the-bell)
15. [Error handling and the GAP register](#15-error-handling-and-the-gap-register)

---

## 1. Personas and roles

| Persona | Who | Where in code | What they reach |
|---|---|---|---|
| Partner | A partner at a small UK accounting practice | `src/shared/domain/roles.ts` (`ROLES`, rank 3) | Everything. Only role that sees Import, Settings → People, Vault and Import sections, deletes kept records, restores backups, prints the recovery sheet. `ROLE_DESCRIPTIONS.partner` in `src/shared/contracts/auth.ts`: "Everything, including people, importing the workbook, setting up the vault and deleting kept records". |
| Manager | A manager at the practice | `roles.ts` (rank 2) | Every client; Forecast, Reports, Security, Data explorer; most settings; enters licence keys and uses the vault on a client's References tab and Practice details (OD-5 (a)). `ROLE_DESCRIPTIONS.manager`: "Every client and the practice’s work; assigns clients, changes most settings, enters licence keys and uses the vault". |
| Staff | A member of staff | `roles.ts` (rank 1) | The clients assigned to them and those clients’ records. `ROLE_DESCRIPTIONS.staff`. |
| Vendor | Bitopi, who issues the yearly licence keys. The code names the vendor only as `Bitopi` (`src/shared/product.ts`); the legal entity (given in the brief as Bitopi Services Limited) is not recorded in the repository, so it is unverified here (`docs/01_PRD.md` GAP-01) | `tools/licence-generator/` (never shipped in the app: `electron-builder.yml` `files` lists only `out/**/*`, to which electron-builder adds `package.json` and the production `node_modules`) | Not a user of the app. Reaches the app only through a signed key typed or pasted on the Licence screen (§7). |

`roleAtLeast(role, minimum)` (`roles.ts`) is the only comparison: partner ≥ manager ≥ staff. A route's `minRole` (`src/renderer/src/navigation/routes.ts`) and `canOpen()` (`src/renderer/src/navigation/nav.ts`) use it.

---

## 2. Where access is enforced (no RLS, no CORS)

AETERNA CRM is an offline Electron app with one SQLite (SQLCipher) database and no web server. Web-centric controls map to it as follows.

| Web control | Equivalent here | Where | Status |
|---|---|---|---|
| Row-Level Security | None: SQLite has no RLS engine. Data scope is enforced in the main process by `requireRole`, `assertClientAccess`, `clientScopeSql` and `requirePartnerToDelete` | `src/main/access/policy.ts` | current |
| API gateway / middleware | The IPC registry: channel exists → session bound to the calling window → `unauthenticated` unless `auth: 'public'` → `read_only` for writes unless `allowWhenReadOnly` → handler → `UserFacingError` or `internal` | `src/main/ipc/registry.ts` (`dispatch`) | current |
| Session cookie / token | None in the renderer. The session is resolved from the sending window (`resolveActor(db, senderId, now)`) | `src/main/ipc/registry.ts`, `src/main/ipc/context.ts` | current |
| CORS / origin check | `isTrustedSender`: only the top frame of the exact app page may call IPC; anything else gets `forbidden` "That request didn’t come from AETERNA CRM itself, so it was refused." | `src/main/index.ts` step 6, `registry.ts` | current |
| Allowed endpoints | The preload exposes one bridge, `window.aeterna` = `{ invoke, on, addDropped, info }`, and refuses any channel not in `CHANNELS` or event not in `EVENTS`; `addDropped` alone may send the paths of dropped files (04_TRD §5.6) | `src/preload/index.ts` | current |
| Content-Security-Policy | `default-src 'self'; script-src 'self'; … object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'` | `src/renderer/index.html` | current |
| Outbound links | Allow-list: `mailto:`, `https://wa.me/`, and HTTPS to `gov.uk`, `ollama.com`, `bitopi.co.uk`, `login.microsoftonline.com` and their subdomains; no credentials or ports in the URL | `src/main/app/external-links.ts`, applied by `openExternalIfAllowed` in `src/main/app/window.ts` | current |
| Navigation | In the main window, `will-navigate` to anything but the app page is prevented and the URL is handed to `openExternalIfAllowed` (opened in the OS only if allow-listed); `will-redirect` off the app page is prevented; new windows denied (`setWindowOpenHandler`, same allow-list); webviews refused. Every other page (error window, PDF window) may not navigate at all | `src/main/app/window.ts:141-153`, `src/main/index.ts:192-198` (`web-contents-created`) | current |

**Rule.** A route's `minRole` is a renderer convenience that hides screens. It is not a security boundary: the main process re-checks in each handler or service (for example `requireRole(ctx.actor, 'partner', 'restore a backup')` in `src/main/ipc/backup.ts`; `partnerOnly(ctx.actor)` before `people.resetPassword` in `src/main/ipc/auth.ts`).

---

## 3. Process start-up: the nine steps

Source: `src/main/index.ts`, `src/main/startup/steps.ts` (`StartupRunner(9)`), `src/main/startup/database.ts`, `src/main/backup/startup.ts`, `src/main/backup/unlock-window.ts`, `src/main/startup/error-window.ts`. Each step is logged to `logs/startup.log` in the data folder ("step n/9 name: started / done in … ms / FAILED after … ms" with the stack).

```mermaid
stateDiagram-v2
    [*] --> S1
    state "1 Single-instance lock and app ID" as S1
    state "Second copy closes, first copy focused" as Second
    state "2 Data folder" as S2
    state Step3_Database {
        [*] --> PendingRestore
        state "Staged restore swapped in (if any)" as PendingRestore
        state "Key file read or created" as KeyFile
        state "Open: probe, quick_check" as OpenDb
        state "Unlock window at #/unlock" as Unlock
        state "Damaged file set aside, new database" as SetAside
        state "Migrations, abandoned sessions closed" as Migrate
        PendingRestore --> KeyFile
        KeyFile --> OpenDb: key read or created
        KeyFile --> Unlock: key file missing or unreadable
        OpenDb --> Unlock: wrong key
        Unlock --> OpenDb: key from recovery sheet
        OpenDb --> SetAside: opens but fails quick_check
        SetAside --> Migrate
        OpenDb --> Migrate: opens and passes
        Migrate --> [*]
    }
    state "4 Conversion of older sealed values" as S4
    state "5 Licence" as S5
    state "6 Handlers and IPC registry" as S6
    state "7 Wiring report" as S7
    state "8 Main window" as S8
    state "9 Background jobs" as S9
    state "Start-up error window" as ErrorWin
    state "Renderer root gate (section 4)" as Gate
    S1 --> Second: lock refused
    Second --> [*]
    S1 --> S2: lock granted, app ready
    S2 --> Step3_Database
    Step3_Database --> S4
    S4 --> S5
    S5 --> S6
    S6 --> S7
    S7 --> S8
    S8 --> S9
    S9 --> Gate
    S2 --> ErrorWin: step throws
    Step3_Database --> ErrorWin: step throws or unlock window closed
    S4 --> ErrorWin: step throws
    S5 --> ErrorWin: step throws
    S6 --> ErrorWin: step throws
    S8 --> ErrorWin: step throws
    S9 --> ErrorWin: step throws
    ErrorWin --> [*]: window closed, app quits
```

### 3.1 Steps and what each failure shows

| Step | What it does (code) | On failure | Status |
|---|---|---|---|
| 1 Single-instance lock and app ID | `app.requestSingleInstanceLock()`; `setAppUserModelId(APP_ID)`; a second launch restores and focuses the existing window (`second-instance`) | Not a failure: "Another copy is already running; this one closes." is logged and the second process quits. | current |
| 2 Data folder | `dataPathsFor(resolveDataRoot(appData))` (or `AETERNA_DATA_DIR`), folders made, log attached, crash reports started; data from earlier builds is left in place with an info start-up notice | Start-up error window. | current |
| 2 Data folder: pointer and lease | After the `AETERNA_DATA_DIR` override, `resolveDataRoot` reads the pointer `<appData>\AETERNA CRM\data-location.json` (`{ version: 1, root }`; absent → the default root). In the root, `data-lease.json` (`{ version: 1, pc, user, since, heartbeat }`) is written, refreshed every minute and removed at exit. On a network root (UNC path or mapped drive) the database opens with `wal: false` and `synchronous = FULL`; local roots keep WAL. The key file stays on this PC (OD-26 a) | A fresh lease held by another PC (heartbeat under 3 minutes) opens the **In use on another PC** window (`#/in-use`, like `#/unlock`, §3.2): the PC, the person and since when; **Try again**, **Take over** (only when the lease is stale or its file can’t be read, after a confirmation, §13.5), **Quit**. Quit or closing the window ends start-up without the error window. The window declares no channel: what the page shows, and the choice made, travel in its address (`src/shared/in-use.ts`; `04_TRD.md` §5.8), and each choice is checked against the lease as read again, so a fresh lease is never taken over. One PC at a time, never two at once (07 §15.3). On a network folder the window shows the strict lease's lock (`data-lease.lock`: the PC, the person and since when, no heartbeat), and its states change in place as the lock's counter is watched (07 §58.2 item 4, §62 row 5): *fresh* (the counter moved) as above; *checking* (the counter hasn't been seen to move) says "Checking whether *PC-NAME* (Jane) is still using the folder…" with since when and a busy indicator, and offers **Try again** and **Quit** but no **Take over**, for up to 75 seconds of this PC's steady clock; then *stale* ("hasn't been heard from for over 75 seconds"), which offers **Take over** with the same confirmation, or *fresh* again. A Take over agreed to goes ahead only while the page still shows that holder's lock as stale. | current for the pointer (P6.1), the lease and the in-use window (P6.2, P6.3–P6.3b; `src/main/startup/in-use-window.ts`, `src/renderer/src/components/in-use/`) and the journal mode (P6.2a); the network folder's *checking* state is built and unused until the `networkFolders` switch (P6.3c, P6.3d; P9.59); the key file staying on this PC is target (P6.5, OD-26 a). 07 §15.3, §15.5–§15.6, §58.2; OD-25 |
| 3 Database | `openPracticeDatabase()` → `applyPendingRestore` → `loadOrCreateDatabaseKey` → `openDatabase` (probe, `quick_check`, set-aside rules) → `initFieldCrypto(key)` → `migrate(MIGRATIONS)` → `closeAbandonedSessions` (`src/main/index.ts:104-120`, `src/main/startup/database.ts`) | Key problems (`missing_key`, `unreadable_key`, `wrong_key`) open the **unlock window** first (§3.2). Anything else, or the unlock window closed without a key, goes to the start-up error window with the `PlainError` message (`DatabaseOpenError`, `KeyFileError`, `MigrationError` in `src/main/db/`). `DatabaseOpenError.reason` is one of `wrong_key`, `busy`, `orphaned_log`, `set_aside_failed`, `invalid_key`, `create_failed` (`src/main/db/connection.ts`). | current |
| 4 Conversion of older sealed values | `runConversions(getDb(), …)` once | Start-up error window. | current |
| 5 Licence | `startLicence({ db, paths, log, now })` | Start-up error window. | current |
| 6 Handlers | `registerAllHandlers()`; `installIpc(ipcMain, …, { isTrustedSender })` | Start-up error window. | current |
| 7 Wiring report | Logs any channel in `CHANNELS` without a handler ("n of m channels have no handler: …") | Never stops start-up; the gap is only logged (and fails tests, `tests/contract.test.ts`). | current |
| 8 Main window | Offline spell-check, app menu, permission handlers (only `clipboard-sanitized-write` allowed), `createMainWindow()` with the saved theme's background | Start-up error window. | current |
| 9 Background jobs | `startJobs()`; logs "jobs started: …" | Start-up error window. | current |

**The start-up error window** (`src/main/startup/error-window.ts`): a script-less `data:` page titled "AETERNA CRM couldn’t start". The message is the `PlainError`'s own sentence, otherwise "Something unexpected stopped start-up (step N: name). The start-up log says what happened." It then shows "What happened is written in the log:" with the log path (or "The log couldn’t be written, so the details are only in this message."), and "Close this window to quit. If you need help, contact info@bitopi.co.uk or 07555 221010." Closing it quits the app. If even that window can't be made, `dialog.showErrorBox` is used.

### 3.2 Unlock window (`#/unlock`)

Opened by `recoverDatabaseKey` (`src/main/backup/startup.ts`) through `openUnlockWindow` (`src/main/backup/unlock-window.ts`) before the IPC registry exists. It loads the app's own page at `#/unlock`; `App.tsx` renders `components/recovery/UnlockApp.tsx` instead of the gate. The window answers only `unlock.status`, `unlock.submit` and `unlock.quit`, only from itself; anything else gets `unavailable` "AETERNA CRM is waiting for the practice database to be unlocked."

| State | Shown | Trigger out |
|---|---|---|
| Loading | `Loading` "Opening…" | `unlock.status` resolves |
| Error | `LoadProblem` "The unlock page couldn’t start" with Try again | Try again |
| Nothing to unlock | `EmptyState` "Nothing to unlock" — "The practice database is open. Close this window and carry on in AETERNA CRM." | — |
| Asking | Heading "Unlock the practice database", the reason (`WHY[problem]`: "The database key file is missing" / "…is damaged" / "…holds the wrong key"), the recovery key in groups (`RecoveryKeyInput`), buttons **Close AETERNA CRM** and **Unlock** (Enter submits) | Unlock → `unlock.submit`; a group with a bad check character is named (`field: 'group<n>'`) |
| Unlocked | `EmptyState` "Unlocked" with the key fingerprint, "AETERNA CRM is opening." The window closes after 1.5 s; start-up continues at step 3 | automatic |
| Quit | Close AETERNA CRM or closing the window resolves `null`; start-up stops with the original plain explanation | → start-up error window |

On success a start-up notice says "The practice database was unlocked with its recovery sheet, and its key file written again. …" (shown later by the database status banner, §8.3).

### 3.3 After start-up

| Event | Behaviour | Source | Status |
|---|---|---|---|
| Renderer process crashes | Reloaded, at most 3 times in a minute (`MAX_CRASHES_PER_MINUTE`); then a plain page "AETERNA CRM stopped" — "AETERNA CRM’s window stopped working several times in a minute, so it hasn’t been reopened. Everything saved before then is safe. …" | `src/main/app/window.ts` | current |
| Window's page destroyed (the window closed) | The window's session is ended (`endSessionForSender`). A renderer crash is not this path: it reloads the same page (row above) | `wc.on('destroyed')` in `src/main/app/window.ts`; `onPageGone` in `src/main/index.ts` step 8 | current |
| Window hangs | On `unresponsive` it is logged and a crash report written at once. If the page is still stuck 10 s later (`HANG_ASK_DELAY_MS`) a message box, "AETERNA CRM has stopped responding", offers **Wait** / **Reload**; Wait asks again after another 10 s, Reload stops the page's process so the crash row above loads it again. On `responsive` it is logged and an open question closes | `watchForHang` in `src/main/app/window.ts`; `onPageHung` in `src/main/index.ts` | current (P2.5) |
| Quit | `stopAssistantDownloads`, `stopJobs`, `closeDb` on `will-quit` | `src/main/index.ts` | current |

### 3.4 Background jobs started at step 9

Registered by each domain with `registerJob()` (`src/main/jobs.ts`); never run in tests.

| Job | Interval (first run / every) | Effect on screens | Source |
|---|---|---|---|
| `auth.idleSignOut` | 30 s / 30 s | Ends idle sessions; emits `session.ended { reason: 'idle' }` | `src/main/auth/sessions.ts` |
| `insights.notifications` | 5 s / 5 min | Raises notifications; `notifications.raised` / `notifications.changed` | `src/main/services/notifier.ts`, `src/main/ipc/insights.ts` |
| `licence.clock` | 20 s / 5 min | Seals the latest time seen; emits `licence.changed { readOnly }` when what the screens show changes | registered `src/main/ipc/licence.ts:66`; tick in `src/main/licence/reminders.ts` |
| `licence.reminder` | 90 s / 60 min | One desktop notification a day from 30 days before the end and through grace; an in-app notification to the `managers` audience, which partners also receive (`src/main/records/insights/notifications.ts:36-37`) | registered `src/main/ipc/licence.ts:67`; tick in `src/main/licence/reminders.ts` |
| `backup.daily` | 60 s / 5 min | Scheduled backups; `backup.changed` | `src/main/ipc/backup.ts` |
| `system.health` | 30 s / 60 s | Database health; `system.statusChanged` | `src/main/ipc/system.ts` |
| `compliance.deadlines` (`DEADLINE_CHECK`) | 60 s / 6 h | Regenerates deadlines and records when it finished (`compliance.deadlineCheck.lastRunAt`, C6.18d) | `src/main/ipc/compliance.ts:58` |
| `integrations.hmrcSync` (`HMRC_SYNC_JOB`) | 2 min plus 0–10 min from a hash of the device id (OD-66) / 1 h; looks never overlap, and the sync ledger refuses a second look on the same database | Looks at HMRC for the clients due (over 4 h since their last good sync; at start, a catch-up of everything over 1 h old when the last completed look is over an hour old or was interrupted); with no client due, gives at most 50 VAT clients a London day their first-connection history. A filed VAT row of a connected client is checked again at 07:30 on the next working day, an Income Tax row 65 min after it was marked filed, then daily until HMRC shows it received and for 5 working days past the filing grace (compliance's filed listener `integrations.hmrcAfterFiling` only wakes the schedule). Notes the minutes the app is open each London day (`app_meta` `hmrc_open_minutes`) for the staleness thresholds of 07 §29.8. Emits `hmrcSync.progressed` and `hmrcData.changed`; after every look it starts, the `hmrc.syncFinished`, `hmrc.changesHeld`, `hmrc.reconnect` and `hmrc.stale` notices (§14). Nothing runs until a connection exists | registered `src/main/ipc/hmrc.ts:1784` (`registerHmrcHandlers`); schedule `src/main/integrations/hmrc/sync/schedule.ts`; one look `sync/service.ts` |
| `aml.reviews` (`REVIEW_CHECK`) | 120 s / 12 h | AML review notices | `src/main/ipc/aml.ts:30` |
| `comms.followUps` (`FOLLOW_UP_CHECK`) | 90 s / 12 h | Follow-up notices, to the person who logged the item while they can sign in and may still see the client (a manager, a partner, or the member of staff it is assigned to), otherwise to the person the client is assigned to, otherwise to the `managers` audience; a notice raised earlier for someone else is marked done (`expired`, “Replaced by a newer notice”) as the new one is raised (P1.46a, `followUpNotices()` in `src/main/records/comms/communications.ts`) | `src/main/ipc/comms.ts:36` |
| `comms.startup` | once, 5 s after start | Built-in templates added; documents from an earlier build's folder brought in | `src/main/ipc/comms.ts:72-90` |
| `references.reminders` (`REFERENCES_REMINDERS`) | 180 s / 12 h | Renewal and authorisation notices | `src/main/ipc/references.ts:55` |
| `integrations.companiesHouse` | watch start/stop | `companiesHouse.changed`, `companiesHouse.checkProgressed` | `src/main/ipc/integrations.ts` |
| `appearance.osTheme` | OS event | `appearance.osChanged`; recolours the window, from the appearance last read or saved while the database can't be read (07 §53.6) | `src/main/ipc/appearance.ts` |

**Block 11B, behind `clientFolders`.** Two jobs of the files domain, registered only with the switch on, so they are not in the table above until the switch is on (P11.71). `files.scan` (P11.26; current, `src/main/ipc/files-jobs.ts` since P11.57a, registered by `src/main/ipc/files.ts`): 45 s after each start, as the start-up scan, then every 60 min, reading files' content for at most a minute each time. It makes and adopts the client folders, matches what is on the disk to the index and records the run; it does nothing, and records nothing, while the client-folders place is not ready on this PC. It emits `files.changed` when it wrote anything. It logs counts only ("The client folders were scanned: 2 new, 1 missing."), a problem in the scan's own words, and a run that failed by the fault's code alone, so no file's name and no path reaches the log. `files.watch` (P11.27; current, `src/main/ipc/files.ts` with `src/main/files/watch.ts`): a minute after each start, then every five minutes, it looks whether it should be listening, and listens (`fs.watch`, recursive) only while the place is ready on this PC and on a local disk; on a network share it does not listen, and the hourly scan and Scan now cover the gap. Once the place has been quiet for two seconds (at the latest after a minute of changes without a pause; one folder at most once in ten seconds) it scans the client folders that changed and no other, as one run with the cause `change`, reading for at most 20 seconds. A notice for a name the scan passes over (a program's lock file, a half-written download) is not a change. While it listens it asks only this PC's own file, never the place, so it keeps no drive awake. If listening fails it stops and says so once, by the fault's code, and looks again at its next time. It stops with the jobs.

Not a job, but HMRC's at start: before any job starts, a VAT return still `sending` (cut off by a crash, or brought back by a restore) is marked `unknown` and never re-posted; the start-up log says how many (`markSendingReturnsUnknown`, `src/main/index.ts:153`; 07 §28). *Refresh from HMRC* on a client file is the sync's one-client look, at most every 5 minutes per client, read from the ledger so a second PC or a restart keeps the limit (`refreshClient`, `schedule.ts`; channel `hmrcSync.refreshClient`).

---

## 4. The window's root gate

Source: `src/renderer/src/App.tsx`, `src/renderer/src/main.tsx`, `src/renderer/src/stores/session.ts`.

Before the first paint `main.tsx` applies the cached theme (`readCachedAppearance`, `applyTheme`) so there is no flash. `App` then renders the unlock page for `#/unlock` (and `#/unlock?…`), otherwise the **Gate**, plus `ConfirmHost`, `Toaster` and (not on the unlock page) the `Splash` (620 ms hold + 280 ms fade, once per start, skipped by any key or click and under reduced motion; `components/layout/Splash.tsx`).

The Gate reads `auth.status` (`AuthStatus`: `setupNeeded`, `setupComplete`, `signedIn`, `actor`, `firmName`; `src/shared/contracts/auth.ts`).

```mermaid
stateDiagram-v2
    [*] --> Page
    state "Page opened" as Page
    state "UnlockApp (section 3.2)" as UnlockApp
    state "Opening AETERNA CRM" as Opening
    state "AETERNA CRM couldn't open" as CouldNot
    state "Setup wizard (section 5)" as Setup
    state "Sign-in (section 6)" as SignIn
    state "App shell (section 8)" as Shell
    Page --> UnlockApp: hash is the unlock page
    Page --> Opening: any other hash
    Opening --> CouldNot: auth.status fails
    CouldNot --> Opening: Try again
    Opening --> Setup: setupNeeded
    Opening --> Setup: signed in as partner and setup not complete
    Opening --> SignIn: not signed in
    Opening --> Shell: signed in
    Setup --> Shell: Open AETERNA CRM (setup.finish)
    SignIn --> Setup: partner signs in while setup is not complete
    SignIn --> Shell: auth.signIn, acceptInvite or completePasswordChange
    Shell --> SignIn: sign-out, idle, session.ended, any unauthenticated refusal
```

| Gate state | Exactly as implemented | Status |
|---|---|---|
| Loading | `FullScreen` + `Loading` "Opening AETERNA CRM…" | current |
| Error | `FullScreen` + `LoadProblem` "AETERNA CRM couldn’t open" with Try again (`status.refetch()`) | current |
| Setup | `s.setupNeeded \|\| (s.signedIn && !s.setupComplete && s.actor?.role === 'partner')` → `SetupWizard`. A signed-in manager or staff member while setup is unfinished goes to the shell. With the `firstRunChoice` switch on, the wizard first asks the first-run question (§5.1). | current |
| First-run question | `SetupWizard` shows `FirstRunChoice` while `setupNeeded` and no firm is saved, before Firm details (§5.1). Behind `SEVERAL_PCS.firstRunChoice` (`src/shared/several-pcs.ts`), off until P9.10 | built, off |
| Sign-in | `!s.signedIn \|\| !s.actor` → `SignInScreen` | current |
| Shell | `AppShell` keyed by `actor.id` | current |

**Global reactions** (in `App.tsx`):

| Trigger | Effect |
|---|---|
| Any query or mutation refused with `unauthenticated` (`QueryCache`/`MutationCache` `onError`) | `auth.status` is invalidated → the Gate re-reads and shows sign-in. |
| Event `session.ended` | Same. |
| Event `licence.changed` | Every query is invalidated (read-only began or ended). |
| The signed-in person changes or signs out | Every query except `auth.status`, `appearance.get`, `system.info`, `system.ping` is removed; the router is reset to Home; the `#hash` is cleared. |

Query defaults: no retry for an `ApiCallError`, up to 2 retries otherwise; `staleTime` 15 s; no refetch on focus; mutations never retry.

---

## 5. First-run setup wizard

Source: `src/renderer/src/screens/setup/SetupWizard.tsx`, `steps.ts`, each `*Step.tsx`; `src/renderer/src/components/recovery/RestoreOffer.tsx`.

The wizard reads `setup.status` (`staleTime: 0`). Before anyone can sign in it starts at Firm details (or First partner once the firm is saved). Once the first partner exists, steps 1–2 are done and cannot be reopened (`firstAvailable = PARTNER + 1`), and the step shown is recorded with `setup.progress` so a restart resumes there (`data.resumeAt`). The aside lists the steps (ticked, "Left for later" for a `skipped` step, or numbered), the `ModeSwitch`, and — only while `setupNeeded` — the **RestoreOffer** ("Moving to a new PC?" → **Restore from a backup** → `RestoreDialog mode="setup"`, §13.3). `ReauthHost` is mounted in the wizard frame.

```mermaid
stateDiagram-v2
    [*] --> Firm
    state "1 Firm details" as Firm
    state "2 First partner" as Partner
    state "3 Recovery sheet" as Recovery
    state "4 Vault passphrase" as Vault
    state "5 Trial or licence" as Licence
    state "6 Import" as Import
    state "7 Ready" as Done
    state "Restore from a backup (setup mode)" as Restore
    Firm --> Partner: Continue (setup.saveFirm)
    Partner --> Firm: Back
    Partner --> Recovery: Create partner account (setup.createFirstPartner)
    Recovery --> Vault: Continue or Skip for now
    Vault --> Licence: Continue or Skip for now
    Licence --> Import: Start the free trial, Continue, key entered, or Skip for now
    Import --> Done: Continue or Skip for now
    Done --> [*]: Open AETERNA CRM (setup.finish)
    Firm --> Restore: Restore from a backup
    Partner --> Restore: Restore from a backup
    Restore --> [*]: Restore and restart
```

| Wizard state | Shown | Status |
|---|---|---|
| Loading | `Loading` "Opening setup…" | current |
| Error | `LoadProblem` "Setup couldn’t be opened" with Try again | current |
| Step loading (lazy chunk) | `Suspense` → `Loading` (no label) | current |

| # | Step | Channels | Actions | Step-level states | Later from |
|---|---|---|---|---|---|
| 1 | Firm details (`FirmStep`) | `setup.status`, `setup.saveFirm` (public, invalidates `setup.status`, `auth.status`) | **Continue** (submit). Field errors from the main process shown under the field; other errors as a form line | Validation as you type | — |
| 2 | First partner (`PartnerStep`) | `setup.createFirstPartner` (public; the main process binds a new session to the window, so the partner is signed in from here, `src/main/ipc/auth.ts`) | **Back**, **Create partner account**. Name, Username (suggested from the name), Email (optional), Password, Password again | Form error line `role="alert"` | — |
| 3 | Recovery sheet (`RecoveryStep`) | `recovery.status`, `recovery.savePdf`, `recovery.print` (via `RecoverySheetActions`; both need re-auth, §6.4) | **Back**, **Continue** (when the sheet is saved or printed) or **Skip for now** | `Loading` "Reading the recovery sheet’s record…"; `LoadProblem` "The recovery sheet couldn’t be read" | Settings → Backups |
| 4 | Vault passphrase (`VaultStep`) | `vault.status`, `vault.setUp`, `vault.printSheet`, `vault.saveSheetPdf` (sheet needs re-auth: `withReauth(…, { action: 'print the passphrase sheet' })`), `vault.setGovernmentSignIn` (on **Continue**, P6.21) | **Print the passphrase sheet…**, **Save as PDF…**, the *Store HMRC and GOV.UK sign-in details for this practice* `Toggle` (once the vault is set up, for a partner; §12, *Vault step switch*), **Back**, **Continue** / **Skip for now**. Non-partners see "A partner sets the vault up once, with a passphrase." | `Loading` "Reading the vault…"; `LoadProblem` "The vault couldn’t be read" | Settings → Vault |
| 5 | Trial or licence (`LicenceStep`) | `licence.status`, `licence.chooseTrial`, and `KeyEntry` (`licence.check`, `licence.activate`, `licence.clipboardKey`) | Choice cards (trial or key); **Start the free trial** (toast "The free trial is on") or **Continue**; **Skip for now**. Already licensed: "There’s nothing to do here. Renewals go in Settings → Licence." | `Loading` "Reading the licence…"; `LoadProblem` "The licence couldn’t be read" with **Skip for now** | Settings → Licence |
| 6 | Import (`ImportStep`) | `import.status` and `ImportFlow` (§11, Import) | **Back**, **Continue** / **Skip for now** | `Loading` "Reading the import’s status…"; `LoadProblem` "The import’s status couldn’t be read" | Settings → Import |
| 7 | Ready (`DoneStep`) | `setup.status`, `setup.finish` (invalidates `auth.status`, `setup.status`) | **Back**, **Open AETERNA CRM** → Gate shows the shell. Lists each step "Done." / "Left for later. You’ll find it in …" | Error as an alert line | — |

### 5.0 Question 2: Where the practice's data will live (07 §56.1)

Source: `src/renderer/src/screens/setup/DataPlaceChoice.tsx` (visual only), every call in `useNetworkFolder.ts`, decided in `SetupWizard.tsx` (P6.6). Behind the `networkFolders` switch (`src/shared/several-pcs.ts`), **off until P9.59**, which the wizard takes as a prop as it takes `firstRunChoice`. With it off, question 2 is skipped (only one place is built, 07 §56.1), nothing is read and the wizard renders as in §5.1. This replaces step 0 (07 §60.3): there are no *This PC*, *A folder you choose* and *Both* cards, and no `data.chooseFolder` or `data.relocate`.

For a new practice: after **Start a new practice** or **Start a new practice and bring in our workbook** (§5.1), or straight away with the first-run question off, and before Firm details. Like the first-run question it is not a wizard step: the step list, "Step n of 7" and the resume rule are untouched (07 §41), and once the firm is saved it does not return. On a network root (`data.location` says `kind: 'network'`), the place is already chosen, so the wizard asks **neither** question and opens on Firm details.

Heading: **"Where will the practice's data live?"**

| Card | Copy | Action |
|---|---|---|
| **On this PC** (way 1) | "Kept in this PC's own data folder. Backups can go to another drive or a network folder." and the folder's path from `data.location` | **Keep it on this PC** (`data-testid="data-place-this-pc"`) → Firm details; nothing changes |
| **In a shared network folder** (way 2, `data-testid="data-place-network"`) | "One PC at a time can use it. The key stays on each PC." | **Choose the folder…** (`data-place-choose`) → the confirmation "Make the practice's data in this folder? AETERNA CRM restarts." → `data.chooseNetworkFolder` with `purpose: 'new'` (the system's folder chooser, §13.5) |

The cards for ways 3 and 4 (*On this PC, shared through OneDrive or iCloud Drive*; *On this PC, as the practice's host*) are absent until built, never shown switched off. **Back** returns to the first-run question when it was asked.

| State | Shown |
|---|---|
| Reading where the data is | `Loading` "Reading where the data is…" in the frame, before either question |
| `data.location` refused | `LoadProblem` "The data folder couldn't be read" with Try again |
| A call runs | Every button off; **Choose the folder…** shows its spinner |
| Chooser cancelled (`null`) | As before the click |
| `refused` | Its words under the card (`role="alert"`), and the button reads **Choose another folder** (asks again, then calls again). An error the call throws is shown the same way |
| `mismatch`, the folder holds a practice | The question "A practice's data is already in this folder. Open it instead?" (the folder's path; AETERNA CRM restarts to open it, and a PC without the key types it from the recovery sheet) → on **Open it**, the same call with the answer's token and `purpose: 'open'`, no chooser |
| `mismatch`, the folder holds other files | "That folder already holds other files. Choose an empty folder on the practice's network share for a new practice." with **Choose another folder** |
| `restarting` | Buttons off, and the frame says "AETERNA CRM restarts to make the practice's data in the folder." ("…to open the practice's data…" for the one already there) with the folder's path; the main process relaunches soon after (§13.5) |

After the restart into a network folder the wizard opens on Firm details with the steps in their usual order: a workbook asked for with the second choice is brought in at step 6, Import, since the choice isn't kept across the restart.

### 5.1 The first-run question (07 §41)

Source: `src/renderer/src/screens/setup/FirstRunChoice.tsx` (visual only), decided in `SetupWizard.tsx`. Behind the `firstRunChoice` switch (`src/shared/several-pcs.ts`), **off until P9.10**; with it off, the wizard opens on Firm details as above.

Shown only while nobody can sign in (`setupNeeded`) and no firm has been saved. It is not a wizard step: the step list, "Step n of 7" and the resume rule are unchanged, and once the firm is saved, or after a restart part-way through the wizard, it does not return. A PC that already holds a practice never sees it.

Heading: **"Does your practice already use AETERNA CRM?"**

| Choice | What happens |
|---|---|
| **Yes: bring it onto this PC** → **From a backup file** | `RestoreDialog mode="setup"` (§13.3): choose the backup, type the recovery key if this PC's key does not open it, restore and restart, sign in |
| **Yes: bring it onto this PC** → **From the practice's network folder** (`data-testid="first-run-network-folder"`; way 2, 07 §56.3; only with the `networkFolders` switch on, off until P9.59, P9.57) | `data.chooseNetworkFolder` with `purpose: 'open'` (the system's folder chooser, §13.5, with no question first), through `useNetworkFolder.ts`'s `opening`, then the restart into the folder. At the next start the unlock window asks for the recovery sheet if this PC doesn't hold the key (P9.46, the key is kept in the PC folder, never on the share), and then the sign-in screen opens |
| **No: set up a new practice** → **Start a new practice** | The wizard from Firm details |
| **No: set up a new practice** → **Start a new practice and bring in our workbook** | The same wizard; the Import step comes as soon as the first partner exists, since an import needs a partner's session |

The line about a second PC, under **From a backup file**, verbatim: "For replacing a PC, or for a second PC that only needs to look. Work done on this PC afterwards stays on this PC. It does not go back to the other one." Under **From the practice's network folder**: "For another of the practice's PCs, when its data is in a shared network folder. One PC at a time can use it, and you type the key from the recovery sheet once on this PC."

| State of **From the practice's network folder** | Shown |
|---|---|
| The call runs | Every button of the question off; the button shows its spinner |
| Chooser cancelled (`null`) | As before the click |
| `refused` | Its words under the button (`role="alert"`), and the button reads **Choose another folder** (calls again). An error the call throws is shown the same way |
| `mismatch` (no `aeterna.db` in the folder: empty, or other files) | "There is no practice's data in this folder. Choose the folder that holds it, or start a new practice." with **Choose another folder** |
| `restarting` | Every button off, and the frame says "AETERNA CRM restarts to open the practice's data." with the folder's path; the main process relaunches soon after (§13.5) |

With the switch off, **From a backup file** is the only *Yes*, as above. *From the practice's OneDrive or iCloud Drive folder* (way 3) and *Connect to the practice's host PC* (way 4) are absent until built, never shown switched off. Start-up still makes an empty database and key in the standard folder before the question; a restore keeps them as its safety copy and never merges them, and opening a network folder leaves them where they are.

---

## 6. Authentication and the session

Sources: `src/renderer/src/screens/auth/SignInScreen.tsx`, `InviteFlow.tsx`, `NewPasswordForm.tsx`, `src/renderer/src/components/session/IdleWarning.tsx`, `reauth.ts`, `ReauthDialog.tsx`, `src/main/auth/reauth.ts`, `src/main/auth/sessions.ts`, constants in `src/shared/contracts/auth.ts`.

```mermaid
stateDiagram-v2
    [*] --> SignIn
    state "Sign-in card" as SignIn
    state "Choose a new password" as NewPw
    state "Enter your invitation code" as InviteCode
    state "Welcome, choose how you'll sign in" as InviteAccept
    state "Signed in (shell)" as Active
    state "Are you still there? (60 s)" as Warning
    state "Enter your password again" as Reauth
    state "Protected action runs" as Protected
    SignIn --> Active: auth.signIn ok
    SignIn --> NewPw: password is temporary
    NewPw --> Active: auth.completePasswordChange
    NewPw --> SignIn: Back
    SignIn --> InviteCode: I have an invitation code
    InviteCode --> InviteAccept: auth.checkInvite ok
    InviteAccept --> Active: auth.acceptInvite
    InviteCode --> SignIn: Back
    SignIn --> SignIn: wrong password, locked, access off
    Active --> Warning: idle time minus 60 s reached
    Warning --> Active: Stay signed in or Escape
    Warning --> SignIn: countdown ends (notice idle)
    Warning --> SignIn: Sign out now
    Active --> SignIn: Sign out (sidebar)
    Active --> SignIn: session.ended (idle, locked, access_removed, expired)
    Active --> Reauth: protected channel refused with field reauth
    Reauth --> Protected: Confirm (auth.reauth ok)
    Reauth --> Active: Cancel
    Reauth --> SignIn: locked or unauthenticated
    Protected --> Active
```

### 6.1 Sign-in screen

| Element | Behaviour | Status |
|---|---|---|
| Title | The firm's name, eyebrow "AETERNA CRM", subtitle "Sign in to carry on."; before a firm exists "Sign in" / "Welcome to AETERNA CRM." | current |
| Username | Pre-filled with the last username used on this PC (`aeterna.lastUsername` in `localStorage`); in development, `dev.firstUser` | current |
| Empty fields | "Enter your username and password." on the empty field | current |
| Refusals | `locked` → warning notice; `forbidden` → danger notice; field errors under the field; other errors as an alert line. Lock after `LOCK_AFTER_FAILURES` = 5, warning from `WARN_FROM_FAILURE` = 3; the only partner's lock lifts after `SELF_UNLOCK_MINUTES` = 15 | current |
| Why signed out | `idle`: "You were signed out after {n} without use. Sign in to carry on."; `locked`: "You were signed out after too many wrong passwords, and the account is locked. A partner can unlock it in Settings → People."; `access_removed`: "You were signed out because your access was turned off."; `expired`: "Your session ended. Sign in again to carry on." | current |
| Forgotten your password? | Toggles "Ask a partner at your practice to set a temporary password for you in Settings → People. …" | current |
| Temporary password | `auth.signIn` returns `passwordChange` → `NewPasswordForm` → `auth.completePasswordChange` | current |
| Second factor (C13.5c, P8.95c) | When the person's second factor is on, `auth.signIn` returns `secondFactor` and starts no session → "Enter your code" card (the person's name as eyebrow; one *Code* box, `TOTP_DIGITS` = 6 digits; "Lost your phone? A partner can turn your second factor off in Settings → People.") → `auth.signIn` again with the password and the code (`useSecondFactorSignIn`, `screens/security/useTotpSetup.ts`). A wrong or used code is shown under the box; the lock counts wrong codes like wrong passwords, and `locked` or `forbidden` shows the notice and stops the step. *Back to the sign-in page* returns to the password | current |
| Second factor with a temporary password | `passwordChange.secondFactor` set → `NewPasswordForm` asks for the code too (*Code from your authenticator app*, under the new password), sent as `auth.completePasswordChange`'s `code`; a wrong code is shown under its box (P8.95h) | current |
| Setting up the second factor | Settings → Your sign-in, *Second factor at sign-in* (`TotpSetupView`, drawn from `useTotpSetup`): Off / Being set up / On badge; *Set up a second factor* (`account.beginSecondFactor`, password confirmed) shows the key once, in groups of four, with *Copy setup link* (the `otpauth://` link; no QR code yet); the first code turns it on (`account.confirmSecondFactor`); *Cancel*, *Stop setting up* and *Turn off* (asks first when on) call `account.turnOffSecondFactor`, password confirmed | current (P8.95c, P8.95h) |
| Invitation | `auth.checkInvite` → "Welcome, {first name}" → `auth.acceptInvite` | current |
| The practice's data closed (07 §53.10, P9.30–P9.32) | Three seconds after the last sign-out the practice's data closes (`04_TRD.md` §9.18). The screen is then answered from the copy taken at closing, so the firm's name, the notice and the links are as before, and one quiet line sits under the form: "The practice's data is closed on this PC. It opens when someone signs in." with "Last automatic backup: {date, time}." once one has been made (information); with automatic backups off, the first sentence alone; over a day late, the warning "The automatic backup is overdue: the last one was made on {date}. Sign in and look at Settings → Backups." ("none has been made yet" before the first). A sign-in, or a wrong password, opens the file again; a file that can't be opened answers `unavailable` with its sentence as an alert line. No line while the data is open (the three seconds after a sign-out, or with `keep-open`) | current |

### 6.2 Sign-out paths

| Path | Trigger | Main process | Renderer |
|---|---|---|---|
| Asked | Sidebar **Sign out** (`auth.signOut`, public) | Session ended; with nobody else signed in, the practice's data closes three seconds on (§6.1) | `auth.status` invalidated → sign-in |
| Idle in the window | `IdleWarning` clock reaches the idle limit | `auth.signOut { reason: 'idle' }` | Notice `idle` |
| Idle in the background | `auth.idleSignOut` job | Ends the session after the idle time plus `IDLE_GRACE_SECONDS` = 60 | `session.ended` → notice |
| Locked, access removed, expired | Main process ends the session | `session.ended { reason }` (reasons `signed_out`, `idle`, `access_removed`, `expired`, `locked`: `src/shared/ipc/events.ts:22`) | Notice by reason |
| Any refused call | `unauthenticated` from any channel | — | Gate re-reads `auth.status` |
| Window closed | The main window's web contents are destroyed (`destroyed`) | `endSessionForSender` | — |

### 6.3 Idle sign-out

| Parameter | Value | Source |
|---|---|---|
| Choices | 5, 10, 15, 30, 60, 120, 240 minutes; default 30 | `IDLE_CHOICES`, `DEFAULT_IDLE_MINUTES` |
| Who sets it | The practice (Settings → People, `people.setIdlePolicy`, partner); each person may choose a shorter time (Settings → Your sign-in, `account.setIdle`). Applied: `effectiveIdleMinutes()` | `auth.ts`, `AccountSection.tsx`, `PeopleSection.tsx` |
| Warning | `IDLE_WARNING_SECONDS` = 60 before: modal "Are you still there?" — "For the practice’s security, AETERNA CRM signs you out after {n} without use." with countdown, **Sign out now**, **Stay signed in** (focused). Backdrop click does nothing; Escape = stay | `IdleWarning.tsx` |
| What counts as use | Pointer, key, wheel, touch. Reported with `auth.activity` at most every `ACTIVITY_REPORT_SECONDS` = 30. Background reads never count. Wall-clock time, so sleep counts | `IdleWarning.tsx` |

### 6.4 Re-authentication for protected actions

`auth.reauth` checks the password and leaves a proof in the main process, bound to the session, for `REAUTH_MINUTES` = 5 (`src/main/auth/reauth.ts`). Signing in or choosing a password counts. A protected handler calls `requireRecentReauth(ctx, action)`, which refuses with `forbidden`, `field: 'reauth'` and "For your security, enter your password again to {action}."

The renderer either asks first (`ensureRecentReauth`, which skips the question when more than 20 s of the proof remain) or retries once after the refusal (`withReauth`). The dialog (`ReauthDialog.tsx`): "Enter your password again" — "To {action}, confirm it’s you." with **Cancel** / **Confirm** and "You won’t be asked again for the next five minutes." Cancel throws `ReauthCancelled` ("The password wasn’t confirmed, so nothing was changed."). A `locked` or `unauthenticated` answer signs the person out.

| Protected channel | Action text | Source |
|---|---|---|
| `recovery.savePdf`, `recovery.print` | print the recovery sheet | `src/main/ipc/backup.ts` |
| `backup.restore` | restore a backup | `src/main/ipc/backup.ts` |
| `backup.restoreFile` (only when signed in; not on a new PC in setup) | restore a backup | `src/main/ipc/backup.ts` |
| `backup.restoreClientFolders` | put client folders back | `src/main/ipc/backup.ts` |
| `vault.printSheet`, `vault.saveSheetPdf` | print the passphrase sheet | `src/main/ipc/references.ts` |
| `vault.changePassphrase` | change the vault passphrase | `src/main/ipc/references.ts` |
| `people.resetPassword` | set a temporary password | `src/main/ipc/auth.ts` |
| `import.revealHeld` (current; `useHeldEmails.ts:129`) | show a held email address / show a held user ID | `src/main/ipc/import.ts` |

`vault.unlock` is not re-auth protected: it requires the vault passphrase itself (§13.4).

---

## 7. Licence and the read-only state

Sources: `src/shared/contracts/licence.ts`, `src/main/licence/engine.ts`, `service.ts`, `gate.ts`, `reminders.ts`, `src/main/ipc/licence.ts`, `src/renderer/src/components/licence/*`.

Constants: `TRIAL_DAYS` = 60, `REMINDER_DAYS` = 30, `GRACE_DAYS` = 3, `LICENCE_PRICE_PENCE` = 17 500 (£175 a year), `LICENCE_TERM_MONTHS` = 12.

```mermaid
stateDiagram-v2
    [*] --> trial: first run on this PC
    state "trial (writes allowed)" as trial
    state "licensed (writes allowed)" as licensed
    state "grace, 3 days (writes allowed)" as grace
    state "trial_expired (read-only)" as trial_expired
    state "expired (read-only)" as expired
    trial --> licensed: key covering today entered (licence.activate)
    trial --> trial_expired: day after the trial's last day, no key covers today
    trial_expired --> licensed: key entered
    licensed --> licensed: renewal key, starts the day after the current one ends
    licensed --> grace: licence's last day passed
    grace --> licensed: renewal key entered
    grace --> expired: grace ended
    expired --> licensed: key entered
```

`remind` is true from 30 days before the end and through grace. A key bought during the trial starts later (`pendingFrom`). `licence.clock` re-evaluates every 5 minutes and emits `licence.changed`, so read-only starts and ends without a restart; `App.tsx` then invalidates every query.

### 7.1 What the person sees

| Surface | Behaviour | Source |
|---|---|---|
| Licence banner (top of every screen except the Licence screen) | `trial`: "Free trial: {n} days left" · "Every feature until {date}." (hideable until next start, `sessionStorage`); `reminder`: "The free trial ends in {n}" / "The licence ends in {n}"; `grace`: "The licence ended on {date}" — "Everything keeps working until {date} …"; `readOnly`: "The free trial has ended, so AETERNA CRM is read-only" / "The licence ended on {date}, so AETERNA CRM is read-only" — "Everything can still be viewed, searched, printed and exported, and backups carry on. Enter a licence key to make changes again." Button **Enter a licence key** (partners, managers) or **See the licence** → `licence` | `LicenceBanner.tsx`, `words.ts` |
| `WriteButton` (every save button) | While read-only: muted, `aria-disabled`, still focusable, tooltip with the reason; a click shows the toast "Nothing can be changed while AETERNA CRM is read-only" with **Open Licence** | `WriteButton.tsx` |
| `ReadOnlyNote` (above forms) | "You can’t {what} while the free trial has ended / the licence has ended: AETERNA CRM is read-only. Everything can still be viewed and exported." with **Enter a licence key** / **See the licence** | `ReadOnlyNote.tsx` |
| Keyboard | `n` (new) on Clients and Tasks does nothing while read-only | `ClientsScreen.tsx`, `TasksScreen.tsx` |
| Main process | Every write without `allowWhenReadOnly` is refused `read_only`: "AETERNA CRM is read-only because the licence or free trial has ended. Everything can still be viewed and exported; a partner or manager can enter a licence key in Settings → Licence." | `registry.ts` |
| Desktop reminder click | `licence.reminderOpened` → navigate to `licence` | `LicenceBanner.tsx` |

### 7.2 Writes that stay open while read-only

66 channels carry `allowWhenReadOnly: true` (`src/shared/contracts/*.ts`; `01_PRD.md` §6.3 is the policy and `tests/main/licence/handlers.test.ts` pins it). Reads are never gated.

| Group | Channels |
|---|---|
| Licence (how read-only ends) | `licence.activate`, `licence.chooseTrial` |
| Sign-in, session, setup | `auth.signIn`, `auth.completePasswordChange`, `auth.signOut`, `auth.activity`, `auth.reauth`, `auth.acceptInvite`, `setup.saveFirm`, `setup.createFirstPartner`, `setup.progress`, `setup.finish` |
| Your account, people, firm | `account.changePassword`, `account.setIdle`, `account.beginSecondFactor`, `account.confirmSecondFactor`, `account.turnOffSecondFactor`, `people.invite`, `people.renewInvite`, `people.cancelInvite`, `people.update`, `people.setRole`, `people.setAccess`, `people.unlock`, `people.resetPassword`, `people.remove`, `people.setIdlePolicy`, `people.turnOffSecondFactor`, `firm.update` |
| Backups, restore, recovery, unlock | `backup.create`, `backup.test`, `backup.delete`, `backup.saveSettings`, `backup.chooseFolder`, `backup.restore`, `backup.restoreFile`, `backup.restoreClientFolders`, `backup.cancelRestore`, `backup.restartToRestore`, `recovery.savePdf`, `recovery.print`, `unlock.submit`, `unlock.quit` |
| Exports and printing | `audit.exportCsv`, `risk.exportCsv`, `reports.exportPdf`, `import.saveReport`, `invoices.savePdf`, `invoices.print` |
| Revealing sealed values (records the look) | `clients.reveal`, `aml.reveal`, `references.revealAuthorisationCode`, `vault.reveal` |
| Vault | `vault.unlock`, `vault.changePassphrase`, `vault.withdrawConsent` |
| What the import held back (P5.23; `07_Onboarding_Corrections.md` §10) | `import.revealHeld` (still behind a recent password), `import.discardHeld` |
| Your notifications | `notifications.refresh`, `notifications.markRead`, `notifications.markDone`, `notifications.reopen`, `notifications.saveSettings` |
| This PC's appearance | `appearance.set` |
| HMRC (OD-37; §12.1) | `hmrcConnection.disconnect`, `hmrcApiLog.export` |
| The window's own error reports (P2.4) | `system.reportRendererError` |

---

## 8. The signed-in shell

Source: `src/renderer/src/components/layout/AppShell.tsx`, `TitleBar.tsx`, `Sidebar.tsx`, `CommandPalette.tsx`, `ScreenBoundary.tsx`; `src/renderer/src/stores/router.ts`; `src/renderer/src/navigation/*`.

### 8.1 Layout and global triggers

| Element | Behaviour | Status |
|---|---|---|
| Skip link | "Skip to the screen" focuses `#main` | current |
| Title bar | Brand, the licence holder's name (`system.info.licenceHolder`) or the firm's name; **Go to…** (Ctrl K); **Assistant** → `assistant`; the notification bell (§14). It is the window's drag region | current |
| Sidebar | Groups from `nav.ts`, each foldable (remembered per person, `aeterna.nav.folded.<id>`; a folded group still shows the current screen). `clientFile` highlights **Clients**. Footer: the person and role, **Sign out**, the Day / Night / Auto switch, "Version {v}" → `about` | current |
| Banners above every screen | `LicenceBanner` (§7.1), `DatabaseStatusBanner` (§8.3), `RecoveryPrompt` (§8.3) | current |
| Route guard | `canOpen(route, role, DEV)`; otherwise `EmptyState` "{title} isn’t open to you" — "Ask a partner if you need it." | current |
| Screen loading | Lazy screen: `Suspense` → `Loading` "Opening {title}…" | current |
| Screen error | `ScreenBoundary` (reset on route or params change): `LoadProblem` "This screen ran into a problem" — "Something went wrong while showing this screen. Try again, or go to another screen; if it keeps happening, restart AETERNA CRM." with Try again | current |
| Document title | "{route title} · AETERNA CRM" | current |
| Idle warning and re-auth host | `IdleWarning` (which mounts `ReauthHost`) | current |

| Shortcut | Effect | Where |
|---|---|---|
| Ctrl K | Open or close Go to… | `AppShell.tsx` |
| Alt ← / Alt → ; mouse buttons 3 / 4 | Back / forward (not while a dialog is open) | `AppShell.tsx` |
| `/` | Focus the search box | Clients, Tasks, Deadlines |
| `n` | Clients: open Add a client; Tasks: focus the quick-add box (not in read-only, not in a dialog) | `ClientsScreen.tsx`, `TasksScreen.tsx` |
| ↑ ↓ Enter Escape | Move, open, close in Go to… | `CommandPalette.tsx` |
| Escape | Closes any dialog (design system), the bell panel | `components/ui`, `NotificationBell.tsx` |

### 8.2 Router

An in-app zustand store, not URLs (`stores/router.ts`). `navigate(id, params, { replace })`; back and forward stacks of up to 50; the location mirrored in `#/<id>?<params>` (numbers parsed back to numbers; a parameter whose name is `prototype` or anything every object inherits (`__proto__`, `constructor`, `toString` …) is dropped, so none shadows what every object has, and the rest are gathered in a `Map` before they become an object, P1.15a, P1.15c). An unknown or malformed hash opens Home. Screens that accept a "link" parameter (a filter or a dialog to open) read it once, apply it to their own store, then replace the address with a plain one (`navigate(id, {}, { replace: true })`). The last location is remembered per person (`aeterna.lastRoute.<id>`, `localStorage`) and restored at sign-in unless the address already names a route.

### 8.3 Shell banners

| Banner | Shows | Hidden when | Source |
|---|---|---|---|
| Database status (`system.databaseStatus`, every 60 s and on `system.statusChanged`, `backup.changed`) | Health `locked`: "Changes can’t be saved just now"; `not_saving`: "Changes may not be saved"; `low_space`: "Space is running low", each with **Check again**. Start-up notices ("Something needed a look when AETERNA CRM started" / "When AETERNA CRM started"), dismissable until next start. Backup problem (managers and partners): "The backups need a look" with **Open Backups** → `settings` `{ section: 'backups' }`; after anything worse, and only while client folders are switched on, that the last backup doesn't hold them: "The last backup doesn’t hold the client folders: their place couldn’t be reached." or "… there isn’t room for them on the backup folder’s drive." (P11.64) | Nothing to say, the status can't be read (deliberate: "the banner never stands in a screen's way"), or on Settings → Backups for the backup line | `components/system/DatabaseStatusBanner.tsx` |
| Recovery sheet (partners) | "Save or print the recovery sheet" / "The database key has changed: save or print its new recovery sheet", with the sheet actions. Cannot be put away | Sheet saved or printed; not a partner; on Settings → Backups | `components/recovery/RecoveryPrompt.tsx` |

### 8.4 Go to… (Ctrl K)

Providers asked in order (`searchProvidersFor(switches)` in `navigation/searchProviders.ts`, which leaves the files provider out while the `clientFolders` switch is off, so Go to… is then as it was before block 11B); results show in this order. Empty text: "Start typing a client’s name or code, or the name of a screen."; no results: "Nothing matches “{q}”. Try part of a name, a client code or a company number."

| Provider | Heading | Minimum characters | Channel | Opens |
|---|---|---|---|---|
| clients | Clients | 1 | `clients.search` | `clientFile { clientId }` |
| references | Whose reference is this? | 4 (`LOOKUP_MIN_LENGTH`) | `references.lookup` | A client's reference → `clientFile { clientId, tab: 'references' }`; the practice's own → `settings { section: 'firm' }` (firm details) or `practice` |
| deadlines | Deadlines | 2 | `deadlines.list` | Shortcuts ("my…", "over…", "unassigned") → `deadlines` with params; a deadline → `clientFile { clientId, tab: 'deadlines' }` |
| work | Tasks and invoices | 2 | `invoices.list`, `tasks.list` | Shortcuts → `tasks { assignee: 'me' }`, `billing { tab: 'owed' }`, `wip`; an invoice → `billing { tab: 'invoices', invoice }`; a task → `tasks { task }` |
| files (only while `clientFolders` is on; P11.59b) | Files | 1 | none | "Files: every client’s files" → `clients { tab: 'files' }`, the Files list (§3.4). Offered when what was typed starts "files", "every client’s files", "client files", "documents" or "folders", or a word inside them |
| screens | Screens | 0 | none | Every route the person can open that needs no parameter |

A provider whose search fails throws (a `SearchFailed`, from `navigation/searchFailed.ts`, carrying its shortcuts, when it has some); Go to… then shows "{noun} couldn’t be searched just now" under its heading (the provider's `noun`, or its heading), with any shortcuts, and the other providers' results still show. "Nothing matches …" shows only when every provider answered and none found anything (GAP-AF-06, P3.15; the providers stop swallowing their failures in P3.15a and P3.15c).

---

## 9. Top-level navigation map

Sidebar groups (`NAV_GROUPS` in `nav.ts`, titles as shown; the group ids `practice` and `system` are titled "Money" and "The practice"). Staff see 12 entries; managers and partners 16 (the 15 and `companiesHouseWatch`, under Clients). No one may have more than sixteen (OD-67, the owner, 3 Nov 2026, raising the brief's fourteen; `tests/renderer/router.test.ts`), and sixteen with the footer fit the default 1360 × 860 window without the list scrolling; in a shorter window it scrolls.

```mermaid
stateDiagram-v2
    state YourDay {
        home
        tasks
        calendar
    }
    state ClientsGroup {
        clients
        communications
        companiesHouseWatch
    }
    state Compliance {
        deadlines
        hmrc
        aml
        risk
    }
    state Money {
        billing
        wip
        forecast
        reports
    }
    state ThePractice {
        security
        settings
    }
    state NoSidebarEntry {
        clientFile
        activity
        onboardingGaps
        practice
        import
        data
        issues
        licence
        assistant
        about
        design
    }
    [*] --> home: sign-in (or last route)
    home --> deadlines: priorities, figures
    home --> calendar: Deadlines by month
    home --> activity: Recent activity
    home --> onboardingGaps: figure
    home --> licence: status line
    home --> issues: status line
    home --> import: first day, partner
    clients --> clientFile: row
    clients --> onboardingGaps: Onboarding gaps
    clientFile --> communications: Email, Log a call
    clientFile --> tasks: New task
    deadlines --> hmrc: HMRC submissions
    wip --> billing: Bill, invoice link
    billing --> wip: Unbilled work tile
    forecast --> billing: Owed
    reports --> clientFile: owed by client
    settings --> practice: Firm details
    settings --> import: Import section
    practice --> settings: Firm details
    import --> data: Data explorer
    activity --> settings: Notifications, Backups, Companies House
    activity --> companiesHouseWatch: See every change
    settings --> companiesHouseWatch: Red flags, Not found, See the red flags
    companiesHouseWatch --> clientFile: Open client
    companiesHouseWatch --> risk: Open Risk
```

Composite states are the sidebar groups: `YourDay` = "Your day", `ClientsGroup` = "Clients", `Compliance`, `Money`, `ThePractice` = "The practice"; `NoSidebarEntry` holds the routes with `group: null`. Only the main transitions are drawn; §11 lists them all.

`companiesHouseWatch` (managers and partners) is also reached from Activity → Today (*See every change*), Settings → Companies House (the *Red flags* tile and *See the red flags*, and the *Not found* tile, which opens its *Not found* tab), and the notice that ends each check (`companiesHouse.checkFinished`, route `companiesHouseWatch`, §14).

Reached from everywhere: Go to… (any route without required params), the title bar (**Assistant**, the bell → `activity`), the sidebar footer (`about`), the licence banner (`licence`).

---

## 10. Route catalogue

From `src/renderer/src/navigation/routes.ts`. "Params" lists every parameter the screen reads (search for `params.` in the screen and its state file). "Link params" are applied once, then the address is made plain.

| Route id | Title | Group | Min role | Params read | Screen |
|---|---|---|---|---|---|
| `home` | Home | Your day | staff | — | `screens/home/HomeScreen.tsx` |
| `tasks` | Tasks | Your day | staff | link: `view` (`done`), `assignee` (`me` \| `unassigned` \| id), `clientId`, `priority`, `search`, `new` (`task`), `deadlineId`, `task` | `screens/work/TasksScreen.tsx`, `tasksState.ts` |
| `calendar` | Calendar | Your day | staff | link: `day`, `month` (`YYYY-MM`), `view` (`month` \| `week`) | `screens/calendar/CalendarScreen.tsx`, `calendarState.ts` |
| `clients` | Clients | Clients | staff | link: `assignee`, `status`, `type`, `service`, `view` (`current` \| `no_longer` \| `all`), `search`; with `clientFolders` on (P11.59a), `tab: 'files'` shows the Files list | `screens/clients/ClientsScreen.tsx` |
| `communications` | Communications | Clients | staff | `clientId`, `tab` (`templates`); link: `compose` (`email` \| `whatsapp`), `log` (a `COMM_CHANNELS` value) | `screens/comms/CommunicationsScreen.tsx` |
| `companiesHouseWatch` | Companies House | Clients | manager | `tab` (`flags` default \| `changes` \| `notFound`; anything else is Red flags; a later visit naming another tab switches to it) | `screens/companies-house/WatchScreen.tsx` (state in `useWatch.ts`; tabs `ChangesTab.tsx`, `NotFoundTab.tsx`; 07 §16.2) |
| `deadlines` | Deadlines | Compliance | staff | link: `due` (`overdue` \| `week` \| `month` \| `quarter` \| `all`), `kind`, `assignee`, `search`, `view` (`done`) | `screens/compliance/DeadlinesScreen.tsx`, `deadlinesState.ts` |
| `hmrc` | HMRC | Compliance | staff | — | `screens/compliance/HmrcScreen.tsx` (the submissions log, `HmrcTab.tsx`) |
| `aml` | AML | Compliance | staff | — | `screens/compliance/AmlScreen.tsx` (the list, `AmlTab.tsx`) |
| `risk` | Risk | Compliance | staff | — | `screens/risk/RiskScreen.tsx` |
| `billing` | Billing | Money | staff | `tab` (`invoices` default \| `receipts` \| `owed`); link: `invoice` (id), `new` (`invoice` \| `receipt`), `clientId` | `screens/work/BillingScreen.tsx` |
| `wip` | Work in progress | Money | staff | link: `clientId`, `new` (`entry`) | `screens/work/WipScreen.tsx` |
| `forecast` | Forecast | Money | manager | — | `screens/forecast/ForecastScreen.tsx` |
| `reports` | Reports | Money | manager | — | `screens/reports/ReportsScreen.tsx` |
| `security` | Security | The practice | manager | `tab` (`overview` default \| `audit`, managers) | `screens/security/SecurityScreen.tsx` |
| `settings` | Settings | The practice | staff | `section` (§12) | `screens/settings/SettingsScreen.tsx` |
| `activity` | Activity | — | staff | `tab` (`today` default \| `notifications`) | `screens/activity/ActivityScreen.tsx` |
| `onboardingGaps` | Onboarding gaps | — | staff | — | `screens/compliance/OnboardingGapsScreen.tsx` |
| `practice` | Practice details | — | staff | — | `screens/practice/PracticeScreen.tsx` |
| `clientFile` | Client file | — | staff | `clientId` (required), `tab` (§11.17), `edit` (`details`, `references`, `contact` or `practice`: opens the edit dialog at that group on arrival, and closing it takes the param out of the route; anything else is ignored, and so is the param while read-only), `stop` (`facts`, with `tab: 'deadlines'`: opens *Stop deadlines…* at its first step on arrival for a manager or partner, sent by the edit dialog's offer on Ceased or Dissolved, §13.9; closing it takes the param out of the route; ignored for staff and while read-only; `useStopDeadlines.ts`), `recordId` (a record on the tab, from a data issue's way to it, P5.35: the `references` tab marks that further reference and brings it into view, and the `deadlines` tab opens that deadline's dialog, closing it taking the param out of the route; a tab that can't open a record ignores it, and changing tab drops it; §11.17) | `screens/clients/ClientFileScreen.tsx` |
| `import` | Import | — | partner | — | `screens/import/ImportScreen.tsx` |
| `data` | Data explorer | — | manager | `table`, `clientId` (initial values) | `screens/data/DataExplorer.tsx` |
| `issues` | Data issues | — | staff | `view`, `severity`, `source`, `kind` (P5.33a), `search`, `clientId` (initial values) | `screens/data/IssuesScreen.tsx` |
| `licence` | Licence | — | staff | — | `screens/licence/LicenceScreen.tsx` |
| `assistant` | Assistant | — | staff | `conversation` (id), `clientId` | `screens/assistant/AssistantScreen.tsx` |
| `about` | About and help | — | staff | — | `screens/about/AboutScreen.tsx` |
| `importCorrections` (current, `routes.ts:137`) | Import corrections | — | partner (OD-19) | `tab` (`emails` \| `history` \| `logins` \| `issues` \| `leftOut`) | `screens/import/CorrectionsScreen.tsx` |
| `design` | Design gallery | — | staff, development builds only (`devOnly`) | — | `screens/system/DesignGallery.tsx` |

`hmrc` and `aml` were one screen, `hmrcAml` (*HMRC & AML*), with an HMRC and an AML tab, until the owner split it (OD-63, 2 Nov 2026). An old address or remembered route naming `hmrcAml` is sent where its tab went before the route list is consulted: `?tab=aml` opens `aml`, any other tab or none opens `hmrc`, and the `tab` is dropped (`resolveLocation` in `src/renderer/src/stores/router.ts`; `tests/renderer/router.test.ts`).

---

## 11. Per-route detail

Each table follows one pattern. "Loading / Empty / Error" quote the headline exactly. Dialog channels are listed with the dialog.

### 11.1 `home` — Home

| Aspect | Detail | Status |
|---|---|---|
| Channels | `home.summary` (10 s stale, refetch on mount, every 5 min; re-read on `notifications.changed`, `backup.changed`, `system.statusChanged`); Quick actions: `backup.create` (managers), and the dialogs' channels (`QuickAddDialog`: `clients.nextCode`, `clients.filterOptions`, `clients.search`, `clients.quickAdd`; `TaskDialog`: `tasks.save`, `tasks.delete`, `deadlines.forClient`) | current |
| Actions | Header quick actions (not on the first day): **Add a client**, **New task**, **Log a call**, **Back up now** (managers). Section buttons **All deadlines**, **All tasks**, **Activity**; status lines **Licence**, **Backups**, **Security** (managers and partners, the roles the route admits; OD-3, P3.18), **Data issues** (the open data issues and how many need fixing, P3.94f) | current |
| Transitions | `deadlines { due: 'week' \| 'overdue' \| 'month' }`, `clients` (staff: `{ assignee: 'me' }`), `tasks { assignee: 'me' }`, `wip`, `billing { tab: 'owed' }`, `aml`, `onboardingGaps`, `activity`, `clientFile { clientId }`, `calendar { month }`, `licence`, `settings { section: 'backups' }`, `security`, `issues`, `import`; Log a call → `communications { clientId, log: 'call' }` | current |
| Loading | `HomeSkeleton` (`Skeleton` blocks) | current |
| Empty | First day: `EmptyState` "Welcome to AETERNA CRM" with **Import the master workbook** (partners) and the quick actions. Sections: "Nothing pressing", "No open tasks for you", "Nothing recorded yet" | current |
| Error | `LoadProblem` "Home couldn’t be loaded" with Try again | current |
| Note | The Database status line offers **Security** only to managers and partners, the roles `security.minRole` admits (GAP-AF-08, closed by P3.18; OD-3) | current |

### 11.2 `tasks` — Tasks

| Aspect | Detail | Status |
|---|---|---|
| Channels | `tasks.list`, `tasks.summary`, `clients.get` (client filter), `tasks.save` (quick add), `tasks.complete`, `tasks.assign`, `tasks.get` (link `task`), `people.directory`; `TaskTable`: `tasks.setStatus`; `TaskDialog`: `tasks.save`, `tasks.delete`, `deadlines.forClient` | current |
| Actions | **New task**, quick-add box + **Add** (Enter), segments, chips Mine / Unassigned, person select, **Mark done** and "Give to…" for ticked rows, **See done and cancelled**, **Clear the search and filters**. `/` search, `n` quick add | current |
| Transitions | Task dialog → `clientFile { clientId, tab: 'work' }` | current |
| Loading | Table `loading` | current |
| Empty | `EmptyState` "Nothing to do" (no open tasks, no filters) with **New task**; "Nothing matches"; "Nothing closed yet" | current |
| Error | `LoadProblem` "The tasks couldn’t be loaded" with Try again | current |
| Task by link | A task opened by link (`task`) shows a modal "Task" with `Loading` "Opening the task…" while `tasks.get` answers, then the task dialog; on failure `LoadProblem size="sm"` "The task couldn’t be opened" with the message and **Try again** (`refetch()`), as `InvoiceDialog` does (GAP-AF-07, P3.16) | current |

### 11.3 `calendar` — Calendar

| Aspect | Detail | Status |
|---|---|---|
| Channels | `calendar.range`; dialogs: `DeadlineDialog` (§13.2), `TaskDialog` | current |
| Actions | Month / Week segments, previous / **Today** / next, arrow keys, Home / End within a week; per item **Open** and **Mark filed** | current |
| Transitions | Opens dialogs in place | current |
| Loading | Until `calendar.range` is read (the first read, or another month's or week's while the last one's is kept as a placeholder): summary line "Reading the deadlines and tasks…", the table `aria-busy`, each day cell in a quiet style with a `Skeleton` and no count in its label, and a chosen day shows `Loading` "Reading this day’s deadlines and tasks…" instead of its empty state (GAP-AF-11, P3.19) | current |
| Empty | Chosen day: `EmptyState` "Nothing falls due on this day" | current |
| Error | `LoadProblem` "The calendar couldn’t be read" with Try again | current |

### 11.4 `clients` — Clients

| Aspect | Detail | Status |
|---|---|---|
| Channels | `clients.list` (page and totals), `clients.filterOptions`, `clients.assign`, `clients.setStatus`, `clients.matchingIds` (tick all); `QuickAddDialog`, `PasteImportDialog` (`clients.importPreview`, `clients.importRows`) | current |
| Actions | **Onboarding gaps**, **Paste a list**, **Add a client**; view segments; filters; **Clear the search and filters**, **Show everyone**; paging **Previous** / **Next**; tick all / **Untick all**; bulk assign and status. `/` search, `n` add | current |
| Transitions | Row → `clientFile { clientId }`; `onboardingGaps`; `import` (**Import the workbook**) | current |
| Loading | Table `loading` | current |
| Empty | No clients at all: staff "No clients are yours yet"; others "No clients yet" with **Add a client**, **Paste a list**, **Import the workbook** (partners who can import). List empty: "No clients match" / "No former clients" / "No current clients" | current |
| Error | `LoadProblem` "The client list couldn’t be loaded" with Try again | current |

**Block 11B (P11.57 to P11.59a; behind `clientFolders`; current since P11.59a).** With the switch on, the screen has a tab strip under its title, *Clients* and *Files*; `tab: 'files'` in the route shows the Files list and anything else the client list as above. With the switch off there is no strip. As built (`ClientsScreen.tsx`, `ClientsScreenView.tsx`): the strip is a `Tabs` named "Clients", as Security's and Activity's are, with ← → Home End; the title, its line and its buttons (**Onboarding gaps**, **Paste a list**, **Add a client**) stay above it on both tabs, and Quick add and Paste a list open from either; on the Clients tab the view switch, the search and the filters move from the header into the tab's panel, above the list. Choosing a tab replaces the route (`clients {}` or `clients { tab: 'files' }`). The client list reads the rest of a link as before and never the tab. The files are asked for only while their tab is shown, and the Files list's code is loaded then.

| Aspect (the Files tab) | Detail | Status |
|---|---|---|
| Channels | `files.search` (pages of 50, staff: their own clients' files), `fileTags.list`, `files.open`, `files.show`, `files.tag`, `files.seal`; event `files.changed` | current: `files.search` since P11.58, the screen since P11.59 |
| Actions | Search as you type (sent 300 ms after the last key); filters for tags, type, date and state (present, sealed, missing); column sort; **Previous** / **Next**; tick rows for **Tags** and **Seal** | current since P11.59 (`screens/files/FilesTab.tsx`, `useFilesTab.ts`, `FilesTabView.tsx`), shown from P11.59a. As built: the tag filter is one tag at a time, chosen from a list of the practice's tags by their paths, and a tag with tags under it finds their files (the channel takes several; a picker for several is not built); the type and the state are one at a time too; the two days are the file's modified day, first and last; the ticks stay from page to page |
| Transitions | A row's client → `clientFile { clientId, tab: 'documents' }` | current since P11.59: the row's second button, *This client's files*; the row itself opens the file (`files.open`), and its first button shows it in its folder (`files.show`) |
| Loading | Table `loading` | current since P11.59; the page shown stays while the next is read |
| Empty | "No files match"; with no place chosen, "Client folders have no place yet" (partners: **Open Settings** → `settings { section: 'clientFolders' }`) | current since P11.59: "No files match" with **Clear the search and filters**, or "No files yet"; the notice is the client's tab's (`FilesNoticeBanner`), for each state of the place, and the list is drawn under it from the index whatever it says |
| Error | `LoadProblem` "The files couldn't be loaded" with Try again | current since P11.59 |

As built of the channel (P11.57, P11.58; `src/main/ipc/files.ts` with the rules in `src/main/files/search.ts`; 04_TRD §9.19, *The search across clients*): `files.search` is a read for anyone signed in, `unavailable` while `clientFolders` is off, and client-scoped, proved by what its answer shows (`tests/main/access/files.test.ts`): a member of staff's rows and total are of their own clients' files. It takes `{ text?, tagIds?, kinds?, from?, to?, states?, clientId?, sort?, page? }`, every part optional, and nothing at all for the first page of every file; it answers `{ rows, total, page, pageSize: 50, pages, sort }`, each row a file as the client's tab has one, with its client's id, code and name. `sort` is `{ by, dir }` with `by` one of name, client, folder, size, modified, added; by name where none is sent. A page past the last is answered with the last. A client that is named must be one the person may see (`forbidden` otherwise). Before it searches, it gives every stored document that has no record yet its record as a sealed file, as a client's list and a scan do, so a read writes here too; it stays open while the app is read-only.

**Block 11C (current; behind `enquiries`; P11.146, P11.148).** The strip gains *Enquiries* between *Clients* and *Files*, chosen by `tab: 'enquiries'`.

| Aspect (the Enquiries tab) | Detail | Status |
|---|---|---|
| Channels | `enquiries.list` (pages of 50; staff: their own), `enquiries.save`; event `enquiries.changed` | current |
| Actions | **Add an enquiry**; *Open*, *Won*, *Lost* or *All*, each with its number (open ones to start with); search as you type, by name, contact, address, number or what they want; filters for the step, the source and the owner (managers and partners); column sort; **Previous** / **Next** | current |
| Transitions | Row → `enquiry { enquiryId }` | current |
| Loading / Empty / Error | Table `loading`; "No enquiries yet" with **Add an enquiry**; "No open enquiries" with **Show all**; "No enquiries match" with **Clear the search and filters**; `LoadProblem` "The enquiries couldn't be loaded" | current |

**Block 11G (current; behind `onboarding`; P11.319, P11.320).** The strip gains *Onboarding* before *Files*, chosen by `tab: 'onboarding'`.

| Aspect (the Onboarding tab) | Detail | Status |
|---|---|---|
| Channels | `clientOnboarding.list` (staff: their own); event `clientOnboarding.changed` | current |
| Actions | *Everyone*, *Stalled*, *To look at*, *Ready*, each with its number; column sort | current |
| Transitions | Row → `clientFile { clientId, tab: 'onboarding' }` | current |
| Loading / Empty / Error | Table `loading`; "Nobody is being onboarded" with how somebody comes to be; "None of them" for a view; `LoadProblem` "The clients being onboarded couldn't be loaded" | current |

### 11.5 `communications` — Communications

| Aspect | Detail | Status |
|---|---|---|
| Channels | `comms.conversations` (list, and follow-ups due), `comms.timeline`, `email.status`; `ComposeDialog`: `templates.list`, `templates.merge`, `templates.suggest`, `email.send`, `whatsapp.open`; `LogDialog`: `comms.log`, `comms.update`, `comms.completeFollowUp`; `Timeline`: `comms.completeFollowUp`, `comms.delete`; Templates tab: `templates.list`, `templates.save`, `templates.delete`, `templates.reset`, `templates.merge` | current |
| Actions | Tabs Conversations / Templates; filter segments; per client: email, WhatsApp, log call / meeting / note (WriteButtons) | current |
| Transitions | `communications { clientId }`; `clientFile { clientId, tab: 'communications' }`; `whatsapp.open` hands `https://wa.me/` to the OS (allow-list) | current |
| Loading | `Loading` "Loading conversations…", "Loading follow-ups…", "Loading the conversation…", "Loading the templates…", "Opening…" (compose), "Making the preview…" | current |
| Empty | "Choose a client to see their conversation"; "Nothing to follow up today"; "Nothing yet with this client"; "Nothing of this kind yet"; Templates "No templates yet"; the conversation list "No conversations yet" and, with a search or filter, "No conversation matches" (`CommunicationsScreen.tsx:85`; so at `8a01ebf`) | current |
| Error | "The conversations couldn’t be loaded", "The follow-ups couldn’t be loaded", "The conversation couldn’t be loaded" (`ClientProblem`), "The templates couldn’t be loaded", "The preview couldn’t be made", "The message couldn’t be started" — each with Try again | current |

**Block 11C (current; behind `enquiries`; P11.179 to P11.196).** For managers and partners the strip gains *Review list* between *Conversations* and *Templates*, with the number waiting, chosen by `tab: 'review'`.

| Aspect (the Review list tab) | Detail | Status |
|---|---|---|
| Channels | `messages.held` (pages of 50), `.get`, `.candidates`, `.chooseFiles`, `.add`, `.openFile`, `.fileToClient`, `.fileToEnquiry`, `.dismiss`, `.block`; event `messages.changed` | current |
| Actions | Open a message; open one of its files (a read-only copy); **New enquiry…**, **Attach…**, **Block the sender…**, **Dismiss…** (§13.13); **Add a message**; filter by Email or WhatsApp | current |
| Transitions | After any of the four the next message is opened; after the first two, `clientFile { clientId, tab: 'communications' }` or `enquiry { enquiryId }` from **Open** in the notice | current |
| Loading / Empty / Error | "Loading the review list…"; "Nothing to review" with what the list is for; "This message is no longer here" when another PC dealt with it, never while this one does; `LoadProblem` "The review list couldn't be loaded" or "The message couldn't be loaded" | current |

**Block 11E (current; behind `groupReminders`; P11.279 to P11.289).** For managers and partners the strip gains *Group reminders* before *Templates*, chosen by `tab: 'group'`.

| Aspect (the Group reminders tab) | Detail | Status |
|---|---|---|
| Channels | `groupMessages.list`, `.get`, `.pause`, `.resume`, `.tryAgain`, `.stop`; the dialog's (§13.15); event `groupMessages.changed` | current |
| Actions | **New group reminder**; open one of the list; **Pause**, **Go on**, **Try the 3 not sent again**, **Stop…** (which asks first); *What it says*; *Everyone*, *Went wrong*, *Left out* | current |
| Transitions | A client's row → `communications { clientId }`; **Open Settings → Email** while email can't be sent from the app | current |
| Loading / Empty / Error | "Loading the group reminders…"; "No group reminders yet" with what one is; `LoadProblem` "The group reminders couldn't be loaded" or "The group reminder couldn't be loaded" | current |

**Block 11G (current; behind `onboarding`; P11.322, P11.323).** The strip gains *Chasers due* after *Review list*, with how many clients, chosen by `tab: 'chasers'`.

| Aspect (the Chasers due tab) | Detail | Status |
|---|---|---|
| Channels | `clientOnboarding.chasers`, `.asked`; the message dialog's (`templates.merge` with `onboarding_items`, `email.send`, `whatsapp.open`); event `clientOnboarding.changed` | current |
| Actions | **Email them**, **WhatsApp**: the *Onboarding reminder* filled in, for a person to send; once it has gone the client is noted as asked. **I have asked them**: a call or a visit | current |
| Transitions | **Their checklist** → `clientFile { clientId, tab: 'onboarding' }` | current |
| Loading / Empty / Error | "Loading whom to ask again…"; "Nobody to ask again today" with when somebody comes up; `LoadProblem` "Whom to ask again couldn't be loaded" | current |

**Block 11H (current; behind `letters`, and client folders; P11.363, P11.364).** The strip gains *Letters* after *Chasers due*, chosen by `tab: 'letters'`.

| Aspect (the Letters tab) | Detail | Status |
|---|---|---|
| Channels | `letters.list` (staff: their own clients' and enquiries'); event `letters.changed` | current |
| Actions | *Open*, *To send*, *Waiting*, *Past their day*, *Closed*, each with its number; column sort | current |
| Transitions | Row → `clientFile { clientId, tab: 'letters' }`, or `enquiry { enquiryId }` | current |
| Loading / Empty / Error | Table `loading`; "No proposals or letters yet" with where one is written; "None of them" for a view; `LoadProblem` "The proposals and letters couldn't be loaded" | current |

### 11.6 `deadlines` — Deadlines

| Aspect | Detail | Status |
|---|---|---|
| Channels | `deadlines.list`, `deadlines.summary`; `DeadlineDialog` (§13.2): `deadlines.get`, `deadlines.assign`, `deadlines.markFiled`, `deadlines.markNotNeeded`, `deadlines.reopen`, `people.directory` | current |
| Actions | **HMRC submissions**; due-window and view segments; filters; **Clear the search and filters**; **See filed and not needed**; **Show all open**; **Show {next window}**; per row open, mark filed, not needed. `/` search | current |
| Transitions | `hmrc`, `clients`, `clientFile { clientId, tab: 'deadlines' }` | current |
| Loading | Table `loading` | current |
| Empty | "No open deadlines" (with **Open the client list**, **See filed and not needed**); done view "Nothing closed yet" / "Nothing matches"; window "Nothing overdue" / "Nothing due in the {window}" | current |
| Error | `LoadProblem` "The deadlines couldn’t be loaded" with Try again | current |
| Due windows | `DUE_WINDOWS` is `overdue`, `week`, `month`, `quarter`, `all` (`src/shared/contracts/compliance.ts:50`). Target (07 §36.3, §30.5; C6.14, C15.10b, C15.11): the chips read Overdue, Next 7 days, Next 30 days, **Next 90 days** (the default), **Later** (due more than 90 days ahead, with its own facet count), All open; overdue rows sit in their own section above the list and are no longer added to every other window (the Overdue chip stays); a footer under every window says "N more due later. Show", which switches to *Later*. The list limit stays 500 (2,000 at most) | target |
| Badges | Target: **Period in progress** on a row whose period has not ended (year-in-progress rows, 07 §36.2 (b)); **Added by hand** (origin `manual`, rule `manual`) and **Changed by hand** (rule `manual:override:…`, §13.8); the **HMRC** chip on a row HMRC's sync keeps, and **HMRC, stale** when the client's feed has stopped (07 §29.8) | target |
| Health check (managers) | `deadlines.health` exists, managers and partners, read-only counts with no names (`src/main/ipc/compliance.ts:115`, `src/main/records/compliance/health.ts`); no screen calls it yet. Target: **Health check** on this screen's header for managers and partners opens the read-only panel of §13.11 (C6.18b) | gap (channel current, screen target) |

### 11.7 `hmrc` — HMRC

The submissions log (`HmrcTab.tsx`) under the page header *HMRC*. Until OD-63 it was the HMRC tab of one screen with AML (§10's note).

| Aspect | Detail | Status |
|---|---|---|
| Channels | `hmrc.list`; `SubmissionDialog`: `hmrc.save`, `hmrc.delete`, `deadlines.forClient` | current |
| Actions | **Log a submission**; search and filters (kind of return, what HMRC said, submitted by, submitted from and to), **Clear**, **Clear the search and filters** | current |
| Filing guard (DC-19, P7.25) | `hmrc.save` refuses to link a deadline whose period is still running, under the deadline field ("This period ends on {date}; it can’t be filed yet."), and a submitted date on or before an ended period's last day, under that field. The dialog's *The deadline it files* lists a deadline whose period is still running as a disabled option, "{period} · Period ends {date}"; one that has ended, or a kind that may be filed early, stays a choice. Both sides use the shared `filingOpensOn()` (P7.25b) | current |
| Transitions | Opens `SubmissionDialog` in place | current |
| Loading | Table `loading` | current |
| Empty | "No HMRC submissions logged yet" with **Log a submission**; "Nothing matches" | current |
| Error | `LoadProblem` "The submissions log couldn’t be loaded" with Try again | current |

### 11.7a `aml` — AML

Every client's AML standing (`AmlTab.tsx`, the aml domain's) under the page header *AML*. Until OD-63 it was the AML tab of one screen with HMRC (§10's note).

| Aspect | Detail | Status |
|---|---|---|
| Channels | `aml.list`; `AmlCheckDialog`: `aml.save`, `aml.delete`, `people.directory`, `aml.reveal` | current |
| Actions | **Record a check**; tiles (*Reviews overdue*, *Reviews due*, *No check yet*, *High risk*); segments *Current clients*, *No longer clients*, *Everyone*; search, chips and filters (risk level, looked after by), **Clear**, **Clear the search and filters** | current |
| Transitions | Row → `clientFile { clientId, tab: 'aml' }`; `clients` (**Open Clients**) | current |
| Loading | Table `loading` | current |
| Empty | "No clients to check yet" with **Open Clients**; "Nothing matches" | current |
| Error | `LoadProblem` "The AML list couldn’t be loaded" with Try again | current |

### 11.8 `risk` — Risk

| Aspect | Detail | Status |
|---|---|---|
| Channels | `risk.report`, `risk.exportCsv` (allowed read-only) | current |
| Actions | **Save as CSV…**, factor links, filters, **Clear**, **Show all {n}**, "How the score works" **Show** / **Hide** | current |
| Transitions | Row → `clientFile { clientId }`; `clients`; each factor's own target screen | current |
| Loading | Table `loading` | current |
| Empty | "No clients are assigned to you yet" (staff) / "No clients yet" with **Open Clients**; "Nothing matches" / "Nothing found for any client" | current |
| Error | `LoadProblem` "The risk list couldn’t be worked out" with Try again | current |

### 11.9 `billing` — Billing

| Aspect | Detail | Status |
|---|---|---|
| Channels | `billing.summary`; Invoices tab `invoices.list`; Receipts tab `receipts.list`; Owed tab `billing.owedByClient`; dialogs (§13.1): `invoices.get`, `invoices.save`, `invoices.issue`, `invoices.delete`, `invoices.reopen`, `invoices.print`, `invoices.savePdf`, `invoices.markPaid`, `invoices.cancel`; `ReceiptDialog`: `receipts.save`, `receipts.delete`, `invoices.list`, `invoices.get`, `clients.get`; `BillingSettingsDialog`: `billing.settings`, `billing.saveSettings` | current |
| Actions | **Numbering** (managers), **Record a receipt**, **New invoice**; tiles Owed / Overdue / Held on account / Unbilled work; tabs Invoices / Receipts / Owed by client | current |
| Transitions | Tiles → `billing { tab }`, `wip`; Owed row → `clientFile { clientId, tab: 'work' }`; invoice dialog **Client file** | current |
| Loading | Tiles `StatTile loading`; tables `loading`; dialog "Opening the invoice…", "Reading the settings…" | current |
| Empty | "No invoices yet"; "Nothing overdue" / "Nothing open" / "No {filter} invoices"; "Nothing matches"; "No receipts yet"; "Nothing owed" | current |
| Error | "The invoices couldn’t be loaded"; "The receipts couldn’t be loaded"; "What is owed couldn’t be worked out"; "The invoice couldn’t be opened"; "The settings couldn’t be read" | current |
| Gap | `billing.summary` has no error state: the four tiles stay in their loading placeholder for ever if it fails (GAP-AF-03) | gap |

### 11.10 `wip` — Work in progress

| Aspect | Detail | Status |
|---|---|---|
| Channels | `wip.list`, `clients.get`, `wip.bill`, `wip.setBillable`; `WipDialog`: `wip.save`, `wip.delete`, `clients.get` | current |
| Actions | **Record work**, per-client **Bill**, view segments, **Clear**, **Clear the search and filters**, ticked rows **Bill these**, **Mark billable** / **Mark not billable** | current |
| Transitions | `billing { tab: 'invoices', invoice }` after billing or from a billed row | current |
| Loading | Tiles `loading`; per-client panel `Skeleton`; table `loading` | current |
| Empty | "No work in progress yet"; "Nothing unbilled" / "Nothing {view}"; "Nothing matches" | current |
| Error | `LoadProblem` "Work in progress couldn’t be loaded" with Try again | current |

### 11.11 `forecast` — Forecast (managers)

| Aspect | Detail | Status |
|---|---|---|
| Channels | `forecast.get`; `AssistantBriefing` (`assistant.briefing`) | current |
| Actions | Months-ahead segments; tiles and chart links | current |
| Transitions | `deadlines`, `clients`, `tasks`, `wip`, `billing { tab: 'owed' }`, `billing` | current |
| Loading | Four `StatTile` placeholders "Overdue now", "Due ahead", "Busiest month", "Owed to the practice" | current |
| Empty | "Nothing falls due in these months" | current |
| Error | `LoadProblem` "The forecast couldn’t be worked out" with Try again | current |

### 11.12 `reports` — Reports (managers)

| Aspect | Detail | Status |
|---|---|---|
| Channels | `reports.practice`, `reports.exportPdf` (allowed read-only) | current |
| Actions | **Export PDF…**; **Open Deadlines**, **Open Billing**, **Open AML**, **Open Clients**; tiles | current |
| Transitions | `clients`, `deadlines { due: 'overdue' }`, `deadlines`, `billing { tab: 'owed' }`, `tasks`, `aml`, `clientFile { clientId, tab: 'work' }` | current |
| Loading | Tiles `loading` | current |
| Empty | "Nothing overdue or due in 90 days"; "No client owes anything" | current |
| Error | `LoadProblem` "The report couldn’t be worked out" with Try again | current |

### 11.13 `security` — Security (managers)

| Aspect | Detail | Status |
|---|---|---|
| Channels | Overview: `security.overview` (re-read on `backup.changed`, `recovery.changed`, `system.statusChanged`, `licence.changed`), `security.signIns`. Audit log: `audit.list`, `audit.check`, `audit.exportCsv` (allowed read-only) | current |
| Actions | Tabs Overview / Audit log; **Check again**; links; audit filters, **Save as CSV…** / **Save these as CSV…**, load more | current |
| Transitions | `settings { section: 'backups' \| 'vault' \| 'account' \| 'people' }`, `licence`, `security { tab: 'audit' }`, audit row → `clientFile { clientId }` | current |
| Loading | Overview `Skeleton`; "Checking the audit log…"; "Reading the audit log…"; sign-ins table `loading` | current |
| Empty | "No entries match" / "Nothing recorded yet"; "No failed attempts in this time" / "No sign-ins in this time" | current |
| Error | "The overview couldn’t be read"; "The log couldn’t be checked"; "The audit log couldn’t be read"; "The sign-ins couldn’t be read" — with Try again | current |

### 11.14 `activity` — Activity

| Aspect | Detail | Status |
|---|---|---|
| Channels | Today: `activity.health`, `notifications.list`, `notifications.count`, `notifications.markDone`, `companiesHouse.status`, `companiesHouse.changes`, `companiesHouse.checkNow`, `activity.day` (events `backup.changed`, `system.statusChanged`, `licence.changed`, `companiesHouse.changed`, `companiesHouse.checkProgressed`). Notifications: `notifications.list`, `notifications.count`, `notifications.refresh`, `notifications.markRead`, `notifications.markDone`, `notifications.reopen` | current |
| Actions | Tabs Today / Notifications (badge = open count); day and kind segments; Companies House check now; mark done, all done (confirm), reopen | current |
| Transitions | `licence`, `settings { section: 'backups' \| 'companiesHouse' \| 'notifications' }`, `companiesHouseWatch` (managers and partners: *See every change* under the Companies House changes), `activity { tab: 'notifications' }`, `clientFile { clientId }`, a notification's own route (§14) | current |
| Loading | `Skeleton` (health, Companies House); "Reading the day’s changes…"; "Reading your notifications…" | current |
| Empty | "Nothing recorded yet today" / "Nothing recorded that day"; "Nothing needs your attention" / "No {kind} notifications need attention" / "Nothing marked done in the last 90 days" | current |
| Error | "How things stand couldn’t be read"; "Your notifications couldn’t be read"; "The Companies House changes couldn’t be read"; "The day’s changes couldn’t be read" — with Try again | current |

### 11.14a `companiesHouseWatch` — Companies House watch (managers and partners)

What the daily check found, under the page header *Companies House* ("The daily check of every client company, and what it found"): a summary (status line, tiles *Client companies*, *Red flags*, *Not found*, *Last check*, and a progress bar while a check runs), a list of clients whose record differs from the register, and three tabs, *Red flags* (default), *Changes* and *Not found*. State is in `useWatch.ts`; `WatchScreen.tsx` only draws it. Managers and partners see every client; main scopes the rows for anyone else.

| Aspect | Detail | Status |
|---|---|---|
| Channels | `companiesHouse.status` (refetched every 2 s while a check runs), `companiesHouse.flagged`, `companiesHouse.differing` (read on its own, so its failure does not hide the rest), `companiesHouse.changes` (read only while *Changes* is open), `companiesHouse.notFoundList` (read only while *Not found* is open), `companiesHouse.checkNow`; the dialog `UpdateFromCompaniesHouseDialog`: `companiesHouse.preview`, `companiesHouse.applyToClient`; events `companiesHouse.changed` (refetch), `companiesHouse.checkProgressed` | current |
| Actions | **Check every client company now** (manager and above; disabled with a reason when the practice has no API key or a check is running); tabs; **Show them** / **Hide them** for the clients that differ from the register, each with **Update from Companies House**; per red-flag row **Open client** (the client's Companies House tab), **Update from Companies House**, **Open Risk**; *Changes* filters (How far back: Today, 7, 30, 90, 365 days; Kind of change; Client; Red flags only; Clear); *Not found* rows **Open client** (the Registers tab, where the number is corrected) and **Search the register** (Companies House's public search, opened outside the app) | current |
| Transitions | `clientFile { clientId, tab: 'companiesHouse' }`, `clientFile { clientId, tab: 'registers' }`, `risk`; opens `UpdateFromCompaniesHouseDialog` in place. Entered from `activity` (*See every change*), `settings { section: 'companiesHouse' }` (the tiles and *See the red flags*) and the end-of-check notice | current |
| Loading | "Reading the Companies House watch…"; "Reading the changes…"; "Reading the companies not found…" | current |
| Empty | "No red flags as last seen"; "No changes in this period" (with the filters set: "Nothing matches the filters. Clear them, or look further back."); "Every client company was found" | current |
| Error | `LoadProblem` "The Companies House watch couldn’t be read"; "The changes couldn’t be read"; "The companies not found couldn’t be read" — with Try again | current |

### 11.15 `onboardingGaps` — Onboarding gaps

| Aspect | Detail | Status |
|---|---|---|
| Channels | `onboarding.gaps`, `onboarding.recheck`; mark dialog `onboarding.mark`, `onboarding.unmark` | current |
| Actions | **Copy as table**, **Recheck all clients**, filters, **Clear**; per gap **Mark as provided**, **Not needed…**, **Waive** | current |
| Transitions | `clients`, row → `clientFile { clientId }` | current |
| Loading | `Loading` "Checking every client…" | current |
| Empty | "No current clients to check" / "No gaps" with **Open the client list**; "No clients match" | current |
| Error | `LoadProblem` "The gaps couldn’t be loaded" with Try again | current |

### 11.16 `practice` — Practice details

| Aspect | Detail | Status |
|---|---|---|
| Channels | `practice.overview`; `IdentifierDialog`: `practice.saveIdentifier`, `practice.removeIdentifier`; `VaultPanel` (managers who can manage): `vault.status`, `vault.unlock`, `vault.lock`, `vault.reveal`, `vault.removeSecret`; `LoginDialog`: `vault.saveLogin`, `vault.removeLogin` | current |
| Actions | **Firm details**, **Add a reference** (when `canEdit`), **Edit in Settings**, vault unlock (§13.4) | current |
| Transitions | `settings { section: 'firm' }`; waiting authorisation row → `clientFile { clientId, tab: 'references' }` | current |
| Loading | `Loading` "Loading the practice’s details…" | current |
| Empty | "The firm’s own tax references aren’t on the firm record yet"; "No identifiers recorded yet"; "Nothing waiting on clients" | current |
| Error | `LoadProblem` "Practice details couldn’t be loaded" with Try again | current |

### 11.17 `clientFile` — Client file and its tabs

Header channel: `clients.get`. Header actions: **All clients** → `clients`; **Email** → `communications { clientId, compose: 'email' }`; **Log a call** → `communications { clientId, log: 'call' }`; **New task** → `tasks { clientId, new: 'task' }`; **Edit** (WriteButton) → `ClientEditDialog` (`clients.update`, `clients.setStatus`, `clients.delete` after `clients.deleteCheck`; on delete → `clients`; when the VAT number, the name, the trading name or the VAT registration date differs from the stored value, **Save changes** first calls `hmrcSync.checkIdentityChange` (`useIdentityRecheck`; OD-78, 07 §28): a warning or a possible match with another client opens *Check this before saving*, which shows them with the recommended action and offers **Save anyway** and **Go back**; with nothing to report the save goes straight through, as does a save that touches none of the four; a check that fails opens *The check couldn’t be made* with the same two buttons and never blocks the save); **Assign** (when `can.assign`); "{n} references to look at"; sealed values reveal with `clients.reveal`. Tabs change with `navigate('clientFile', { clientId, tab }, { replace: true })`; the screen stays mounted.

| Header state | Shown | Status |
|---|---|---|
| No `clientId` | Title "Client file" and a panel "Open a client from the client list, or find one with Go to… (Ctrl+K)." | gap (GAP-AF-10) |
| Loading | `Skeleton` title and fact placeholders ("Opening the client file" for screen readers) | current |
| Not found | Title "Client not found" — "This client isn’t in the practice: it may have been deleted." | current |
| Forbidden (staff, not their client) | Title "Not one of your clients" — "A manager or a partner can give it to you." | current |
| Other error | Title "Client file" — "The client couldn’t be read just now." | current |

Every tab uses `ClientProblem` (`screens/clients/kit/ui.tsx`) for errors: `not_found` → `EmptyState` "This client isn’t in the practice" with **Open the client list**; `forbidden` → "Not one of your clients" with **Show my clients** (`clients { assignee: 'me' }`); otherwise `LoadProblem` "{What} couldn’t be loaded" with Try again. All tabs have `minRole` staff (`clientFileTabs.ts`).

| Tab (`tab` param) | Channels | Loading | Empty | Error (`ClientProblem` "…") | Transitions |
|---|---|---|---|---|---|
| `overview` (default) | `clients.get`, `clients.services`, `clients.contacts`, `clients.registers`; `ServiceDialog` `clients.saveService` / `removeService`; `assistant.briefing` | "Loading the overview…", section `Skeleton`s | "No services yet", "No contacts yet" | "The overview", "The services", "The contacts" | other tabs |
| `contacts` | `clients.contacts`; `ContactDialog` `clients.saveContact` / `removeContact` | "Loading the contacts…" | "No contacts yet" | "The contacts" | — |
| `registers` | `clients.get`, `clients.registers`, `clients.contacts`; register dialogs `clients.save/remove` for PayrollScheme, PayrollYear, Pension, SaRegistration, IncomeSource, Link, OtherName, Member | "Loading the registers…" | "Nobody on the register yet", "No PAYE scheme", "No workplace pension", "No links yet", plain lines for SA and years | (`ClientProblem`) | linked client → `clientFile { clientId }` |
| `deadlines` | `deadlines.forClient`, `deadlines.recheck`; `DeadlineDialog` | "Loading the deadlines…" | "No deadlines: {no longer …}", "Nothing open", "No services that give deadlines" | "The deadlines" | `clientFile { tab }` |
| `work` | `work.forClient`, `wip.bill`; task, WIP, invoice, receipt dialogs | "Loading the work…" | "Nothing to do", "Nothing unbilled", "No invoices yet", "Nothing received yet" | "The work" | `tasks { clientId }`, `wip { clientId }` |
| `aml` | `aml.forClient`; `AmlCheckDialog` | "Loading the AML checks…" | "No AML checks on file", "Customer due diligence not yet recorded" | "The AML checks" | — |
| `communications` | `comms.timeline` and comms dialogs (as §11.5) | "Loading the conversation…" | "Nothing yet with this client" | "The conversation" | `communications { clientId }` |
| `documents` | `documents.list`, `documents.add`, `documents.open`, `documents.showInFolder`, `documents.openFolder`, `documents.delete`, `documents.update` | "Loading the documents…" | "No documents yet" | "The documents" | opens files in their own app |
| `references` | `references.forClient`, `vault.withdrawConsent`; `IdentifierDialog` `references.saveIdentifier` / `removeIdentifier`; `AuthorisationDialog` `references.saveAuthorisation` / `removeAuthorisation` / `setAuthorisationCode` / `revealAuthorisationCode`; `ConsentDialog` `vault.recordConsent`; `VaultPanel` | "Loading the references…" | "No references held on the client record yet", "No further references yet", "No agent authorisations recorded", "No permission on record" | "The references" | — |
| `companiesHouse` | `clients.get`, `companiesHouse.forClient`, `companiesHouse.company`; `UpdateFromCompaniesHouseDialog` `companiesHouse.preview`, `companiesHouse.applyToClient` | "Loading Companies House…", live `Skeleton`, "Reading Companies House…" | "Not checked yet", "The register can’t be read yet", "No officers are on the register.", "None on the register.", "Nothing filed yet." | "The client", "Companies House"; live read `LoadProblem` "Companies House couldn’t be read" | `settings { section: 'companiesHouse' }`, `clientFile { tab: 'overview' }` |
| `issues` | `issues.list { clientId }` | "Loading the issues…" | "No data issues for this client" | "The issues" | — |
| `hmrc` | `hmrcAgent.authorisation`, `hmrcAgent.refresh`, `.cancel`, `.deauthorise`; `hmrcSync.identity`, `.confirmIdentity`, `.chooseVatFiler`, `.suggestions`, `.applySuggestion`; `hmrcVat.client`; `hmrcPay.journeys`, `.start`, `.check`; `hmrcItsa.client`; the two dialogs (§13.6, §13.7); events `hmrcConnection.changed`, `hmrcData.changed` | One per card: "Reading the client’s HMRC record…", "Reading the business HMRC returns…", "Reading what HMRC’s record suggests…", "Reading the client’s VAT periods…", "…VAT account…", "…VAT penalties…", "Reading the client’s Income Tax…" | "Not connected to HMRC", "Not authorised", "No business name from HMRC yet", "Nothing to suggest", "No VAT periods yet", "Nothing owed on record", "No penalties on record", "No businesses on record", "No quarterly updates or tax return yet", "No estimate yet" | Each card's own `LoadProblem` ("The client’s HMRC record couldn’t be read", …) with Try again | `settings { section: 'hmrc' }` (**Open Settings → HMRC**, managers and partners); HMRC's payment page in the browser (**Pay now**) — §11.17a |

The `documents` tab with the `clientFolders` switch on (block 11B, 08 §5; P11.49 to P11.62; current behind it): the tab is titled **Files** and draws `ClientFilesTab` (`screens/files/`), under the same id, so every link to it still works. With the switch off it is the Documents tab above, unchanged.

| Aspect (the Files tab) | Detail | Status |
|---|---|---|
| Channels | `files.list`, `files.add`, `files.paste`, the bridge's `addDropped` (`files.addDropped`), `files.open`, `files.show`, `files.openFolder`, `files.makeFolder`, `files.update`, `files.move`, `files.tag`, `files.seal`, `files.unseal`, `files.forget`; `fileTags.list`, `fileTags.save`; for a sealed file's category and whether it is an identity document, `documents.list`; event `files.changed` | current (`src/main/ipc/files.ts`; P11.33 to P11.62). As built a sealed file is opened by `files.open` and renamed by `files.update`, as any other; since P11.70a its dialog changes its category (`documents.update`) and deletes it (`documents.delete`) |
| Actions | **Add files** (to a sub-folder, or *Identity document (sealed)*), **Paste** (Ctrl+V), drop files on the tab, **Open the folder**; a row's **Open**, **Show in folder**, **Tags**, **Change** (name, note, folder, another client), **Seal** or **Unseal** (managers and partners); search as you type, column sort, **Group by** folder, tag, type or month; tick rows for **Tags**, **Move**, **Seal**, **Unseal** | current (P11.49 to P11.62a) |
| Loading | "Loading the files…" | current (P11.49) |
| States | Client folders have no place yet (partners: **Open Settings**); this PC isn't connected to the place (managers and partners: **Open Settings**); the place can't be reached (**Try again**); the client's folder isn't made yet, or is missing (**Make the folder**); "No files yet" (**Add files**) | current (P11.49), as a notice over the list |
| Missing files | Listed last under *Missing from the folder*, each with who added it, when, and when it went missing; **Forget** for partners | current (P11.55) |
| Notices | After an add: what was added, what was skipped and why, and "Already filed here as …" or "Already filed under another client" | current (P11.55) |
| Error | `ClientProblem` "The files" | current (P11.49) |
| Transitions | Opens files in their own program where they are; a sealed file as a read-only copy; a file of no document type is shown in its folder | current (P11.37, P11.50a) |

Built so far of the tab itself (P11.49; `screens/files/ClientFilesTab.tsx`, `useClientFilesTab.ts`, `ClientFilesTabView.tsx`; not reachable until P11.49a puts it in the tab list):

- It reads `files.list` and `fileTags.list` and draws one card, *Files*: a table of every file the index holds (the file with its note, the folder, its tags by name, the size, when it was modified, when it was added and by whom, or "Found in the folder"), a row's click to **Open** it and its **Show in its folder**. A sealed file says "Sealed" beside a lock, and a missing one "Missing" beside a warning sign.
- Above the table: **Open the folder** (while the client's folder is there on this PC), a list for where new files go (the client's sub-folders, General first, and *Identity document (sealed)*), and **Add files** (`files.add`, with `sealAs: 'identity'` for the sealed entry). What was added is a toast, and each file that wasn't is a warning with why.
- What stands between this PC and the client's folder is a notice above the card, in words, with its one step: no place chosen yet (partners: **Open Settings**; others are told a partner chooses), this PC not connected or connected to the wrong folder (managers and partners: **Open Settings**), the place out of reach (**Try again**), the client's folder not made yet or missing (**Make the folder**, `files.makeFolder`). The list is drawn under every notice, because it comes from the index.
- Files dragged over the tab show a drop area round it, with where they would go in words (P11.61b): "Drop to add to Tax", the sub-folder of the row or of the folder group under the pointer when new files can go there, else the one chosen above the table. With *Identity document (sealed)* chosen a drop is sealed wherever it lands ("Drop to add sealed, as an identity document"). Dropping adds them (`files.addDropped`, through the bridge) and says what was added, skipped and filed already as **Add files** does, which is the way to the same without a pointer. A folder is skipped with why; something that is no file says "Only files can be added. Drop them from File Explorer or Finder." Text dragged into the search box is the box's. While the app is read-only the area says so and takes nothing.
- **Paste** beside **Add files** (P11.62) adds what the clipboard holds where new files go (`files.paste`): a picture, or a copied file, one at a time, as its hint says. Ctrl V (⌘V on a Mac) does the same while the focus is in the tab, on its name in the row of tabs, or nowhere, and no text box or dialog has it. What it came to is said as an add's is. With nothing there to file, a quiet notice: "Nothing to paste", "There is nothing on the clipboard that can be filed."
- With no files: "No files yet", with what to do. Loading: "Loading the files…". An error: `ClientProblem` "The files".

Built so far of the Files tab's channels (behind `clientFolders`; the tab above calls the first six):

- `files.list` (P11.34): `{ clientId }` gives `ClientFiles` to anyone who may see the client, and refuses anyone else before anything is looked at. It says where the place stands on this PC (`unset`, `unconnected`, `unreachable`, `mismatch` or `ready`), where the client's folder stands by its record (`not_made`, `made` or `missing`; none while the client has no record of one), with the folder's path while it is made and the place is ready, the sub-folders a file can go in, and every file the index holds: present, missing and sealed, each with its tags by id, who added it, and whether its type opens in its own program. `sameContent` lists the contents held by more than one file: the client's own files by id, files under other clients the person may see by name and client (the first ten), and a count for clients the person may not see. `can.forget` is true for a partner. The list comes from the index whatever the place's state, so each state of the tab still has the files behind it; only the place's marker is read on the disk.
- `files.add` (P11.36): `{ clientId, subFolder? }`, a write, so it is refused while the app is read-only. The main process shows the file dialog ("Add files for {client}") and copies what the person chooses into the sub-folder named, or into General. The answer is `AddFilesResult`: `added` (each with the name it was given, which carries a number when the folder already had that name, its sub-folder, its size, and `already`: where the same content was filed before it, or null), `skipped` (each with its name and why, in words), and `cancelled` when the dialog was closed with nothing chosen. Before the dialog is shown the request is refused for `paths` (`invalid`; a screen never sends a path), a client the person may not see, a place that isn't ready on this PC (in words that say what to do and never hold the path), a folder that isn't made or has gone ("Make the folder again first"), and a sub-folder that can't be one or that the folder doesn't have. More than 500 chosen files are refused with words that say how to add more. `files.changed` is sent for the client when anything was added.
- A client's folder that was never made is made with their first file, whether it is chosen, dropped or pasted (P11.313); one that was made and has gone is refused as before, for a person to say where it went.
- `files.add` with `sealAs` (P11.48a): `{ clientId, sealAs }`, where `sealAs` is a document category, adds what the person chooses sealed from the start: each file is encrypted straight into the app's own store and listed as a sealed file, with no sub-folder, and no plain copy is written to the client's folder at any moment. It is how the tab's **Add files** offers *Identity document (sealed)* (`sealAs: 'identity'`). The dialog is titled "Add sealed files for {client}". No place has to be ready on this PC, and the client's folder need not be made. Before the dialog is shown the request is refused for `paths`, a client the person may not see, a category that is not the documents' (`invalid` beside `sealAs`), and a `subFolder` sent with it (`invalid` beside `subFolder`: "A sealed file is kept in the encrypted store, not in a sub-folder. Choose one or the other."); `sealAs` and `subFolder` sent as null are as if not sent. A file is skipped in the words an add uses, or the store's own (with no key for the documents, nothing is kept plain). `already` names a plain copy of the same content in the client's folder, for the person to seal or delete. `files.changed` is sent once when any file was added.
- `files.paste` (P11.60a): `{ clientId, subFolder?, sealAs? }`, a write, adds what the clipboard holds as `files.add` adds a chosen file, with the same answer and the same refusals, all settled before the clipboard is read. The main process reads the clipboard itself: a file copied in File Explorer or Finder (one at a time), or a picture, saved as "Pasted picture 2026-12-25 1432.png", the time in the UK. Nothing there that can be filed is `invalid` beside `clipboard`: "There is nothing on the clipboard that can be filed."
- `files.addDropped` (P11.61): `{ clientId, subFolder?, sealAs?, paths }`, a write, adds files dropped on a screen as `files.add` adds chosen ones, with the same answer and the same refusals. The one channel that takes paths: between 1 and 500 whole paths, a file dropped twice taken once. Only the bridge calls it (P11.61a): it reads each path from the file the person dropped. Each is then checked as a chosen file is, so a folder or a link is skipped ("Only files can be added"), and so are a file that has gone and one of the app's own.
- `files.open`, `files.show` (P11.38): `{ id }`, the file's record; reads, so they work while the app is read-only. `files.open` answers `{ shownInFolder }`: false when the file was opened in its own program where it is, true when it was shown in its folder instead because its type is not one the app opens, or it is a Mac alias. `files.show` selects the file in File Explorer or Finder. Each is refused `forbidden` for a file of a client the person may not see, `not_found` for a file that has gone ("… is missing from the client's folder. It may have been moved or deleted outside the app."), `conflict` when a folder or a link has the file's place, and `conflict` in words when the place is not ready on this PC. A sealed file is opened or shown by the documents store as a read-only copy, with or without a place.
- `files.openFolder` (P11.38): `{ clientId, subFolder? }` opens the client's folder, or the sub-folder named, in File Explorer or Finder; one of the sub-folders a new folder starts with is made again if it has gone. Refused as the two above are, and `invalid` for a sub-folder that can't be one or that the folder doesn't have.
- `files.makeFolder` (P11.38a): `{ clientId }`, a write. It makes the client's folder when it was never made or has gone, with the sub-folders a new folder starts with, and makes the folder's record first where the client has none. A folder that is there after all, under the record's name or as the one folder that starts with the client's code, is taken and nothing is made. It answers the folder's name, `made` and its path on this PC, and sends `files.changed` for the client. It is refused `forbidden` for another's client, `conflict` in words while the place is not ready on this PC, and `conflict` in the words a pass would record: something else has the folder's name, two folders could be the client's, or the folder couldn't be made. Each change it makes is on the client's history: `files.folder.record` for a record made, `files.folder.make` for a folder made, and `files.folder.adopt`, `files.folder.follow` or `files.folder.find` for one that was there after all. A folder that is there with a record that says so is left as it is, with nothing written. A folder taken with files already in it shows them once it has been scanned: at the next scan, or with Scan now.
- `files.update`, `files.move` (P11.41) and the channels after them: §13.12, with the dialogs they serve.

The `deadlines` tab's target additions (07 §30.5, §36.3, §36.5–§36.7; C15.12, C15.16, C15.24, C15.30, C15.30a): the open card in two groups, *Due within 12 months* and *Later: periods under way*, each with a count; **Add a deadline** (§13.8); **Stop deadlines…** (managers, §13.9) and the banner "Deadlines stopped from {date}" (or, for a winding-down client without a date, "Add the date it stopped (Stop deadlines…)"); "{n} open deadlines are hidden because {client} is a former client"; the **Accounting periods** card with **Change the accounting period…** (managers, §13.10); the Historic periods card (P5.12). None of these is in the code yet.

`recordId` on the tab (a data issue's way to its record, P5.35; `issueTarget` gives it for an import finding it traces to its CRM row): the `references` tab draws the further reference with that id with the focus tint and bar (`aria-current`) and brings it into view (`GlassTable` `highlightKey`, P5.35a); the `deadlines` tab opens the dialog of the client's deadline with that id (open, historic, or filed and not needed) once the deadlines have come, and closing it takes `recordId` out of the route, replaced, so Back doesn't reopen it; a deadline opened from a row opens as before (P5.35aa). A `recordId` naming none of the tab's records, one on another client's file, and every tab that can't open a record, ignores it.

The `onboarding` tab (block 11G; behind `onboarding`; P11.315 to P11.318), after *Overview*:

| Aspect | Detail | Status |
|---|---|---|
| Channels | `clientOnboarding.get`, `.setStep`, `.addFiles`, `.removeFile`, `.finish`; `files.list`, `files.open`; event `clientOnboarding.changed` | current |
| At the top | When it started and ended, where it stands (*Under way*, *Finished*, *Ended early*, *Ended*), how many steps are settled; **Make them active**, **Make them active now…** (§13.16), or who may | current |
| *Came from the client* | Files by email or WhatsApp since it started that are on no step, each with a list of steps to put it on | current |
| Each step | Its state (*Waiting* until its turn comes; *Stalled*), since when and how long it usually takes, whom it waits for, when they were asked, what the record still lacks; its files; **Mark as verified**, **Mark as received**, **Put files on it…**, **Not needed…**, **Open it again**, and the way to where the app reads it from, each only where it can be done | current |
| Empty / Error | "No onboarding checklist" with when one starts; `LoadProblem` "The onboarding checklist couldn't be loaded" | current |

The checklist is read afresh each time the tab is shown: most of what settles a step is done on other screens.

The `letters` tab (block 11H; behind `letters`, and client folders; P11.353 to P11.360), after *Files*:

| Aspect | Detail | Status |
|---|---|---|
| Channels | `letters.list`, `.make`, `.remove`; `files.open`; event `letters.changed`. The dialogs' are in §13.17 to §13.19 | current |
| Actions | **Proposal**, **Engagement letter**, **Clearance letter** write a new one (§13.17). A draft: **Make the PDF**, **Change**, **Remove**. One that is ready: **Send…** (§13.18), **Mark as sent…**, **Withdraw…**. One that was sent: **Accepted…**, **Signed…** or **Answered…**, **Declined…** for a proposal, **Send again…**, **Withdraw…** (§13.19). **Open** the PDF, and the signed copy or the answer | current |
| Each letter | Its kind and how far it has got; when it was sent, answered or is open until; what its fees come to in a year; where the signed copy is kept | current |
| Loading / Empty / Error | "Loading the proposals and letters…"; "None yet"; `LoadProblem` "The proposals and letters couldn't be loaded" | current |

### 11.17a The client file's HMRC tab

`clientFile { clientId, tab: 'hmrc' }`, staff for their own clients, managers and partners for all, enforced in main (07 §30.2, §30.7; OD-36). A thin container, `src/renderer/src/screens/hmrc/ClientHmrcTab.tsx`, drawing, top to bottom, the cards below from their hooks; owned by the integrations domain. Every write is a `WriteButton`, so a read-only licence shows `ReadOnlyNote` "…request or end the client’s HMRC authorisation" and refuses in main (OD-37).

| Part | Behaviour | Status |
|---|---|---|
| Header | The environment badge (**Sandbox** amber, **Production** green; `EnvironmentBadge`), "Agent services account {ARN}" ("and {n} more" when there are several), **Refresh from HMRC** (`hmrcAgent.refresh`: re-checks the authorisation) (`client/AuthorisationView.tsx`) | current |
| Header, target | "HMRC as at {time}" and **Refresh from HMRC** as the sync's one-client look (`hmrcSync.refreshClient`, at most every 5 minutes, §3.4); the *HMRC, stale* state when the client's feed has stopped, saying why and since when (07 §29.8) | target |
| Not connected | `EmptyState` "Not connected to HMRC" — managers and partners get **Open Settings → HMRC**; staff are told a partner connects it | current |
| Authorisation | One row per service (VAT; Income Tax with a *Main agent* or *Supporting agent* badge): HMRC's status, "Under {ARN}", "checked {time}"; a waiting request's "Sent {time}; the client’s link expires on {date}" with **Cancel request**; **Request authorisation…** (§13.7) when not authorised; **De-authorise** (partners, re-auth) when authorised. "Not authorised" with **Request authorisation** when no service is | current |
| Identity | What the record says beside what HMRC returned, fact by fact (name, registration date, postcode, authorisation), each *Agrees* or *Differs*; HMRC's VAT record gives no business name, so the name is the one Check a UK VAT number returned when a person has run the check, and otherwise *Not given by HMRC* (OD-78 (c)). Main's warning is a note always in view. **Other clients that may be the same business** lists each live client sharing the VAT number or the name with what it shares, as a link to its file (`clientFile { clientId }`); those the person may not open are counted, not named. **Recommended:** main's one sentence, with its button where there is one: **Check with HMRC** (`hmrcVat.checkNumber`, then the identity is read again), **Open the client's details** (`clientFile { clientId, tab: 'hmrc', edit: 'references' }`: the edit dialog at the VAT number, P8.62ma), **Choose the client that files** (brings *VAT number on another client* into view). **This is the client** whenever main allows it, with or without a name (managers and partners; once, before the feed starts; 07 §27.1): `hmrcSync.confirmIdentity` with the name shown, or none, and the registration date shown; anyone else sees main's reason. The card decides nothing (`client/IdentityView.tsx`, `useHmrcIdentity.ts`) | current |
| Identity, nothing yet | `EmptyState` "No business name from HMRC yet", only for an answer with no name, no facts and no warning | current |
| VAT number on another client | Only when another live client holds the VRN: the choice of filing client (managers and partners; 07 §27.4) (`client/VatFilerView.tsx`) | current |
| Suggestions from HMRC | Registration date, Flat Rate Scheme, VAT periods: each applied only when chosen (`hmrcSync.applySuggestion`), which re-reads the deadlines (`client/SuggestionsView.tsx`) | current |
| VAT periods | Open and filed obligations by their dates, *Received by HMRC {date}*, *Late*, *Projected* beyond HMRC; never a period key; **Prepare VAT return…** on an open, ended period opens §13.6 (`vat/ObligationsView.tsx`) | current |
| VAT owed, Payments | Liabilities, payments HMRC holds and the payments started here; **Pay now** "Open HMRC’s payment page (you will be paying)" (`hmrcPay.start`, OD-38) (`vat/LiabilitiesPaymentsView.tsx`) | current |
| Penalties | Penalty points ("2 of 4 points; a £200 penalty at 4") and late-payment penalties with HMRC's prompts (`vat/PenaltiesView.tsx`) | current |
| Income Tax, identity not confirmed | For an authorised client with a NINO, in a copy where Income Tax is open (OD-74 (b); 07 §27.1): the section opens with **Confirm the person HMRC returns** (`hmrcSync.identity` with the service `MTD-IT`), above the status: the record's name and active income sources beside HMRC's businesses (trading name, type, started, ceased; never the NINO or an HMRC business id), main's warning as a note, **Other clients that may be the same person** (those on the same National Insurance number, as links to their files; those the person may not open counted, not named), **Recommended:** main's one sentence, why the Income Tax feed waits, and **This is the client** (`hmrcSync.confirmIdentity` with the key of the list shown; managers and partners, a write, so disabled while read-only); anyone else, or a list that can't be confirmed yet, sees main's reason in its place. A refusal (HMRC's list or the record changed since it was shown) is a toast with main's sentence and the list is read again. Once confirmed, the card goes and the status card says "Confirmed on {time}"; the identity and the section are read again, with the deadlines. A list that can't be read shows a `LoadProblem` with **Try again**, and the rest of the section stays (`itsa/IncomeTaxView.tsx`, `itsa/useIncomeTax.ts`) | current |
| Income Tax | Status for this year (and next, when HMRC has set it), businesses, quarterly updates and tax return, in-year estimate with its disclaimer, Self Assessment account and penalties (main agent); a *Supporting agent* chip where it applies (`itsa/IncomeTaxView.tsx`) | current |
| No VAT number | Target: a state linking to the client's record (today the VAT cards are empty) | target |
| Errors | HMRC's refusals as the plain sentences of 07 §26.3 (`explainHmrcError`) | current |

### 11.18 `import` — Import (partners)

| Aspect | Detail | Status |
|---|---|---|
| Channels | `import.status`, `import.chooseFile`, `import.preview`, `import.commit`, `import.saveReport` (allowed read-only), `import.undo`; passwords panel `import.previewPasswords`, `import.loadPasswords`, `vault.recordConsents`, `vault.status`, `vault.unlock`. Every `import.*` channel but `import.status` refuses a manager and staff in the main process, as the route does (OD-4 (b), P1.52) | current |
| Actions | **Data explorer**; **Choose the workbook…** / **Choose another file…**; **Import** (only after the report); **Save the report…**; **Try again**; undo the most recent batch (confirm) | current |
| The workbook’s passwords | **Preview the passwords**, then **Load** (`PasswordsPanel`), for a recognised workbook: after the commit, below the done notice; or, once an import is in place (`import.status` `imported`), under the report before Import (not while Import runs), so the logins can be loaded without importing again (P3.94a). Before Import, a line counts the clients, if any, that the import adds or matches for the first time, whose logins may show as “No client matched” until the workbook is imported. A new file or a commit starts the panel afresh. While AETERNA CRM is read-only, a `ReadOnlyNote` at the top of the panel says the passwords can't be loaded or permission recorded, and leads to the Licence screen (`ImportFlow.tsx:192`); **Preview the passwords** still works, being a read. The setup step's flow shows it only after its own commit | current |
| Transitions | `data`; `settings { section: 'vault' }` | current |
| Loading | "Reading the import’s status…"; "Reading and checking the workbook… a large one takes a minute." | current |
| Empty | Tiles say "None from the workbook yet" / "Nothing imported yet"; the batch list's own empty state. Anyone but a partner (`import.status` `can.preview` false, OD-4 (b)) gets `QuietEmpty` "A partner imports the master workbook" — "Only a partner can read the workbook, check its report and import it. …" — and nothing to choose (P1.52a) | current |
| Error | `LoadProblem` "The import’s status couldn’t be read" with Try again; a failed read offers **Try again** in the flow | current |

### 11.19 `data` — Data explorer (managers)

| Aspect | Detail | Status |
|---|---|---|
| Channels | `data.catalogue`, `data.rows` | current |
| Actions | Choose a register, search, sort, **Previous** / **Next**, **Copy this page** | current |
| Transitions | Client link → `clientFile { clientId }` | current |
| Loading | "Reading the registers…"; "Reading the register…" | current |
| Empty | "No registers to show" — "Nothing here can be browsed with your access." | current |
| Error | "The list of registers couldn’t be read"; "The register couldn’t be read" — with Try again | current |

### 11.20 `issues` — Data issues

| Aspect | Detail | Status |
|---|---|---|
| Channels | `issues.list`, `issues.summary`, `issues.setStatus`, `issues.setNote` | current |
| Actions | Tiles (Open, In progress, …) switch the view; filters, **Clear**, **Clear the search and filters**; per issue status and note, in the issue dialog, which is given the list's rows (here and on the client file's Issues tab) and works down them: after a status change it stays open on the next issue of the list, the toast saying the previous one's new status ("1 issue marked resolved"), and closes after the last; **Previous** and **Next** with the issue's place in the list ("Issue 3 of 12", shown when the list holds more than one), in the order the list was read, not a column sort on top; Escape closes it (P5.36, P5.36a, `useIssueDialog.ts`); for an open choose-a-value issue whose two values are on file (`data_issues.params_json`, read into `DataIssue.values` by `toIssue`; none for a sealed value), the dialog shows both, the one on file now and the workbook's other value, or the workbook's due date and the statutory rule's, with **Use the workbook's value** or **Use the rule's date**, which asks first ("Use the workbook's other value?", "Use the rule's date?") and then calls `issues.applyValue`; once done the toast says so ("Used the workbook's value") and the dialog moves on as after a status change, a refusal (a due date is a manager's to change) shown in a toast (P5.37d, P5.37da, `useIssueDialog.ts`, `IssueDialogView.tsx`); with issues ticked, a bar of **Mark in progress**, **Mark resolved**, **Waive…**, **Reopen** and **Clear** (`IssuesTable.tsx:103-115`, the same lines at `8a01ebf`); with none ticked and more than one issue matching, **All N matching…**: a dialog that chooses the status (In progress, Resolved, Waived, Open), counts first (`issues.setStatus` with the list's query and `preview: true`; "Waive 110 issues of this kind?", the issues already so counted apart, a refusal above 5,000 shown in place of the count), asks why when waiving, and sends the query (P5.34a, `IssuesTableView.tsx`, `useIssuesTable.ts`) | current |
| Loading | Tiles `loading`; table `loading` | current |
| Empty | "No data issues" (page); table: "{empty.title}" from `IssuesTable` | current |
| Error | `LoadProblem` "The issues couldn’t be loaded" with Try again | current |
| Gap | `issues.summary` has no error state: tiles stay loading if it fails (GAP-AF-04) | gap |

### 11.21 `licence` — Licence

| Aspect | Detail | Status |
|---|---|---|
| Channels | `licence.status`, `licence.keys`, `KeyEntry`: `licence.check`, `licence.activate`, `licence.clipboardKey` | current |
| Actions | Machine code **Copy**; key box with paste, check and enter (partners and managers, `useCanEnterKeys`); key history | current |
| Transitions | `licence.activate` emits `licence.changed` → every screen re-reads (§7) | current |
| Loading | "Reading the licence…"; key history `Skeleton` | current |
| Empty | "No keys entered on this PC yet" | current |
| Error | "The licence couldn’t be read"; "The keys couldn’t be read" — with Try again | current |

### 11.22 `assistant` — Assistant

| Aspect | Detail | Status |
|---|---|---|
| Channels | `assistant.status` (every 10 s until ready), `assistant.pullProgressed` event, `assistant.pullModel`, `assistant.cancelPull`, `assistant.conversations`, `assistant.conversation`, `assistant.chat`, `assistant.deleteConversation`, `clients.get` | current |
| Actions | **New conversation**, suggestions, **Change** (client), **Send**, delete a conversation (confirm); setup card when Ollama isn't ready | current |
| Transitions | `assistant { conversation }` (replace); `settings { section: 'assistant' }`; no download link: the not-installed step names the page, ollama.com/download, in text (`src/main/integrations/assistant/ollama.ts:113`) | current |
| Loading | "Checking the assistant…"; "Loading conversations…"; "Loading the conversation…"; "Thinking…" | current |
| Empty | List: "Nothing yet. Each conversation is kept here so it can be read again."; chat: "What would you like to know?", and before the assistant is ready "Once the assistant is ready on this PC, your questions go here." (`AssistantScreen.tsx:185`; `:182` at `8a01ebf`) | current |
| Error | "The assistant couldn’t be checked"; "Past conversations couldn’t be read"; "The conversation couldn’t be read" | current |

### 11.23 `about` — About and help

| Aspect | Detail | Status |
|---|---|---|
| Channels | `system.info` | current |
| Actions | **Copy these details**, **Open the licence**, guide buttons (**Open the client list**, **Open Deadlines**, **Open Billing**, **Open AML**, **Open Backups**, …), **Write the email** (`mailto:` via `window.open`), the support email and phone links, the download page (`https://bitopi.co.uk/`) | current |
| Transitions | `licence`, each guide's route (`screens/about/guides.ts`) | current |
| Loading | "Reading this copy’s details" | current |
| Error | `LoadProblem` with the default headline "This couldn’t be loaded" and Try again | current |
| Gap | The phone link is `tel:07555221010` (built from `PRODUCT.supportPhone`); `isAllowedExternalUrl` accepts only `mailto:` and `https:`, so the click is refused and logged if it reaches the main window's navigation handler (inferred, not exercised; GAP-AF-09). OD-14 (b), decided 23 Nov 2026: the number becomes copyable text with a Copy button (P3.21) | gap |

### 11.24 `settings` — Settings

See §12. Section loading: `Suspense` → `Loading`. With no section open to the person (only while the actor is being read or just signed out): `EmptyState` "Settings aren’t open to you" — "Sign in to change settings."

### 11.25 `design` — Design gallery (development builds only)

Every component in the current theme (`screens/system/DesignGallery.tsx`). `canOpen` refuses it in packaged builds, so the guard's "Design gallery isn’t open to you" shows if the address names it. Not specified further.

---

### 11.26 `importCorrections` — Import corrections (current)

Built in Phase 5 (to P5.37da; recorded by P5.38 at `29df3f2`). Screen `src/renderer/src/screens/import/CorrectionsScreen.tsx`, state in `useCorrections.ts`; no sidebar entry, reached from the import's done panel, Settings → Import, the report's *Held for later* and *Go to…*.

| Aspect | Detail | Status |
|---|---|---|
| Tabs | **Email addresses** `HeldEmailsTab.tsx` (`useHeldEmails.ts`, `useAttachHeld.ts`, `AttachHeldDialog.tsx`); **History** `HistoryTab.tsx` (`useHistoryTab.ts`, `useSweep.ts`, `SweepDialog.tsx`); **Logins** `LoginsTab.tsx` (`useLoginsTab.ts`); **Data issues** `IssuesTab.tsx`; **Left out** `LeftOutTab.tsx` | current |
| Channels | `import.heldSummary`, `import.heldList`, `import.revealHeld` (re-auth), `import.attributeHeld`, `import.discardHeld` (`src/shared/contracts/import.ts:509-525`); `deadlines.forClient`, `deadlines.setHistoric`, `deadlines.markFiled`, `deadlines.markNotNeeded`, `deadlines.sweep` (`compliance.ts:857-905`); the logins tab's import and vault channels; `issues.summary` (`aml.ts:521`); `import.status` | current |
| Loading | "Reading what the import held back…" (`CorrectionsScreen.tsx:42`); each tab its own | current |
| Empty | "Nothing is waiting" (`CorrectionsScreen.tsx:64`); per tab as 07 §4.2 | current |
| Error | `LoadProblem` with Try again, the screen's and each tab's own | current |
| Held values | Each held address is shown masked (`Reference`, `HeldEmailsTab.tsx:137`); **Show** asks for the password again (§13.4a); a held row is deleted 90 days after the import (`HELD_RETENTION_DAYS`, `import.ts:227`; `expireHeld`, `held.ts`) | current |

The full table (Tiles, Actions, Transitions, assurance copy) is `docs/07_Onboarding_Corrections.md` §4.2, now *current*; the re-authentication states are §4.4 there.

### 11.27 `enquiry` — An enquiry (block 11C; behind `enquiries`)

No sidebar entry of its own (*Clients* is marked while one is open: `within` in `routes.ts`); opened from the list, the review list and *Go to…*. P11.126 to P11.154; behind `enquiries` (`behind` in `routes.ts`: while the switch is off nobody can open the route, and no list names it).

| Aspect | Detail | Status |
|---|---|---|
| Channels | `enquiries.get`, `.save`, `.duplicates`, `.setStatus`, `.timeline`, `.logEntry`, `.removeEntry`, `.convert`, `.erase` (partners, re-auth); `enquiryFiles.list`, `.add`, `.paste`, the bridge's `addDroppedToEnquiry()`, `.open`, `.show`, `.openFolder`; `messages.kept` and `.openFile` for the files kept encrypted with it, on a card of their own that is there only when there are any; events `enquiries.changed`, `files.changed` | current |
| Actions | The step that comes next (**Mark as contacted**, **Proposal sent**, then **Convert to a client…**) as the main button, each step with **Undo** in its message; **Mark as lost…**, **Change**; **Add a note**, **Log a call**, **Log a meeting**; **Add files** (to *Incoming*, or *General*), **Paste**, drop, **Open the folder**; on a lost one **Open it again** (at *Contacted*) and, for partners, **Erase now…** | current |
| States | Open; won (links to its client; nothing can be changed); lost ("Erased on 30 Mar 2027", or "Due to be erased, once its folder can be reached" when its day has passed); not found; not yours | current |
| Loading / Error | "Opening the enquiry…"; `ClientProblem` "The enquiry" | current |

**Block 11H (current; P11.362).** While the app writes letters, a card *Proposals* stands between the timeline and the files, as on the client's Letters tab (§11.17) with proposals alone. A lost enquiry's are to be read; a won one's are the client's. A proposal that is sent takes the enquiry to *Proposal sent*.

## 12. Settings sections

`SETTINGS_SECTIONS` in `src/renderer/src/screens/settings/sections.ts`; the list shows only sections the role opens; the first one is the default; choosing one does `navigate('settings', { section }, { replace: true })`.

| `section` | Title | Min role | Channels | Loading | Empty | Error |
|---|---|---|---|---|---|---|
| `appearance` | Appearance | staff | `appearance.get`, `appearance.set` (via `ThemeProvider`), event `appearance.osChanged` | none needed (cached theme) | — | — (falls back to the cache) |
| `account` | Your sign-in | staff | `account.get`, `account.changePassword`, `account.setIdle`; the *Second factor at sign-in* view (`TotpSetupView.tsx`, state in `useTotpSetup.ts`): `account.secondFactor` (read), `account.beginSecondFactor` (the secret and link, shown once), `account.confirmSecondFactor` (the first code turns it on), `account.turnOffSecondFactor` (turns it off, or stops a setup) | "Loading your sign-in…"; "Reading your second factor…" | — | "Your sign-in couldn’t be loaded"; "Your second factor couldn’t be read" |
| `firm` | Firm details | staff | `firm.get`, `firm.update` | "Loading the firm’s details…" | "No firm details yet" (read-only view) | "The firm’s details couldn’t be loaded" |
| `people` | People | partner | `people.list`, `people.invite`, `people.renewInvite`, `people.cancelInvite`, `people.setIdlePolicy`; `PersonDialog`: `people.update`, `people.setRole`, `people.setAccess`, `people.unlock`, `people.remove`, `people.removalCheck`; `ResetPasswordDialog`: `people.resetPassword` (re-auth); `PersonDialog`: `people.turnOffSecondFactor` (re-auth; **Turn off second factor**, shown when the person's second factor is on or being set up, after a confirmation) | "Loading people…" | "It’s just you so far" | "People couldn’t be loaded" |
| `email` | Email | manager | `email.settings`, `email.saveSettings`, `email.sendTest`, `email.microsoftSignIn`, `email.microsoftSignOut` | "Loading the email settings…" | — | "The email settings couldn’t be loaded" |
| `backups` | Backups | manager | `backup.status`, `backup.list`, `backup.create`, `backup.test`, `backup.delete`, `backup.saveSettings`, `backup.chooseFolder`, `backup.openFolder`, `backup.restore`, `backup.cancelRestore`, `backup.restartToRestore`, recovery sheet channels; while client folders are switched on also `backup.restoreClientFolders`, `backup.chooseFile`, `fileLocation.get` and `files.scanNow`; events `backup.progressed`, `backup.changed` | "Reading the backups…"; "Reading the list of backups…" | "Backups can’t be made here"; "No backups yet" | "The backups couldn’t be read"; "The list of backups couldn’t be read" |
| `licence` | Licence | staff | `licence.status` | "Reading the licence…" | — | "The licence couldn’t be read" |
| `notifications` | Notifications | staff | `notifications.settings`, `notifications.saveSettings` | "Reading your notification settings…" | — | "The notification settings couldn’t be read" |
| `backups` → *The data folder* block (current behind `networkFolders`, off until P9.59; P6.7; 07 §58.4, §60.3, OD-105) | Backups | partner | `data.location`, `system.openDataFolder` (`screens/settings/DataFolderBlock.tsx`, state in `useDataFolderBlock.ts`; mounted by `BackupsSection.tsx` only with its `networkFolders` prop on, which defaults to the switch): below the recovery sheet, the data folder's path, a badge (*This PC*, or *Shared network folder, one PC at a time*), **Move the practice…** (a dialog that moves nothing and calls no channel, §13.5), **Open the folder**. Managers, who also open Backups, don't see it, and nothing is read for them. Read-only: shown, both buttons off, with the read-only sentence. With the switch off the section renders, and calls, as before | "Reading where the data is…" | — | "The data folder couldn’t be read" |
| `vault` | Vault | partner | `vault.status`, `vault.setUp`, `vault.setGovernmentSignIn`, `vault.printSheet`, `vault.saveSheetPdf` (re-auth), `vault.changePassphrase` (re-auth) | "Reading the vault…" | — | "The vault couldn’t be read" |
| `companiesHouse` | Companies House | manager | `companiesHouse.settings`, `companiesHouse.status`, `companiesHouse.testKey`, `companiesHouse.saveSettings`, `companiesHouse.checkNow`; events `companiesHouse.changed`, `companiesHouse.checkProgressed` | "Reading the Companies House settings…" | — | "The Companies House settings couldn’t be read"; "The Companies House watch couldn’t be read" |
| `assistant` | Assistant | manager | `assistant.settings`, `assistant.saveSettings`, `assistant.status` | "Checking the assistant…" | — | "The assistant couldn’t be checked"; "The assistant’s settings couldn’t be read" |
| `import` | Import | partner | `import.status` | "Reading the import’s status…" | — | "The import’s status couldn’t be read" |
| `clientFolders` (block 11B, P11.16 and P11.16a; current, listed only with the `clientFolders` switch on) | Client folders | staff | `fileLocation.get`, `fileLocation.choose` (partners), `fileLocation.connect` and `fileLocation.open` (managers and partners), `files.scanNow` | "Reading where client folders are kept…" | "Client folders have no place yet" | "Where client folders are kept couldn't be read" |
| `hmrc` | HMRC | manager | `hmrcConnection.settings`, `.status`, `.saveSettings`, `.enterLicenceSecret`, `.connect`, `.disconnect`, `.diagnostics`, `.testConnection`, `.testHeaders`; `hmrcSync.status`, `.shadowDiff`, `.markExplained`, `.signOff`, `.setFeed`, `.setPilot`, `.held`, `.acceptHeld`, `.rejectHeld`, `.report`, `.coverage`; `hmrcApiLog.list`, `.export`; `hmrcSandbox.*` (run from source only); events `hmrcConnection.changed`, `hmrcSync.progressed` — §12.1 | "Reading the HMRC connection…", "Reading HMRC’s shadow mode…", "Reading HMRC’s report and coverage…", "Reading HMRC’s diagnostics…", "Reading the HMRC API log…" | "Not connected to HMRC"; "No sync has finished yet"; "Nothing is held"; "No deprecation notices" | "The HMRC settings couldn’t be read"; "HMRC’s shadow mode couldn’t be read"; "HMRC’s report and coverage couldn’t be read"; "HMRC’s diagnostics couldn’t be read"; "The HMRC API log couldn’t be read" |

Every `LoadProblem` above offers Try again. **Vault step switch (current since P6.21; OD-28 (b), 07 §17.2):** once the vault is set up, the wizard's Vault step (§5, step 4) shows a partner the same *Store HMRC and GOV.UK sign-in details for this practice* `Toggle` as Settings → Vault, with the same notice beside it (`GOVERNMENT_SIGN_IN_NOTICE`), checked by default until someone has set the switch, then showing what is on record ("Switched on by {name}, {when}."). Nothing is saved until **Continue**, which saves through `vault.setGovernmentSignIn` (audited with the partner's name, as from Settings → Vault): a first answer is saved either way, a later one only when it changes the switch. A change is asked about first with Settings → Vault's question (**Allow them** / **Stop storing them**); Cancel stays on the step. A refused change shows the toast "The switch wasn’t changed" and stays on the step; a first answer of off that couldn't be recorded carries on, since the switch is off already. All of it is in `useVaultStep.ts`; `VaultStepView.tsx` draws it. **The two gates in words (current since P6.23; 07 §17.2 companions 1 and 3):** the wizard's Import step (§5, step 6) says in its third point "Passwords are loaded into the vault in the same step, once the practice’s switch is on and each client’s permission is recorded; they never go into the records.", and the passwords panel's first line, above **Preview the passwords** wherever the panel shows (the step and the Import screen, §11), reads "Logins are loaded into the vault, after this practice’s switch is on and each client’s permission is on record. Both can be done here." (`PasswordsPanelView.tsx`); *Record permission for n clients* stays the one-step path. **Still target:** the vault's idle lock is paused while the wizard is open (P6.22). Second factor setup states: Off (**Set up a second factor**), Being set up ("A setup was started but not finished…", **Start again** or stop), the secret and link with **Copy setup link** and the code field ("Code from the app", then **Turn on**), On ("On since {time}", **Turn off**; "If you lose your phone, a partner can turn it off for you in Settings → People"). Section transitions: Account → `settings { section: 'people' }`; Companies House → `companiesHouseWatch` (managers and partners; `{ tab: 'notFound' }` from the Not found tile); Firm → `practice`; Notifications → `activity { tab: 'notifications' }`; Assistant → `assistant`; Import → `import`, `data`; Licence → `licence`; HMRC → the browser for HMRC's sign-in, HMRC's *Manage authority* page and the Developer Hub's *Fraud prevention* page.

### 12.1 Settings → HMRC

Section `hmrc`, managers and partners (07 §30.1, §30.7; OD-36). A thin container, `src/renderer/src/screens/settings/HmrcSection.tsx`, drawing six parts in this order from their hooks (`src/renderer/src/screens/hmrc/settings/`, `hmrc/sandbox/`); owned by the integrations domain. Managers read; every change is a partner's with the password entered again (`requireRecentReauth` in main, `withReauth` in the renderer). While the licence is read-only, every HMRC write is refused except **Disconnect** and the API log's export, flagged `allowWhenReadOnly` (`src/shared/contracts/hmrc.ts:1626`, `:1633`; OD-37).

```mermaid
stateDiagram-v2
    [*] --> NotConnected
    state "Not connected" as NotConnected
    state "Waiting for HMRC's sign-in (browser)" as Waiting
    state "Connected" as Connected
    state "Needs reconnecting" as Reconnect
    NotConnected --> Waiting: Connect to HMRC (partner, re-auth; hmrcConnection.connect)
    Waiting --> Connected: HMRC's loopback answer (hmrcConnection.changed)
    Waiting --> NotConnected: refused, cancelled or timed out
    Connected --> Reconnect: refresh token refused, or the 18-month authority ended
    Reconnect --> Waiting: Reconnect (partner, re-auth)
    Connected --> NotConnected: Disconnect (partner, re-auth; allowed read-only)
    Reconnect --> NotConnected: Disconnect
```

| Part | Behaviour | Status |
|---|---|---|
| Connection (`HmrcSettingsView`, `useHmrcSettings`) | The environment badge (**Sandbox** amber, **Production** green) and the environment switch (partner, re-auth); one card per connection with its status (*Connected*, *Needs reconnecting*, *Not connected*), the agent reference number, "Authority ends on {date}", the scopes granted, who connected and when; **Connect to HMRC** / **Reconnect** with the agent reference number field and the agent services account notice above the button; **Disconnect** (partner, re-auth), which forgets the tokens here and points to HMRC's *Manage authority* page. Banners: "Production needs a licence" (the trial uses the sandbox only, OD-37), "No client ID and secret yet", "Waiting for HMRC’s sign-in" | current |
| Credentials | A packaged build: the secret supplied with the licence, read-only, with **Enter the HMRC block…** (`hmrcConnection.enterLicenceSecret`, OD-32 (a)). Run from source against the sandbox: client ID and secret ("Saved, ends {last four}") with **Replace…** and **Save the credentials** | current |
| Sync (`ShadowView`, `useHmrcShadow`) | The status line (07 §29.8); **HMRC may update deadlines**: Off (shadow mode), Pilot (with **Pilot clients**) or Every client, enabled only after the sign-off (**Sign off and add to the pilot**, **Sign off every client**, 07 §29.4; OD-42); the shadow ledger; **What HMRC would change**, client by client, with **Mark explained** / **Mark all explained** and "Only those not explained"; **Held changes** with **Accept** / **Reject** (partners; managers read only) | current |
| Sync, target | **Sync every client now** (managers and partners; channel `hmrcSync.syncNow` exists, nothing in the section calls it yet) | target |
| Coverage (`ReportView`, `useHmrcReport`) | *Last sync*: the run's counts, the add-up and VAT invariant checks, periods that disagree with HMRC and differences with a reason (07 §29.5); *Coverage*: the tile of §29.7 with the clients missing a latest or next period | current |
| Diagnostics (`DiagnosticsView`, `useHmrcDiagnostics`) | Calls to HMRC today and 429s; **Test connection** (Hello World three ways); **Check the fraud-prevention headers** (the collector's check on this PC in both environments, HMRC's Test API in the sandbox only, the Developer Hub link in production; C13.8); deprecation notices with their dates | current |
| API log (`ApiLogView`, `useHmrcApiLog`) | Filters (from, to, API, status, error code, client), **Show the next {n}**, **Save as CSV…** (`hmrcApiLog.export`, allowed read-only); retained 24 months (OD-44) | current |
| Sandbox tools (`SandboxToolsView`, `useSandboxTools`) | Only in a copy run from source, partners only, against the sandbox only: the test scenario picker, **Create test user**, answering an authorisation request as the client would. An installed copy draws nothing here and calls nothing (07 §26.5) | current |

### 12.2 Settings → Client folders (current behind the `clientFolders` switch)

Block 11B (08 §5.1, §5.2, §5.6); P11.12 to P11.16a and P11.28 to P11.28c. Current, in `src/main/ipc/files.ts`: `fileLocation.get` (read, staff; since P11.8aa, and since P11.14 with every state below), which answers `off` while the switch is off, tells a member of staff the state alone, and tells a manager or a partner this PC's path, when the place was chosen, why a folder is the wrong one and the last scan; `fileLocation.choose` (write, partners; P11.14); `fileLocation.connect` (write, managers and partners) and `fileLocation.open` (read, managers and partners), both P11.15; `files.scanNow` (write, staff, not audited, open while the app is read-only; P11.28, P11.28a). The section is `screens/settings/ClientFoldersSection.tsx` with `useClientFoldersSection.ts` and `ClientFoldersSectionView.tsx` (P11.16), listed for everyone, after *Backups*, only while the `clientFolders` switch is on (P11.16a). The scan is current (§3.4; P11.24 to P11.27), and so are the channel **Scan now** calls and its button (P11.28 to P11.28c). Under its heading *Where client folders are kept* it says: "Files in the client folders are plain files: anyone who can open the folder can read them, with or without AETERNA CRM. Identity documents, and any file you seal, stay encrypted in the app."

| State (`fileLocation.get`) | Shown | Action | Status |
|---|---|---|---|
| `unset` | Badge "Not chosen yet". "Client folders have no place yet." | **Choose where client folders are kept…** (partners; others read "A partner chooses where client folders are kept.") → `fileLocation.choose`: the main process's folder dialog, then its checks | current behind the switch (P11.14, P11.16) |
| An empty folder chosen in **Connect this PC…** (P11.64c) | To a manager: "That folder is empty, so it isn’t where the practice’s client folders are. Choose the folder that holds them. If they are lost, a partner can start them again in an empty folder." A partner is asked "Connect this PC to this folder?", with what starting again there does: every client gets a new folder, a partner can put the files back from a backup (§13.3), and every other PC must then be connected to it too | **Connect this PC**, or Cancel | current behind the switch |
| `unconnected` | Badge "This PC isn't connected". "The practice's client folders have a place, but this PC isn't connected to it yet." When this PC's own note of the place was written by a newer version, it adds that this PC is to be updated, then connected | **Connect this PC…** (managers and partners; staff read "A manager or a partner connects this PC.") → `fileLocation.connect` | current behind the switch (P11.15, P11.16) |
| `unreachable` | Badge "Can't be reached". "The client folders can't be reached just now. A drive may be unplugged, or the share may be off.", with this PC's path beneath it (managers and partners only) | **Try again** (everyone: it reads the state again); **Connect this PC…** | current behind the switch (P11.15, P11.16) |
| `mismatch` | Badge "Not the practice's folder". "The folder this PC is connected to isn't the practice's client folders." and, for managers and partners, why (it has no marker; its marker can't be read; it was set up by a newer version; it holds another practice's client folders) and the path | **Connect this PC…** | current behind the switch (P11.15, P11.16) |
| `ready` | Badge "Ready". "This PC is connected to the practice's client folders." For managers and partners: the path, when the place was chosen, and *The last scan*: when, why, and how many folders, files, added, changed, moved, missing and found again; "Not finished: it carries on at the next scan." when it ran out of time; "The folders haven't been scanned yet." before the first. While a scan asked for from this window runs, a line under the steps: "Looking through the client folders. You can carry on working; a first scan of many files takes a few minutes…" | **Scan now** (everyone; first in the row; busy while the scan runs) → `files.scanNow`; **Open the folder** (managers and partners; staff read "Managers and partners see where the folder is and can open it.") → `fileLocation.open` | current behind the switch: the section and `fileLocation.open` (P11.15, P11.16), the scan and `files.scanNow` (P11.24 to P11.28a), the button (P11.28c) |

Refusals of `fileLocation.choose`, `fileLocation.connect`, `fileLocation.open` and `files.scanNow`, each shown under the step in the main process's words, as an alert that stays until the next try (no toast beside it): the folder is the app's own data folder, or inside it, or holds it; it is this PC's own folder; a sync program keeps it ("{folder} is kept by OneDrive, which copies its files to the internet. Choose a folder that stays on this PC, a drive or the practice's own share."); the app can't write there; it holds another practice's client folders; it isn't empty and isn't the practice's (asks: "This folder already has files in it. Are these the practice's client folders?"). Choosing again while a place is set is refused: the folder is moved outside the app, and each PC is connected again.

As built (P11.13, P11.14): the sentences are `checkLocation()`'s (`src/main/files/location.ts`), one for each refusal and none with a path in it. A folder that already has things in it is not refused: `fileLocation.choose` answers `{ confirm: 'own', token, message }`, having written nothing, and the screen asks the question in the main process's words (`message`). The question says what will happen there (P11.19a; OD-159 (b)): the folder is used as it is, a folder whose name starts with a client's code becomes that client's folder, every other client gets a new one, and nothing already there is moved, renamed or deleted; a person whose folder holds anything else is told to choose an empty one. On a yes it calls `fileLocation.choose` again with `{ token }`; the dialog is not shown a second time (P11.14b: an existing practice's first step is to point the app at the client folders it already has, and it should not have to choose them twice). The token names the folder, never its path: the main process keeps the folder it showed for half an hour, for that person and that step, takes the token once, and checks the folder again when it comes. A token that is unknown, used, too old or someone else's is refused with the field `token`, "Choose the folder again." A cancelled dialog answers null and changes nothing. A request that carries anything but `token` is refused before the dialog. The choice is audited as `files.location.choose` with the place's id and no path.

As built (P11.15): `fileLocation.connect` shows the same dialog and takes a folder that carries the practice's marker; it writes this PC's path and nothing else, and is audited as `files.location.connect` with the place's id and this PC's name. It is refused, before the dialog, while no place is chosen. A folder with things in it and no marker of this practice (the marker is a small file a person can leave behind when copying the folders to a new drive) is refused to a manager with the words "That folder isn’t marked as this practice’s client folders. If it does hold them, a partner can confirm that and connect it." A partner is asked instead, as when the place is chosen (P11.15b): the answer is `{ confirm: 'own', token, message }`, and `fileLocation.connect` called again with `{ token }` shows no dialog, checks the folder again, writes the marker again with the practice's id and connects this PC; the step is audited as `files.location.adopt`. Its question says so, and that a client with no folder there gets a new one and nothing already there is moved, renamed or deleted (P11.19a). A token from a manager is refused before anything is looked at, and a token given for choosing the place, or to another person, is not taken. Another practice's folder, a newer version's and an empty one are never taken, whatever is sent. If the record or this PC's path can't be written, nothing is left changed. `fileLocation.open` takes no path: it opens the folder this PC is connected to while the state is `ready`, and is otherwise refused with "The client folders can’t be opened from this PC just now. Settings → Client folders says why." What the system says when it can't open the folder may hold the path, so it is neither passed on nor logged.

As built (P11.28): `files.scanNow` takes nothing and scans the client folders from this PC, as the hourly scan does (§3.4), with the cause `manual`, the person who asked, and ten minutes of reading files' content where the hourly scan has one. It answers with the run as its record holds it: when it started and ended, whether it finished, how many folders and files it looked at, how many files were added, changed, moved, missing, found again and left to read, and a problem in words. The answer names no client, no file and no path, so anyone signed in may ask; `fileLocation.get` goes on telling the last scan to managers and partners only. While the place is not ready on this PC it is refused (`conflict`) in words that say what to do and never hold the path: "The client folders have no place yet, so there is nothing to scan. A partner chooses the place in Settings → Client folders."; "This PC isn't connected to the client folders, so it can't scan them. A manager or a partner connects it in Settings → Client folders."; "The client folders can't be reached from this PC just now, so they can't be scanned. Check that the drive is plugged in or the share is on, then scan again."; "The folder this PC is connected to isn't the practice's client folders, so it wasn't scanned. Settings → Client folders says why." A scan already running is waited for, then this one runs. A scan that stops on a fault answers `internal`, "The scan stopped on an error and didn't finish. Scan again; if it keeps stopping, contact support with the app's log, which has the error's code.", and the log is given the fault's code and never its words, which can hold a path or a file's name. What it finds is not audited (OD-147). With the switch off it answers `unavailable`. It stays open while the app is read-only, as the hourly scan runs then: a scan records what the disk holds and changes no client's record (P11.28a: flagged `allowWhenReadOnly`, in `01_PRD.md` §6.3's table and in the pinned list of `tests/main/licence/handlers.test.ts`). `tests/main/files/scan-now.test.ts` (P11.28a).

As built (P11.28c): **Scan now** is the `ready` state's step, shown to everyone signed in: a plain button and not a `WriteButton`, since the scan stays open while the app is read-only. A scan can read for ten minutes, so the section reads "busy" from the calls this window has running (`useIsMutating` on the channel), not from the screen that asked: someone who leaves the section and comes back still finds the button busy and the line under it, and can't ask twice. When the scan ends a toast says so, in the words *The last scan* uses and with only the counts that aren't nought: "The scan finished" with "3 added, 1 missing." or "Nothing new, changed, moved or missing."; "The scan isn't finished" with the counts and "2 files are still to be read: scan again, or leave it to the next scan." when the time ran out; "The scan finished with a problem" with the scan's own sentence when it had one. The place is then read again, so managers and partners see the run as *The last scan*; staff are shown the toast alone. A refusal stands under the row in the main process's words until the next try, with no toast. The section also reads the place again whenever `files.changed` arrives, so a scan the app ran by itself shows without a press. `tests/renderer/files/client-folders-section.test.tsx`.

As built (P11.16), the section: each state is a badge beside the heading and a sentence, never the colour alone; the path stands in a sunken panel, set in the monospace face and never translated. The question about a folder is the app's own question dialog (`useConfirm`): "Use this folder for the practice’s client folders?" with **Use this folder**, or "Connect this PC to this folder?" with **Connect this PC**, the body being the main process's `message`; **Cancel** leaves everything as it was. Done, it says "Client folders now have a place" ("This PC is connected to it. Connect each other PC from its own Settings.") or "This PC is connected to the client folders". Choosing and connecting are `WriteButton`s, so while AETERNA CRM is read-only they say why they can't be used, under a `ReadOnlyNote`. While the section reads the state it says "Reading where client folders are kept…"; a failure is a `LoadProblem`, "The client folders’ place couldn’t be read", with **Try again**.

---

### 12.3 Settings → Enquiries and messages (block 11C; behind `enquiries`)

P11.192; for managers and partners, behind `enquiries`. *How long things are kept*: a lost enquiry (30 to 365 days) and a held message (7 to 365), 90 each to start with; partners change them, and before a shorter period is saved the app says how many it erases and asks. *Senders*: those blocked, each with **Unblock** and how many of theirs were not kept, and those remembered for a client, each with **Forget**. Channels: `intake.settings`, `intake.saveSettings`, `messages.senders`, `messages.forgetSender`.

### 12.4 Settings → Mailboxes (block 11D; behind `mailboxes`)

P11.239 to P11.250; after *Email*, for managers and partners, behind `mailboxes`.

| Aspect | Detail | Status |
|---|---|---|
| Channels | `mailboxes.list`, `.status`, `.check`; for partners `.try`, `.save`, `.remove`; event `mailboxes.changed` | current |
| The list | Each mailbox's name and address, what is read, its state (*Read*, *Not read yet*, *Paused*, or *Problem* with why under it) and when it was last read to the end | current |
| **Add a mailbox**, or a row (partners) | The address, what it is called, the server, the security and the port, the user name, the password (kept, never shown), how far back (a new one only), *Read what is sent from it too*, *Pause it*; **Try it**, which signs in and says what is there; **Stop reading it**, which asks first | current |
| **Check now** | What it brought is said once: "2 emails went on a record and 1 email waits on the review list." | current |
| **Add one at Microsoft 365** (partners; block 11I, behind `microsoftMailboxes`; P11.395), or the row of one | Beside **Add a mailbox**, and the dialog of §13.22 | current |
| States | None yet (a partner has **Add a mailbox**, a manager is told a partner adds it); something in the way of all of them, above the list: this PC isn't connected to the client folders, or they can't be reached | current |

In *Settings → Email*, for the SMTP server: *The most a client's files may come to with one email (MB)*, 1 to 50.

While mailboxes at Microsoft 365 can be read (block 11I, behind `microsoftMailboxes`; P11.396), *Settings → Email* has the practice's two IDs there with any way of sending, without the sign-in for sending, and its steps name the two permissions reading needs.

### 12.5 Settings → Onboarding (block 11G; behind `onboarding`)

P11.324 to P11.326; after *Enquiries and messages*, for managers and partners, behind `onboarding`; partners change it. *The steps*: the practice's list in order, each moved up or down, or changed in its dialog (its name, what to ask for, whom it waits for, the days it usually takes, what it comes after, *Required*, *On the checklist*); **Add a step**; **Remove it**, which asks first, but not for the four the app settles itself. A change holds for checklists that start from then on. *Asking again*: the days between two reminders. Channels: `clientOnboarding.settings`, `.saveSettings`.

### 12.6 Settings → Proposals and letters (block 11H; behind `letters`)

P11.366 to P11.369; after *Onboarding*, for managers and partners, behind `letters` and client folders; partners change it. *Fee table*: the services in the practice's order, each moved up or down or changed (§13.20); **Add a service**. *Your wording*: each kind, *Written* or *Still to be written*, with **Change** (§13.21). *Fees and proposals*: whether VAT is added to the fees, and the days a proposal stays open. A change holds for letters written from then on. Channels: `letters.settings`, `.saveSettings`.

## 13. Dialogs that change stored data

Every dialog uses `GlassModal` / `Dialog` (focus trap, Escape, labelled; `components/ui`). Destructive steps confirm with `useConfirm()`. Save buttons are `WriteButton`s (§7.1).

### 13.1 Invoice: draft, issue and after

Sources: `src/renderer/src/screens/work/InvoiceEditor.tsx`, `InvoiceDialog.tsx`. Statuses `draft`, `open`, `paid`, `cancelled` (`INVOICE_STATUSES`); standings add `part_paid`, `overdue`, `credit` (`INVOICE_STANDINGS`) — `src/shared/contracts/work.ts`.

```mermaid
stateDiagram-v2
    [*] --> Editing
    state "New invoice or draft (editor)" as Editing
    state "Issue this invoice for £x?" as Confirm
    state "Saved as draft, not issued" as DraftKept
    state "Open (numbered)" as Open
    Editing --> Editing: Save draft (invoices.save)
    Editing --> [*]: Delete draft (confirm, invoices.delete)
    Editing --> Confirm: Save and issue
    Confirm --> Editing: Cancel
    Confirm --> Open: Issue (invoices.save then invoices.issue)
    Confirm --> DraftKept: issue refused after the save
    DraftKept --> Confirm: put right and issue again
    Open --> paid: Mark paid (invoices.markPaid) or receipts
    Open --> cancelled: Cancel (invoices.cancel, reason)
    Open --> Open: Credit note, Record a receipt, Edit details, Print, Save as PDF
    paid --> Open: Reopen (invoices.reopen)
    Open --> [*]: Delete (partner, when can.delete)
```

| Step | Behaviour | Status |
|---|---|---|
| Validate before issue | "Add at least one line before issuing the invoice."; "The due date can’t be before today, the date the invoice gets when it is issued." | current |
| Confirm | `useConfirm`: title "Issue this {kind} for {£}?", body "It gets the next number and its lines are fixed from then on. A mistake is put right with a credit note.", button **Issue** | current |
| Issue | `invoices.save` (the same draft on a retry) then `invoices.issue { id, invoiceDate, dueDate }`; toast "{Kind} {number} issued" | current |
| Refused after the save | Toast "Saved as a draft {kind}, not issued" — "Put right what’s shown, then issue it again." | current |
| Issued invoice actions | **Print**, **Save as PDF** (both allowed read-only), **Delete** (partner and `can.delete`), **Client file**, **Edit details**, **Reopen**, **Cancel…**, **Credit note…**, **Mark paid…**, **Record a receipt** — each shown only when the invoice's `can` flags allow | current |
| Loading / error opening by id | "Opening the invoice…" / `LoadProblem` "The invoice couldn’t be opened" in the modal | current |

### 13.2 Deadline: mark filed, not needed, reopen

Source: `src/renderer/src/screens/compliance/DeadlineDialog.tsx`, `kit.tsx`. Statuses `open`, `filed`, `not_needed` (`DEADLINE_STATUSES`).

```mermaid
stateDiagram-v2
    [*] --> open
    state "Mark filed form" as FiledForm
    state "Not needed form" as NotNeededForm
    open --> FiledForm: Mark filed or paid
    FiledForm --> open: Back or Cancel
    FiledForm --> filed: Save (deadlines.markFiled)
    open --> NotNeededForm: Not needed
    NotNeededForm --> not_needed: Save (deadlines.markNotNeeded)
    filed --> open: Reopen or Undo (deadlines.reopen)
    not_needed --> open: Reopen or Undo
```

| Field / step | Behaviour | Status |
|---|---|---|
| Title | "Mark {filed \| paid}: {kind}" | current |
| Fields | "Filed on" / "Paid on" (required: "Enter the date it was {word}."), Reference, Note; when the deadline has a submission kind, "Log it in the HMRC submissions log" with "What HMRC said" and Amount (negative = repayment) | current |
| Save | `deadlines.markFiled { id, doneOn, reference, note, submission }`; field refusals shown under the field, others as a form problem | current |
| Made up to (confirmation statements, C15.5c, P7.25c) | `deadlines.markFiled` takes `madeUpTo`, the date the statement was made up to; left out, the earlier of its period end and "Filed on". It is refused under the field when it is after "Filed on" ("The date it was made up to can’t be after the day it was filed, {date}."), on or before the date the one before it was made up to ("…must be after {date}, the date the one before it was made up to."), when another of the client's confirmation statements is on that date ("There’s already a confirmation statement made up to {date} for {client} ({status}), so this one can’t be made up to that date too."), and for any other kind. In the same transaction the row's period end becomes that date (its due date stays the one it was filed against), and the result's note says "It was made up to {date}, so the next review period starts the day after." | current (the channel); the dialog's *Made up to* field is target (C15.16a) |
| Too early (filing guard, DC-19, P7.25) | Accounts, CT600, VAT returns, SA100, SA800, SA900 and P11D only: while the period runs, Save is refused as a form problem, "This period ends on {date}; it can’t be filed yet."; once it has ended, a "Filed on" date on or before its last day is refused under the field, "This period ended on {date}, so it can only have been filed after that." CT payment, payroll year end, confirmation statement, CIS, MTD updates, re-declarations and *other* may be filed early. The rule is `filingOpensOn()` (`src/shared/domain/deadlines.ts`) | current |
| After | Toast "{kind} marked {filed}" with **Undo** (`deadlines.reopen`, quiet) | current |
| Closing while saving | Blocked; backdrop does not close | current |
| The next one (07 §36.4, C15.9) | After filing or marking not needed, the result's note says one of "Next: {kind} for {period}, due {date}, is on the list"; "…was due on {date}; it is now on the list as overdue"; "…is waiting for a partner to accept held changes"; "No next {kind}: {the service ended on d / deadlines stopped from d / it does not recur}" — never "is on the list" for a row not written | target |
| Reopen of a row the rules no longer give | `deadlines.reopen` on a generated row whose key (kind, period end and source) the rules no longer give from the client's facts as they stand reopens it as origin `manual`, rule `manual`, with the basis "Reopened by {name}; the rules no longer give this period", so their next run leaves it in place (DC-18, P7.24); its id, period, due date, person and note stay, the audit entry keeps the origin, rule and basis before and after, and the result's note says "The rules no longer give this period, so it stays on the list as a deadline kept by hand; they won’t take it off again." (shown after a quiet Undo too). A row the rules still give, and an imported or manual row, reopen as they were; reopening never touches the successor the close put on the list | current |
| By hand (07 §36.6, C15.16a) | **Edit** and **Remove** on a row added by hand; **Change the due date…** (managers, with a reason) on an open generated or imported row; **Return to the worked-out date** on an override (managers) — §13.8 | target |

### 13.3 Restore from a backup

Sources: `src/renderer/src/components/recovery/RestoreDialog.tsx`, `src/renderer/src/screens/settings/BackupsSection.tsx`, `src/main/ipc/backup.ts`, `src/main/backup/startup.ts`.

```mermaid
stateDiagram-v2
    [*] --> Choose
    state "Restore from a backup" as Choose
    state "File chosen, summary shown" as Chosen
    state "Recovery key needed" as NeedKey
    state "Enter your password again" as Reauth
    state "Restoring the practice (restarting)" as Restarting
    state "The restore is ready (waiting)" as Waiting
    state "Swapped in at step 3 of next start" as Swapped
    Choose --> Chosen: Choose a backup file (backup.chooseFile)
    Chosen --> NeedKey: backup made with another key
    Chosen --> Reauth: Prepare the restore, settings mode
    NeedKey --> Reauth: key typed, settings mode
    Chosen --> Restarting: Restore and restart, setup mode
    NeedKey --> Restarting: key typed, setup mode
    Reauth --> Waiting: confirmed (backup.restoreFile)
    Reauth --> Chosen: Cancel
    Waiting --> Swapped: Restart now (backup.restartToRestore) or next start
    Waiting --> [*]: Cancel the restore (backup.cancelRestore)
    Restarting --> Swapped
    Swapped --> [*]
```

| Mode | Who | Behaviour | Status |
|---|---|---|---|
| Setup (`RestoreOffer`, nobody can sign in) | Anyone at the PC | `backup.restoreFile` is public; no re-auth. On success "Restoring the practice" — "AETERNA CRM is restarting with the backup’s records…" and "When it opens, sign in with your usual username and password. Enter the licence key again if AETERNA CRM asks for it." The dialog cannot close while restarting | current |
| Settings, from a file | Partners (`o.canRestore`) | **Restore from a file…** → dialog; `withReauth(…, { action: 'restore a backup' })`; result "The restore is ready" | current |
| What the list says of the client folders | Managers and partners | Each backup's *Holds*: "Client folders: 1,240 files", with how many couldn't be read; "Client folders: not reached"; "Client folders: no room for them"; nothing for one made without them, and nothing at all while they are switched off (P11.65i) | current behind the switch |
| Settings, a listed backup | Partners | Confirm "Restore this backup?" → **Prepare the restore** → `backup.restore` with re-auth; toast "The restore is ready". A backup made with another key is refused: "This backup was made with another key (fingerprint …). Use Restore from a file and type that key from its recovery sheet." | current |
| Putting the client folders back | Partners, with their password confirmed, while client folders are switched on | `backup.restoreClientFolders` (P11.65a) takes a backup in the list or a file from `backup.chooseFile`, made with this PC's key and holding them, and puts their files back into the client folders this PC is connected to (`04_TRD.md` §9.6, §9.19). In Settings → Backups: **Put the client folders back from this backup** on a backup's row, or **Put client folders back from a file…** (P11.65b). It asks first ("Put the client folders back?"), saying how many files, where they go, and that nothing there is overwritten, moved or deleted; the notice says what came of it, and the files are looked for at once (`files.scanNow`). With no place ready on this PC it leads to Settings → Client folders instead. **Back up now** says how many client-folder files the backup holds, or, as a warning, "Backup made, without the client folders" and why. Refused while no place is ready: "Choose or connect the client folders’ place first (Settings → Client folders)." Audited with the counts. The progress bar says "Putting the client folders back" and "Putting files back: 5 of 1,240"; a backup and a test of one count their client-folder files too (P11.65e, P11.65f) | current |
| Waiting | — | Banner "A restore is waiting: the backup made {when}" — "It is swapped in when AETERNA CRM next starts … Everyone signed in on this PC is signed out, and the database as it is now is kept as a safety copy." **Restart now**, **Cancel the restore** | current |
| Swap | Start-up step 3 | `applyPendingRestore` swaps the files in before the key is read; a start-up notice says what happened | current |

### 13.4 Unlock the vault

Source: `src/renderer/src/screens/practice/kit.tsx` (`VaultUnlock`, `VaultLine`), `VaultPanel.tsx`; `src/main/ipc/references.ts`.

| State | Behaviour | Status |
|---|---|---|
| Locked | "Vault passphrase" box with **Unlock the vault**; hint "Unlocking keeps the vault open for 15 minutes without use." Shown to those who can manage the vault; the button is deliberately a plain `GlassButton` ("unlocking only records the look, and stays open while read-only"); `vault.unlock` is `allowWhenReadOnly` | current |
| Paused | After wrong passphrases: "Too many wrong passphrases: try again after {time}." | current |
| Unlocked | Toast "The vault is unlocked" — "It locks itself after 15 minutes without use."; badge "Unlocked until {time}" with **Lock now** (`vault.lock`, toast "The vault is locked") | current |
| Auto-lock | `useVaultChanged(locksAt)` re-reads at the lock time and on `vault.changed` | current |
| Reveal | `vault.reveal` (allowed read-only); copied values cleared from the clipboard after `CLIPBOARD_CLEAR_SECONDS` | current |

### 13.4a Show a held value (current)

`import.revealHeld` refuses without a recent password (`forbidden`, field `reauth`); the renderer's `withReauth` opens the §6.4 dialog with the action "show a held email address"; the states are `docs/07_Onboarding_Corrections.md` §4.4. Current: `useHeldEmails.ts:129`, handler `src/main/ipc/import.ts:88`.

### 13.5 Other state-changing dialogs (inventory)

| Dialog | Channels | Source |
|---|---|---|
| Add a client / Paste a list | `clients.quickAdd`; `clients.importPreview`, `clients.importRows` | `screens/clients/QuickAddDialog.tsx`, `PasteImportDialog.tsx` |
| Edit client | `clients.update`, `clients.setStatus`, `clients.deleteCheck`, `clients.delete`; `hmrcSync.checkIdentityChange` before a save that changes the VAT number, the name, the trading name or the VAT registration date (`screens/clients/useIdentityRecheck.ts`) | `screens/clients/ClientEditDialog.tsx` |
| Task, WIP entry, receipt | `tasks.save` / `delete`; `wip.save` / `delete`; `receipts.save` / `delete` | `screens/work/*Dialog.tsx` |
| HMRC submission, AML check, data issue | `hmrc.save` / `delete`; `aml.save` / `delete`; `issues.setNote`, `issues.setStatus` | `screens/compliance/SubmissionDialog.tsx`, `screens/aml/*` |
| Person, invite, reset password | `people.*`; `people.resetPassword` with re-auth | `screens/auth/people/*` |
| Identifier, authorisation, consent, login | `practice.*Identifier`, `references.*`, `vault.recordConsent`, `vault.saveLogin` / `removeLogin` | `screens/practice/*Dialog.tsx` |
| Import commit and undo | `import.commit`, `import.undo` | `screens/import/ImportFlow.tsx`, `kit.tsx` |
| VAT return, Request authorisation | §13.6, §13.7 | `screens/hmrc/vat/VatReturnDialog.tsx`, `screens/hmrc/client/RequestAuthorisationDialog.tsx` |
| Make or open the practice in a shared network folder (07 §60.3, OD-105; behind `networkFolders`, off until P9.59) | During setup only (nobody can sign in and no firm saved), the confirmation "Make the practice's data in this folder? AETERNA CRM restarts." → `data.chooseNetworkFolder` (`purpose: 'new'`, or `'open'` for the practice already there): the system's folder chooser, then the folder by its real path (a mapped drive as the share's UNC path, §56.8). A folder that holds a practice when making a new one, or none when opening, answers `mismatch` with a token: "A practice's data is already in this folder. Open it instead?" → the same call with the token and the other purpose, no chooser. Refused, with its words and **Choose another folder**, when a sync program keeps the folder (offered for backups instead), it is on this PC, it can't be written to, or another PC holds it: "In use on *PC-NAME* (*Jane*) since *09:12*. One PC at a time can use the practice's data." `restarting` writes only the pointer (`data-location.json`) and relaunches as a restore does; nothing is moved, no key file goes to the share, and no row is written (not audited). Changing place later is a backup and a restore (OD-105), never a move: no `data.chooseFolder` or `data.relocate` | the channel is current, unused while the switch is off (P6.4, P6.5; `src/main/app/network-folder.ts`); its screen, first-run question 2, is current behind the same switch (P6.6, §5.0) |
| Move the practice (current behind `networkFolders`, off until P9.59; P6.7, OD-105) | None: it moves nothing and changes nothing. From **Move the practice…** in Settings → Backups → *The data folder* (§12), a dialog "Move the practice" with **Close** that explains how a practice changes place or way: 1. make a backup here (Back up now, to a folder the new place can reach; the recovery sheet to hand); 2. start AETERNA CRM in the new place (a new practice in a shared network folder through the first run, *No: set up a new practice* then *In a shared network folder*, or on another PC the first run's *Yes: bring it onto this PC* → *From a backup file*); 3. restore the backup there (Settings → Backups → **Restore from a file…** in the new practice, or the first run's restore), typing the key from the recovery sheet when asked. The data here is left as it is | `screens/settings/DataFolderBlock.tsx` (`MoveThePractice`), open state in `useDataFolderBlock.ts` |
| Take over the data folder (target, 07 §15.3) | In the `#/in-use` window (§3.1), only when the lease is stale (heartbeat 3 minutes or older: the other PC crashed): a confirmation naming the PC, the person and the last heartbeat, then this PC writes its own lease and start-up continues | target: `src/main/startup/` in-use window |
| Add or edit a deadline, Stop deadlines, Change the accounting period (target) | §13.8 to §13.10 | target: `screens/compliance/manual/`, `stop/`, `periods/` (07 §33 C15.16, C15.24, C15.30) |

### 13.6 The VAT return dialog

Opened by **Prepare VAT return…** on the client file's HMRC tab (§11.17a). `useVatReturn.ts` holds every call and state, `VatReturnView.tsx` and `ReceiptView.tsx` draw them, `VatReturnDialog.tsx` joins the two (07 §30.3, §25.4; OD-36, OD-51). Staff prepare for their own clients; filing is a manager's or a partner's with the password entered again.

```mermaid
stateDiagram-v2
    [*] --> choose: hmrcVat.returnForm
    state "Choose the period" as choose
    state "Enter boxes 1-9" as enter
    state "Review" as review
    state "Client's approval" as approval
    state "Declaration" as declaration
    state "Confirm it's you" as confirm
    state "Sending the return to HMRC" as submitting
    choose --> enter: Next
    enter --> review: Next (live checks pass)
    review --> approval: Next
    approval --> declaration: Next (date and method given)
    declaration --> confirm: Submit (ticked)
    confirm --> submitting: password (manager or partner)
    submitting --> receipt: accepted
    submitting --> refused: HMRC's code
    submitting --> unknown: no answer
    unknown --> receipt: hmrcVat.checkReturn finds it
    refused --> enter: correct and send again (when the code allows)
    enter --> choose: Back
    review --> enter: Back
    approval --> review: Back
    declaration --> approval: Back
    receipt --> [*]
```

| State | Behaviour | Status |
|---|---|---|
| Loading / problem / unavailable | "Reading the client’s VAT periods…"; `LoadProblem` "The VAT return couldn’t be opened"; *unavailable* when there is no usable VAT number or no period ready | current |
| Choose the period | Open obligations whose end has passed, by their dates; `TAX_PERIOD_NOT_ENDED` is prevented. A period with a return `sending` or `unknown` can't be chosen; a manager or partner may ask HMRC (`hmrcVat.checkReturn`); a partner may send anyway (override, re-auth; 07 §28) | current |
| Enter | Boxes 1, 2, 4, 6–9 typed; 3 = 1 + 2 and 5 = \|3 − 4\| worked out; ranges and whole pounds for 6–9 checked as typed (`checkVatReturnBoxes`). The draft (boxes and approval) is kept in the window's memory for the period while the app runs, never sent or written elsewhere, forgotten once HMRC accepts | current |
| Review, approval, declaration | All nine boxes and the period; when and how the client approved (date, method, optional document from the client file, OD-51); the agent declaration of 07 §25.4 verbatim with its version, **Submit** only once ticked | current |
| Sending | "Sending the return to HMRC…"; the `vat_returns` row is already `sending`; the dialog can't be closed | current |
| Receipt | Processing date, form bundle number, how to pay and the charge reference; **Pay now** (`hmrcPay.start`) when box 5 is to pay and not by Direct Debit; the deadline is marked filed, the submission logged with the form bundle number, and the receipt saved on the client file | current |
| Refused | HMRC's code as a sentence (`explainHmrcError`), with whether the figures can be corrected and sent again | current |
| Outcome unknown | "We didn't hear back from HMRC. We're checking whether the return arrived."; no automatic resend; the period stays blocked until the check settles or a partner overrides. A return left `sending` at start-up becomes `unknown` (§3.4) | current |
| Amending | No API: VAT Notice 700/45 is explained (*amend*) | current |

### 13.7 The Request authorisation dialog

Opened by **Request authorisation…** on a service row of the client file's HMRC tab. `useRequestAuthorisation.ts` holds the state, `RequestAuthorisationDialog.tsx` draws it (07 §30.4, §30.7). Staff for their own clients; main checks the person may work on the client.

| Step (`RequestStep`) | Behaviour | Status |
|---|---|---|
| `loading` / `problem` | "Reading the client’s record…"; `LoadProblem` "The client’s record couldn’t be read" | current |
| `choose` | VAT, Income Tax as main agent, or Income Tax as supporting agent; the agent services account when there are several | current |
| `facts` | VAT: the VRN and VAT registration date from the record, editable. Income Tax: the NINO (revealed from the record only on request, an audited read) and the postcode as HMRC holds it. Checked as typed (`checkVatNumber`, `checkNino`); held only while the dialog is open | current |
| `confirm` | Income Tax: confirm the postcode is HMRC's, since the record's may differ (`POSTCODE_DOES_NOT_MATCH`) | current |
| `result` | The client's link with **Copy** and **Email it to the client** (the HMRC authorisation template, `templates.merge`), "Expires on {date}" (21 days); a request already waiting comes back recovered (`DUPLICATE_AUTHORISATION_REQUEST`) | current |
| `refused` | `ALREADY_AUTHORISED`, `CLIENT_REGISTRATION_NOT_FOUND`, `VAT_REG_DATE_DOES_NOT_MATCH` and the rest, each as a sentence; a mismatch raises a data issue on the record | current |

### 13.8 Add, edit and remove a deadline by hand (target)

07 §36.6; OD-53; tasks C15.14 to C15.16a. Channels `deadlines.add`, `deadlines.edit`, `deadlines.revertToRules`, `deadlines.remove` (declared and handled by P7.35, in `src/shared/contracts/compliance.ts` and `src/main/ipc/compliance.ts`): writes, client-scoped, refused while read-only, audited with before and after values.

| Dialog or action | Behaviour | Status |
|---|---|---|
| **Add a deadline** (client file → Deadlines; anyone with access to the client) | Kind, title (required for *other*, at most 120 characters), period end or tax year, period start, due date (at most 5 years ahead; a past date warns it is overdue), why, assignee (another person needs a manager). An exact key already stored in any status is refused: "There is already a {kind} for {period} ({status}). Open it instead."; a near duplicate (same kind, period end within 10 days) asks to confirm. A key the rules give: with the rule's date it is stored as generated; with another date it is an override (managers, with a reason); anyone else is refused, "The rules give this {kind} for {period}, due {date}. A manager can change its date with a reason." Otherwise stored as *Added by hand* with the basis "Added by {name} on {date}: {why}" | target |
| **Edit** (a manual row) | Title, due date, period (only onto a free key) and why | target |
| **Change the due date…** (managers, an open generated or imported row) | With a reason; the row becomes *Changed by hand* (rule `manual:override:{origin}:{old rule}`), keeping its id, assignee, note, task link and notice; its basis states the worked-out date | target |
| **Return to the worked-out date** (managers) | Restores the recorded origin and rule; refused with the `manual_off_rules` note when the rules no longer give the key | target |
| **Remove** (an open manual row with no HMRC link; its creator or a manager) | Confirm; a filed or not-needed row is refused, "Reopen or mark not needed" | target |

### 13.9 Stop deadlines (target)

07 §36.5; tasks C15.22 to C15.24a, C15.31, C15.32c. Managers and partners, on the client file's Deadlines tab; channels `deadlines.previewStop`, `deadlines.stop`, `deadlines.undoStop` (declared and handled, P7.43; the screen is target). Also offered by the client edit dialog when Ceased or Dissolved is chosen (C15.30a).

```mermaid
stateDiagram-v2
    [*] --> Facts
    state "Which fact: ceased, trading stopped, or both" as Facts
    state "Preview (deadlines.previewStop)" as Preview
    state "Partner confirms (re-auth)" as Partner
    state "Stopped (banner)" as Stopped
    Facts --> Preview: dates given (Companies House's cessation date suggested, never applied)
    Preview --> Facts: Back
    Preview --> Stopped: Stop (deadlines.stop)
    Preview --> Partner: the breaker would hold a connected client
    Partner --> Stopped: confirmed, applied whole
    Stopped --> [*]: Undo (deadlines.undoStop)
```

| Step | Behaviour | Status |
|---|---|---|
| Facts | `ceased_on` (the business ceased: no further returns) and/or `trading_ceased_on` (still on the register); `ceased_on` not before incorporation and at most 366 days ahead. Neither date can be set through `clients.update` ("Use *Stop deadlines…* on the client file to set or clear this date") | target |
| Preview | The rows kept with the note "the business stopped on {date}: check whether this final one is needed", the rows removed or retired, the final CT period proposed from the trading stop (declinable with a reason), the imported and manual rows to keep or mark not needed, the optional status change (only for a date today or earlier), and the breaker count for a connected client | target |
| Stop | One transaction; the banner "Deadlines stopped from {date}" | target |
| Undo | Clears the dates, puts back the status the stop changed (refused if it has changed since: "{client} is now {status}; change the status first or keep the stop"), revives retired rows on the same ids, offers the rows marked not needed for reopening | target |

### 13.10 Change the accounting period (target)

07 §36.7; tasks C15.28 to C15.30a, C15.32b, C15.32d. Managers (a period over 18 months, or a second extension within 5 years, needs a partner with the exception and evidence); channels `accountingPeriods.list`, `.preview`, `.save`, `.remove` (declared and handled, P7.49; the screen is target). Opened from the *Accounting periods* card on the client file's Deadlines tab, which lists each period with its source (*Recorded*, *From a filing*, *Worked out*, *Assumed shortened*) and the Companies House notes (*Record Companies House's period*, *Use Companies House's date*).

| Step | Behaviour | Status |
|---|---|---|
| Mode | This period only; change the year end from now on; the year end was recorded wrongly (`correction`, re-derives every unfiled period) | target |
| Details | Start and end, the change (`shortened`, `extended`, …), the AA01 notice date (required for a shortened or extended change), the 7-day reference-date option, reason and evidence; the validation of `checkAccountingPeriod()` (end after start, no overlap, nothing filed or paid in the periods touched — "Reopen it first" — the s392 limits) and its warnings (a short first period, an annual VAT client, a difference from Companies House) | target |
| Preview (`accountingPeriods.preview`) | The rows moved in place, added, retired and removed, and the breaker count for a connected client (a hold needs a partner's confirmation with re-auth, then applies whole) | target |
| Assumed shortened | A bare year-end edit that leaves the new end ambiguous is taken as shortened, with *Confirm as shortened* and *It was extended*, each opening this dialog prefilled (C15.30) | target |

### 13.11 The deadline health check (target screen)

`deadlines.health` (managers and partners, read-only; `src/main/ipc/compliance.ts:115`) runs `deadlineHealth()` (`src/main/records/compliance/health.ts`): counts only, never a name, a code or an id, with the background check's last run (C6.18d). It is current; the screen is not. Target (C6.18b, C6.18c): **Health check** on the Deadlines screen's header opens a panel listing each check (H1 to H8 and the named checks, then H9 to H18 as 07 §36.9 adds them) with its count and breakdown, a `Loading` line while it runs and a `LoadProblem` with Try again if it fails (the words are `03_UI_Spec.md`'s, P8.103), and nothing it shows can change data. Taken before and after a re-import and every sync (07 §29.2, §29.3).

### 13.12 Client files: the file, tag, seal and move dialogs

Block 11B (08 §5.3 to §5.5); P11.30 to P11.56; current behind the `clientFolders` switch. All are writes, client-scoped, refused while read-only and while `clientFolders` is off, and audited.

| Dialog or action | Behaviour | Status |
|---|---|---|
| **Change** (a present file) | Name (used as typed, or refused beside the field with why; the file keeps its ending or takes that of a type the app opens; a taken name refused beside the field), note (2,000 characters), folder (the client's sub-folders) and, for someone who may see both clients, *Move to another client*. `files.update`, then `files.move` when the folder or client changed. A missing file shows only the note | the dialog current since P11.50 (`screens/files/FileDialog.tsx`, `useFileDialog.ts`, `FileDialogView.tsx`; opened from a row's **Change** since P11.50a); `files.update` and `files.move` current (P11.41). As built: the folder list starts at "Where it is"; *Move to another client* is a tick box that brings the client picker and that client's own sub-folders (read with `files.list`), General first; only what changed is sent, the name and note before the move, and **Save** with nothing changed closes the dialog without a call or a message (P11.50b); a file that stayed where it was is said beside the folder with why, and the dialog stays open; a sealed file, which lies in no folder, has its name and its note, and since P11.70a *Stored under*, its category (`documents.update`, sent after the name and note), and for a partner **Delete the file** (`documents.delete`), which asks first: "Delete “{name}”?", saying that the encrypted file, its record and its tags go and that it can't be undone. No other file has a Delete: the app deletes nothing from a client's folder |
| **Tags** (one file or many) | The practice's tags as a tree with tick boxes (mixed when only some chosen files carry a tag), a search box, the tax year in progress and the six before it, and **New tag** (name, one of six colours, parent). **Apply** → `files.tag`. A tag is drawn with its name, never by colour alone | the dialog current since P11.51 (`screens/files/TagPicker.tsx`, `useTagPicker.ts`, `TagPickerView.tsx`); `files.tag` current (P11.42). As built: a dialog, as every other form here is, where P11.51's row said a popover (the app has none). The tags stand under their headings (Category, Tax year, Source, then *The practice's own tags*), and a heading has no tick box, since it is never put on a file. A mixed tick box goes round mixed, ticked, unticked and mixed again, and says under it on how many of the files the tag is. The search keeps a tag whose name holds what was typed, without regard to case or accents, with the tags under it and the headings above it. A tax year the list has no tag for yet is offered all the same and sent as `taxYears`. **New tag** takes the list's place while it is open, starts from what was searched for and not found, adds the tag to the practice's list at once (`fileTags.save`) and ticks it; it goes on the files at **Apply**, which sends one `files.tag` with only what changed, and nothing at all when nothing did. ↑ and ↓ move between the search box and the tick boxes |
| **Manage tags** (from the tag picker) | Rename, recolour or move a tag (`fileTags.save`); **Remove** (managers and partners; `fileTags.remove`) asks "Remove the tag {name} from {n} files? No file is deleted." A ready-made tag (Category, Tax year, Source and their children) keeps its name | current since P11.51d, in the tag picker itself (`useTagPicker.ts`, `TagPickerView.tsx`); its three channels current (P11.31, P11.31a). As built: **Manage tags** takes the tick boxes' place, as **New tag** does: every tag in the list's order, set in under the tag it is under, with "On 3 files" (a heading has no count) and **Change**. **Change** opens the tag's form as the tag stands; it offers no place under the tag itself, under a tag of its own, straight under Tax year, or so deep that the tag and what is under it would pass the third level. Saving sends only what changed, and nothing when nothing did. A ready-made tag's name and place can't be changed and the form says why; its colour can. **Remove the tag** is offered to a manager or a partner on one of the practice's own tags with none under it; the question names the tag in quotes and says how many files; the toast says how many it came off, from the answer. A refusal is shown beside the field it names, or beside the name. **Done** goes back to the tick boxes, which keep what was ticked; a tag removed meanwhile is left out of what **Apply** sends |
| **Seal** (one file or many) | Asks for the category, offered as the category of the sub-folder the file is in, and says: "The file is encrypted inside the app and removed from the client's folder. It then opens only through the app, as a read-only copy." → `files.seal`. A file that can't be sealed stays where it is and is listed with why | the dialog current since P11.54 (`screens/files/SealDialog.tsx`, `useSealDialog.ts`, `SealDialogView.tsx`, with `mode` seal); `files.seal` current (P11.46). As built: *Stored under* starts at "Its folder's own", which sends no category, so the main process files each under its own sub-folder's; a sealed or a missing file among those chosen is said first, with why, and not sent; when every file was sealed under its own name a toast says so and the dialog closes, and otherwise it stays open with how many were sealed, each file that was not with the main process's reason, each that took a number, and each whose plain copy is still in the folder with what to do |
| **Unseal** (managers and partners) | Asks for the sub-folder and says: "A plain copy is put in the client's folder, where anyone who can open the folder can read it." An identity document asks a second time. → `files.unseal` | the dialog current since P11.54 (the same three files, with `mode` unseal); `files.unseal` current (P11.46). As built: the folder has to be chosen; a file that is not sealed is said first and not sent; the files to be unsealed are listed, an identity document marked as one (read from the client's documents, `documents.list`). With an identity document among them, **Unseal** asks the app's own question, naming it: *Unseal it too* sends them all with `confirmIdentity`, and *Leave it sealed* sends the others without it (and nothing when there are no others). Afterwards as for sealing |
| **Move** (many) | A sub-folder of the same client, or another client → `files.move`; a name taken at the destination gets a number; a file that can't be moved is listed with why | the dialog current since P11.53a (`screens/files/MoveDialog.tsx`, `useMoveDialog.ts`, `MoveDialogView.tsx`; opened from the bar's **Move…** since P11.53b); `files.move` current (P11.41). As built: a sealed or a missing file lies in no folder, so before anything is sent the dialog says "2 of these 3 files will be moved" and lists the others with why, and they are not sent; when none can be moved there is no **Move**, only **Done**. The folder has to be chosen (nothing stands chosen while the files stay with their client); *Move to another client* brings the client picker and that client's own sub-folders, General first, as in the file dialog. One `files.move` for the files that can move. When every file moved under its own name, a toast says how many and where, and the dialog closes. Otherwise it stays open and says "1 of 2 files moved to Tax returns", each file that stayed with the main process's reason, and each file that took a number with the name it now has. A refusal is shown beside the field it names, or above the buttons |
| **Forget** (a missing file; partners) | Confirm: "Forget {name}? Its record and tags go. No file is deleted." → `files.forget` | current since P11.55 (`useClientFilesTab.ts`, the app's own question); `files.forget` current (P11.43a). As built: the button stands on a missing file's row, where **Seal** stands on the others, for a partner (`can.forget` of `files.list`); the question names the file in quotes; afterwards a toast, and the list is read again |
| **Make the folder** | `files.makeFolder`: makes the client's folder and sub-folders now, or again if it was deleted | current: `files.makeFolder` since P11.38a (§11.17), the action, on the tab's notice, since P11.49 |

As built (P11.56): the tab keeps its list live. It reads the list and the tags again when `files.changed` names its client or names none, and when the window comes back to the front, at most once in five seconds. Only the reads are done again: the ticks, the search, the grouping and an open dialog with what was typed into it stay as they were, and a ticked file the list no longer has is no longer counted.

As built (P11.31, P11.31a; behind the `clientFolders` switch, and `unavailable` without it), in `src/main/ipc/files.ts` with the rules in `src/main/files/tags.ts` (P11.30):

- `fileTags.list` (read, anyone signed in) gives the practice's tags as a tree: Category, Tax year and Source first, each a heading for the tags under it (`heading`), then the practice's own by name. Each tag comes with how many files carry it among the clients the person may see, so the channel is client-scoped (`tests/main/access/files.test.ts`): a member of staff's counts are of their own clients' files.
- `fileTags.save` (write, anyone signed in; refused while read-only) takes `{ name, colour?, parentId? }` to add a tag, or `{ id, … }` to change one, where what is left out stays. Refused in words, beside the field where there is one: no name, or a name over 60 characters ("A tag’s name can be at most 60 characters."); a name taken under the same parent, however its letters are written ("There is already a tag called Accounts under Category."); a tag put under itself or under a tag of its own; a fourth level ("Tags go three levels deep at most, and that would make a fourth."); a ready-made tag renamed or moved ("Source / Email is a ready-made tag, so it keeps its name and its place. Its colour can be changed."); a tag that has gone ("That tag is no longer in the list.").
- `fileTags.remove` (write, managers and partners; refused while read-only) takes `{ id }` and answers `{ removed: true, files }`, the number of files the tag was taken off, so the dialog can say what it did. Refused: for a member of staff ("Only a manager or a partner can remove a tag from the practice’s list."); a ready-made tag ("… is a ready-made tag, so it stays in the list."); a tag with tags under it ("Year end pack has 2 tags under it. Move or remove those first.").

Each change is audited (`files.tag.save`, `files.tag.remove`). Neither write is flagged to stay open while the app is read-only, so `01_PRD.md` §6.3's table is unchanged.

Tax years (P11.32). The years the Tags dialog offers are `taxYearsOffered(today)`: the tax year in progress and the six before it, newest first, as "2026-27", from the date in the practice's time zone. A year has no tag until it is first used: `taxYearTag()` then makes it under Tax year, as a ready-made tag, and `files.tag` calls it for each year a request names (P11.42). `fileTags.save` refuses any other tag straight under Tax year: "Only tax years go under Tax year, and a year is added the first time it is chosen for a file." Under a year, and under every other heading, the practice adds its own.

As built of the channels that change a file (P11.41; `src/main/ipc/files.ts` with the rules in `src/main/files/change.ts`). Each is a write, refused while the app is read-only, `unavailable` while `clientFolders` is off, and names files by their records, never by a path. Each sends `files.changed` for the clients whose lists of files changed.

- `files.update` takes `{ id, values: { fileName?, note? } }` and answers `{ id, fileName, note }`: the name the file now has, which is the name typed, or that with the file's own ending added. Refused beside the name's field (`fileName`): no name; a name a disk can't hold as typed ("That name can’t be used for a file. Leave out \\ / : * ? \" < > |, don’t start it with a dot, don’t end it with a dot or a space, and keep it to 180 characters."); a name Windows keeps for itself; a name the scan would pass over; for a file with no ending, a name with a dot in it that doesn't end as a document, a spreadsheet or a picture does; a name something in the folder already has ("Something called {name} is already in that folder. Choose another name."), or another file is still recorded under (the words say to scan); and any new name for a missing file ("… is missing from the client’s folder, so it can’t be renamed until it is found again. Its note can still be changed."). Refused beside the note (`note`) over 2,000 characters. A note alone asks nothing of the disk, so it is kept whatever the state of the place on this PC; a new name needs the place ready, and is refused `conflict` in words that hold no path while it isn't, `not_found` when the file has gone, and `conflict` when the disk refuses the rename ("… couldn’t be renamed (EBUSY). If it is open in a program, close it there, then try again."). A sealed file is renamed by the documents store, with no place needed. Audited as `files.update` (a sealed file's as `documents.update`).
- `files.move` takes `{ ids, subFolder, clientId? }`, at most 500 ids, and answers `{ moved, notMoved }`: each file moved with the name it has there, the sub-folder and the client whose folder it is now in, and each file that stayed with why in words. Each file goes into that sub-folder of its own client's folder, or of the client named. Refused as a whole, with nothing moved: `forbidden` for a client or a file the person may not see, `not_found` for a record that doesn't exist, `invalid` on `ids` for none or more than 500 ("Move at most 500 files at a time."), `invalid` on `subFolder` for a name that can't be a sub-folder or that the folder doesn't have, and `conflict` for a folder to move into that has not been made or has gone, and while the place is not ready on this PC. A file stays, with why, when it is missing, sealed, already in that sub-folder, gone from the disk, on another drive, or the disk refused the move. Audited as `files.move`; a move to another client is on both clients' histories, and `files.changed` then names both.
- `files.tag` (P11.42) takes `{ ids, add?, remove?, taxYears? }`, at most 500 ids, and answers `{ files, put, takenOff }`: how many files it was asked of, and how many times a tag was put on a file and taken off one (a tag already there, or not there, counts for nothing). Files are tagged alike whether present, missing or sealed, and nothing on the disk is touched, so no place is needed. `taxYears` names tax years as "2026-27", twenty at most; each is turned into its tag first, made if the list has none for that year yet. All of it is done or none of it, a year made for the request included: refused `forbidden` when any file is of a client the person may not see, `not_found` for a file or a tag that doesn't exist, and `invalid` for no files or more than 500, a list that is no list (beside `add`, `remove` or `taxYears`), a year not written like 2025-26, a heading ("… is a heading for the tags under it. Choose one of those."), a tag both put on and taken off, and nothing to put on or take off. Audited as `files.tags.set` on each client's history (and `files.tag.save` for a year made). `files.changed` is sent for the files' clients when anything changed, and not when every file already stood as asked.
- `files.forget` (P11.43a) takes `{ id }` and answers nothing. For partners only: a member of staff and a manager are refused `forbidden` ("Only a partner can delete a file’s record.") before any record is looked up. It removes the record of a missing file with the tags it carried, and keeps the record as it was on the client's history (`files.forget`). A file that is still in the folder is refused `conflict` ("This file is in the client’s folder, so its record stays. AETERNA CRM deletes no file from a client’s folder: delete it with File Explorer or Finder, and its record can be forgotten once it shows as missing."), and so is a sealed one, which is a stored document. Nothing on the disk is touched, so no place is needed. `files.changed` is sent for the client.

As built of the two channels of the sealed store (P11.46; `src/main/ipc/files.ts` with the rules in `src/main/files/seal.ts`, and the store itself the documents'; 04_TRD §9.19). Each is a write, refused while the app is read-only, `unavailable` while `clientFolders` is off, and names files by their records, never by a path. Each sends `files.changed` once, for the clients whose files it sealed or unsealed, and not at all when every file stayed as it was.

- `files.seal` takes `{ ids, category? }`, at most 200 ids, and answers `{ sealed, notSealed }`: each file sealed with the name its stored document has (a number is added when the client's documents already had the name) and that document's id, and each file that stayed with why in words. For anyone who may see the client. `category` is one of the documents' categories; with none, each file is stored under the category of the sub-folder it is in, `identity` for a folder a person named Identity, and `general` at the top of the folder or in any other folder, so the dialog can offer that and send what the person leaves. Refused as a whole, with nothing sealed: `forbidden` for a file of a client the person may not see, `not_found` for a record that doesn't exist, `invalid` on `ids` for none or more than 200 ("Seal at most 200 files at a time."), `invalid` on `category` for one that is not the documents', and `conflict`, in words that hold no path, while the place is not ready on this PC. A file stays where it is, with why, when it is missing or sealed already, gone from the disk, larger than 200 MB, refused by the disk ("The file couldn’t be sealed (EBUSY). If it is open in a program, close it there, then try again."), changed while it was being sealed, or its record could not be written. A sealed file carries `warning` only when its plain copy could not be taken out of the folder after all: the words name what is still there and say to delete it. Audited as `files.seal`, beside the store's `documents.add`.
- `files.unseal` takes `{ ids, subFolder, confirmIdentity? }`, at most 200 ids, and answers `{ unsealed, notUnsealed }`: each file unsealed with the name it has in the folder (a number is added when the sub-folder already had the name) and the sub-folder, and each that stayed sealed with why. For managers and partners: a member of staff is refused `forbidden` ("Only a manager or a partner can unseal a file.") before the request is read. Refused as a whole, with every file still sealed: `not_found` for a record that doesn't exist, `invalid` on `ids` for none or more than 200 ("Unseal at most 200 files at a time."), `invalid` on `subFolder` for a name that can't be a sub-folder or that the client's folder doesn't have, `invalid` on `confirmIdentity` for anything but true or false, and `conflict` for a folder that has not been made or has gone and while the place is not ready on this PC. A file stays sealed, with why: when it isn't sealed; when it is an identity document and `confirmIdentity` is not true ("This is an identity document. Unsealing it puts a plain copy in the client’s folder."), which is the dialog's second question, asked once for the request; when another record in the app keeps the document; when its name is one a client's folder doesn't keep; when the stored file is missing, damaged or not what was sealed; and when the disk refused a step, with its code. Audited as `files.unseal`, beside the store's `documents.release`.

---


### 13.13 Enquiries and the review list: the dialogs (block 11C; behind `enquiries`)

P11.126 to P11.154 and P11.179 to P11.196. All are writes, refused while read-only and while `enquiries` is off, and audited without a name, an address or a text.

| Dialog or action | Behaviour | Status |
|---|---|---|
| **Add an enquiry**, **Change** | The name (all that is needed), what they would be as a client (taken from the name until it is chosen), the company number, who to speak to, email, phone, where it came from and more on that, what they want, and the owner (managers and partners); **Look up at Companies House**, which searches only when it is pressed; a line for each likely duplicate ("Harbour Test Ltd (CL0101) is a client with the same company number."), with **Open**, and how many more match, those the person can't see among them ("1 record you can't see matches too. Ask a manager or a partner."). `enquiries.save` | current |
| **Mark as lost…** | The reason, a note, and "Its details, its timeline and its folder are erased on {day}, unless it is opened again before then." → `enquiries.setStatus`. The same call opens it again, which is refused while it is being erased | current |
| **Add a note**, **Log a call**, **Log a meeting**, **Change** (an entry) | One dialog: which way a call went, when, how long, what was said → `enquiries.logEntry`; **Remove** asks first → `enquiries.removeEntry` | current |
| **Convert to a client…** | The type (asked for when there is none) and the code (empty for the next one), and what will happen: "Their status is Onboarding, and Sam Staff looks after them.", "Its details go with it, and 4 timeline entries and 6 files.", "Its folder becomes the client's."; likely duplicates again → `enquiries.convert`; refused whole, with what to close, when a file in the folder is open. On success the client's file opens | current |
| **Erase now…** (partners) | Asks, then the password again → `enquiries.erase` | current |
| **New enquiry…** | *New enquiry from this message*: the enquiry form filled in from it (not where it came from: its channel says that), with likely duplicates, each with **Attach instead**; for each file its *Incoming* folder, the encrypted store under a category, or *Don't keep it* → `messages.fileToEnquiry` | current |
| **Attach…** | *Attach this message*: the candidates with why, another client by the client picker, or an open enquiry by the same box; for each file *Incoming*, the encrypted store under a category, or *Don't keep it*; *Remember this sender for the client*, ticked unless the address or the number would find them again → `messages.fileToClient` or `messages.fileToEnquiry` | current |
| **Block the sender…** | "This message and 2 others of theirs that wait are deleted, with their files. Later ones are not kept: only how many came is counted. You can unblock them in Settings." → `messages.block` | current |
| **Dismiss…** | "The message and its files are deleted. This can't be undone." ("The message is deleted." where it has none) → `messages.dismiss` | current |
| **Add a message** | How it came, the address or the number and a name, when, the subject of an email, the text, files → `messages.add`; it is opened at once | current |

### 13.14 Email in and out: what the conversation and the review list gain (block 11D; behind `mailboxes`)

| Where | What | Status |
|---|---|---|
| A client's conversation | Under an email, the files that came or went with it, and *The email itself*, each opened from there (`files.open`); one the client no longer has is named and says so. **Reply** on an email the client sent. An email that comes while the conversation is open shows by itself (`messages.changed`) | current |
| The email dialog | **Attach the client's files**: a box that finds them by name or folder, the newest first, up to 20; what they come to, and a refusal when that is too much; a sealed file is said to go as an ordinary copy; with the mail app, that a window will show them to drag in; with Microsoft 365 or Resend, that files can't go. An answer starts with whom it goes to, "Re:" and what it answers, quoted | current |
| The review list | Under the list, when the mail was checked and **Check now**, or what stands in the way. On a message, why it waits ("Nobody the practice knows has this address.", "More than one client or enquiry has this address, so you say whose it is.", and so on) and what it answers; that client is offered first | current |

### 13.15 New group reminder (block 11E; behind `groupReminders`)

`NewGroupDialog`, from Communications → Group reminders (P11.281 to P11.283).

| Step | What | Status |
|---|---|---|
| Who and what | *Service*, *Type of client*, *Status*, *Looked after by*, over the clients the practice acts for, with how many that is (`clients.filterOptions`, `clients.list`); *Template*, *Subject*, *Message* with its fields left as fields. **See who gets it** asks for a group that has somebody in it and at most 500, a subject and a message | current |
| Who gets it | Who it comes from, the pace and how long it takes; *Get it*, each with a tick and their address, and whether others share it; *Can't*, each with why; beside them what one client gets, word for word (`groupMessages.preview`, `templates.merge`). **Back to the message** loses nothing. **Send to 38 clients** starts it (`groupMessages.start`) | current |
| Refused | Something changed since the list was read: it says so and the list is read again. Email can't be sent from the app: Send stays off, with why | current |

In a client's conversation, for a client the practice acts for: the switch *Takes group reminders* (P11.287). In *Settings → Email*: *Group reminders*, the seconds from one email to the next (P11.289).

### 13.16 Onboarding: the dialogs (block 11G; behind `onboarding`)

| Dialog | What it asks | Status |
|---|---|---|
| *"Records" isn't needed* | Why. Kept on the step (`clientOnboarding.setStep`); for the engagement letter and the authorisation it is Onboarding gaps' own mark, so the two screens agree | current |
| *Make them active now?* | Why, under the required steps that are left. Kept on the checklist and in the audit log (`clientOnboarding.finish`) | current |
| *Put files on "Records"* | The client's files, the newest first, with a search and ticks (`files.list`, `clientOnboarding.addFiles`) | current |
| *Add a step*, *Change a step* | §12.5 | current |

A status changed to Active anywhere else (the client's Edit dialog, the client list's bulk change) is refused with the same words under *Status* while a required step is left. An import is held by nothing: a client takes the status the workbook has, and a checklist that is under way ends.

### 13.17 Write a proposal or a letter (block 11H; behind `letters`)

*Proposal for …*, *Engagement letter for …*, *Clearance letter for …* (`letters.start` or `.get`, `.settings`, `.preview`, `.save`; P11.355).

| Part | Detail | Status |
|---|---|---|
| *Write* | The title; for a clearance letter the previous accountant's name, email and address, which start as the last one's; the services, chosen from the fee table or any other, each with its name, fee, frequency and what it includes; *VAT is added to these fees*; the text, with **Insert a field…**; for a proposal *Open until* | current |
| *How it reads* | The letter filled in, with the table of fees and the place to sign as the PDF has them, and "Still missing: …" while something is. Nothing is stored by looking | current |
| Saving | **Save the draft**. A refusal is shown at its box, and brings *Write* back | current |

### 13.18 Send a letter (block 11H; behind `letters`)

*Send the proposal for …* (`letters.get`, `.email`, `.send`; P11.356). *To*, *Cc*, *Subject* and *Message*, from the practice's wording, all to be changed; a line says how the PDF goes: with it, or shown in a window to be dragged in. One that wasn't sent stays open with why. While the way of sending takes no files, the dialog says what to do instead and has only **Close**.

### 13.19 What became of a letter (block 11H; behind `letters`)

(`letters.move`; `files.list` or `enquiryFiles.list`; P11.357.) *On* is today or before, and never before it was sent.

| Marked as | What it asks | What follows |
|---|---|---|
| Sent | The day | A clearance letter's onboarding step is settled; an enquiry goes to *Proposal sent* |
| Accepted | The answer among their files, a note; for a client, *Put these services and fees on their record* | For an enquiry, the services go on the record when it is made a client |
| Signed | The signed copy, or where it is kept: one of the two is needed | The engagement date on the client's record, and its onboarding step |
| Answered | The reply among their files, a note | The onboarding step *received*, for a person to look at |
| Declined, Withdrawn | A note | Nothing |

### 13.20 A service of the fee table (block 11H; behind `letters`)

*Add a service to the fee table*, *Change a service in the fee table* (`letters.saveSettings`; P11.366): the service, what a letter calls it, what it includes, the usual fee, how often it is charged, *Offered*. **Remove it** asks first.

### 13.21 The practice's wording for a kind of letter (block 11H; behind `letters`)

*Proposal: your wording*, and so on (`letters.saveSettings`; P11.367): the title, the text with **Insert a field…**, the email it goes with, and how many blanks are left. **Back to the headings alone** puts back what the app ships, and is stored only by **Save**.

### 13.22 A mailbox at Microsoft 365 (block 11I; behind `microsoftMailboxes`)

*Add a Microsoft 365 mailbox*, or its name and address for one that is there (`mailboxes.signIn`, `.save`, `.remove`; P11.393, P11.394).

| Part | Detail | Status |
|---|---|---|
| Adding one | *A shared mailbox's address*, empty for the mailbox of whoever signs in; *What you call it*; *How far back it is read*; *Read what is sent from it too*. **Sign in at Microsoft** opens the browser, and the dialog says to finish there; at most five minutes | current |
| One that is there | Who signed in to it. Its name, *Read what is sent from it too* and *Pause it* can be changed. Its address and how far back it is read can't: it is removed and added again | current |
| **Sign in again** | The same sign-in. It changes nothing else, and reading goes on from where it was | current |
| **Stop reading it** | Asks first; what came from it stays | current |
| Refused | In the dialog, in words that say what to put right: the practice's two IDs are missing, an administrator has to allow the app to read mail, the mailbox isn't shared with whoever signed in, it is set up already | current |

## 14. Notifications and the bell

Sources: `src/renderer/src/components/notifications/NotificationBell.tsx`, `kit.ts`, `screens/activity/NotificationsTab.tsx`; events in `src/shared/ipc/events.ts`.

```mermaid
stateDiagram-v2
    [*] --> Closed
    state "Bell closed (count badge)" as Closed
    state "Panel open" as Panel
    state "Screen named by the notification" as Target
    state "Activity, Notifications tab" as All
    Closed --> Closed: notifications.raised (toast unless turned off)
    Closed --> Panel: click bell
    Panel --> Panel: refresh then markRead on open
    Panel --> Panel: Done or Mark all done (markDone)
    Panel --> Target: Open (route and routeParams)
    Panel --> All: See all notifications
    Panel --> Closed: Escape, click outside, Close
    Closed --> All: desktop notification clicked (openRequested)
```

| Aspect | Behaviour | Status |
|---|---|---|
| Count | `notifications.count` (every 5 min, 60 s stale); red when one is urgent; tooltip and label from `countWords` | current |
| Push | `notifications.changed` → re-read; `notifications.raised` → update counts and, unless toasts are off (`notifications.settings.personal.toasts`) or the panel is open, a toast per item (8 s) with **Open** when it has a route | current |
| Opening the panel | `notifications.refresh`, then `notifications.markRead`; focus goes to the panel itself | current |
| Panel list | `notifications.list { view: 'open', limit: 8 }`; loading "Reading your notifications…"; empty "You’re all caught up."; error `LoadProblem size="sm"` "The notifications couldn’t be read" with the message and **Try again** (`list.refetch()`; GAP-AF-05, P3.14) | current |
| Open | `openNotification(n)` navigates to `n.route` with `n.routeParams` when the id is a known route; otherwise toast "This notification doesn’t open a screen" | current |
| Full list | **See all notifications** → `activity { tab: 'notifications' }` (§11.14) | current |
| Licence reminders | In-app for partners and managers (audience `managers`) ("The licence ends on {date}" …); desktop once a day; desktop click → `licence` via `licence.reminderOpened` | current |
| HMRC notices | The kinds and audiences of 07 §30.6: `hmrc.reconnect`, `hmrc.syncFinished`, `hmrc.changesHeld` and `hmrc.stale` after every look the schedule starts (§3.4); `hmrc.authorisationChanged`, `hmrc.vatPrompt`, `hmrc.stillOpen` and `hmrc.insolvent` from the look's results; `hmrc.deprecation` once per API version. Each opens `settings { section: 'hmrc' }`, or the client file on its `hmrc`, `deadlines` or `references` tab (`src/main/integrations/hmrc/notices.ts`) | current |

---

## 15. Error handling and the GAP register

### 15.1 Error layers as implemented

| Layer | Catches | Shows | Status |
|---|---|---|---|
| Start-up runner | Any step that throws | Start-up error window (§3.1) | current |
| Unlock window | Key problems at step 3 | `#/unlock` page (§3.2) | current |
| Main window | Renderer process gone | Reload ≤ 3 per minute, then "AETERNA CRM stopped" page | current |
| IPC registry | Thrown `UserFacingError` → its code and sentence; anything else → `internal` "Something went wrong, so that didn’t finish. The details were saved in the app’s log; if it keeps happening, contact support." | Per screen | current |
| Query layer | `unauthenticated` from any call | Back to sign-in (§4) | current |
| Gate | `auth.status` failure | "AETERNA CRM couldn’t open" with Try again | current |
| Screen | A render error inside the route's screen | `ScreenBoundary` "This screen ran into a problem" | current |
| Screen data | Query errors | `LoadProblem` with Try again (§11, §12) | current |
| Shell, Gate, sign-in, setup, title bar, sidebar, banners, Go to…, dialogs hosts | A render error | Nothing: no boundary above `ScreenBoundary` | gap (GAP-AF-01) |
| Renderer diagnostics | `console.error` in `ScreenBoundary` | Not written to the app log or crash reports | gap (GAP-AF-02) |

### 15.2 GAP register

| ID | Where | Current | Required (target) |
|---|---|---|---|
| GAP-AF-01 | `src/renderer/src/App.tsx`, `components/layout/AppShell.tsx` | Only the route screen is inside an error boundary. A render error in the Gate, `SignInScreen`, `SetupWizard`, `TitleBar`, `Sidebar`, the banners, `CommandPalette`, `IdleWarning`/`ReauthHost`, `ConfirmHost` or `Toaster` unmounts the React tree and leaves an empty window; the main process reloads only when the renderer process itself dies. | A root boundary around `App`'s children and one around the shell chrome, each with a plain message, **Try again** (remount) and **Restart AETERNA CRM**; the setup wizard and sign-in each inside their own boundary. |
| GAP-AF-02 | `components/layout/ScreenBoundary.tsx`; `src/main/app/window.ts`; `src/main/system/crash-reports.ts` | Renderer render errors go to `console.error` only; there is no `window.onerror` / `unhandledrejection` handler and the main process does not record `console-message`, so they never reach `logs/` or `crash-reports/`. | Renderer errors (boundaries, `error`, `unhandledrejection`) reported to the main process through a declared write channel (`audited: false`, `allowWhenReadOnly`) and saved as crash reports, without client data. |
| GAP-AF-03 | `screens/work/BillingScreen.tsx` (lines 41, 99–102) | `billing.summary` has no error branch; on failure the four tiles keep their loading placeholder indefinitely. | On error: tiles replaced by `LoadProblem size="sm"` "The totals couldn’t be worked out" with Try again; the tabs below keep working. |
| GAP-AF-04 | `screens/data/IssuesScreen.tsx` (line 45 the query; lines 91–105 the tiles, `loading={!s}`; the only error branch, lines 63–70, is the list's) | `issues.summary` has no error branch; tiles stay loading on failure. | As GAP-AF-03. |
| GAP-AF-05 | `components/notifications/NotificationBell.tsx` | The panel's error is a line of text with no retry. | `LoadProblem size="sm"` with Try again (`list.refetch()`). |
| GAP-AF-06 | `components/layout/CommandPalette.tsx` | A provider that throws returns no results, so a failing search reads "Nothing matches …". | A failed provider shows a short line under its heading ("Clients couldn’t be searched just now") while the other providers' results still show. |
| GAP-AF-07 | `screens/work/TasksScreen.tsx` (`TaskById`) | Opening a task by link draws nothing while it loads; on failure only a toast. | A modal with `Loading` "Opening the task…" and `LoadProblem` with Try again, as `InvoiceDialog` does. |
| GAP-AF-08 | `screens/home/HomeScreen.tsx` line 367; `screens/security/SecurityScreen.tsx`; `routes.ts` | Home offers **Security** to every role, but `security.minRole` is `manager`, so staff land on "Security isn’t open to you". `SecurityScreen` contains a staff branch that cannot be reached. | Decide one rule and make both agree: either `security.minRole` = `staff` with the staff overview, or Home shows the Security action to managers only and the dead branch goes. **Closed** by P3.18 and P3.18a under OD-3 (a): Home offers Security only to the roles the route admits, and the staff branch is gone. |
| GAP-AF-09 | `screens/about/AboutScreen.tsx` (`PHONE_LINK`); `src/main/app/external-links.ts` | The support phone is a `tel:` link (`AboutScreen.tsx:23`, `:232`); the allow-list accepts only `mailto:` and `https:`, so a `tel:` URL that reaches `openExternalIfAllowed` is refused and logged. That Electron routes the click through `will-navigate` is inferred from the handlers, not exercised (unverified). | Either add `tel:` to the allow-list (with a test) or show the number as copyable text only. |
| GAP-AF-10 | `screens/clients/ClientFileScreen.tsx` | With no `clientId` the file shows a plain panel of text. | `EmptyState` "No client chosen" with **Open the client list** and the Go to… hint. |
| GAP-AF-11 | `screens/calendar/CalendarScreen.tsx` | While `calendar.range` loads only the summary line changes ("Reading the deadlines and tasks…"); the grid shows days with no items, which reads as empty. | Day cells in a loading style (or `Skeleton`) until the range is read. |
| GAP-AF-12 | `src/main/app/window.ts` | No handler for an unresponsive (hung) page. | On `unresponsive`: log it, record a crash report, and offer Wait / Reload after a delay; on `responsive`: log. |
| GAP-AF-13 | `components/system/DatabaseStatusBanner.tsx`, `components/licence/LicenceBanner.tsx`, `components/recovery/RecoveryPrompt.tsx` | Each banner renders nothing when its query fails (deliberate in the code). A failed `system.databaseStatus` therefore also hides a "Changes can’t be saved just now" warning. | Keep banners unobtrusive, but after repeated failures of `system.databaseStatus` show a quiet line "The database’s status couldn’t be checked" with **Check again**. |

### 15.3 Open questions (not defects)

| Topic | Observation | Source |
|---|---|---|
| Forecast and Reports for staff | Settled by OD-3 (a): both routes require `manager` and the main process refuses staff (`src/main/ipc/analytics.ts`, P1.51a). The services still return `scope: 'own'` for a person who sees only their clients, and both screens word their subtitle for it, but no member of staff reaches either. | `ForecastScreen.tsx`, `ReportsScreen.tsx`, `routes.ts`, `src/main/ipc/analytics.ts` |
| Signed-in non-partner during unfinished setup | Goes straight to the shell (the Gate sends only a partner to the wizard). Whether a manager or staff member should see a "setup not finished" notice is not specified. | `App.tsx` |
| Unauthorised route message | "Ask a partner if you need it." offers no way back; Back (Alt ←) and the sidebar remain. | `AppShell.tsx` |
