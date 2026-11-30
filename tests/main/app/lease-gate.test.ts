/**
 * The lease gate (07 §58.2 item 5, §62 row 7; P9.50): the strict lease
 * checked before a write when its last check is more than 30 seconds old by
 * a pretend monotonic clock, and the practice's data closed once when the
 * lease is lost. Calls go through the real `dispatch` to stand-in handlers on
 * a test database, reached through a database gate of the gate's own; the
 * lease, the jobs, Part E's controller and the native message are fakes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Channel, Res } from '@shared/ipc/contract'
import { fail, type Result } from '@shared/ipc/result'
import { createMemoryLogger } from '@main/app/logger'
import type { DataLease, StrictLeaseCheck } from '@main/app/lease'
import {
  LEASE_CHECK_MS,
  composeGates,
  guardNetworkFolder,
  leaseGate,
  lostLeaseMessage,
  type HeldForLeaseGate,
  type LeaseGate,
  type LeaseGateOptions
} from '@main/app/lease-gate'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { DatabaseClosedError, createDatabaseGate, type DatabaseGate } from '@main/db/gate'
import { bindSession, boundSession, clearSessionBindings } from '@main/ipc/context'
import { clearHandlers, dispatch, handle, type DispatchGate, type RegistryDeps } from '@main/ipc/registry'
import { createTestDb } from '../../helpers/db'

afterEach(() => {
  clearHandlers()
  clearSessionBindings()
})

/** 10:42 this PC's time on 30/11/2026, as another PC's lock records it. */
const SINCE = new Date(2026, 10, 30, 10, 42).toISOString()
const OTHER: DataLease = { version: 1, pc: 'OFFICE-2', user: 'ben', since: SINCE, heartbeat: SINCE }
const ROW_7 = 'OFFICE-2 has had the practice’s data since 10:42. Nothing more was saved here.'

/** A write, a read and a channel that needs no database (§53.8), each run by a stand-in handler that writes down its name. */
const WRITE = 'appearance.set'
const READ = 'appearance.get'
const NO_DATABASE = 'system.ping'

interface Harness {
  /** The test database's own handle, behind the gate's database gate. */
  inner: Db
  database: DatabaseGate
  gate: LeaseGate
  deps: RegistryDeps
  call(channel: Channel): Promise<Result<unknown>>
  /** Moves the pretend monotonic clock on. */
  advance(ms: number): void
  checks: number
  ran: string[]
  jobsStopped: number
  reopeningStopped: number
  sessionsForgotten: number
  shown: string[]
  log: ReturnType<typeof createMemoryLogger>
}

function harness(check: () => StrictLeaseCheck = () => 'held', options: Partial<LeaseGateOptions> = {}): Harness {
  const { db: inner } = createTestDb()
  const database = createDatabaseGate()
  database.attach(inner)
  const log = createMemoryLogger()
  let clock = 1_000
  const h = {
    inner,
    database,
    checks: 0,
    ran: [] as string[],
    jobsStopped: 0,
    reopeningStopped: 0,
    sessionsForgotten: 0,
    shown: [] as string[],
    log
  } as Harness
  h.gate = leaseGate(
    {
      check: () => {
        h.checks++
        return check()
      }
    },
    {
      database,
      clock: () => clock,
      stopJobs: () => void h.jobsStopped++,
      stopReopening: () => void h.reopeningStopped++,
      forgetSessions: () => {
        h.sessionsForgotten++
        clearSessionBindings()
      },
      show: (message) => void h.shown.push(message),
      log,
      ...options
    }
  )
  h.deps = { getDb: () => database.handle, log, now: () => new Date(), emit: () => undefined, isReadOnly: () => false, gate: h.gate }
  h.call = (channel) => dispatch(h.deps, 7, channel, {})
  h.advance = (ms) => {
    clock += ms
  }
  handle(WRITE, () => {
    h.ran.push(WRITE)
    return {} as Res<typeof WRITE>
  })
  handle(READ, () => {
    h.ran.push(READ)
    return {} as Res<typeof READ>
  })
  handle(NO_DATABASE, () => {
    h.ran.push(NO_DATABASE)
    return { pong: true } as Res<typeof NO_DATABASE>
  })
  return h
}

