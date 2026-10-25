/**
 * When something goes wrong: the problem report, and what the person sees.
 *
 *   couldn't start     a start-up step fails, part of the app won't load, an
 *                      error is thrown before the window opens, or the
 *                      window fails to load: a dialog says what went wrong
 *                      and the likely cause, and offers to email the report
 *                      to debug support, or show it, before closing
 *   slow to start      after two minutes still starting: keep waiting, email
 *                      a report, or quit
 *   window stopped     the window's process ends: reopen it, email a report,
 *                      or quit
 *   while running      an error in the background is saved, and the window
 *                      offers a report (problem:occurred)
 *   any time           Report a problem (About and help, the Help menu, an
 *                      error on a screen): ipc/problem.ts
 *
 * Each report is saved in the data folder's problem-reports folder (the
 * temporary folder if that can't be written). Nothing is sent from the app
 * without the person: the mail app opens with the email ready, or the
 * practice's own email sends it when they choose Send.
 *
 * Only Electron, Node and the plain report modules are used here, so this
 * loads before the rest of the app (index.ts) and still works when the rest
 * can't load.
 */
import { app, BrowserWindow, clipboard, dialog, shell, type MessageBoxOptions } from 'electron'
import { appendFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEBUG_SUPPORT_EMAIL, PRODUCT_NAME } from '../../shared/product'
import type { ProblemInput, ProblemNotice } from '../../shared/types'
import { saveCrashReport } from './crash-reports'
import { collectFacts, currentStartupStep, dataFolder, setStartupStep } from './problem-facts'
import { buildReport, mailtoFor, newReportId, type BuiltReport } from './problem-report'

export interface StoredReport extends BuiltReport {
  file: string | null
  version: string
}

const KEEP_FILES = 30
const KEEP_OPEN = 20
/** How long start-up may take before the person is asked whether to keep waiting. */
export const SLOW_START_MS = 120_000

const open = new Map<string, StoredReport>()

let launched = false
let failing = false
let lastNotice = 0

const reportsFolder = (): string => join(dataFolder(), 'problem-reports')

/** A line in the start-up log; logging never stops anything. */
export function logLine(line: string): void {
  const stamped = `${new Date().toISOString()} ${line}`
  console.log(stamped)
  try {
    const dir = join(dataFolder(), 'logs')
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, 'startup.log'), stamped + '\n')
  } catch {
    /* nothing more to do */
  }
}

export function asError(value: unknown): Error {
  if (value instanceof Error) return value
  if (value && typeof value === 'object' && 'message' in value) {
    const e = new Error(String((value as { message: unknown }).message))
    if ('stack' in value) e.stack = String((value as { stack: unknown }).stack)
    return e
  }
  return new Error(String(value))
}

const errorFacts = (err: Error): NonNullable<ProblemInput['error']> => ({ message: err.message, stack: err.stack, name: err.name })

/** Saves the report as a text file: in the data folder, or the temporary folder if that can't be written. Oldest beyond 30 go. */
function save(report: BuiltReport): string | null {
  for (const dir of [reportsFolder(), join(tmpdir(), 'AETERNA CRM problem reports')]) {
    try {
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `${report.id}.txt`)
      writeFileSync(file, report.text, 'utf8')
      const all = readdirSync(dir).filter((f) => f.startsWith('PR-') && f.endsWith('.txt')).sort()
      for (const old of all.slice(0, Math.max(0, all.length - KEEP_FILES))) rmSync(join(dir, old), { force: true })
      return file
    } catch {
      /* try the next folder */
    }
  }
  return null
}

/** Makes a report from what is known now, saves it, and keeps it open to be sent. */
export function makeProblemReport(input: ProblemInput, now: Date = new Date()): StoredReport {
  const facts = collectFacts()
  const built = buildReport(input, facts, now, newReportId(now))
  const stored: StoredReport = { ...built, file: save(built), version: facts.app.version }
  open.set(stored.id, stored)
  while (open.size > KEEP_OPEN) open.delete(open.keys().next().value as string)
  logLine(`Problem report ${stored.id} made: ${stored.summary}`)
  return stored
}

export function openReport(id: string): StoredReport | null {
  return open.get(id) ?? null
}

/**
 * Opens the report in the mail app, addressed to debug support. When the
 * whole report won't fit (most times), it goes on the clipboard to paste in.
 * Throws if no mail app opened.
 */
export async function openInMailApp(report: StoredReport): Promise<{ onClipboard: boolean }> {
  const { url, whole } = mailtoFor(report, report.file, report.version)
  if (!whole) clipboard.writeText(report.text)
  await shell.openExternal(url)
  logLine(`Problem report ${report.id} opened in the mail app`)
  return { onClipboard: !whole }
}

