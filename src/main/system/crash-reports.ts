/**
 * Crash reports are saved on this PC only — nothing is sent anywhere. Support
 * can be given a report by the "copy diagnostics" button or as a file.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const KEEP = 50
const MAX = 20_000

export interface CrashReport {
  message: string
  stack?: string
  includeSystemInfo: boolean
  appVersion?: string
}

export function saveCrashReport(dir: string, report: CrashReport, system: Record<string, string>, now: Date = new Date()): string {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `crash-${now.toISOString().replace(/[:.]/g, '-')}.json`)
  const body = {
    at: now.toISOString(),
    message: String(report?.message ?? '').slice(0, MAX),
    stack: report?.stack ? String(report.stack).slice(0, MAX) : undefined,
    appVersion: report?.appVersion,
    system: report?.includeSystemInfo ? system : undefined
  }
  writeFileSync(file, JSON.stringify(body, null, 2))
  const all = readdirSync(dir).filter((f) => f.startsWith('crash-')).sort()
  for (const old of all.slice(0, Math.max(0, all.length - KEEP))) rmSync(join(dir, old), { force: true })
  return file
}
