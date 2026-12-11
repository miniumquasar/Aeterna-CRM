/**
 * P9.71j (OD-142, the catalogue's M-072): on a Mac, each time the app comes back to the front, at most once a minute,
 * a network folder's strict lease is read again at once and 'system.statusChanged' is sent; nothing listens for the
 * app going to the back (OD-139). Off a Mac nothing is listened for. A fake app (an EventEmitter) stands in for
 * Electron's, and a clock the test moves stands in for the time.
 */
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { ACTIVE_REFRESH_MS, followAppActive, type AppActiveDeps } from '@main/app/app-active'
import { createMemoryLogger } from '@main/app/logger'

/** Deps that record each lease check and each status event, on a clock the test sets. */
function deps(o: { lease?: 'held' | 'lost' | 'none' | 'throws' } = {}): AppActiveDeps & { calls: string[]; clock: { ms: number }; memory: ReturnType<typeof createMemoryLogger> } {
  const calls: string[] = []
  const clock = { ms: Date.parse('2026-12-11T09:00:00.000Z') }
  const memory = createMemoryLogger()
  const lease = o.lease ?? 'none'
  return {
    calls,
    clock,
    memory,
    log: memory,
    now: () => new Date(clock.ms),
    leaseCheck:
      lease === 'none'
        ? null
        : (when) => {
            calls.push(`lease ${when}`)
            if (lease === 'throws') throw new Error('share gone')
            return lease === 'held'
          },
    emit: (event, payload) => void calls.push(`${event} ${payload.at}`)
  }
}

describe('refreshing when the Mac app comes back to the front (followAppActive)', () => {
  it('on a Mac checks the strict lease, then refreshes the status, the first time at once', () => {
    const app = new EventEmitter()
    const d = deps({ lease: 'held' })
    followAppActive(app, d, 'darwin')
    app.emit('did-become-active')
    expect(d.calls).toEqual(['lease on coming back to the front', 'system.statusChanged 2026-12-11T09:00:00.000Z'])
    expect(d.memory.lines).toHaveLength(1)
    expect(d.memory.lines[0]).toMatch(/ INFO The network folder’s lease was read again on coming back to the front: this PC still holds it\./)
  })

  it('at most once a minute, however often the app comes back', () => {
    const app = new EventEmitter()
    const d = deps({ lease: 'held' })
    followAppActive(app, d, 'darwin')
    app.emit('did-become-active')
    d.clock.ms += 10_000
    app.emit('did-become-active')
    d.clock.ms += ACTIVE_REFRESH_MS - 10_001
    app.emit('did-become-active')
    expect(d.calls).toHaveLength(2)
    d.clock.ms += 1
    app.emit('did-become-active')
    expect(ACTIVE_REFRESH_MS).toBe(60_000)
    expect(d.calls).toEqual([
      'lease on coming back to the front',
      'system.statusChanged 2026-12-11T09:00:00.000Z',
      'lease on coming back to the front',
      'system.statusChanged 2026-12-11T09:01:00.000Z'
    ])
  })

  it('refreshes again at once when the clock has gone back', () => {
    const app = new EventEmitter()
    const d = deps()
    followAppActive(app, d, 'darwin')
    app.emit('did-become-active')
    d.clock.ms -= 5_000
    app.emit('did-become-active')
    expect(d.calls).toEqual(['system.statusChanged 2026-12-11T09:00:00.000Z', 'system.statusChanged 2026-12-11T08:59:55.000Z'])
  })

  it('with today’s lease checks no lease, and only refreshes the status', () => {
    const app = new EventEmitter()
    const d = deps({ lease: 'none' })
    followAppActive(app, d, 'darwin')
    app.emit('did-become-active')
    expect(d.calls).toEqual(['system.statusChanged 2026-12-11T09:00:00.000Z'])
    expect(d.memory.lines).toEqual([])
  })

  it('says when the lease was found lost, and still refreshes the status (the lease gate has closed the data)', () => {
    const app = new EventEmitter()
    const d = deps({ lease: 'lost' })
    followAppActive(app, d, 'darwin')
    app.emit('did-become-active')
    expect(d.calls).toEqual(['lease on coming back to the front', 'system.statusChanged 2026-12-11T09:00:00.000Z'])
    expect(d.memory.lines[0]).toMatch(/ INFO The network folder’s lease was read again on coming back to the front: this PC no longer holds it\./)
  })

  it('logs a refresh that fails, and never throws out of the listener', () => {
    const app = new EventEmitter()
    const d = deps({ lease: 'throws' })
    followAppActive(app, d, 'darwin')
    expect(() => app.emit('did-become-active')).not.toThrow()
    expect(d.memory.lines).toHaveLength(1)
    expect(d.memory.lines[0]).toMatch(/ WARN The app couldn’t refresh on coming back to the front\. Error: share gone/)
  })

  it('listens for the app coming to the front only, never for it going to the back (OD-139)', () => {
    const app = new EventEmitter()
    followAppActive(app, deps(), 'darwin')
    expect(app.eventNames()).toEqual(['did-become-active'])
    expect(app.listenerCount('did-become-active')).toBe(1)
  })

  it.each(['win32', 'linux'] as const)('on %s registers no listener', (platform) => {
    const app = new EventEmitter()
    const d = deps({ lease: 'held' })
    followAppActive(app, d, platform)
    expect(app.eventNames()).toEqual([])
    app.emit('did-become-active')
    expect(d.calls).toEqual([])
  })
})

describe('the wiring in start-up step 9', () => {
  /** The body of `runner.run(9, …)` in the main process's start-up. */
  function stepNine(): ts.Block {
    const file = resolve('src/main/index.ts')
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    let body: ts.Block | undefined
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'run' && node.arguments.length >= 3) {
        const [n, , step] = node.arguments
        if (ts.isNumericLiteral(n) && n.text === '9' && (ts.isArrowFunction(step) || ts.isFunctionExpression(step)) && ts.isBlock(step.body)) body = step.body
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    if (!body) throw new Error('Start-up step 9 was not found in src/main/index.ts.')
    return body
  }

  it('follows the app coming to the front once, with the strict lease’s check, before the jobs start', () => {
    const statements = stepNine().statements.map((s) => s.getText())
    const lease = statements.findIndex((s) => s.startsWith('const leaseHeldNow = strictLeaseCheckNow()'))
    const follow = statements.findIndex((s) => s.startsWith('followAppActive('))
    const jobs = statements.findIndex((s) => s.startsWith('if (autoClose)'))
    expect(lease).toBeGreaterThanOrEqual(0)
    expect(follow).toBeGreaterThan(lease)
    expect(jobs).toBeGreaterThan(follow)
    expect(statements[follow]).toBe("followAppActive(app, { leaseCheck: leaseHeldNow, emit, now: () => new Date(), log: log().child('lease') })")
    expect(statements.filter((s) => s.includes('followAppActive('))).toHaveLength(1)
  })
})
