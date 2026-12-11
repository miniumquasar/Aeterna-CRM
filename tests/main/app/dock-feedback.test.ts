/**
 * P9.71f (OD-142, the catalogue's M-090 and M-094): on a Mac the Dock icon shows a progress bar while a backup, the
 * HMRC sync or the Companies House check runs, bounces once when a backup ends with the app in the background, and
 * carries the unread count, cleared when a session ends. The events go through the real events.ts emit and tapEvents;
 * the app and the window are stand-ins that record each call. Off a Mac the tap is never taken and the app never
 * read, so the Windows taskbar shows no progress and no badge, as today.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { badgeCount, installDockFeedback, progressValue, type DockFeedbackApp, type DockFeedbackWindow } from '@main/app/dock-feedback'
import { emit, tapEvents } from '@main/events'
import { createMemoryLogger, log, setAppLogger } from '@main/app/logger'

/** An app that records its badge and bounces; `active` says whether it is in front. */
function fakeApp(o: { active?: boolean } = {}): DockFeedbackApp & { calls: string[]; active: boolean } {
  const calls: string[] = []
  const app = {
    calls,
    active: o.active ?? false,
    isActive: () => app.active,
    setBadgeCount: (count?: number) => {
      calls.push(`badge ${count}`)
      return true
    },
    dock: {
      bounce: (type?: 'critical' | 'informational') => {
        calls.push(`bounce ${type}`)
        return 1
      }
    }
  }
  return app
}

/** A main window that records its progress bar. */
function fakeWindow(o: { destroyed?: boolean } = {}): DockFeedbackWindow & { bars: number[] } {
  const bars: number[] = []
  return { bars, isDestroyed: () => o.destroyed ?? false, setProgressBar: (progress: number) => void bars.push(progress) }
}

const stops: Array<() => void> = []
afterEach(() => {
  while (stops.length) stops.pop()!()
})

/** Installs on a Mac with the real tap, stopped after the test. */
function installMac(app: DockFeedbackApp, win: DockFeedbackWindow | null, onSessionEnded?: (listener: () => void) => void): void {
  stops.push(installDockFeedback({ tap: tapEvents, getWindow: () => win, app, platform: 'darwin', ...(onSessionEnded ? { onSessionEnded } : {}) }))
}

describe('the progress bar’s value (progressValue)', () => {
  it('is done of total, kept between 0 and 1', () => {
    expect(progressValue(0, 4)).toBe(0)
    expect(progressValue(1, 4)).toBe(0.25)
    expect(progressValue(4, 4)).toBe(1)
    expect(progressValue(5, 4)).toBe(1)
    expect(progressValue(-1, 4)).toBe(0)
  })

  it('is indeterminate (2) with no total yet', () => {
    expect(progressValue(0, 0)).toBe(2)
    expect(progressValue(3, 0)).toBe(2)
    expect(progressValue(1, Number.NaN)).toBe(2)
    expect(progressValue(Number.NaN, 4)).toBe(2)
  })
})

describe('the badge’s number (badgeCount)', () => {
  it('is a whole count, never below 0, and 0 for anything that isn’t a number', () => {
    expect(badgeCount(3)).toBe(3)
    expect(badgeCount(2.7)).toBe(2)
    expect(badgeCount(0)).toBe(0)
    expect(badgeCount(-4)).toBe(0)
    expect(badgeCount(Number.POSITIVE_INFINITY)).toBe(0)
    expect(badgeCount('5')).toBe(0)
    expect(badgeCount(undefined)).toBe(0)
  })
})

