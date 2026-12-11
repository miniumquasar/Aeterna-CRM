/**
 * P9.71k (OD-142, the catalogue's M-065 and M-069): on a Mac, one 'mac:' line in the app log once the GPU process
 * has first reported (architecture, Rosetta, chip and cores, GPU acceleration, memory, each graphics feature), and a
 * metrics line (processor use, idle wake-ups, memory by kind of process) a minute after start and at quit. The lines
 * hold no client data and no path. Off a Mac nothing is registered, so Windows logs are unchanged. The app is an
 * EventEmitter with the readings as stand-ins, the system's facts and timer are the test's own, and the log is a
 * memory logger.
 */
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import {
  installMacFacts,
  macFactsLine,
  METRICS_AFTER_MS,
  metricsLine,
  readMacFacts,
  type MacFacts,
  type MacFactsApp,
  type MacFactsSystem,
  type ProcessReading
} from '@main/app/mac-facts'

const M4_MAX: MacFacts = {
  arch: 'arm64',
  translated: false,
  chip: 'Apple M4 Max',
  cores: 16,
  hardwareAcceleration: true,
  memoryBytes: 64 * 1024 ** 3,
  gpu: { metal: 'enabled', gpu_compositing: 'enabled', rasterization: 'enabled', webgl: 'enabled' }
}

const READINGS: ProcessReading[] = [
  { type: 'Browser', cpu: { percentCPUUsage: 1.24, idleWakeupsPerSecond: 3.4 }, memory: { workingSetSize: 150 * 1024 } },
  { type: 'GPU', cpu: { percentCPUUsage: 0.5, idleWakeupsPerSecond: 10 }, memory: { workingSetSize: 90 * 1024 } },
  { type: 'Tab', cpu: { percentCPUUsage: 2, idleWakeupsPerSecond: 1.2 }, memory: { workingSetSize: 210 * 1024 } },
  { type: 'Utility', cpu: { percentCPUUsage: 0, idleWakeupsPerSecond: 0 }, memory: { workingSetSize: 20 * 1024 } },
  { type: 'Utility', cpu: { percentCPUUsage: 0.06, idleWakeupsPerSecond: 0.4 }, memory: { workingSetSize: 12 * 1024 } }
]

describe('the facts line (macFactsLine)', () => {
  it('says the architecture, Rosetta, the chip, GPU acceleration, the memory and each graphics feature', () => {
    expect(macFactsLine(M4_MAX)).toBe(
      'mac: arm64 (not translated), Apple M4 Max with 16 cores, GPU acceleration on, 64 GB, metal: enabled, gpu_compositing: enabled, rasterization: enabled, webgl: enabled'
    )
  })

  it('says when an Intel build runs translated, the graphics chip is off, and the chip is unknown', () => {
    expect(macFactsLine({ ...M4_MAX, arch: 'x64', translated: true, chip: '', cores: 8, hardwareAcceleration: false, memoryBytes: 16 * 1024 ** 3, gpu: {} })).toBe(
      'mac: x64 (translated by Rosetta), 8 cores, GPU acceleration off, 16 GB'
    )
  })

  it('is pure: the same facts give the same line', () => {
    expect(macFactsLine(M4_MAX)).toBe(macFactsLine({ ...M4_MAX, gpu: { ...M4_MAX.gpu } }))
  })
})

describe('the metrics line (metricsLine)', () => {
  it('adds processor use and wake-ups over every process, and the memory by kind of process', () => {
    expect(metricsLine(READINGS, 'a minute after start')).toBe(
      'mac metrics a minute after start: 5 processes, CPU 3.8%, 15 idle wake-ups a second, memory in use: Browser 150 MB, GPU 90 MB, Tab 210 MB, Utility 32 MB'
    )
  })

  it('counts a reading that isn’t a number as nothing', () => {
    const odd: ProcessReading[] = [{ type: 'Browser', cpu: { percentCPUUsage: Number.NaN, idleWakeupsPerSecond: Number.POSITIVE_INFINITY }, memory: { workingSetSize: Number.NaN } }]
    expect(metricsLine(odd, 'at quit')).toBe('mac metrics at quit: 1 processes, CPU 0.0%, 0 idle wake-ups a second, memory in use: Browser 0 MB')
    expect(metricsLine([], 'at quit')).toBe('mac metrics at quit: 0 processes, CPU 0.0%, 0 idle wake-ups a second, memory in use: none')
  })
})

/** An app whose readings are the test's, with the events of an EventEmitter. */
function fakeApp(): MacFactsApp & EventEmitter & { metricsRead: number } {
  const app = new EventEmitter() as EventEmitter & MacFactsApp & { metricsRead: number }
  Object.assign(app, {
    metricsRead: 0,
    getGPUFeatureStatus: () => ({ metal: 'enabled', gpu_compositing: 'enabled', flash_3d: 'unavailable_off', odd: 3 }),
    isHardwareAccelerationEnabled: () => true,
    runningUnderARM64Translation: false,
    getAppMetrics: () => {
      app.metricsRead += 1
      return READINGS
    }
  })
  return app
}

