/**
 * The Mac's chip, graphics and memory facts in the app log (P9.71k; OD-142,
 * the catalogue's M-065 and M-069), so "it feels slow" or "it drains the
 * battery" can be answered from the log a support request sends:
 *
 *  - one 'mac:' line once the GPU process has first reported
 *    ('gpu-info-update'): the build's architecture and whether it runs
 *    translated by Rosetta (an Intel build on Apple silicon), the chip and
 *    its cores, whether the graphics chip draws the window, the memory, and
 *    each of Chromium's graphics features with its status;
 *  - one 'mac metrics:' line a minute after start and one at quit, from
 *    app.getAppMetrics(): the processor use and idle wake-ups a second of
 *    all the app's processes together, and the memory in use by each kind of
 *    process (the main one, the GPU, the page, the helpers).
 *
 * The lines hold no client data, no path, no user or computer name and no
 * serial number: only what the hardware and Chromium report about
 * themselves. Two readings, a minute after start and at quit, are cheap, and
 * nothing polls.
 *
 * Off a Mac nothing is registered, so Windows logs are unchanged.
 */
import { cpus, totalmem } from 'node:os'
import type { Logger } from './logger'

/** When the metrics are written after start: a minute on, once start-up's own work has settled. */
export const METRICS_AFTER_MS = 60_000

/** What macFactsLine says. */
export interface MacFacts {
  /** process.arch: the build's own architecture. */
  arch: string
  /** app.runningUnderARM64Translation: an Intel build running on Apple silicon under Rosetta. */
  translated: boolean
  /** os.cpus()[0].model, e.g. "Apple M4 Max"; empty when unknown. */
  chip: string
  /** os.cpus().length. */
  cores: number
  /** app.isHardwareAccelerationEnabled(). */
  hardwareAcceleration: boolean
  /** os.totalmem(), in bytes. */
  memoryBytes: number
  /** app.getGPUFeatureStatus(): each graphics feature and its status, as Chromium names them. */
  gpu: Readonly<Record<string, string>>
}

/** Whole gigabytes, as the Mac's own About This Mac gives them (64 GB). */
function gigabytes(bytes: number): string {
  return `${Math.round(bytes / 1024 ** 3)} GB`
}

/** The facts line: pure, so the same facts give the same line. */
export function macFactsLine(facts: MacFacts): string {
  const parts = [
    `${facts.arch} (${facts.translated ? 'translated by Rosetta' : 'not translated'})`,
    ...(facts.chip ? [`${facts.chip.trim()} with ${facts.cores} cores`] : facts.cores ? [`${facts.cores} cores`] : []),
    `GPU acceleration ${facts.hardwareAcceleration ? 'on' : 'off'}`,
    gigabytes(facts.memoryBytes),
    ...Object.entries(facts.gpu).map(([feature, status]) => `${feature}: ${status}`)
  ]
  return `mac: ${parts.join(', ')}`
}

/** What metricsLine needs of each process app.getAppMetrics() lists (Electron's ProcessMetric). */
export interface ProcessReading {
  type: string
  cpu: { percentCPUUsage: number; idleWakeupsPerSecond: number }
  /** workingSetSize in kilobytes. */
  memory: { workingSetSize: number }
}

/** A share to one decimal place. */
const oneDecimal = (n: number): string => (Math.round(n * 10) / 10).toFixed(1)

/** The metrics line: processor use and idle wake-ups a second over all the app's processes, and the memory each kind of process has in use. */
export function metricsLine(processes: readonly ProcessReading[], when: string): string {
  let cpu = 0
  let wakeups = 0
  const memory = new Map<string, number>()
  for (const p of processes) {
    cpu += Number.isFinite(p.cpu.percentCPUUsage) ? p.cpu.percentCPUUsage : 0
    wakeups += Number.isFinite(p.cpu.idleWakeupsPerSecond) ? p.cpu.idleWakeupsPerSecond : 0
    const kb = Number.isFinite(p.memory.workingSetSize) ? p.memory.workingSetSize : 0
    memory.set(p.type, (memory.get(p.type) ?? 0) + kb)
  }
  const each = [...memory].map(([type, kb]) => `${type} ${Math.round(kb / 1024)} MB`)
  return `mac metrics ${when}: ${processes.length} processes, CPU ${oneDecimal(cpu)}%, ${Math.round(wakeups)} idle wake-ups a second, memory in use: ${each.length ? each.join(', ') : 'none'}`
}

/** The part of Electron's app this needs. */
export interface MacFactsApp {
  once(event: 'gpu-info-update', listener: () => void): unknown
  on(event: 'will-quit', listener: () => void): unknown
  getGPUFeatureStatus(): object
  isHardwareAccelerationEnabled(): boolean
  readonly runningUnderARM64Translation: boolean
  getAppMetrics(): readonly ProcessReading[]
}

/** What the facts read from the operating system; the real ones by default, a test's own otherwise. */
export interface MacFactsSystem {
  arch: string
  cpus: () => ReadonlyArray<{ model: string }>
  totalmem: () => number
  setTimeout: (run: () => void, ms: number) => { unref?: () => unknown }
  clearTimeout: (timer: { unref?: () => unknown }) => void
}

const realSystem: MacFactsSystem = {
  arch: process.arch,
  cpus,
  totalmem,
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
}

/** The facts as the app and the system give them now. */
export function readMacFacts(app: MacFactsApp, system: MacFactsSystem = realSystem): MacFacts {
  const list = system.cpus()
  const gpu: Record<string, string> = {}
  for (const [feature, status] of Object.entries(app.getGPUFeatureStatus())) if (typeof status === 'string') gpu[feature] = status
  return {
    arch: system.arch,
    translated: app.runningUnderARM64Translation,
    chip: list[0]?.model ?? '',
    cores: list.length,
    hardwareAcceleration: app.isHardwareAccelerationEnabled(),
    memoryBytes: system.totalmem(),
    gpu
  }
}

/**
 * On a Mac, writes the facts line once after the first 'gpu-info-update', and
 * the metrics line a minute after start and at quit. A reading that fails is
 * logged as a warning and nothing else changes. Off a Mac it registers
 * nothing.
 */
export function installMacFacts(app: MacFactsApp, log: Pick<Logger, 'info' | 'warn'>, platform: string = process.platform, system: MacFactsSystem = realSystem): void {
  if (platform !== 'darwin') return
  const write = (what: string, line: () => string): void => {
    try {
      log.info(line())
    } catch (err) {
      log.warn(`The Mac’s ${what} couldn’t be read for the log.`, err)
    }
  }
  app.once('gpu-info-update', () => write('chip, graphics and memory facts', () => macFactsLine(readMacFacts(app, system))))
  const timer = system.setTimeout(() => write('processor and memory use', () => metricsLine(app.getAppMetrics(), 'a minute after start')), METRICS_AFTER_MS)
  timer.unref?.()
  app.on('will-quit', () => {
    system.clearTimeout(timer)
    write('processor and memory use', () => metricsLine(app.getAppMetrics(), 'at quit'))
  })
}
