/**
 * AETERNA CRM's main process. Start-up runs nine steps in this order, each
 * logged to logs/startup.log in the data folder; a step that fails shows a
 * plain-language error window with the log's path, and nothing after it runs.
 * Started with the release tamper check's probe switch (app/startup-probe.ts),
 * the app answers and stops before step 1 instead.
 *
 *   1. Single-instance lock and the Windows app ID. On a Mac, once the app is
 *      ready, an installed copy outside /Applications offers to move itself
 *      there, and relaunches from there if moved (startup/mac-start.ts, P9.72);
 *      then the first start of a new build says macOS will ask again for the
 *      keychain item, notifications and folders (P9.72a).
 *   2. Data folder (AETERNA_DATA_DIR for tests and smoke runs), and its
 *      lease: one PC at a time on a shared folder (app/lease.ts), today's or,
 *      for a network folder with the networkFolders switch on, the strict
 *      one, as start-up's choices make it (startup/data-folder.ts,
 *      startup/mode.ts). While another
 *      PC holds it, the "In use on another PC" window (#/in-use) asks: Try
 *      again, Take over (only a lease that isn't fresh) or Quit, which ends
 *      start-up without the error window (startup/in-use-window.ts). First, before
 *      anything is made, the sync-folder guard: a folder a sync program keeps
 *      is never opened (startup/sync-guard.ts, 07 §40.3). A stop is logged on
 *      this PC's own disk, never where a link leads or a sync program keeps:
 *      in the standard data folder when the stop is outside it, otherwise in
 *      %LOCALAPPDATA%\AETERNA CRM\logs\startup.log (P9.10b). On a Mac, once
 *      the app's log is open, the Mac's chip, graphics and memory facts and
 *      its processor and memory use go into it (app/mac-facts.ts, P9.71k).
 *   3. Database: a staged restore swapped in, key (or the recovery sheet),
 *      open, integrity check, migrations, sessions from the last run closed,
 *      and any VAT return left `sending` turned `unknown` (07 §28). Then the
 *      closing controller is built (startup/auto-close.ts, 07 §53): the app
 *      holds the gate's handle as its database from here on. With a
 *      `keep-open` file in the data folder there is none, and every step
 *      below is as it was before the data closed after the last sign-out.
 *      For a network folder's strict lease, what the app holds is put behind
 *      a database gate of its own, with the lease gate on it, which closes the
 *      data when another PC takes the folder (app/lease-gate.ts, 07 §58.2),
 *      or at the first I/O error on the share, in words naming its server
 *      (07 §55.2, §62 row 8). There too, right after the open and before
 *      the pre-upgrade copy and the migrations, a database older than the
 *      newest audit entry this PC has accepted from the folder stops
 *      start-up, with nothing written; that entry is recorded in the PC
 *      folder once the step has finished (app/accepted-head.ts, 07 §58.3).
 *      The controller then lets the folder go after the last sign-out and
 *      takes it again at sign-in (07 §58.2 item 6, P9.55): from here on the
 *      lease gate, step 9's checks and the release at quit follow the lease
 *      taken last.
 *   4. One-time conversion of values sealed under an older scheme.
 *   5. Licence.
 *   6. Every handler group; the controller's gate is asked before each call,
 *      and for a network folder's strict lease the lease gate after it
 *      (alone with `keep-open`), which checks the lease before a write.
 *   7. Wiring report: any contract channel without a handler.
 *   8. Main window, its page served from the app scheme (aeterna://app/). On a
 *      Mac the Dock icon then follows the app's progress and the unread count
 *      (app/dock-feedback.ts, P9.71f).
 *   9. Background jobs: started by the controller, as before while nobody is
 *      on record; otherwise the theme job alone, the practice's data closes
 *      three seconds on, and the first sign-in starts the rest. For a network
 *      folder's strict lease, a wake from sleep reads the lease again at once,
 *      and so does each job's run first, with or without `keep-open`; found
 *      lost, the lease gate closes the data (07 §58.2 item 5). On a Mac, the
 *      app coming back to the front reads it again too, and refreshes the
 *      status banner, at most once a minute (app/app-active.ts, P9.71j).
 *
 * At quit the controller is told first (nothing opens again), then the
 * downloads and jobs stop, a network folder's newest accepted audit entry is
 * recorded again (while its data is open here), the database closes and the
 * lease is released (a network folder's only while this PC holds it).
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, dialog, ipcMain, nativeTheme, powerMonitor, protocol, session } from 'electron'
import { APP_ID, PRODUCT_NAME } from '@shared/product'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { createFileLogger, log, setAppLogger } from './app/logger'
import { holdLease, readLease, thisComputer, type DataLease, type HeldLease, type StrictLeaseCheck } from './app/lease'
import { composeGates, guardNetworkFolder, type NetworkFolderGuard } from './app/lease-gate'
import { acceptedHeadFile, checkAcceptedHead, recordAcceptedHead, type AcceptedHeadRecord } from './app/accepted-head'
import { addStartupNotice } from './app/notices'
import { isPlainError } from './app/plain-error'
import { dataPathsFor, ensureDataFolders, findLegacyData, resolveDataRoot, setDataPaths, type DataPaths } from './app/paths'
import { pcFolderFor } from './app/pc-folder'
import { installedCopy, setRuntimeInfo } from './app/runtime'
import { answerStartupProbe } from './app/startup-probe'
import { installAppMenu, printerOf, recordScreenPrint } from './app/menu'
import { goToFromDock, installDockMenu, reopenFromDock } from './app/dock'
import { bringMainToFront, bringToFront } from './app/front'
import { followAppLinks } from './app/app-links'
import { followAppActive } from './app/app-active'
import { installMacFacts } from './app/mac-facts'
import { installDockFeedback } from './app/dock-feedback'
import { installOfflineSpellCheck } from './release/spellcheck'
import { answerAppScheme, APP_SCHEME, createMainWindow, fetchPageFile, getMainWindow, isAppUrl } from './app/window'
import { applyPendingRestore, recoverDatabaseKey } from './backup/startup'
import { closeDb, getDb, setDb } from './db/connection'
import { migrate } from './db/migrate'
import { markSendingReturnsUnknown } from './integrations/hmrc/vat-return'
import { MIGRATIONS } from './db/migrations'
import { emit, setEventTarget, tapEvents } from './events'
import { clearSessionBindings, closeAbandonedSessions, endSessionForSender, onSessionEnd } from './ipc/context'
import { registerAllHandlers } from './ipc/register-all'
import { defaultRegistryDeps, installIpc, wiringReport } from './ipc/registry'
import { startJobs, stopJobs } from './jobs'
import { stopAssistantDownloads } from './ipc/integrations'
import { startLicence } from './licence/startup'
import { readAppearance, windowColours } from './preferences/appearance'
import { initFieldCrypto } from './security/field-crypto'
import { recordCrash, startCrashReports, writeCrashReport } from './system/crash-reports'
import { convertStoredDocumentsAtStart, runConversions } from './startup/conversions'
import { copyBeforeMigrations, openPracticeDatabase } from './startup/database'
import { osKeyProtector } from './app/key-store'
import { AUDIT_KEY_FILE, networkAuditKeyFile, startAuditKey } from './access/audit-key'
import { buildAutoClose, KEEP_OPEN_FILE, type AutoCloseBuild } from './startup/auto-close'
import { takeStartupLease, type StartupLeaseHeld } from './startup/data-folder'
import { showStartupError } from './startup/error-window'
import { StartupFailure, StartupRunner } from './startup/steps'
import { hostGuardHost, messageBoxQuestion, runSyncGuard } from './startup/sync-guard'
import { noteNewBuild, offerMoveToApplications } from './startup/mac-start'

// The release tamper check's probe: answered before anything else, and the app
// stops here. Start-up below never begins, so no data folder is opened.
const probed = answerStartupProbe({ exit: (code) => app.exit(code) })

const runner = new StartupRunner(9)

/** The data folder's lease while this app holds it; released at quit. */
let heldLease: HeldLease | null = null

