/**
 * P9.71r (pass 357, review 2, A2-CA2-1): on a Mac the Dock icon carries the unread count from the moment someone
 * signs in. P9.71f's badge follows 'notifications.changed', which nothing sent at sign-in, so a person who signed in
 * with unread notifications saw them on the bell and no number on the icon. Every sign-in now sends the person's
 * count on a Mac (ipc/auth.ts bindNewSession). The sign-in goes through the real auth.signIn and registry; the Dock
 * feedback is fed exactly the events that sign-in emitted, with no 'notifications.changed' before them. Off a Mac
 * the same sign-in emits nothing, as today, and the badge is never set. Made-up people only.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { installDockFeedback, type DockFeedbackApp } from '@main/app/dock-feedback'
import type { EventName } from '@shared/ipc/events'
import { onSessionEnd } from '@main/ipc/context'
import * as notifications from '@main/records/insights/notifications'
import { practice, useCheapHashes, type Practice } from '../auth/helpers'

type NotificationsModule = typeof notifications

vi.mock('@main/records/insights/notifications', async (importOriginal) => {
  const real = await importOriginal<NotificationsModule>()
  return { ...real, notificationCounts: vi.fn(real.notificationCounts) }
})

useCheapHashes()

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
function onPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { ...realPlatform, value: platform })
}
let realCounts: typeof notifications.notificationCounts
beforeAll(async () => {
  realCounts = (await vi.importActual<NotificationsModule>('@main/records/insights/notifications')).notificationCounts
})
afterEach(() => {
  Object.defineProperty(process, 'platform', realPlatform)
  vi.mocked(notifications.notificationCounts).mockClear()
  vi.mocked(notifications.notificationCounts).mockImplementation(realCounts)
})

/** An app that records each badge it is given. */
function fakeApp(): DockFeedbackApp & { badges: number[] } {
  const badges: number[] = []
  return { badges, isActive: () => true, setBadgeCount: (count?: number) => (badges.push(count ?? 0), true), dock: { bounce: () => 0 } }
}

/**
 * The Dock feedback on `platform`, fed the events the practice's window emitted from `from` on, and told of every
 * ending of a session through the real session-end listeners (ipc/context.ts), as index.ts wires it.
 */
function dockOn(platform: NodeJS.Platform, app: DockFeedbackApp): (p: Practice, from: number) => void {
  let listener: ((event: EventName, payload: unknown) => void) | null = null
  installDockFeedback({
    tap: (l) => {
      listener = l
      return () => undefined
    },
    getWindow: () => null,
    app,
    onSessionEnded: (cleared) => onSessionEnd('test.dockBadge', cleared),
    platform
  })
  return (p, from) => {
    for (const { event, payload } of p.ipc.events.slice(from)) listener?.(event as EventName, payload)
  }
}

/** `n` unread notifications for the person, and one already read. */
function unreadFor(p: Practice, userId: number, n: number): void {
  const add = p.db.prepare("INSERT INTO notifications (recipient_id, kind, severity, title, read_at) VALUES (?, 'deadlines.due', 'warning', ?, ?)")
  for (let i = 1; i <= n; i++) add.run(userId, `Made-up deadline ${i} due`, null)
  add.run(userId, 'Made-up deadline already seen', '2026-10-19T09:00:00.000Z')
}

describe('the Dock icon’s unread count at sign-in, on a Mac (P9.71r)', () => {
  it('shows the person’s unread count as soon as they sign in, with no change to set it off', async () => {
    onPlatform('darwin')
    const p = practice()
    unreadFor(p, p.users.staff.id, 3)
    const app = fakeApp()
    const feed = dockOn('darwin', app)
    expect(p.ipc.events.filter((e) => e.event === 'notifications.changed')).toEqual([])
    await p.signIn('staff')
    expect(p.ipc.events).toEqual([{ event: 'notifications.changed', payload: { unread: 3 } }])
    feed(p, 0)
    expect(app.badges).toEqual([3])
  })

  it('shows it again after an idle sign-out and a fresh sign-in', async () => {
    onPlatform('darwin')
    const p = practice()
    unreadFor(p, p.users.staff.id, 3)
    const app = fakeApp()
    const feed = dockOn('darwin', app)
    await p.signIn('staff')
    feed(p, 0)
    const after = p.ipc.events.length
    await p.ipc.ok('auth.signOut', { reason: 'idle' })
    await p.signIn('staff')
    feed(p, after)
    expect(app.badges).toEqual([3, 0, 3])
  })

  it('sends 0 for someone with nothing unread, so no number is left from before', async () => {
    onPlatform('darwin')
    const p = practice()
    unreadFor(p, p.users.staff.id, 0)
    await p.signIn('staff')
    expect(p.ipc.events).toEqual([{ event: 'notifications.changed', payload: { unread: 0 } }])
  })

  it('logs a count that can’t be read, and the sign-in still succeeds', async () => {
    onPlatform('darwin')
    const p = practice()
    vi.mocked(notifications.notificationCounts).mockImplementation(() => {
      throw new Error('made-up failure')
    })
    await p.signIn('staff')
    expect(p.ipc.events).toEqual([])
    expect(p.ipc.log.lines.some((l) => l.includes('The unread count for the Dock icon couldn’t be read at sign-in'))).toBe(true)
    expect(await p.ipc.ok('auth.status', undefined)).toMatchObject({ actor: { id: p.users.staff.id } })
  })
})

describe('off a Mac (P9.71r)', () => {
  it.each(['win32', 'linux'] as const)('on %s the sign-in sends no event, as before, and no badge is set', async (platform) => {
    onPlatform(platform)
    const p = practice()
    unreadFor(p, p.users.staff.id, 3)
    const app = fakeApp()
    const feed = dockOn(platform, app)
    await p.signIn('staff')
    expect(p.ipc.events).toEqual([])
    expect(vi.mocked(notifications.notificationCounts)).not.toHaveBeenCalled()
    feed(p, 0)
    expect(app.badges).toEqual([])
  })
})
