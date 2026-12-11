import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearHandlers, defaultRegistryDeps, handle, dispatch, unauditedWriteKey, type DispatchGate, type RegistryDeps } from '@main/ipc/registry'
import { UserFacingError } from '@main/ipc/errors'
import { createTestDb } from '../helpers/db'
import { createTestIpc } from '../helpers/ipc'
import { CHANNELS, type Channel } from '@shared/ipc/contract'
import { fail, ok, type Result } from '@shared/ipc/result'

afterEach(() => clearHandlers())

describe('the IPC registry', () => {
  it('refuses a channel that isn’t in the contract', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    const r = await dispatch(ipc.deps, ipc.senderId, 'clients.dropEverything', {})
    expect(r).toEqual({ ok: false, error: { code: 'not_found', message: expect.any(String) } })
  })

  it('refuses a signed-in channel without a session, and runs it with one', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    const refused = await ipc.call('setup.finish', undefined)
    expect(refused).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    ipc.signInAs('partner')
    const allowed = await ipc.call('setup.finish', undefined)
    expect(allowed).toMatchObject({ ok: true, data: { setupComplete: true } })
  })

  it('runs public channels signed out', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    expect(await ipc.call('system.ping', undefined)).toMatchObject({ ok: true, data: { pong: true } })
    expect(await ipc.call('auth.status', undefined)).toMatchObject({ ok: true, data: { signedIn: false, actor: null } })
  })

  it('binds the session to the window that signed in', async () => {
    const { db } = createTestDb()
    const a = createTestIpc(db)
    a.signInAs('manager')
    const b = createTestIpc(db, { register: false })
    expect(await b.call('auth.status', undefined)).toMatchObject({ ok: true, data: { signedIn: false } })
    // createTestIpc clears bindings, so sign in again on a and check b still has none.
    a.signInAs('manager')
    expect(await a.call('auth.status', undefined)).toMatchObject({ ok: true, data: { signedIn: true, actor: { role: 'manager' } } })
    expect(await b.call('auth.status', undefined)).toMatchObject({ ok: true, data: { signedIn: false } })
  })

  it('keeps the way in open when read-only: setup, appearance and ping', async () => {
    // A PC whose trial is used up still needs a firm and a first partner, or nobody could sign in to enter a key.
    const { db } = createTestDb({ seedUsers: false, firmName: null })
    const ipc = createTestIpc(db, { readOnly: true })
    const write = await ipc.call('setup.createFirstPartner', { firmName: 'A', name: 'B', username: 'bee', password: 'long enough pw' })
    expect(write).toMatchObject({ ok: true })
    expect(await ipc.call('appearance.set', { mode: 'night' })).toMatchObject({ ok: true, data: { mode: 'night' } })
    expect(await ipc.call('system.ping', undefined)).toMatchObject({ ok: true })
  })

  const refusedWhenReadOnly = (Object.keys(CHANNELS) as Channel[]).filter((c) => CHANNELS[c].kind === 'write' && !CHANNELS[c].allowWhenReadOnly)

  it.runIf(refusedWhenReadOnly.length > 0)('refuses other writes when read-only, before running them', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db, { readOnly: true })
    ipc.signInAs('partner')
    for (const channel of refusedWhenReadOnly) {
      expect(await ipc.call(channel, {} as never), channel).toMatchObject({ ok: false, error: { code: 'read_only' } })
    }
  })

  it('passes a person-facing error through, with its field', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    clearHandlers()
    handle('system.ping', () => {
      throw new UserFacingError('invalid', 'Enter a company number of 8 characters.', 'company_number')
    })
    expect(await ipc.call('system.ping', undefined)).toEqual({
      ok: false,
      error: { code: 'invalid', message: 'Enter a company number of 8 characters.', field: 'company_number' }
    })
  })

  it('hides an internal error’s detail from the page and logs it', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    clearHandlers()
    handle('system.ping', () => {
      db.prepare('SELECT * FROM secret_table_name').all()
      return { pong: true as const, at: '' }
    })
    const r = await ipc.call('system.ping', undefined)
    expect(r).toMatchObject({ ok: false, error: { code: 'internal' } })
    if (r.ok) throw new Error('expected a refusal')
    expect(r.error.message).not.toMatch(/secret_table_name|SQLITE|\n\s+at /)
    expect(ipc.log.lines.join('\n')).toMatch(/secret_table_name/)
  })

  it('says a channel without a handler isn’t available', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    clearHandlers()
    expect(await ipc.call('system.ping', undefined)).toMatchObject({ ok: false, error: { code: 'unavailable' } })
  })

  it('refuses a second handler for the same channel, and channels not in the contract', () => {
    clearHandlers()
    handle('system.ping', () => ({ pong: true as const, at: '' }))
    expect(() => handle('system.ping', () => ({ pong: true as const, at: '' }))).toThrow(/already has a handler/)
    expect(() => handle('nope.never' as never, () => undefined as never)).toThrow(/isn’t in the IPC contract/)
  })

  it('stops a session whose person’s access was turned off', async () => {
    const { db, users } = createTestDb()
    const ipc = createTestIpc(db)
    ipc.signInAs('staff')
    db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(users.staff.id)
    expect(await ipc.call('setup.finish', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
  })
})