/** What step 2 took, with the choices it was taken by: the later steps read it. */
let startupLease: StartupLeaseHeld | null = null

/** This PC's folder (pcFolderFor), as step 2 found it: a network folder's keys are kept there (07 §58.3). */
let thisPcFolder: string | null = null

/** For a network folder's strict lease, the handle the app holds and the lease gate on it (app/lease-gate.ts); null otherwise. */
let leaseGuard: NetworkFolderGuard | null = null

/**
 * For a network folder's strict lease, this PC's record of the newest audit entry it has accepted from the folder
 * (app/accepted-head.ts, 07 §58.3): set once step 3 has written it, and written again at quit; null otherwise.
 */
let acceptedHead: string | null = null

/** What recording the newest accepted audit entry did, for the start-up log or the app's. */
function acceptedHeadLine(recorded: AcceptedHeadRecord): string {
  if (recorded.state === 'recorded') return `newest audit entry accepted from the network folder recorded: ${recorded.head.id}`
  if (recorded.state === 'empty_log') return 'the audit log is empty: no accepted entry is recorded for the network folder'
  return `the database doesn’t hold audit entry ${recorded.accepted.id}, recorded as accepted from the network folder, so that record is kept`
}

/** The closing controller and its handle (07 §53), built at the end of step 3; null with `keep-open` in the data folder. */
let autoClose: AutoCloseBuild | null = null

