import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  LEASE_FILE,
  LEASE_FRESH_MS,
  LEASE_REFRESH_MS,
  LeaseInUseError,
  LeaseNotTakenError,
  acquireLease,
  holdLease,
  parseLease,
  readLease,
  refreshLease,
  releaseLease,
  writeLease,
  type DataLease,
  type LeaseReading
} from '@main/app/lease'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function root(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-lease-'))
  dirs.push(d)
  return d
}

const here = { pc: 'OFFICE-1', user: 'anna' }
const other = { pc: 'OFFICE-2', user: 'ben' }
const t0 = new Date('2026-11-08T09:12:00Z')
const at = (ms: number): Date => new Date(t0.getTime() + ms)
const onFile = (r: string): DataLease => JSON.parse(readFileSync(join(r, LEASE_FILE), 'utf8')) as DataLease

function othersLease(r: string, heartbeat: Date): DataLease {
  const lease: DataLease = { version: 1, ...other, since: t0.toISOString(), heartbeat: heartbeat.toISOString() }
  writeLease(r, lease)
  return lease
}

/** A confirmation that records being asked and answers `answer`. */
function confirm(answer: boolean): ((reading: LeaseReading) => boolean) & { asked: LeaseReading[] } {
  const asked: LeaseReading[] = []
  return Object.assign((reading: LeaseReading) => (asked.push(reading), answer), { asked })
}

/** A manual clock for holdLease's heartbeat. */
function manualTimer(): { every: (fn: () => void, ms: number) => { stop: () => void }; tick: () => void; ms: number[]; stopped: boolean } {
  const t = {
    fn: null as (() => void) | null,
    ms: [] as number[],
    stopped: false,
    every: (fn: () => void, ms: number) => {
      t.fn = fn
      t.ms.push(ms)
      return { stop: () => void (t.stopped = true) }
    },
    tick: () => t.fn?.()
  }
  return t
}

describe('the data folder lease', () => {
  it('is written at open as { version: 1, pc, user, since, heartbeat }', async () => {
    const r = root()
    const lease = await acquireLease(r, { self: here, now: () => t0, confirmTakeOver: confirm(true) })
    expect(onFile(r)).toEqual({ version: 1, pc: 'OFFICE-1', user: 'anna', since: t0.toISOString(), heartbeat: t0.toISOString() })
    expect(lease).toEqual(onFile(r))
  })

  it('is refreshed every minute while the app is open, keeping since', async () => {
    const r = root()
    let now = t0
    const timer = manualTimer()
    const held = await holdLease(r, { self: here, now: () => now, confirmTakeOver: confirm(true), every: timer.every })
    expect(timer.ms).toEqual([LEASE_REFRESH_MS])
    expect(LEASE_REFRESH_MS).toBe(60_000)
    now = at(60_000)
    timer.tick()
    expect(onFile(r)).toMatchObject({ since: t0.toISOString(), heartbeat: at(60_000).toISOString() })
    held.release()
  })

  it('is removed at exit, and the heartbeat stops', async () => {
    const r = root()
    const timer = manualTimer()
    const held = await holdLease(r, { self: here, now: () => t0, confirmTakeOver: confirm(true), every: timer.every })
    held.release()
    expect(existsSync(join(r, LEASE_FILE))).toBe(false)
    expect(timer.stopped).toBe(true)
    held.release()
  })

  it('refuses a folder whose lease from another PC has a heartbeat under 3 minutes old, without asking', async () => {
    const r = root()
    const theirs = othersLease(r, at(-(LEASE_FRESH_MS - 1000)))
    const ask = confirm(true)
    const err = await acquireLease(r, { self: here, now: () => t0, confirmTakeOver: ask }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LeaseInUseError)
    expect((err as LeaseInUseError).message).toContain('OFFICE-2 (ben)')
    expect((err as LeaseInUseError).message).toContain('One PC at a time')
    expect(ask.asked).toEqual([])
    expect(onFile(r)).toEqual(theirs)
  })

  it('reads a lease 3 minutes old or more as stale', () => {
    const r = root()
    othersLease(r, at(-(LEASE_FRESH_MS - 1)))
    expect(readLease(r, here, t0).state).toBe('fresh')
    othersLease(r, at(-LEASE_FRESH_MS))
    expect(readLease(r, here, t0).state).toBe('stale')
  })

  it('takes over a stale lease only after a confirmation', async () => {
    const r = root()
    othersLease(r, at(-10 * 60_000))
    const ask = confirm(true)
    const lease = await acquireLease(r, { self: here, now: () => t0, confirmTakeOver: ask })
    expect(ask.asked).toHaveLength(1)
    expect(ask.asked[0]).toMatchObject({ state: 'stale', lease: { pc: 'OFFICE-2' } })
    expect(lease.pc).toBe('OFFICE-1')
    expect(onFile(r).pc).toBe('OFFICE-1')
  })

  it('leaves a stale lease alone when the take-over is declined', async () => {
    const r = root()
    const theirs = othersLease(r, at(-10 * 60_000))
    await expect(acquireLease(r, { self: here, now: () => t0, confirmTakeOver: confirm(false) })).rejects.toBeInstanceOf(LeaseNotTakenError)
    expect(onFile(r)).toEqual(theirs)
  })

  it('asks before replacing a lease file that cannot be read', async () => {
    const r = root()
    writeFileSync(join(r, LEASE_FILE), 'not json')
    expect(readLease(r, here, t0).state).toBe('unreadable')
    const ask = confirm(true)
    await acquireLease(r, { self: here, now: () => t0, confirmTakeOver: ask })
    expect(ask.asked[0]?.state).toBe('unreadable')
    expect(onFile(r).pc).toBe('OFFICE-1')
  })

  it('takes back a lease this PC left behind without asking', async () => {
    const r = root()
    writeLease(r, { version: 1, pc: 'office-1', user: 'anna', since: t0.toISOString(), heartbeat: t0.toISOString() })
    const ask = confirm(false)
    const lease = await acquireLease(r, { self: here, now: () => at(30_000), confirmTakeOver: ask })
    expect(ask.asked).toEqual([])
    expect(lease.since).toBe(at(30_000).toISOString())
  })

  it('stops refreshing, and never removes, a lease another PC has taken over', async () => {
    const r = root()
    let now = t0
    const timer = manualTimer()
    const problems: string[] = []
    const held = await holdLease(r, { self: here, now: () => now, confirmTakeOver: confirm(true), every: timer.every, onProblem: (m) => void problems.push(m) })
    const theirs = othersLease(r, at(4 * 60_000))
    now = at(5 * 60_000)
    timer.tick()
    expect(onFile(r)).toEqual(theirs)
    expect(problems).toHaveLength(1)
    held.release()
    expect(onFile(r)).toEqual(theirs)
    expect(refreshLease(r, held.lease, now)).toBe(false)
    releaseLease(r, here)
    expect(onFile(r)).toEqual(theirs)
  })

  it('accepts only version 1 with every field', () => {
    const ok = { version: 1, pc: 'A', user: 'b', since: t0.toISOString(), heartbeat: t0.toISOString() }
    expect(parseLease(JSON.stringify(ok))).toEqual(ok)
    expect(parseLease(JSON.stringify({ ...ok, version: 2 }))).toBeNull()
    expect(parseLease(JSON.stringify({ ...ok, pc: '' }))).toBeNull()
    expect(parseLease(JSON.stringify({ ...ok, heartbeat: 'soon' }))).toBeNull()
    expect(parseLease('[')).toBeNull()
  })
})