describe('the audit check on writes', () => {
  it('notices a write that changes rows without an audit entry', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    ipc.signInAs('partner')
    clearHandlers()
    let n = 0
    handle('setup.finish', (_req, ctx) => {
      ctx.db.prepare('INSERT INTO settings ("group", key, value) VALUES (?, ?, ?)').run('t', `k${n++}`, '1')
      return { setupNeeded: false, setupComplete: true, signedIn: true, actor: ctx.actor, firmName: null }
    })
    await expect(ipc.call('setup.finish', undefined)).rejects.toThrow(/setup.finish changed stored data without an audit entry/)
  })

  it('in the app, logs an error and raises one data issue per channel, and the call still succeeds', async () => {
    const { db } = createTestDb()
    createTestIpc(db)
    clearHandlers()
    let n = 0
    handle('setup.finish', (_req, ctx) => {
      ctx.db.prepare('INSERT INTO settings ("group", key, value) VALUES (?, ?, ?)').run('t', `k${n++}`, '1')
      return { setupNeeded: false, setupComplete: true, signedIn: true, actor: ctx.actor, firmName: null }
    })
    const lenient = createTestIpc(db, { register: false, allowUnaudited: true })
    lenient.signInAs('partner')
    const errors: string[] = []
    // No hook, as in production.
    const deps = { ...lenient.deps, onUnauditedWrite: undefined, log: { ...lenient.log, error: (m: string) => void errors.push(m) } }
    const issues = (): Array<{ dedupe_key: string; source: string; kind: string; severity: string; status: string; entity_id: string }> =>
      db.prepare("SELECT dedupe_key, source, kind, severity, status, entity_id FROM data_issues WHERE source = 'audit'").all() as never
    expect(issues()).toEqual([])

    const r = await dispatch(deps, lenient.senderId, 'setup.finish', undefined)
    expect(r).toMatchObject({ ok: true, data: { setupComplete: true } })
    expect(errors.join('\n')).toMatch(/setup\.finish changed stored data without an audit entry/)
    expect(issues()).toEqual([
      { dedupe_key: unauditedWriteKey('setup.finish'), source: 'audit', kind: 'unaudited_write', severity: 'error', status: 'open', entity_id: 'setup.finish' }
    ])
    expect(unauditedWriteKey('setup.finish')).toBe('unaudited_write:setup.finish')

    // The same channel again refreshes its issue instead of adding another.
    expect((await dispatch(deps, lenient.senderId, 'setup.finish', undefined)).ok).toBe(true)
    expect(issues()).toHaveLength(1)
    expect(n).toBe(2)
  })

  it('still returns the result when the data issue can’t be raised', async () => {
    const { db } = createTestDb()
    createTestIpc(db)
    clearHandlers()
    handle('setup.finish', (_req, ctx) => {
      ctx.db.prepare('INSERT INTO settings ("group", key, value) VALUES (?, ?, ?)').run('t', 'k', '1')
      ctx.db.exec('ALTER TABLE data_issues RENAME TO data_issues_gone')
      return { setupNeeded: false, setupComplete: true, signedIn: true, actor: ctx.actor, firmName: null }
    })
    const lenient = createTestIpc(db, { register: false, allowUnaudited: true })
    lenient.signInAs('partner')
    const errors: string[] = []
    const deps = { ...lenient.deps, onUnauditedWrite: undefined, log: { ...lenient.log, error: (m: string) => void errors.push(m) } }
    expect(await dispatch(deps, lenient.senderId, 'setup.finish', undefined)).toMatchObject({ ok: true })
    expect(errors).toHaveLength(2)
    expect(errors[1]).toMatch(/couldn’t be raised/)
  })

  it('is satisfied by a write that audits, or one that changes nothing', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    ipc.signInAs('partner')
    expect(await ipc.call('setup.finish', undefined)).toMatchObject({ ok: true })
    expect(ipc.auditCount()).toBe(1)
    expect(await ipc.call('setup.finish', undefined)).toMatchObject({ ok: true })
    expect(ipc.auditCount()).toBe(1)
  })

  it('leaves out the writes marked audited: false', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    expect(await ipc.call('appearance.set', { mode: 'day' })).toMatchObject({ ok: true })
    expect(await ipc.call('auth.signIn', { username: 'pat.partner', password: 'correct horse battery' })).toMatchObject({ ok: true })
    expect(ipc.auditCount()).toBe(0)
  })
})