/** Set once start-up has finished: jobs started later (the first sign-in after a close) are logged to the app's log. */
let startupFinished = false

/**
 * For a network folder's strict lease, step 9's check of it at once: before a
 * background job's run and on waking from sleep (07 §56.8, §58.2 item 5,
 * §62 row 7; P9.51). The lock is read again, and `lost` closes the data
 * through the lease gate, as a write's check does (the lease's own `onLost`
 * has named the holder by then, P9.50a); true while this PC still holds it.
 * Null for today's lease: no job asks, and nothing listens for a wake.
 */
function strictLeaseCheckNow(): ((when: string) => boolean) | null {
  const guard = leaseGuard
  const held = startupLease
  if (!guard || held?.kind !== 'strict') return null
  return (when) => {
    if (guard.gate.state === 'lost') return false
    let found: StrictLeaseCheck
    try {
      found = held.lease.check()
    } catch (err) {
      log().child('lease').error(`The network folder’s lease couldn’t be checked ${when}, so it is taken as lost.`, err)
      found = 'lost'
    }
    if (found === 'lost') {
      log().child('lease').warn(`The network folder’s lease was found lost ${when}.`)
      guard.gate.lost(null)
    }
    return guard.gate.state === 'held'
  }
}

// The product is UK-only: dates as dd/mm/yyyy and en-GB number and date
// defaults on any Windows locale (date boxes otherwise follow the system's).
// Switches must be set before the app is ready.
app.commandLine.appendSwitch('lang', 'en-GB')

// The built page is served from aeterna://app/, not file:// (GAP-TRD-12). A
// scheme's privileges can only be set before the app is ready: standard (so
// the page has an origin, and 'self' in its policy means that origin) and
// secure (a secure context, as file:// was).
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }])

/** Answers the app scheme with files from the renderer folder only, each with the page's CSP header; anything else is refused (404). */
function serveAppScheme(rendererDir: string): void {
  protocol.handle(APP_SCHEME, (request) =>
    answerAppScheme(rendererDir, request.url, fetchPageFile, (url) => {
      log().warn(`Refused a request for ${url}: it isn’t a file of the app’s own page.`)
    })
  )
}

// An installed copy or a run from source (npm run dev, the smoke run), decided
// once by where the app loads from as well as by Electron's own flag, so a copy
// whose program file is renamed electron.exe still counts as installed at every
// read below: no AETERNA_DATA_DIR, dev server, developer tools or Reload
// (04_TRD.md §9.13; pass 203, F1).
const installed = installedCopy(app)