/** The system's facts, and a timer the test fires by hand. */
function fakeSystem(): MacFactsSystem & { timers: Array<{ run: () => void; ms: number; cleared: boolean; unrefs: number }> } {
  const timers: Array<{ run: () => void; ms: number; cleared: boolean; unrefs: number }> = []
  return {
    timers,
    arch: 'arm64',
    cpus: () => Array.from({ length: 14 }, () => ({ model: 'Apple M4 Max' })),
    totalmem: () => 36 * 1024 ** 3,
    setTimeout: (run, ms) => {
      const t = { run, ms, cleared: false, unrefs: 0 }
      timers.push(t)
      return { unref: () => (t.unrefs += 1) }
    },
    clearTimeout: () => {
      for (const t of timers) t.cleared = true
    }
  }
}

describe('reading the facts (readMacFacts)', () => {
  it('takes them from the app and the system, keeping only the features with a status in words', () => {
    expect(readMacFacts(fakeApp(), fakeSystem())).toEqual({
      arch: 'arm64',
      translated: false,
      chip: 'Apple M4 Max',
      cores: 14,
      hardwareAcceleration: true,
      memoryBytes: 36 * 1024 ** 3,
      gpu: { metal: 'enabled', gpu_compositing: 'enabled', flash_3d: 'unavailable_off' }
    })
  })
})

describe('the facts and metrics in the app log on a Mac (installMacFacts)', () => {
  it('writes the facts once, after the first GPU report only', () => {
    const app = fakeApp()
    const log = createMemoryLogger()
    installMacFacts(app, log, 'darwin', fakeSystem())
    expect(log.lines).toEqual([])
    app.emit('gpu-info-update')
    app.emit('gpu-info-update')
    expect(log.lines).toHaveLength(1)
    expect(log.lines[0]).toMatch(
      / INFO mac: arm64 \(not translated\), Apple M4 Max with 14 cores, GPU acceleration on, 36 GB, metal: enabled, gpu_compositing: enabled, flash_3d: unavailable_off$/
    )
  })

  it('writes the metrics a minute after start, without holding the app open, and again at quit', () => {
    const app = fakeApp()
    const log = createMemoryLogger()
    const system = fakeSystem()
    installMacFacts(app, log, 'darwin', system)
    expect(system.timers).toHaveLength(1)
    expect(system.timers[0].ms).toBe(METRICS_AFTER_MS)
    expect(METRICS_AFTER_MS).toBe(60_000)
    expect(system.timers[0].unrefs).toBe(1)
    expect(app.metricsRead).toBe(0)
    system.timers[0].run()
    app.emit('will-quit')
    expect(system.timers[0].cleared).toBe(true)
    expect(log.lines).toHaveLength(2)
    expect(log.lines[0]).toMatch(/ INFO mac metrics a minute after start: 5 processes, CPU 3\.8%/)
    expect(log.lines[1]).toMatch(/ INFO mac metrics at quit: 5 processes, CPU 3\.8%/)
  })

  it('logs a reading that fails as a warning, and carries on', () => {
    const app = fakeApp()
    app.getGPUFeatureStatus = () => {
      throw new Error('no GPU process')
    }
    const log = createMemoryLogger()
    installMacFacts(app, log, 'darwin', fakeSystem())
    expect(() => app.emit('gpu-info-update')).not.toThrow()
    expect(log.lines).toHaveLength(1)
    expect(log.lines[0]).toMatch(/ WARN The Mac’s chip, graphics and memory facts couldn’t be read for the log\. Error: no GPU process/)
  })

  it('writes no client data, no path and no user or computer name: only the hardware’s and Chromium’s own words', () => {
    const app = fakeApp()
    const log = createMemoryLogger()
    const system = fakeSystem()
    installMacFacts(app, log, 'darwin', system)
    app.emit('gpu-info-update')
    system.timers[0].run()
    app.emit('will-quit')
    const text = log.lines.join('\n')
    expect(text).not.toMatch(/[/\\]/)
    expect(text).not.toMatch(/@|Users|home/i)
  })

  it.each(['win32', 'linux'] as const)('on %s registers nothing and writes nothing', (platform) => {
    const app = fakeApp()
    const log = createMemoryLogger()
    const system = fakeSystem()
    installMacFacts(app, log, platform, system)
    expect(app.eventNames()).toEqual([])
    expect(system.timers).toEqual([])
    app.emit('gpu-info-update')
    app.emit('will-quit')
    expect(log.lines).toEqual([])
    expect(app.metricsRead).toBe(0)
  })
})

describe('the wiring in start-up step 2', () => {
  /** The body of `runner.run(2, …)` in the main process's start-up. */
  function stepTwo(): ts.Block {
    const file = resolve('src/main/index.ts')
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    let body: ts.Block | undefined
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'run' && node.arguments.length >= 3) {
        const [n, , step] = node.arguments
        if (ts.isNumericLiteral(n) && n.text === '2' && (ts.isArrowFunction(step) || ts.isFunctionExpression(step)) && ts.isBlock(step.body)) body = step.body
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    if (!body) throw new Error('Start-up step 2 was not found in src/main/index.ts.')
    return body
  }

  it('installs it once, straight after the app’s log is opened, so the lines go to logs/app.log', () => {
    const statements = stepTwo().statements.map((s) => s.getText())
    const logger = statements.findIndex((s) => s.startsWith('setAppLogger('))
    expect(logger).toBeGreaterThanOrEqual(0)
    expect(statements[logger + 1]).toBe("installMacFacts(app, log().child('mac'))")
    expect(statements.filter((s) => s.includes('installMacFacts('))).toHaveLength(1)
  })
})