describe('checking the lease before a write', () => {
  it('checks at the first write, not again within 30 seconds of the last check, and again after them', async () => {
    const h = harness()
    expect(await h.call(WRITE)).toMatchObject({ ok: true })
    expect(h.checks).toBe(1)
    h.advance(LEASE_CHECK_MS - 1)
    expect(await h.call(WRITE)).toMatchObject({ ok: true })
    h.advance(1)
    expect(await h.call(WRITE)).toMatchObject({ ok: true })
    // Exactly 30 seconds is not more than 30 seconds.
    expect(h.checks).toBe(1)
    h.advance(1)
    expect(await h.call(WRITE)).toMatchObject({ ok: true })
    expect(h.checks).toBe(2)
    expect(h.ran).toEqual([WRITE, WRITE, WRITE, WRITE])
    expect(h.gate.state).toBe('held')
  })

  it('counts from the last check, not from the last write', async () => {
    const h = harness()
    await h.call(WRITE)
    h.advance(20_000)
    await h.call(WRITE)
    h.advance(20_000)
    await h.call(WRITE)
    expect(h.checks).toBe(2)
  })

  it('never checks for a read or a channel that needs no database, however long since the last check', async () => {
    const h = harness()
    h.advance(10 * LEASE_CHECK_MS)
    expect(await h.call(READ)).toMatchObject({ ok: true })
    expect(await h.call(NO_DATABASE)).toMatchObject({ ok: true, data: { pong: true } })
    expect(h.checks).toBe(0)
    expect(h.ran).toEqual([READ, NO_DATABASE])
  })

  it('reads the monotonic clock it is given, never the wall clock', async () => {
    const h = harness()
    await h.call(WRITE)
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.now() + 60 * 60_000)
      await h.call(WRITE)
    } finally {
      vi.useRealTimers()
    }
    expect(h.checks).toBe(1)
  })
})