describe('the database gate in dispatch', () => {
  interface GateCall {
    step: 'enter' | 'leave'
    channel: Channel
    senderId: number
    result?: Result<unknown>
  }

  /** A gate that writes down each question and lets every call run, unless `answer` gives one. */
  function recordingGate(answer: () => Result<unknown> | undefined = () => undefined): { gate: DispatchGate; calls: GateCall[] } {
    const calls: GateCall[] = []
    const gate: DispatchGate = {
      enter(channel, senderId) {
        calls.push({ step: 'enter', channel, senderId })
        return answer()
      },
      leave(channel, senderId, result) {
        calls.push({ step: 'leave', channel, senderId, result })
      }
    }
    return { gate, calls }
  }

  it('is asked before the database is fetched, and left after the call', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    const order: string[] = []
    const deps: RegistryDeps = {
      ...ipc.deps,
      getDb: () => {
        order.push('getDb')
        return db
      },
      gate: {
        enter: (channel, senderId) => {
          order.push(`enter ${channel} ${senderId}`)
          return undefined
        },
        leave: (channel) => void order.push(`leave ${channel}`)
      }
    }
    expect(await dispatch(deps, ipc.senderId, 'system.ping', undefined)).toMatchObject({ ok: true, data: { pong: true } })
    expect(order).toEqual([`enter system.ping ${ipc.senderId}`, 'getDb', 'leave system.ping'])
  })

  it('isn’t asked about a channel that isn’t in the contract', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    const { gate, calls } = recordingGate()
    expect(await dispatch({ ...ipc.deps, gate }, ipc.senderId, 'clients.dropEverything', {})).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(calls).toEqual([])
  })

  const answers: Array<[string, Result<unknown>]> = [
    ['a copy', ok({ setupNeeded: false, setupComplete: true, signedIn: false, actor: null, firmName: 'From the copy' })],
    ['a refusal', fail('unauthenticated', 'Sign in to carry on.')],
    ['a failed opening', fail('unavailable', 'The practice’s data couldn’t be opened.')]
  ]

  it.each(answers)('returns its answer (%s) with no handler run, no database touched and no leave', async (_name, answer) => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    clearHandlers()
    let ran = 0
    handle('auth.status', () => {
      ran++
      return { setupNeeded: false, setupComplete: true, signedIn: false, actor: null, firmName: null }
    })
    const prepare = vi.spyOn(db, 'prepare')
    const exec = vi.spyOn(db, 'exec')
    let fetched = 0
    const { gate, calls } = recordingGate(() => answer)
    const deps: RegistryDeps = {
      ...ipc.deps,
      getDb: () => {
        fetched++
        return db
      },
      gate
    }
    expect(await dispatch(deps, ipc.senderId, 'auth.status', undefined)).toBe(answer)
    expect(ran).toBe(0)
    expect(fetched).toBe(0)
    expect(prepare).not.toHaveBeenCalled()
    expect(exec).not.toHaveBeenCalled()
    expect(calls).toEqual([{ step: 'enter', channel: 'auth.status', senderId: ipc.senderId }])
  })

  const refusedWhenReadOnly = (Object.keys(CHANNELS) as Channel[]).filter((c) => CHANNELS[c].kind === 'write' && !CHANNELS[c].allowWhenReadOnly)

  /** A way a call can end, set up afresh for each run: the handlers, the deps' changes, the channel and whether to sign in. */
  interface Ending {
    name: string
    channel: Channel
    signIn: boolean
    readOnly?: boolean
    handlers?: () => void
  }

  const endings: Ending[] = [
    {
      name: 'a result',
      channel: 'system.ping',
      signIn: false,
      handlers: () => handle('system.ping', () => ({ pong: true as const, at: 'fixed' }))
    },
    { name: 'a refusal for want of a session', channel: 'setup.finish', signIn: false },
    { name: 'a channel with no handler', channel: 'system.ping', signIn: false, handlers: () => undefined },
    {
      name: 'a person-facing error',
      channel: 'system.ping',
      signIn: false,
      handlers: () =>
        handle('system.ping', () => {
          throw new UserFacingError('invalid', 'Enter a company number of 8 characters.', 'company_number')
        })
    },
    {
      name: 'an unexpected throw',
      channel: 'system.ping',
      signIn: false,
      handlers: () =>
        handle('system.ping', () => {
          throw new Error('the disk went away')
        })
    },
    ...(refusedWhenReadOnly.length > 0 ? [{ name: 'a read-only refusal', channel: refusedWhenReadOnly[0], signIn: true, readOnly: true }] : [])
  ]

  it.each(endings.map((e) => [e.name, e] as const))('runs the call as without a gate and is left once after %s', async (_name, ending) => {
    const run = async (gate?: DispatchGate): Promise<Result<unknown>> => {
      const { db } = createTestDb()
      const ipc = createTestIpc(db, { readOnly: ending.readOnly })
      if (ending.handlers) {
        clearHandlers()
        ending.handlers()
      }
      if (ending.signIn) ipc.signInAs('partner')
      return dispatch({ ...ipc.deps, gate }, ipc.senderId, ending.channel, {})
    }
    const without = await run()
    const { gate, calls } = recordingGate()
    const withGate = await run(gate)
    expect(withGate).toEqual(without)
    expect(calls.map((c) => c.step)).toEqual(['enter', 'leave'])
    expect(calls[1]).toEqual({ step: 'leave', channel: ending.channel, senderId: calls[0].senderId, result: withGate })
  })

  it('is left only once the handler has finished', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    clearHandlers()
    let finish!: () => void
    const finished = new Promise<void>((resolve) => (finish = resolve))
    handle('system.ping', async () => {
      await finished
      return { pong: true as const, at: 'later' }
    })
    const { gate, calls } = recordingGate()
    const call = dispatch({ ...ipc.deps, gate }, ipc.senderId, 'system.ping', undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls.map((c) => c.step)).toEqual(['enter'])
    finish()
    expect(await call).toEqual({ ok: true, data: { pong: true, at: 'later' } })
    expect(calls.map((c) => c.step)).toEqual(['enter', 'leave'])
  })

  it('answers internal when the gate throws on entry, logs why, and neither runs the handler nor leaves', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    clearHandlers()
    let ran = 0
    handle('system.ping', () => {
      ran++
      return { pong: true as const, at: '' }
    })
    const leave = vi.fn()
    const gate: DispatchGate = {
      enter: () => {
        throw new Error('the gate_detail_here broke')
      },
      leave
    }
    const r = await dispatch({ ...ipc.deps, gate }, ipc.senderId, 'system.ping', undefined)
    expect(r).toMatchObject({ ok: false, error: { code: 'internal' } })
    if (r.ok) throw new Error('expected a refusal')
    expect(r.error.message).not.toMatch(/gate_detail_here/)
    expect(ipc.log.lines.join('\n')).toMatch(/system\.ping failed at the database gate[\s\S]*gate_detail_here/)
    expect(ran).toBe(0)
    expect(leave).not.toHaveBeenCalled()
  })

  it('keeps the call’s answer when leaving throws, and logs it', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    clearHandlers()
    handle('system.ping', () => ({ pong: true as const, at: 'done' }))
    const leave = vi.fn(() => {
      throw new Error('the leave_detail_here broke')
    })
    const r = await dispatch({ ...ipc.deps, gate: { enter: () => undefined, leave } }, ipc.senderId, 'system.ping', undefined)
    expect(r).toEqual({ ok: true, data: { pong: true, at: 'done' } })
    expect(leave).toHaveBeenCalledTimes(1)
    expect(ipc.log.lines.join('\n')).toMatch(/couldn’t be left after system\.ping[\s\S]*leave_detail_here/)
  })
})