// Tests and smoke runs (AETERNA_DATA_DIR) keep Chromium's own profile (page
// storage, caches and the single-instance lock) inside their data folder, so
// each run starts clean and runs from several checkouts don't collide.
// An installed copy ignores the variable (resolveDataRoot warns at step 2).
if (!installed && process.env.AETERNA_DATA_DIR?.trim()) app.setPath('userData', join(resolveDataRoot(app.getPath('appData')), 'chromium-profile'))

async function start(): Promise<void> {
  // 1 ─ One copy at a time, with the right identity on Windows.
  const first = await runner.run(1, 'Single-instance lock and app ID', () => {
    if (!app.requestSingleInstanceLock()) return false
    app.setAppUserModelId(APP_ID)
    // A second launch brings the first copy's window to the front; on a Mac even with another app in front (P9.71g).
    app.on('second-instance', () => {
      const win = getMainWindow()
      if (!win) return
      bringToFront(win, app)
    })
    reopenFromDock(app, getMainWindow)
    installDockMenu(app, goToFromDock(getMainWindow, (route) => emit('menu.goTo', { route })))
    return true
  })
  if (!first) {
    runner.line('Another copy is already running; this one closes.')
    app.quit()
    return
  }
  await app.whenReady()
  // Step 1's last part, on a Mac only: an installed copy outside /Applications offers to move itself there
  // (startup/mac-start.ts, P9.72). A move quits and relaunches the app from there, so start-up stops here.
  const moved = offerMoveToApplications({
    platform: process.platform,
    installed,
    app,
    ask: (box) => dialog.showMessageBoxSync(box),
    log: { info: (message) => runner.line(message), warn: (message, err) => runner.line(`${message} ${String(err)}`) }
  })
  if (moved === 'moved') return
  // On a Mac, the first start of a new build says that macOS may ask again for the keychain item, notifications and
  // folders (a start with no stamp kept, that it may ask), before anything here touches the key (step 2's guard,
  // step 3's read; startup/mac-start.ts, P9.72a, P9.72o).
  noteNewBuild({
    platform: process.platform,
    installed,
    version: app.getVersion(),
    programFile: process.execPath,
    userData: app.getPath('userData'),
    ask: (box) => dialog.showMessageBoxSync(box),
    log: { info: (message) => runner.line(message), warn: (message, err) => runner.line(`${message} ${String(err)}`) }
  })

  // The app's own page and bridge, for the in-use window (step 2), the unlock window (step 3) and the main window (step 8).
  const windowFiles = {
    preloadPath: join(__dirname, '../preload/index.js'),
    rendererFile: join(__dirname, '../renderer/index.html'),
    devServerUrl: !installed && process.env.ELECTRON_RENDERER_URL ? process.env.ELECTRON_RENDERER_URL : null
  }

  // 2 ─ The data folder.
  const paths: DataPaths | null = await runner.run(2, 'Data folder', async () => {
    const appData = app.getPath('appData')
    // Before any folder, log or lease is made: may start-up open this data folder at all?
    const guarded = await runSyncGuard({
      enabled: SEVERAL_PCS.syncFolderGuard,
      appData,
      env: process.env,
      packaged: installed,
      host: () => hostGuardHost(osKeyProtector()),
      ask: messageBoxQuestion((box) => dialog.showMessageBox(box)),
      restart: () => {
        app.relaunch()
        app.quit()
      },
      quit: () => app.quit(),
      notice: addStartupNotice,
      attachLog: (file) => runner.attachLog(file),
      line: (message) => runner.line(message)
    })
    if (guarded !== 'proceed') return null
    const ignored: string[] = []
    const pcFolder = pcFolderFor(appData, process.env, installed)
    thisPcFolder = pcFolder.folder
    const p = dataPathsFor(resolveDataRoot(appData, process.env, undefined, { packaged: installed, warn: (m) => ignored.push(m) }), undefined, {
      pcFolder: pcFolder.folder,
      networkFolders: SEVERAL_PCS.networkFolders
    })
    ensureDataFolders(p)
    setDataPaths(p)
    runner.attachLog(p.startupLog)
    setAppLogger(createFileLogger(p.appLog, { echo: !installed }))
    installMacFacts(app, log().child('mac'))
    setRuntimeInfo({ version: app.getVersion(), packaged: installed, dataFolder: p.root })
    runner.line(`data folder: ${p.root} (${p.kind})`)
    for (const message of ignored) {
      runner.line(message)
      log().warn(message)
    }
    // Start-up's choices give today's lease or a network folder's strict one (startup/data-folder.ts); a stop
    // there ends start-up through the error window. Another PC holding the folder opens the in-use window; Quit there ends start-up here.
    const self = thisComputer()
    const now = (): Date => new Date()
    const taken = await takeStartupLease({
      paths: p,
      appData,
      env: process.env,
      packaged: installed,
      pcFolder,
      switches: SEVERAL_PCS,
      keepOpen: existsSync(join(p.root, KEEP_OPEN_FILE)),
      self,
      now,
      today: {
        read: () => readLease(p.root, self, now()),
        hold: (confirmTakeOver) => holdLease(p.root, { self, now, confirmTakeOver, onProblem: (message, err) => log().warn(message, err) })
      },
      window: windowFiles,
      log: log(),
      line: (message) => runner.line(message),
      // A strict lease lost to another PC closes the data through the lease gate, once step 3 has built it (P9.50).
      onLost: (holder) => leaseGuard?.gate.lost(holder)
    })
    if (!taken) {
      runner.line('Quit was chosen while the data folder is in use on another PC; start-up stops.')
      app.quit()
      return null
    }
    heldLease = taken.lease
    startupLease = taken
    runner.line(`data folder lease held by ${heldLease.lease.pc}`)
    startCrashReports({ paths: p, log: log().child('crash') })
    for (const legacy of findLegacyData(appData, p.root)) {
      // Earlier builds used another schema and cipher, so their data is not moved; the import domain reads it.
      addStartupNotice('info', `Data from an earlier version of the app was found at ${legacy}. It has been left where it is.`)
      runner.line(`data from an earlier build left in place: ${legacy}`)
    }
    return p
  })
  // The guard stopped start-up (the app restarts with this PC's own folder, or closes), or Quit was chosen in the in-use window.
  if (!paths) return

  // 3 ─ The database: a staged restore, the key, open, integrity check,
  //     migrations, then the sweeps of what the last run left half done.
  await runner.run(3, 'Database', async () => {
    const opened = await openPracticeDatabase(paths, {
      applyPendingRestore,
      recoverDatabaseKey,
      window: windowFiles,
      keyProtector: osKeyProtector(),
      log: log(),
      now: () => new Date(),
      line: (message) => runner.line(message)
    })
    // A network folder's strict lease (a network root with the switch on): a database whose audit log no longer holds the
    // newest entry this PC has accepted from the folder is refused before anything writes to it (07 §58.3, §62 row 10).
    const strict = startupLease?.kind === 'strict' ? startupLease : null
    const headFile = strict ? acceptedHeadFile(thisPcFolder ?? '', paths.root) : null
    if (headFile) {
      try {
        const found = checkAcceptedHead(opened.db, headFile)
        if (found.state === 'holds') runner.line(`the database holds audit entry ${found.accepted.id}, the newest this PC has accepted from the network folder`)
        else if (found.state === 'first_start') runner.line('this PC’s first start on the network folder: no accepted audit entry to check')
        else runner.line('the record of the newest audit entry accepted from the network folder can’t be read, so it isn’t checked; it is written again below')
      } catch (err) {
        runner.line('the database is older than the newest audit entry this PC has accepted from the network folder: start-up stops, and nothing was changed')
        opened.db.close()
        throw err
      }
    }
    for (const notice of opened.notices) addStartupNotice('warning', notice)
    setDb(opened.db)
    initFieldCrypto(opened.key)
    copyBeforeMigrations(opened.db, paths, MIGRATIONS, { now: () => new Date(), line: (message) => runner.line(message) })
    const result = migrate(opened.db, MIGRATIONS, log().child('migrate'))
    runner.line(`migrations: ${result.applied.length} applied, ${result.total} in all`)
    // The audit chain's MAC key, sealed by the OS key store, never in the database file (OD-12). A network folder's
    // strict lease (a network root with the switch on): this PC's own key in its PC folder, the root's audit-key.json
    // never read, and a stretch of this PC's own from the new lease step 2 took (07 §58.3).
    const auditKeyFile = strict ? networkAuditKeyFile(thisPcFolder ?? '', paths.root) : join(paths.root, AUDIT_KEY_FILE)
    startAuditKey({
      db: opened.db,
      file: auditKeyFile,
      protector: osKeyProtector(),
      now: new Date(),
      notice: addStartupNotice,
      line: (message) => runner.line(message),
      ...(strict ? { network: { pc: { pcId: strict.identity.id, pc: strict.lease.lock.pc }, newLease: true } } : {})
    })
    const closed = closeAbandonedSessions(opened.db)
    if (closed) runner.line(`${closed} session(s) from the last run closed`)
    // A return cut off mid-flight (a crash, or a restored backup) is `unknown`,
    // never re-posted; nothing here calls HMRC (07 §28; C9.11, C9.12).
    const unsettled = markSendingReturnsUnknown(opened.db)
    if (unsettled) runner.line(`${unsettled} VAT return(s) left sending marked unknown`)
    // The data closes after the last sign-out (07 §53): from here on the app holds the gate's handle,
    // open or closed. With `keep-open` in the data folder the builder returns nothing and the raw connection stays.
    autoClose = buildAutoClose({
      paths,
      db: opened.db,
      log: log(),
      onJobsStarted: (names) => {
        const line = names.length ? `jobs started: ${names.join(', ')}` : 'no background jobs started'
        if (startupFinished) log().child('jobs').info(line)
        else runner.line(line)
      },
      // A network folder's strict lease, let go once the data has closed and taken again in the same name at sign-in (07 §58.2 item 6),
      // and this PC's audit key file, so that an opening after another PC used the folder starts a stretch of this PC's own (§58.3).
      ...(strict && headFile
        ? {
            network: {
              lease: strict.lease,
              self: { pcId: strict.identity.id, pc: strict.lease.lock.pc, user: strict.lease.lock.user },
              headFile,
              auditKeyFile,
              onLost: (holder: DataLease | null) => leaseGuard?.gate.lost(holder)
            }
          }
        : {})
    })
    if (autoClose) setDb(autoClose.handle)
    runner.line(autoClose ? 'the practice’s data closes after the last sign-out' : 'keep-open is in the data folder: the practice’s data stays open after the last sign-out')
    // From here on the lease gate, step 9's checks and the release at quit hold the lease as it is now, whichever was taken last.
    if (strict && autoClose?.lease) {
      startupLease = { ...strict, lease: autoClose.lease }
      heldLease = autoClose.lease
      runner.line('the network folder is let go after the last sign-out and taken again at sign-in')
    }
    // A network folder's strict lease: what the app holds goes behind a database gate of its own, and the lease gate closes
    // the data there when another PC takes the folder, or at the first I/O error on the share, naming the root's server.
    // For today's lease there is none, and the steps below are as above.
    leaseGuard = guardNetworkFolder(startupLease, {
      db: autoClose?.handle ?? opened.db,
      root: paths.root,
      stopJobs: () => stopJobs(),
      stopReopening: () => autoClose?.controller.quit(),
      forgetSessions: clearSessionBindings,
      show: (message) =>
        void dialog.showMessageBox({ type: 'warning', title: PRODUCT_NAME, message, buttons: ['OK'], noLink: true }).catch((err: unknown) => {
          log().warn('The message that the practice’s data closed couldn’t be shown.', err)
        }),
      log: log().child('lease'),
      line: (message) => runner.line(message)
    })
    if (leaseGuard) setDb(leaseGuard.handle)
    // The step has finished: the newest audit entry is recorded as accepted from the network folder (07 §58.3).
    if (headFile) {
      runner.line(acceptedHeadLine(recordAcceptedHead(opened.db, headFile, new Date())))
      acceptedHead = headFile
    }
  })

  // 4 ─ Values sealed under an older scheme, once.
  await runner.run(4, 'Conversion of older sealed values', async () => {
    runConversions(getDb(), log().child('conversions'))
    // Documents stored as plain files before encryption at rest (P2.49).
    const docs = await convertStoredDocumentsAtStart(getDb(), log().child('conversions'))
    if (docs?.ran) runner.line(`documents encrypted at rest: ${docs.converted} converted, ${docs.failed.length} left to try again`)
  })

  // 5 ─ The licence.
  await runner.run(5, 'Licence', () => startLicence({ db: getDb(), paths, log: log().child('licence'), now: new Date() }))

  // 6 ─ Every handler group, behind the one registry.
  await runner.run(6, 'Handlers', () => {
    registerAllHandlers()
    const deps = defaultRegistryDeps()
    // Part E's gate, then the lease gate (07 §57.4); either alone, or none.
    const gate = composeGates(autoClose?.controller.gate, leaseGuard?.gate)
    installIpc(ipcMain, gate ? { ...deps, gate } : deps, {
      isTrustedSender: (event) => !!event.senderFrame && !event.senderFrame.parent && isAppUrl(event.senderFrame.url)
    })
  })

  // 7 ─ Any channel without a handler.
  await runner.run(7, 'Wiring report', () => {
    const report = wiringReport()
    if (report.missing.length) {
      log().warn(`Channels without a handler: ${report.missing.join(', ')}`)
      runner.line(`${report.missing.length} of ${report.total} channels have no handler: ${report.missing.join(', ')}`)
    } else {
      runner.line(`all ${report.total} channels have handlers`)
    }
  })

  // 8 ─ The main window.
  await runner.run(8, 'Main window', () => {
    // The spelling checker works offline: the bundled en-GB dictionary goes into the profile
    // and Chromium's dictionary downloads point at this computer, so the app never goes online.
    installOfflineSpellCheck(
      { platform: process.platform, packaged: installed, resourcesPath: process.resourcesPath, appPath: app.getAppPath(), userData: app.getPath('userData') },
      session.defaultSession,
      (message) => log().warn(message)
    )
    // A screen printed with the Mac's File → Print… goes in the audit log (P9.71n), as the person signed in on its
    // window when Print… was chosen, even if the session ends while the print sheet is open (P9.71t).
    installAppMenu(installed, {
      whoPrints: (senderId) => printerOf(getDb(), senderId, new Date()),
      printed: (printed) => recordScreenPrint(getDb(), printed, new Date())
    })
    const deny = (_wc: unknown, permission: string): boolean => permission === 'clipboard-sanitized-write'
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => callback(deny(wc, permission)))
    session.defaultSession.setPermissionCheckHandler((wc, permission) => deny(wc, permission))
    serveAppScheme(dirname(windowFiles.rendererFile))
    mainWindowOpened = true
    const win = createMainWindow({
      ...windowFiles,
      colours: windowColours(readAppearance(getDb()), nativeTheme.shouldUseDarkColors),
      isPackaged: installed,
      log: log().child('window'),
      onPageCrashed: (reason) => recordCrash('page', reason, log().child('crash')),
      onPageHung: () => void writeCrashReport('page', 'The window’s page stopped responding.'),
      onPageGone: (id) => {
        try {
          endSessionForSender(getDb(), id)
        } catch {
          // The database may already be closed at quit.
        }
      }
    })
    setEventTarget(() => (win.isDestroyed() ? null : win.webContents))
    // On a Mac the Dock icon shows the progress of a backup, the HMRC sync or the Companies House check, bounces once
    // when a backup ends in the background, and carries the unread count, cleared whenever a session ends (P9.71f).
    installDockFeedback({ tap: tapEvents, getWindow: getMainWindow, app, onSessionEnded: (cleared) => onSessionEnd('app.dockBadge', cleared) })
    win.webContents.once('did-finish-load', () => appLinks.windowReady())
  })

  // 9 ─ Background jobs.
  await runner.run(9, 'Background jobs', () => {
    // A network folder's strict lease is read again on waking from sleep, and before each job's run (07 §58.2 item 5).
    const leaseHeldNow = strictLeaseCheckNow()
    const mayRun = leaseHeldNow ? (name: string) => leaseHeldNow(`before ${name} runs`) : null
    if (leaseHeldNow) {
      powerMonitor.on('resume', () => {
        leaseHeldNow('on waking from sleep')
      })
      runner.line('the network folder’s lease is checked at once on waking from sleep, and by each background job before it runs')
    }
    // On a Mac, coming back to the front reads a network folder's strict lease again and refreshes the status banner,
    // at most once a minute (P9.71j).
    followAppActive(app, { leaseCheck: leaseHeldNow, emit, now: () => new Date(), log: log().child('lease') })
    if (autoClose) {
      // The controller's jobs ask the lease too, at every start from now on (P9.51a).
      if (mayRun) autoClose.checkJobsWith(mayRun)
      // As before while nobody is on record; otherwise the theme job, the close three seconds on, the rest at the first sign-in.
      autoClose.controller.start()
      if (autoClose.controller.stoodDown) runner.line('the practice’s data stays open for this run: the app log says why')
      return
    }
    const started = startJobs({ db: getDb(), log: log().child('jobs'), now: () => new Date(), emit, ...(mayRun ? { mayRun } : {}) })
    runner.line(started.length ? `jobs started: ${started.join(', ')}` : 'no background jobs registered')
  })
  startupFinished = true
  runner.line('start-up finished')
}