describe('the Dock icon on a Mac (installDockFeedback)', () => {
  it('shows a backup’s progress, clears it when the backup ends, and bounces once with the app in the background', () => {
    const app = fakeApp({ active: false })
    const win = fakeWindow()
    installMac(app, win)
    emit('backup.progressed', { activity: 'backup', stage: 'Copying', done: 0, total: 0 })
    emit('backup.progressed', { activity: 'backup', stage: 'Copying', done: 1, total: 4 })
    emit('backup.progressed', { activity: 'backup', stage: 'Copying', done: 4, total: 4 })
    expect(app.calls).toEqual([])
    emit('backup.progressed', null)
    expect(win.bars).toEqual([2, 0.25, 1, -1])
    expect(app.calls).toEqual(['bounce informational'])
    // A second end with nothing running neither bounces again nor draws anything new.
    emit('backup.progressed', null)
    expect(app.calls).toEqual(['bounce informational'])
    expect(win.bars).toEqual([2, 0.25, 1, -1])
  })

  it('bounces for a test, a restore and a tidy as for a backup', () => {
    for (const activity of ['test', 'restore', 'tidy'] as const) {
      const app = fakeApp({ active: false })
      installMac(app, fakeWindow())
      emit('backup.progressed', { activity, stage: 'Working', done: 1, total: 2 })
      emit('backup.progressed', null)
      expect(app.calls).toEqual(['bounce informational'])
      stops.pop()!()
    }
  })

  it('doesn’t bounce when the backup ends with the app in front', () => {
    const app = fakeApp({ active: true })
    const win = fakeWindow()
    installMac(app, win)
    emit('backup.progressed', { activity: 'backup', stage: 'Copying', done: 2, total: 4 })
    emit('backup.progressed', null)
    expect(win.bars).toEqual([0.5, -1])
    expect(app.calls).toEqual([])
  })

  it('shows the HMRC sync and the Companies House check without a bounce', () => {
    const app = fakeApp({ active: false })
    const win = fakeWindow()
    installMac(app, win)
    emit('hmrcSync.progressed', { done: 3, total: 12 })
    emit('hmrcSync.progressed', null)
    emit('companiesHouse.checkProgressed', { done: 0, total: 0 })
    emit('companiesHouse.checkProgressed', { done: 5, total: 10 })
    emit('companiesHouse.checkProgressed', null)
    expect(win.bars).toEqual([0.25, -1, 2, 0.5, -1])
    expect(app.calls).toEqual([])
  })

  it('with two running shows the one that moved last, and clears the bar only when the last ends', () => {
    const app = fakeApp({ active: false })
    const win = fakeWindow()
    installMac(app, win)
    emit('hmrcSync.progressed', { done: 1, total: 10 })
    emit('backup.progressed', { activity: 'backup', stage: 'Copying', done: 1, total: 2 })
    emit('hmrcSync.progressed', { done: 2, total: 10 })
    // The backup ends: the sync's latest value is shown again, not a cleared bar, and the icon bounces.
    emit('backup.progressed', null)
    emit('hmrcSync.progressed', null)
    expect(win.bars).toEqual([0.1, 0.5, 0.2, 0.2, -1])
    expect(app.calls).toEqual(['bounce informational'])
  })

  it('draws nothing with no window, or one that has gone, and carries on', () => {
    const app = fakeApp({ active: false })
    installMac(app, null)
    emit('backup.progressed', { activity: 'backup', stage: 'Copying', done: 1, total: 2 })
    emit('backup.progressed', null)
    expect(app.calls).toEqual(['bounce informational'])
    stops.pop()!()
    const gone = fakeWindow({ destroyed: true })
    installMac(fakeApp(), gone)
    emit('hmrcSync.progressed', { done: 1, total: 2 })
    expect(gone.bars).toEqual([])
  })

  it('puts the unread count on the icon as a number, and clears it when the session ends', () => {
    const app = fakeApp()
    installMac(app, fakeWindow())
    emit('notifications.changed', { unread: 4 })
    emit('notifications.changed', { unread: 0 })
    emit('notifications.changed', { unread: 7 })
    emit('session.ended', { reason: 'idle' })
    expect(app.calls).toEqual(['badge 4', 'badge 0', 'badge 7', 'badge 0'])
  })

  it('clears the count at every other ending of a session too, a sign-out from the menu among them', () => {
    const app = fakeApp()
    const ended: { listener: (() => void) | null } = { listener: null }
    installMac(app, fakeWindow(), (listener) => {
      ended.listener = listener
    })
    emit('notifications.changed', { unread: 2 })
    expect(ended.listener).not.toBeNull()
    ended.listener?.()
    expect(app.calls).toEqual(['badge 2', 'badge 0'])
  })

  it('pays no attention to any other event', () => {
    const app = fakeApp({ active: false })
    const win = fakeWindow()
    installMac(app, win)
    emit('backup.changed', { at: '2026-12-11T10:00:00.000Z' })
    emit('system.statusChanged', { at: '2026-12-11T10:00:00.000Z' })
    emit('menu.goTo', { route: 'home' })
    expect(app.calls).toEqual([])
    expect(win.bars).toEqual([])
  })

  it('logs a Dock that refuses, and never lets the failure out of the emit', () => {
    const before = log()
    const memory = createMemoryLogger()
    setAppLogger(memory)
    try {
      const app = fakeApp()
      app.setBadgeCount = () => {
        throw new Error('no Dock')
      }
      installMac(app, fakeWindow())
      expect(() => emit('notifications.changed', { unread: 1 })).not.toThrow()
      expect(memory.lines).toHaveLength(1)
      expect(memory.lines[0]).toMatch(/ WARN The Dock icon couldn’t show “notifications\.changed”\. Error: no Dock/)
    } finally {
      setAppLogger(before)
    }
  })

  it('stops following the events when told to', () => {
    const app = fakeApp()
    const stop = installDockFeedback({ tap: tapEvents, getWindow: () => null, app, platform: 'darwin' })
    stop()
    emit('notifications.changed', { unread: 3 })
    expect(app.calls).toEqual([])
  })
})

