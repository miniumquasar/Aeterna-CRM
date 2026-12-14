/**
 * Crash reports, saved on this PC only (never uploaded), in a crash-reports/
 * folder beside the logs' folder, for support to read when someone sends them:
 * in the data folder for a local root, and in this PC's folder for a network
 * one with the `networkFolders` switch on, as its logs are (07 §15.3 item 5;
 * P6.5a, src/main/app/paths.ts):
 *
 *  startCrashReports   start-up step 2: Electron's own crash dumps go to
 *                      crash-reports/dumps with uploading off, and the main
 *                      process's uncaught errors and unhandled rejections are
 *                      written as reports (watched, not caught: Electron's own
 *                      handling of an uncaught error is unchanged)
 *  recordCrash         the main window calls it when its page's process
 *                      stops unexpectedly (the page is then reloaded)
 *
 * Each report is one small JSON file: when, which process, a one-line summary,
 * the detail, and this copy's version. The newest 50 are kept. Keep the two
 * signatures: src/main/index.ts calls them.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CrashReportSummary, CrashReports } from '@shared/contracts/system'
import type { Logger } from '../app/logger'
import type { DataPaths } from '../app/paths'
import { runtimeInfo } from '../app/runtime'
import { writeFileAtomic } from './atomic-write'

const KEEP = 50
let folder: string | null = null

export const crashFolderIn = (root: string): string => join(root, 'crash-reports')

/** The crash reports' folder for a data folder: beside its logs' folder, so on this PC for a network root. */
export const crashFolderFor = (paths: Pick<DataPaths, 'logs'>): string => crashFolderIn(dirname(paths.logs))

function asText(detail: unknown): string {
  if (typeof detail === 'string') return detail
  try {
    return JSON.stringify(detail) ?? String(detail)
  } catch {
    return String(detail)
  }
}

function describe(detail: unknown): { summary: string; detail: string } {
  if (detail instanceof Error) return { summary: `${detail.name}: ${detail.message}`.split('\n')[0].slice(0, 300), detail: (detail.stack ?? detail.message).slice(0, 20_000) }
  const text = asText(detail)
  return { summary: text.split('\n')[0].slice(0, 300), detail: text.slice(0, 20_000) }
}

/** Writes one report; returns its file, or null when there is nowhere to write it. Never throws. */
export function writeCrashReport(kind: 'main' | 'page', detail: unknown, now: Date = new Date(), into: string | null = folder): string | null {
  if (!into) return null
  try {
    mkdirSync(into, { recursive: true })
    const r = runtimeInfo()
    const { summary, detail: text } = describe(detail)
    // A report made in the same millisecond as one already there is numbered, never written over it; `_` sorts after
    // `.`, so the names sort in the order the reports were made, to the ninth in one millisecond (the pruning below, listCrashReports).
    const base = `crash-${now.toISOString().replace(/[:.]/g, '-')}-${kind}-${process.pid}`
    let name = `${base}.json`
    for (let n = 2; existsSync(join(into, name)); n++) name = `${base}_${n}.json`
    writeFileAtomic(join(into, name), JSON.stringify({ at: now.toISOString(), kind, summary, detail: text, version: r.version, platform: r.platform, arch: r.arch, electron: r.electron }, null, 2), { mode: 0o600 })
    const reports = readdirSync(into)
      .filter((n) => /^crash-.*\.json$/.test(n))
      .sort()
    for (const old of reports.slice(0, Math.max(0, reports.length - KEEP))) rmSync(join(into, old), { force: true })
    return join(into, name)
  } catch {
    return null
  }
}

/** The main process's own errors, watched (Electron's handling of them is unchanged). */
export function watchMainProcess(proc: Pick<NodeJS.Process, 'on'>, log: Logger, into: () => string | null = () => folder): void {
  proc.on('uncaughtExceptionMonitor', (err: Error) => {
    log.error('The main process hit an uncaught error.', err)
    writeCrashReport('main', err, new Date(), into())
  })
  proc.on('unhandledRejection', (reason: unknown) => {
    log.error('A promise in the main process failed with nothing to handle it.', reason)
    writeCrashReport('main', reason, new Date(), into())
  })
}

export function startCrashReports(ctx: { paths: DataPaths; log: Logger }): void {
  const reports = crashFolderFor(ctx.paths)
  folder = reports
  const dumps = join(reports, 'dumps')
  try {
    mkdirSync(dumps, { recursive: true })
  } catch (err) {
    ctx.log.warn('The crash reports folder couldn’t be made; problems are still written to the app’s log.', err)
  }
  watchMainProcess(process, ctx.log)
  void import('electron')
    .then(({ app, crashReporter }) => {
      app.setPath('crashDumps', dumps)
      crashReporter.start({ uploadToServer: false, compress: true })
      ctx.log.info(`Crash reports are kept on this PC only, in ${reports}.`)
    })
    .catch((err: unknown) => ctx.log.warn('Electron’s crash dumps couldn’t be turned on; crash reports are still written by the app.', err))
}

export function recordCrash(kind: 'page', detail: string, log: Logger): void {
  log.error(`Crash (${kind}): ${detail}`)
  writeCrashReport(kind, `The window’s page stopped unexpectedly (${detail}).`)
}

/** The reports kept on this PC, newest first. */
export function listCrashReports(into: string | null = folder, latest = 10): CrashReports {
  if (!into) return { folder: '', count: 0, latest: [] }
  let names: string[] = []
  try {
    names = readdirSync(into)
      .filter((n) => /^crash-.*\.json$/.test(n))
      .sort()
      .reverse()
  } catch {
    names = []
  }
  const out: CrashReportSummary[] = []
  for (const n of names.slice(0, latest)) {
    try {
      const r = JSON.parse(readFileSync(join(into, n), 'utf8')) as Partial<CrashReportSummary>
      if (typeof r.at === 'string' && (r.kind === 'main' || r.kind === 'page')) out.push({ at: r.at, kind: r.kind, summary: String(r.summary ?? '') })
    } catch {
      // A report that can't be read is skipped.
    }
  }
  return { folder: into, count: names.length, latest: out }
}

/** The folder in use (null before start-up step 2). */
export function crashReportsFolder(): string | null {
  return folder
}