describe('a lost lease', () => {
  it('refuses that write and every later call with §62 row 7’s words, closes the data once and runs no handler', async () => {
    let answer: StrictLeaseCheck = 'held'
    const h = harness(() => answer)
    const pragma = vi.spyOn(h.inner, 'pragma')
    expect(await h.call(WRITE)).toMatchObject({ ok: true })
    answer = 'lost'
    h.advance(LEASE_CHECK_MS + 1)
    // The lease's onLost, naming the holder; a second loss closes nothing more.
    h.gate.lost(OTHER)
    h.gate.lost(OTHER)

    const refused = await h.call(WRITE)
    expect(refused).toEqual(fail('unavailable', ROW_7))
    expect(await h.call(READ)).toEqual(fail('unavailable', ROW_7))
    h.advance(LEASE_CHECK_MS + 1)
    expect(await h.call(WRITE)).toEqual(fail('unavailable', ROW_7))
    expect(h.ran).toEqual([WRITE])
    // Lost is for good: the lease isn't asked again.
    expect(h.checks).toBe(1)

    expect(h.gate.state).toBe('lost')
    expect(h.reopeningStopped).toBe(1)
    expect(h.jobsStopped).toBe(1)
    expect(h.sessionsForgotten).toBe(1)
    expect(h.shown).toEqual([ROW_7])
    expect(h.database.isOpen).toBe(false)
    expect(h.inner.open).toBe(false)
    expect(pragma).not.toHaveBeenCalled()
    expect(() => h.database.handle.prepare('SELECT 1')).toThrow(DatabaseClosedError)
    expect(h.log.lines.filter((l) => l.includes('The practice’s data is closed'))).toHaveLength(1)
  })

  it('found by the check before a write: that write is refused, its handler never runs, and the data closes once', async () => {
    const h = harness(() => 'lost')
    expect(await h.call(WRITE)).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect(await h.call(WRITE)).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect(h.ran).toEqual([])
    expect(h.checks).toBe(1)
    expect(h.jobsStopped).toBe(1)
    expect(h.shown).toHaveLength(1)
    expect(h.inner.open).toBe(false)
  })

  it('lets the channels that need no database run as today, as for a signed-out window', async () => {
    const h = harness()
    bindSession(7, 'a-session-id')
    h.gate.lost(OTHER)
    expect(boundSession(7)).toBeNull()
    expect(await h.call(NO_DATABASE)).toMatchObject({ ok: true, data: { pong: true } })
    expect(await h.call(READ)).toEqual(fail('unavailable', ROW_7))
    expect(h.ran).toEqual([NO_DATABASE])
  })

  it('closes the data once, whatever told it first, and a closing step that fails stops none of the others', async () => {
    const h = harness(() => 'lost', {
      stopJobs: () => {
        throw new Error('a job wouldn’t stop')
      }
    })
    h.gate.lost(null)
    h.gate.lost(OTHER)
    expect(await h.call(WRITE)).toEqual(fail('unavailable', lostLeaseMessage(null)))
    expect(h.checks).toBe(0)
    expect(h.inner.open).toBe(false)
    expect(h.shown).toEqual([lostLeaseMessage(null)])
    expect(h.log.lines.join('\n')).toContain('stopping the background jobs failed')
  })

  it('takes a check that throws as lost', async () => {
    const h = harness(() => {
      throw new Error('the share went away')
    })
    expect(await h.call(WRITE)).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect(h.gate.state).toBe('lost')
    expect(h.ran).toEqual([])
  })

  it('closes a connection that Part E has already closed without opening it again', () => {
    const connection = openMemoryDatabase()
    const partE = createDatabaseGate()
    partE.attach(connection)
    const opener = vi.fn()
    partE.setOpener(opener)
    const held: HeldForLeaseGate = { kind: 'strict', lease: { check: () => 'held' }, choices: { handlers: { gates: ['closed', 'lease'] } } }
    const guard = guardNetworkFolder(held, { db: partE.handle, stopJobs: () => undefined, show: () => undefined, log: createMemoryLogger() })
    if (!guard) throw new Error('A strict lease with the lease gate chosen gives a guard.')
    // Part E closes after the last sign-out: the connection is detached and shut.
    partE.detach()?.close()
    expect(guard.handle.open).toBe(false)
    guard.gate.lost(OTHER)
    expect(opener).not.toHaveBeenCalled()
    expect(() => guard.handle.prepare('SELECT 1')).toThrow(DatabaseClosedError)
  })
})

describe('the words', () => {
  it('names the PC that has the data and since when (§62 row 7)', () => {
    expect(lostLeaseMessage(OTHER)).toBe(ROW_7)
  })

  it('says so plainly when the holder can’t be named', () => {
    expect(lostLeaseMessage(null)).toBe('This PC no longer has the practice’s data: its hold on the shared folder has gone. Nothing more was saved here.')
    expect(lostLeaseMessage({ ...OTHER, since: 'not a time' })).toBe('OFFICE-2 has the practice’s data now. Nothing more was saved here.')
  })
})