// On a Mac, aeterna-crm://client/<n> and aeterna-crm://deadline/<n> links bring the window forward and ask the shell for that screen (P9.72f).
const appLinks = followAppLinks(app, { emit, showWindow: () => void bringMainToFront() }, process.platform)

// Every page the app ever makes (the main window, the start-up error window,
// a hidden window that prints a PDF): no webviews, no pop-ups, and no
// navigation away. The main window then sets its own, narrower rules
// (in-app routes, allow-listed links opened in the OS).
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => {
    if (getMainWindow()?.webContents !== contents) event.preventDefault()
  })
})

// Quit when the main window closes. Before it exists, a start-up hook's own
// window (unlocking with the recovery sheet) may close without ending start-up.
let mainWindowOpened = false
app.on('window-all-closed', () => {
  if (mainWindowOpened) app.quit()
})

app.on('will-quit', () => {
  // The controller first: a close being considered is dropped and nothing opens again.
  autoClose?.controller.quit()
  stopAssistantDownloads()
  stopJobs()
  // A network folder's newest accepted audit entry, recorded again before the lease is let go, while the data is open here (07 §58.3).
  if (acceptedHead && leaseGuard?.gate.state !== 'lost') {
    try {
      const db = getDb()
      if (db.open) log().child('audit').info(acceptedHeadLine(recordAcceptedHead(db, acceptedHead, new Date())))
    } catch (err) {
      log().child('audit').warn('The newest audit entry accepted from the network folder couldn’t be recorded at quit; the record from start-up is kept.', err)
    }
  }
  acceptedHead = null
  closeDb()
  heldLease?.release()
  heldLease = null
})

if (!probed) {
  start().catch((err: unknown) => {
    const cause = err instanceof StartupFailure ? err.cause : err
    const step = err instanceof StartupFailure ? ` (step ${err.step}: ${err.stepName})` : ''
    const message = isPlainError(cause) ? cause.message : `Something unexpected stopped start-up${step}. The start-up log says what happened.`
    try {
      log().error('Start-up stopped.', err)
    } catch {
      // Logging is best effort here.
    }
    void showStartupError(message, runner.logFile)
  })
}
