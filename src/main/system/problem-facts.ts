/**
 * Gathers what a problem report says about this copy. Every fact is read on
 * its own and a fact that can't be read is left out, so a report can always
 * be made, even when the app couldn't start.
 *
 * Only Electron and Node are used here, never the database: this runs before
 * anything else has loaded (see index.ts). The licence is given by whoever
 * knows it, once licensing has started (setLicenceFacts).
 */
import { app, screen } from 'electron'
import { accessSync, constants, existsSync, openSync, readdirSync, readFileSync, readSync, closeSync, statfsSync, statSync } from 'node:fs'
import { cpus, freemem, homedir, release, totalmem } from 'node:os'
import { join } from 'node:path'
import type { ReportFacts } from './problem-report'

type LicenceFacts = NonNullable<ReportFacts['licence']>

let licenceFacts: (() => LicenceFacts | null) | null = null
let startupStep: string | null = null

/** Set once licensing has started; reports made before then say the licence wasn't read. */
export function setLicenceFacts(read: () => LicenceFacts | null): void {
  licenceFacts = read
}

/** The start-up step now running; null once the app is open. */
export function setStartupStep(step: string | null): void {
  startupStep = step
}

export function currentStartupStep(): string | null {
  return startupStep
}

function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read()
  } catch {
    return otherwise
  }
}

/** The data folder: Electron's userData, which the app uses for everything it keeps. */
export function dataFolder(): string {
  return attempt(() => app.getPath('userData'), join(homedir(), 'AETERNA CRM'))
}

/** The last `count` lines of a text file, reading at most the last 64 KB. */
export function lastLines(file: string, count: number): string[] {
  return attempt(() => {
    if (!existsSync(file)) return []
    const size = statSync(file).size
    const length = Math.min(size, 64 * 1024)
    const buf = Buffer.alloc(length)
    const fd = openSync(file, 'r')
    try {
      readSync(fd, buf, 0, length, size - length)
    } finally {
      closeSync(fd)
    }
    const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean)
    // The first line may be cut part-way when the file was longer than what was read.
    if (size > length) lines.shift()
    return lines.slice(-count)
  }, [])
}

/** The newest saved errors (crash-reports/crash-*.json), newest first. */
export function recentErrors(dir: string, count: number): Array<{ at: string; message: string }> {
  return attempt(() => {
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter((f) => f.startsWith('crash-') && f.endsWith('.json'))
      .sort()
      .reverse()
      .slice(0, count)
      .map((f) => {
        const r = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { at?: string; message?: string }
        return { at: String(r.at ?? f), message: String(r.message ?? '') }
      })
  }, [])
}

function displays(): string[] {
  if (!app.isReady()) return []
  return attempt(
    () =>
      screen.getAllDisplays().map((d) => {
        const w = Math.round(d.size.width * d.scaleFactor)
        const h = Math.round(d.size.height * d.scaleFactor)
        return `${w}×${h} at ${d.scaleFactor}× (${d.colorDepth}-bit${d.internal ? ', built in' : ''})`
      }),
    []
  )
}

function graphics(): string | null {
  if (!app.isReady()) return null
  return attempt(() => {
    const s = app.getGPUFeatureStatus() as unknown as Record<string, string>
    return `compositing ${s['gpu_compositing'] ?? 'unknown'}, WebGL ${s['webgl'] ?? 'unknown'}, rasterisation ${s['rasterization'] ?? 'unknown'}`
  }, null)
}

export function collectFacts(): ReportFacts {
  const folder = dataFolder()
  const dbFile = join(folder, 'aeterna.db')
  const cpuList = attempt(() => cpus(), [])
  return {
    app: {
      version: attempt(() => app.getVersion(), 'unknown'),
      packaged: attempt(() => app.isPackaged, false),
      electron: process.versions.electron ?? '',
      chrome: process.versions.chrome ?? '',
      node: process.versions.node ?? ''
    },
    system: {
      platform: process.platform,
      version: attempt(() => process.getSystemVersion(), release()),
      arch: process.arch,
      translated: attempt(() => app.runningUnderARM64Translation === true, false),
      cpu: cpuList[0]?.model?.trim() ?? '',
      cores: cpuList.length,
      memoryTotal: attempt(() => totalmem(), 0),
      memoryFree: attempt(() => freemem(), 0),
      locale: attempt(() => app.getLocale(), ''),
      timeZone: attempt(() => Intl.DateTimeFormat().resolvedOptions().timeZone, ''),
      displays: displays(),
      graphics: graphics()
    },
    process: { uptimeSeconds: process.uptime(), memoryUsed: attempt(() => process.memoryUsage().rss, 0) },
    dataFolder: {
      path: folder,
      writable: attempt(() => {
        if (!existsSync(folder)) return null
        accessSync(folder, constants.W_OK)
        return true
      }, false),
      freeBytes: attempt(() => {
        const s = statfsSync(existsSync(folder) ? folder : homedir())
        return Number(s.bavail) * Number(s.bsize)
      }, null)
    },
    database: attempt(() => {
      if (!existsSync(dbFile)) return { exists: false, bytes: null, changed: null }
      const s = statSync(dbFile)
      return { exists: true, bytes: s.size, changed: s.mtime.toISOString() }
    }, null),
    licence: attempt(() => licenceFacts?.() ?? null, null),
    startupStep,
    startupLog: lastLines(join(folder, 'logs', 'startup.log'), 60),
    recentErrors: recentErrors(join(folder, 'crash-reports'), 5),
    home: attempt(() => homedir(), '')
  }
}
