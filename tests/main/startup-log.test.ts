/**
 * logs/startup.log is rotated as logs/app.log is (P4.9a; 04_TRD §9.14, GAP-TRD-18).
 *
 * `StartupRunner.attachLog` moves a start-up log over 5 MB to `startup.log.1`,
 * replacing the one before, before it writes the start's lines; a log at or
 * under 5 MB is appended to; a move that fails never stops start-up. The
 * threshold and the move are app.log's own (`rotateLog`, `src/main/app/logger.ts`),
 * so the last block holds the two logs to the same size, and a failed move of
 * app.log stops start-up no more than one of startup.log does (P4.9c).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFileLogger } from '@main/app/logger'
import { StartupRunner } from '@main/startup/steps'

/** 5 MB, as 04_TRD §9.14 records it. */
const FIVE_MB = 5 * 1024 * 1024

let dir: string
let log: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aeterna-startup-log-'))
  log = join(dir, 'logs', 'startup.log')
  mkdirSync(join(dir, 'logs'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** A log of exactly `bytes` bytes, its first line marking whose it is. */
function oldLog(file: string, bytes: number, mark: string): string {
  const head = `${mark}\n`
  const text = head + 'x'.repeat(bytes - head.length)
  writeFileSync(file, text)
  expect(statSync(file).size).toBe(bytes)
  return text
}

/** One start: a line from before the log was attached (step 1), the attach, then a step. */
async function start(file: string): Promise<string[]> {
  const echoed: string[] = []
  const runner = new StartupRunner(2, (line) => echoed.push(line))
  runner.line('data folder: before the log')
  runner.attachLog(file)
  await runner.run(2, 'database', () => undefined)
  return echoed
}

describe('startup.log rotation', () => {
  it('moves a log one byte over 5 MB to startup.log.1, replacing the one before, and starts a fresh file', async () => {
    const before = oldLog(log, FIVE_MB + 1, 'previous starts')
    writeFileSync(`${log}.1`, 'the oldest starts\n')

    await start(log)

    expect(readFileSync(`${log}.1`, 'utf8')).toBe(before)
    const fresh = readFileSync(log, 'utf8')
    expect(fresh.startsWith('── start ')).toBe(true)
    expect(fresh).toContain('data folder: before the log')
    expect(fresh).toContain('step 2/2 database: done')
    expect(fresh).not.toContain('previous starts')
    expect(statSync(log).size).toBeLessThan(1024)
  })

  it('appends to a log of exactly 5 MB and leaves startup.log.1 alone', async () => {
    const before = oldLog(log, FIVE_MB, 'previous starts')
    writeFileSync(`${log}.1`, 'the oldest starts\n')

    await start(log)

    expect(readFileSync(`${log}.1`, 'utf8')).toBe('the oldest starts\n')
    const kept = readFileSync(log, 'utf8')
    expect(kept.startsWith(before)).toBe(true)
    expect(kept.slice(before.length)).toMatch(/^── start .*\n.*data folder: before the log\n.*step 2\/2 database: started\n.*step 2\/2 database: done/)
  })

  it('appends to a small log and makes no startup.log.1', async () => {
    writeFileSync(log, 'yesterday\n')
    await start(log)
    expect(readFileSync(log, 'utf8').startsWith('yesterday\n── start ')).toBe(true)
    expect(existsSync(`${log}.1`)).toBe(false)
  })

  it('starts a log that is not there yet', async () => {
    await start(log)
    expect(readFileSync(log, 'utf8')).toContain('step 2/2 database: done')
    expect(existsSync(`${log}.1`)).toBe(false)
  })

  it('carries on when the move fails, appending to the old log and saying why', async () => {
    const before = oldLog(log, FIVE_MB + 1, 'previous starts')
    // A folder that is not empty where startup.log.1 would go: the rename is refused.
    mkdirSync(`${log}.1`)
    writeFileSync(join(`${log}.1`, 'keep'), 'not a log')

    const echoed = await start(log)

    const kept = readFileSync(log, 'utf8')
    expect(kept.startsWith(before)).toBe(true)
    expect(kept).toContain('step 2/2 database: done')
    expect(kept).toMatch(/the start-up log could not be moved to .*startup\.log\.1, so it was appended to: /)
    expect(echoed.some((line) => line.includes('could not be moved'))).toBe(true)
    expect(statSync(`${log}.1`).isDirectory()).toBe(true)
  })
})

describe('app.log and startup.log share the threshold and the move', () => {
  it.each([
    { bytes: FIVE_MB + 1, moved: true },
    { bytes: FIVE_MB, moved: false }
  ])('a log of $bytes bytes is moved: $moved, for both', async ({ bytes, moved }) => {
    const app = join(dir, 'logs', 'app.log')
    oldLog(app, bytes, 'app')
    oldLog(log, bytes, 'startup')

    createFileLogger(app, { echo: false }).info('opened')
    await start(log)

    expect(existsSync(`${app}.1`)).toBe(moved)
    expect(existsSync(`${log}.1`)).toBe(moved)
    expect(readFileSync(app, 'utf8').startsWith('app\n')).toBe(!moved)
    expect(readFileSync(log, 'utf8').startsWith('startup\n')).toBe(!moved)
  })

  it('makes start-up’s app logger when app.log cannot be moved, appending to it and saying why first (P4.9c)', async () => {
    const app = join(dir, 'logs', 'app.log')
    const before = oldLog(app, FIVE_MB + 1, 'app')
    mkdirSync(`${app}.1`)
    writeFileSync(join(`${app}.1`, 'keep'), 'not a log')

    // As step 2 makes it (src/main/index.ts): a move that throws here would end start-up with the error window.
    const runner = new StartupRunner(2, () => undefined)
    const logger = await runner.run(2, 'Data folder', () => createFileLogger(app, { echo: false }))
    logger.info('opened')

    const kept = readFileSync(app, 'utf8')
    expect(kept.startsWith(before)).toBe(true)
    const [first, second] = kept.slice(before.length).split('\n')
    expect(first).toMatch(/^\S+ WARN the app log could not be moved to .*app\.log\.1, so it was appended to: \S/)
    expect(second).toMatch(/^\S+ INFO opened$/)
    expect(statSync(`${app}.1`).isDirectory()).toBe(true)
  })
})