describe('the Dock icon off a Mac', () => {
  it.each(['win32', 'linux'] as const)('on %s never takes the tap, never reads the app and listens for no session end', (platform) => {
    const app = {
      isActive: (): never => {
        throw new Error('isActive was called')
      },
      setBadgeCount: (): never => {
        throw new Error('setBadgeCount was called')
      },
      get dock(): never {
        throw new Error('app.dock was read')
      }
    }
    const win = fakeWindow()
    let tapped = 0
    let sessionListeners = 0
    const stop = installDockFeedback({
      tap: () => {
        tapped += 1
        return () => undefined
      },
      getWindow: () => win,
      app,
      onSessionEnded: () => {
        sessionListeners += 1
      },
      platform
    })
    expect(tapped).toBe(0)
    expect(sessionListeners).toBe(0)
    // Nothing follows the events, so the taskbar's progress and badge stay as they are today.
    expect(() => {
      emit('backup.progressed', { activity: 'backup', stage: 'Copying', done: 1, total: 2 })
      emit('backup.progressed', null)
      emit('notifications.changed', { unread: 5 })
    }).not.toThrow()
    expect(win.bars).toEqual([])
    expect(() => stop()).not.toThrow()
  })
})

describe('the Dock feedback wiring in start-up step 8', () => {
  /** The body of `runner.run(8, …)` in the main process's start-up. */
  function stepEight(): ts.Block {
    const file = resolve('src/main/index.ts')
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    let body: ts.Block | undefined
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'run' && node.arguments.length >= 3) {
        const [n, , step] = node.arguments
        if (ts.isNumericLiteral(n) && n.text === '8' && (ts.isArrowFunction(step) || ts.isFunctionExpression(step)) && ts.isBlock(step.body)) body = step.body
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    if (!body) throw new Error('Start-up step 8 was not found in src/main/index.ts.')
    return body
  }

  it('installs it once, straight after setEventTarget, with the real tap, the main window, the app and the session-end listeners', () => {
    const statements = stepEight().statements.map((s) => s.getText())
    const target = statements.findIndex((s) => s.startsWith('setEventTarget('))
    expect(target).toBeGreaterThanOrEqual(0)
    expect(statements[target + 1]).toBe(
      "installDockFeedback({ tap: tapEvents, getWindow: getMainWindow, app, onSessionEnded: (cleared) => onSessionEnd('app.dockBadge', cleared) })"
    )
    expect(statements.filter((s) => s.includes('installDockFeedback('))).toHaveLength(1)
  })
})