describe('the Mac’s alert sound for a refused action (P9.76c)', () => {
  const writesRefusedWhenReadOnly = (Object.keys(CHANNELS) as Channel[]).filter((c) => CHANNELS[c].kind === 'write' && !CHANNELS[c].allowWhenReadOnly)

  /** The test IPC's deps with a beep that records each sound, on the given platform. */
  function withBeep(deps: RegistryDeps, platform: NodeJS.Platform): { deps: RegistryDeps; beeps: string[] } {
    const beeps: string[] = []
    return { deps: { ...deps, platform, beep: () => void beeps.push('beep') }, beeps }
  }

  /** A public channel whose handler throws a person-facing error with this code. */
  function throwing(code: 'forbidden' | 'read_only' | 'invalid' | 'not_found' | 'conflict'): void {
    clearHandlers()
    handle('system.ping', () => {
      throw new UserFacingError(code, `Refused: ${code}.`)
    })
  }

  it('on a Mac sounds once when a handler refuses with forbidden or read_only, and the answer is unchanged', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    const { deps, beeps } = withBeep(ipc.deps, 'darwin')
    for (const code of ['forbidden', 'read_only'] as const) {
      throwing(code)
      beeps.length = 0
      expect(await dispatch(deps, ipc.senderId, 'system.ping', undefined)).toEqual({ ok: false, error: { code, message: `Refused: ${code}.` } })
      expect(beeps, code).toEqual(['beep'])
    }
  })

  it('on a Mac sounds once when a staff member opens Security', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    ipc.signInAs('staff')
    const { deps, beeps } = withBeep(ipc.deps, 'darwin')
    expect(await dispatch(deps, ipc.senderId, 'security.overview', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(beeps).toEqual(['beep'])
  })

  it('on a Mac sounds once when a write is refused because the licence made the app read-only', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db, { readOnly: true })
    ipc.signInAs('partner')
    const { deps, beeps } = withBeep(ipc.deps, 'darwin')
    expect(await dispatch(deps, ipc.senderId, writesRefusedWhenReadOnly[0], {})).toMatchObject({ ok: false, error: { code: 'read_only' } })
    expect(beeps).toEqual(['beep'])
  })

  it('on a Mac plays it before the answer goes back', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    throwing('forbidden')
    const order: string[] = []
    const deps: RegistryDeps = {
      ...ipc.deps,
      platform: 'darwin',
      // Finishes on a macrotask, as the real beep (which first awaits import('electron')) may: only an awaited beep
      // comes before the answer (P9.76m, pass 361).
      beep: () =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            order.push('beep')
            resolve()
          }, 0)
        )
    }
    await dispatch(deps, ipc.senderId, 'system.ping', undefined).then(() => order.push('answer'))
    expect(order).toEqual(['beep', 'answer'])
  })

  it('on a Mac is silent for every other answer: invalid, not found, conflict, internal, signed out, and success', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    const { deps, beeps } = withBeep(ipc.deps, 'darwin')
    for (const code of ['invalid', 'not_found', 'conflict'] as const) {
      throwing(code)
      expect(await dispatch(deps, ipc.senderId, 'system.ping', undefined)).toMatchObject({ ok: false, error: { code } })
    }
    clearHandlers()
    handle('system.ping', () => {
      throw new Error('boom')
    })
    expect(await dispatch(deps, ipc.senderId, 'system.ping', undefined)).toMatchObject({ ok: false, error: { code: 'internal' } })
    clearHandlers()
    handle('system.ping', () => ({ pong: true, at: 'now' }) as never)
    expect(await dispatch(deps, ipc.senderId, 'system.ping', undefined)).toMatchObject({ ok: true })
    expect(await dispatch(deps, ipc.senderId, 'clients.dropEverything', {})).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(await dispatch(deps, ipc.senderId, 'setup.finish', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    expect(beeps).toEqual([])
  })

  it('keeps the answer when the sound can’t be played, and logs why', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    throwing('forbidden')
    const deps: RegistryDeps = {
      ...ipc.deps,
      platform: 'darwin',
      beep: () => {
        throw new Error('no sound')
      }
    }
    expect(await dispatch(deps, ipc.senderId, 'system.ping', undefined)).toEqual({ ok: false, error: { code: 'forbidden', message: 'Refused: forbidden.' } })
    expect(ipc.log.lines.some((l) => l.includes('The alert sound for a refused action couldn’t be played'))).toBe(true)
  })

  it('on Windows never sounds: forbidden, read_only from a handler, and the licence’s read-only refusal answer as before', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db, { readOnly: true })
    ipc.signInAs('partner')
    const { deps, beeps } = withBeep(ipc.deps, 'win32')
    for (const code of ['forbidden', 'read_only'] as const) {
      throwing(code)
      expect(await dispatch(deps, ipc.senderId, 'system.ping', undefined)).toEqual(await dispatch(ipc.deps, ipc.senderId, 'system.ping', undefined))
    }
    const write = writesRefusedWhenReadOnly[0]
    expect(await dispatch(deps, ipc.senderId, write, {})).toEqual(await dispatch(ipc.deps, ipc.senderId, write, {}))
    expect(beeps).toEqual([])
  })

  it('in the app, plays Electron’s shell.beep only on this process’s platform', () => {
    const deps = defaultRegistryDeps()
    expect(deps.platform).toBe(process.platform)
    expect(typeof deps.beep).toBe('function')
  })
})