/** The dialog after the mail app opens (or doesn't), for the dialogs here. Waits for the person. */
async function mailFromDialog(report: StoredReport, parent?: BrowserWindow): Promise<void> {
  let detail: string
  try {
    const { onClipboard } = await openInMailApp(report)
    detail = onClipboard
      ? `Your mail app should now be open with an email to ${DEBUG_SUPPORT_EMAIL}. The full report is on the clipboard: paste it into the email (Ctrl+V, or Cmd+V on a Mac), then send it.`
      : `Your mail app should now be open with the report in an email to ${DEBUG_SUPPORT_EMAIL}. Check it, then send it.`
  } catch {
    clipboard.writeText(report.text)
    detail = `No mail app opened. Please email the report to ${DEBUG_SUPPORT_EMAIL} yourself: it is on the clipboard, and saved as a file you can attach.`
  }
  if (report.file) detail += `\n\nThe report is saved here:\n${report.file}`
  const options: MessageBoxOptions = {
    type: 'info',
    title: 'Problem report',
    message: 'Send the report to support',
    detail,
    buttons: report.file ? ['Show the report', 'Done'] : ['Done'],
    defaultId: report.file ? 1 : 0,
    cancelId: report.file ? 1 : 0,
    noLink: true
  }
  const { response } = parent && !parent.isDestroyed() ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
  if (report.file && response === 0) shell.showItemInFolder(report.file)
}

// ── Start-up ─────────────────────────────────────────────────────────────────

/** The window has opened: errors from here on are offered as reports, not shown as a failed start. */
export function markLaunched(): void {
  if (launched) return
  launched = true
  setStartupStep(null)
  logLine(`${PRODUCT_NAME} opened`)
}

export const hasLaunched = (): boolean => launched

/**
 * The app couldn't start: says what went wrong and the likely cause, offers
 * to email the report to debug support or show it, then closes the app.
 * Nothing in the practice's data is changed.
 */
export async function launchFailed(where: string, error: unknown): Promise<void> {
  if (failing) return
  failing = true
  const err = asError(error)
  logLine(`${PRODUCT_NAME} couldn’t start. ${where}: ${err.stack ?? err.message}`)
  let report: StoredReport | null = null
  try {
    saveCrashReport(join(dataFolder(), 'crash-reports'), { message: `[${where}] ${err.message}`, stack: err.stack, includeSystemInfo: true, appVersion: app.getVersion() }, { platform: process.platform, arch: process.arch })
  } catch {
    /* the report below still says it */
  }
  try {
    report = makeProblemReport({ kind: 'launch', summary: `${where}: ${err.message}`, error: errorFacts(err), where })
  } catch (e) {
    logLine(`The problem report couldn’t be made: ${asError(e).message}`)
  }
  try {
    await app.whenReady()
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.hide()
    const cause = report?.findings[0]?.cause
    // The first line of what went wrong; the report has all of it.
    const [firstLine = '', ...rest] = err.message.split(/\r?\n/).map((l) => l.trim())
    const cut = firstLine.length > 240 ? `${firstLine.slice(0, 240)}…` : firstLine
    const said = rest.some(Boolean) && /[:…]$/.test(cut) ? `${cut} (the rest is in the report)` : cut
    const { response } = await dialog.showMessageBox({
      type: 'error',
      title: `${PRODUCT_NAME} couldn’t start`,
      message: `${PRODUCT_NAME} couldn’t start`,
      detail: [
        `${where}: ${said}`,
        cause ? `Likely cause: ${cause}` : '',
        report
          ? `A problem report has been made. Please email it to ${DEBUG_SUPPORT_EMAIL}, so the fault can be found and fixed in an update.`
          : `Please tell support at ${DEBUG_SUPPORT_EMAIL}.`,
        'Nothing in the practice’s data has been changed.'
      ]
        .filter(Boolean)
        .join('\n\n'),
      buttons: report ? ['Email the report to support…', 'Show the report', 'Close'] : ['Close'],
      defaultId: 0,
      cancelId: report ? 2 : 0,
      noLink: true
    })
    if (report && response === 0) await mailFromDialog(report)
    else if (report?.file && response === 1) shell.showItemInFolder(report.file)
  } catch (e) {
    logLine(`The start-up failure couldn’t be shown: ${asError(e).message}`)
  }
  app.exit(1)
}