describe('start-up’s two steps', () => {
  const lease = { check: (): StrictLeaseCheck => 'held' }
  const options = { stopJobs: () => undefined, show: () => undefined, log: createMemoryLogger() }

  it('guards nothing for today’s lease, for a strict lease without the lease gate chosen, or before any lease', () => {
    const { db } = createTestDb()
    expect(guardNetworkFolder(null, { ...options, db })).toBeNull()
    expect(guardNetworkFolder({ kind: 'today', choices: { handlers: { gates: ['closed'] } } }, { ...options, db })).toBeNull()
    expect(guardNetworkFolder({ kind: 'today', choices: { handlers: { gates: [] } } }, { ...options, db })).toBeNull()
    expect(guardNetworkFolder({ kind: 'strict', lease, choices: { handlers: { gates: ['closed'] } } }, { ...options, db })).toBeNull()
  })

  it.each([
    ['without keep-open', ['closed', 'lease']],
    ['with keep-open', ['lease']]
  ])('puts the database behind a gate of its own for a strict lease (%s)', (_name, gates) => {
    const { db } = createTestDb()
    const lines: string[] = []
    const guard = guardNetworkFolder({ kind: 'strict', lease, choices: { handlers: { gates } } }, { ...options, db, line: (m) => void lines.push(m) })
    if (!guard) throw new Error('A strict lease with the lease gate chosen gives a guard.')
    expect(guard.handle).not.toBe(db)
    expect(guard.handle.prepare('SELECT name FROM firm WHERE id = 1').get()).toEqual({ name: 'Test Practice LLP' })
    expect(guard.gate.state).toBe('held')
    expect(lines).toEqual(['the network folder’s lease is checked before each write; the practice’s data closes here if another PC takes it'])
  })

  /** A gate that writes down each question, letting every call run unless `answer` gives one. */
  function recording(name: string, order: string[], answer: () => Result<unknown> | undefined = () => undefined): DispatchGate {
    return {
      enter(channel) {
        order.push(`${name} enter ${channel}`)
        return answer()
      },
      leave(channel, _senderId, result) {
        order.push(`${name} leave ${channel} ${result.ok ? 'ok' : result.error.code}`)
      }
    }
  }

  it('gives step 6 Part E’s gate alone, the lease gate alone, or neither, unchanged', () => {
    const closed = recording('closed', [])
    const h = harness()
    expect(composeGates(closed, undefined)).toBe(closed)
    expect(composeGates(undefined, h.gate)).toBe(h.gate)
    expect(composeGates(undefined, undefined)).toBeUndefined()
  })

  it('asks Part E’s gate first and the lease gate after it, and leaves each once', async () => {
    const order: string[] = []
    const h = harness()
    const gate = composeGates(recording('closed', order), h.gate)
    const r = await dispatch({ ...h.deps, gate }, 7, WRITE, {})
    expect(r).toMatchObject({ ok: true })
    expect(order).toEqual([`closed enter ${WRITE}`, `closed leave ${WRITE} ok`])
    expect(h.checks).toBe(1)
  })

  it('leaves Part E’s gate with the lease gate’s refusal, and asks the lease gate first once the lease is lost', async () => {
    const order: string[] = []
    const h = harness(() => 'lost')
    const gate = composeGates(recording('closed', order), h.gate)
    expect(await dispatch({ ...h.deps, gate }, 7, WRITE, {})).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect(order).toEqual([`closed enter ${WRITE}`, `closed leave ${WRITE} unavailable`])
    order.length = 0
    expect(await dispatch({ ...h.deps, gate }, 7, READ, {})).toEqual(fail('unavailable', lostLeaseMessage(null)))
    // Part E's gate is never asked, so it can't open the file for a call the lease gate refuses.
    expect(order).toEqual([])
    expect(await dispatch({ ...h.deps, gate }, 7, NO_DATABASE, {})).toMatchObject({ ok: true })
    expect(order).toEqual([`closed enter ${NO_DATABASE}`, `closed leave ${NO_DATABASE} ok`])
    expect(h.ran).toEqual([NO_DATABASE])
  })

  it('returns Part E’s own answer without asking the lease gate', async () => {
    const order: string[] = []
    const h = harness()
    const copy = fail('unauthenticated', 'Sign in to carry on.')
    const gate = composeGates(
      recording('closed', order, () => copy),
      h.gate
    )
    expect(await dispatch({ ...h.deps, gate }, 7, WRITE, {})).toBe(copy)
    expect(order).toEqual([`closed enter ${WRITE}`])
    expect(h.checks).toBe(0)
  })
})