/** Two minutes and still starting: ask whether to keep waiting, and offer a report. */
function watchSlowStart(): void {
  const check = async (): Promise<void> => {
    if (launched || failing) return
    const step = currentStartupStep()
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: `${PRODUCT_NAME} is still starting`,
      message: `${PRODUCT_NAME} is taking longer than usual to start`,
      detail: `It has been starting for over two minutes${step ? `, and is busy with: ${step}` : ''}. The first start after an update can take a while with a large practice. If it seems stuck, email a report to support.`,
      buttons: ['Keep waiting', 'Email a report to support…', 'Quit'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    if (response === 2) {
      logLine(`Closed while still starting${step ? ` (at ${step})` : ''}`)
      app.exit(1)
      return
    }
    if (response === 1) {
      const report = makeProblemReport({ kind: 'launch', summary: `Start-up took more than two minutes${step ? `, at “${step}”` : ''}`, where: step ?? 'Starting up' })
      await mailFromDialog(report)
    }
    setTimeout(() => void check(), SLOW_START_MS)
  }
  setTimeout(() => void check(), SLOW_START_MS)
}

/**
 * Something went wrong that nothing else caught. It is logged and saved, and
 * once the window is open, the window offers a report (at most one offer
 * every 30 seconds, so a repeating error doesn't bury it).
 *
 * It never closes the app by itself: an error in a background job while the
 * app starts (a Companies House check without a connection, say) mustn't keep
 * the practice out. A start that really fails is caught where it fails, and a
 * start that hangs is caught by the two-minute check; both reports quote this
 * error among the recent ones.
 */
export function fault(err: unknown, where: string): void {
  const e = asError(err)
  const step = launched ? null : currentStartupStep()
  logLine(`${where}${step ? ` (starting: ${step})` : ''}: ${e.stack ?? e.message}`)
  try {
    saveCrashReport(join(dataFolder(), 'crash-reports'), { message: `[${where}] ${e.message}`, stack: e.stack, includeSystemInfo: true, appVersion: app.getVersion() }, { platform: process.platform, arch: process.arch })
  } catch {
    /* nothing more to do */
  }
  if (!launched || Date.now() - lastNotice < 30_000) return
  lastNotice = Date.now()
  const notice: ProblemNotice = { summary: `${where}: ${e.message}`.slice(0, 300), error: errorFacts(e) }
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('problem:occurred', notice)
}

/** Installed first, before the rest of the app loads (index.ts). */
export function installProblemGuard(): void {
  process.on('uncaughtException', (err) => fault(err, 'An error in the app'))
  process.on('unhandledRejection', (reason) => fault(reason, 'A task that didn’t finish'))
  void app.whenReady().then(watchSlowStart)
}

/**
 * Watches the main window: a window that fails to load before the app has
 * opened is a failed start; a window whose process ends offers to reopen it,
 * with a report.
 */
export function watchWindow(win: BrowserWindow): void {
  win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    // -3 is a load cut short by another one (a reload): not a failure.
    if (!isMainFrame || code === -3 || launched) return
    void launchFailed('Opening the window', new Error(`${description} (${code}) loading ${url}`))
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return
    const err = new Error(`The window’s process ended: ${details.reason} (exit code ${details.exitCode})`)
    if (!launched) {
      void launchFailed('Opening the window', err)
      return
    }
    void windowStopped(win, err, details.reason)
  })
}

async function windowStopped(win: BrowserWindow, err: Error, reason: string): Promise<void> {
  logLine(`The window stopped: ${err.message}`)
  try {
    saveCrashReport(join(dataFolder(), 'crash-reports'), { message: `[Window] ${err.message}`, includeSystemInfo: true, appVersion: app.getVersion() }, { platform: process.platform, arch: process.arch })
  } catch {
    /* the report below still says it */
  }
  const report = makeProblemReport({ kind: 'window', summary: `The window stopped working (${reason})`, error: errorFacts(err), where: 'The window' })
  const { response } = await dialog.showMessageBox({
    type: 'error',
    title: `${PRODUCT_NAME}’s window stopped working`,
    message: `${PRODUCT_NAME}’s window stopped working`,
    detail: `Everything saved before this is kept. Reopen the window to carry on.\n\nLikely cause: ${report.findings[0]?.cause ?? 'not known'}\n\nA problem report has been made. Please email it to ${DEBUG_SUPPORT_EMAIL}, so the fault can be found and fixed.`,
    buttons: ['Reopen the window', 'Email the report to support…', 'Quit'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  if (response === 2) {
    app.quit()
    return
  }
  if (response === 1) await mailFromDialog(report)
  if (!win.isDestroyed()) win.webContents.reload()
}
