/**
 * The notifier (services/notifier.ts): what was raised reaches the signed-in
 * person — the bell's count, a toast each — and the desktop only when the
 * app isn't in front and neither the practice nor the person has turned
 * that off; one desktop notification for many; nothing for anyone else, and
 * nothing at all when nobody is signed in.
 *
 * P9.76a: each desktop notice carries its severity (the one for many the
 * most severe of them), and Electron's part (desktopNotices), driven here
 * with stand-ins, is quiet unless 'danger' on a Mac, leaves one start-up
 * notice when macOS doesn't show one, and takes the front on a click; on
 * Windows the options are exactly { title, body } and the click path as it was.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '@shared/domain/roles'
import { createMemoryLogger } from '@main/app/logger'
import { NOTIFICATIONS_MISSING_NOTICE, resetNotificationsMissing } from '@main/app/mac-notify'
import { clearStartupNotices, startupNotices } from '@main/app/notices'
import type { Emit } from '@main/events'
import { notify } from '@main/access/notify'
import {
  desktopNotices,
  notifierTick,
  resetNotifier,
  setNotifierPlatform,
  type DesktopNotice,
  type DesktopNotificationHandle,
  type FocusableWindow,
  type NotifierPlatform
} from '@main/services/notifier'
import { local, manager, partner, practice, staff, NOW, type Practice } from './helpers'

interface Fake extends NotifierPlatform {
  person: Actor | null
  focused: boolean
  shown: DesktopNotice[]
  focusedApp: number
}

function fakePlatform(): Fake {
  const fake: Fake = {
    person: partner,
    focused: false,
    shown: [],
    focusedApp: 0,
    signedIn: () => fake.person,
    isFocused: () => fake.focused,
    showDesktop(n) {
      fake.shown.push(n)
      return true
    },
    focusApp: () => {
      fake.focusedApp += 1
    }
  }
  return fake
}

let fake: Fake
let p: Practice
let events: Array<{ event: string; payload: unknown }>

const tick = (): Promise<void> => {
  const emit: Emit = (event, payload) => void events.push({ event, payload })
  return notifierTick({ db: p.db, log: createMemoryLogger(), now: () => NOW, emit })
}

beforeEach(() => {
  fake = fakePlatform()
  setNotifierPlatform(fake)
  resetNotifier()
  p = practice()
  events = []
})

afterEach(() => setNotifierPlatform(null))

describe('the notifier', () => {
  it('tells nobody anything while nobody is signed in', async () => {
    const gamma = await p.client('Gamma Ltd')
    p.deadline(gamma, 'vat_return', -2)
    fake.person = null
    await tick()
    expect(events).toEqual([])
    expect(fake.shown).toEqual([])
    // The notification itself was still raised, for when someone signs in.
    expect(await p.ok('partner', 'notifications.count', undefined)).toMatchObject({ open: 1 })
  })

  it('tells the window, and the desktop when the app isn’t in front', async () => {
    const gamma = await p.client('Gamma Ltd')
    p.deadline(gamma, 'vat_return', -2)
    await tick()
    expect(events).toMatchObject([
      { event: 'notifications.changed', payload: { unread: 1 } },
      { event: 'notifications.raised', payload: { open: 1, unread: 1, urgent: 1, items: [{ kind: 'deadlines.overdue', title: 'VAT return overdue: Gamma Ltd', route: 'clientFile' }] } }
    ])
    expect(fake.shown).toMatchObject([{ title: 'VAT return overdue: Gamma Ltd', body: expect.stringMatching(/\. It was due on /), severity: 'danger', onClick: expect.any(Function) }])
    // Clicking the desktop notification brings the app forward on the list.
    fake.shown[0].onClick?.()
    expect(fake.focusedApp).toBe(1)
    expect(events.at(-1)).toMatchObject({ event: 'notifications.openRequested' })
  })

  it('says nothing to someone else’s window', async () => {
    const alpha = await p.client('Alpha Ltd', { assignedToId: staff.id })
    p.deadline(alpha, 'vat_return', 3)
    fake.person = manager
    await tick()
    expect(events).toEqual([])
    expect(fake.shown).toEqual([])
    expect(await p.ok('staff', 'notifications.count', undefined)).toMatchObject({ open: 1 })
  })

  it('shows nothing on the desktop when the app is in front, or desktop notifications are off', async () => {
    const gamma = await p.client('Gamma Ltd')
    p.deadline(gamma, 'vat_return', -2)
    fake.focused = true
    await tick()
    p.deadline(gamma, 'vat_return', -3)
    fake.focused = false
    await p.ok('partner', 'notifications.saveSettings', { personal: { desktop: false } })
    await tick()
    p.deadline(gamma, 'vat_return', -4)
    await p.ok('partner', 'notifications.saveSettings', { personal: { desktop: true }, practice: { desktop: false } })
    await tick()
    expect(fake.shown).toEqual([])
    expect(events.filter((e) => e.event === 'notifications.raised')).toHaveLength(3)
  })

  it('shows many as one desktop notification', async () => {
    const gamma = await p.client('Gamma Ltd')
    for (const d of [-1, -2, -3, -4]) p.deadline(gamma, 'vat_return', d)
    await tick()
    // Four new deadlines (not more than five) come one by one in the app, as one on the desktop.
    expect(fake.shown).toEqual([
      { title: '4 new notifications', body: expect.stringMatching(/, and 3 more\. Open AETERNA CRM to go through them\.$/), severity: 'danger', onClick: expect.any(Function) }
    ])
    expect(events.find((e) => e.event === 'notifications.raised')).toMatchObject({ payload: { open: 4, items: expect.any(Array) } })
  })

  it('gives each desktop notice its severity, and the one for many the most severe of them', async () => {
    const gamma = await p.client('Gamma Ltd')
    p.deadline(gamma, 'vat_return', 3)
    p.deadline(gamma, 'vat_return', -2)
    await tick()
    expect(fake.shown.map((n) => [n.title, n.severity])).toEqual([
      ['VAT return due in 3 days: Gamma Ltd', 'warning'],
      ['VAT return overdue: Gamma Ltd', 'danger']
    ])
    // Four due soon: the one notice is a warning.
    const beta = await p.client('Beta Ltd')
    fake.shown = []
    for (const d of [3, 4, 5, 6]) p.deadline(beta, 'vat_return', d)
    await tick()
    expect(fake.shown).toMatchObject([{ title: '4 new notifications', severity: 'warning' }])
    // Three due soon and one overdue, in any order: the one notice is a danger one.
    const delta = await p.client('Delta Ltd')
    fake.shown = []
    for (const d of [3, -1, 4, 5]) p.deadline(delta, 'vat_return', d)
    await tick()
    expect(fake.shown).toMatchObject([{ title: '4 new notifications', severity: 'danger' }])
  })

  it('announces what another domain raised since the last tick, but never the licence on the desktop', async () => {
    await tick()
    const later = new Date(NOW.getTime() + 60_000)
    notify(p.db, { audience: 'managers', kind: 'backup.failed', severity: 'danger', title: 'The automatic backup didn’t work', subjectKey: 'backup:automatic', route: 'settings', routeParams: { section: 'backups' } }, later)
    notify(p.db, { audience: 'managers', kind: 'licence.reminder', severity: 'info', title: 'The licence ends in 12 days', dedupeKey: 'licence:x', route: 'licence' }, later)
    notify(p.db, { recipientId: staff.id, kind: 'comms.followUpDue', severity: 'info', title: 'Follow up Alpha Ltd', subjectKey: 'followup:1', route: 'communications' }, later)
    const emit: Emit = (event, payload) => void events.push({ event, payload })
    await notifierTick({ db: p.db, log: createMemoryLogger(), now: () => new Date(later.getTime() + 1000), emit })
    expect(events.find((e) => e.event === 'notifications.raised')).toMatchObject({ payload: { open: 2, items: [{ kind: 'licence.reminder' }, { kind: 'backup.failed' }] } })
    expect(fake.shown.map((n) => n.title)).toEqual(['The automatic backup didn’t work'])
    // Told once: the next tick has nothing new.
    events = []
    await notifierTick({ db: p.db, log: createMemoryLogger(), now: () => new Date(later.getTime() + 2000), emit })
    expect(events).toEqual([])
  })

  it('says nothing when nothing changed', async () => {
    await tick()
    expect(events).toEqual([])
    await p.client('Alpha Ltd', { assignedToId: staff.id })
    await tick()
    expect(events).toEqual([])
    void local
  })
})

/** A stand-in for Electron's Notification: what it was made with, its listeners, and whether it was shown. */
class FakeNotification implements DesktopNotificationHandle {
  static supported = true
  static made: FakeNotification[] = []
  static isSupported(): boolean {
    return FakeNotification.supported
  }
  readonly listeners = new Map<string, () => void>()
  shownCount = 0
  constructor(readonly options: { title: string; body: string; silent?: boolean }) {
    FakeNotification.made.push(this)
  }
  on(event: 'close' | 'click' | 'failed', listener: () => void): this {
    this.listeners.set(event, listener)
    return this
  }
  show(): void {
    this.shownCount += 1
  }
  close(): void {}
  fire(event: 'close' | 'click' | 'failed'): void {
    this.listeners.get(event)?.()
  }
}

/** Electron's app and the main window, recording what was done to bring it forward, in order. */
function electronStandIns(minimized = true): { calls: string[]; app: { focus(options?: { steal: boolean }): void }; win: FocusableWindow } {
  const calls: string[] = []
  return {
    calls,
    app: { focus: (options) => void calls.push(`app.focus ${JSON.stringify(options)}`) },
    win: {
      isMinimized: () => minimized,
      restore: () => void calls.push('restore'),
      show: () => void calls.push('show'),
      focus: () => void calls.push('focus')
    }
  }
}

describe('desktop notices through Electron (desktopNotices)', () => {
  beforeEach(() => {
    FakeNotification.supported = true
    FakeNotification.made = []
    resetNotificationsMissing()
    clearStartupNotices()
  })

  afterEach(() => {
    resetNotificationsMissing()
    clearStartupNotices()
  })

  it('on a Mac is silent unless danger, and a click takes the front before the window is restored, shown and focused', () => {
    const e = electronStandIns()
    const d = desktopNotices({ app: e.app, Notification: FakeNotification }, () => e.win, 'darwin')
    let clicked = 0
    expect(d.showDesktop({ title: 'VAT return overdue: Gamma Ltd', body: 'It was due.', severity: 'danger', onClick: () => (clicked += 1) })).toBe(true)
    expect(d.showDesktop({ title: 'VAT return due in 3 days: Gamma Ltd', body: 'It is due.', severity: 'warning' })).toBe(true)
    expect(d.showDesktop({ title: 'No severity', body: '' })).toBe(true)
    expect(FakeNotification.made.map((n) => n.options)).toEqual([
      { title: 'VAT return overdue: Gamma Ltd', body: 'It was due.', silent: false },
      { title: 'VAT return due in 3 days: Gamma Ltd', body: 'It is due.', silent: true },
      { title: 'No severity', body: '', silent: true }
    ])
    expect(FakeNotification.made.every((n) => n.shownCount === 1)).toBe(true)
    expect([...FakeNotification.made[0].listeners.keys()]).toEqual(['close', 'click', 'failed'])
    FakeNotification.made[0].fire('click')
    expect(clicked).toBe(1)
    d.focusApp()
    expect(e.calls).toEqual(['app.focus {"steal":true}', 'restore', 'show', 'focus'])
  })

  it('on a Mac leaves one start-up notice the first time macOS doesn’t show one, failed or unsupported, and none after', () => {
    const e = electronStandIns()
    const d = desktopNotices({ app: e.app, Notification: FakeNotification }, () => e.win, 'darwin')
    d.showDesktop({ title: 'A', body: '', severity: 'danger' })
    d.showDesktop({ title: 'B', body: '', severity: 'info' })
    expect(startupNotices()).toEqual([])
    FakeNotification.made[0].fire('failed')
    expect(startupNotices()).toEqual([{ level: 'info', message: NOTIFICATIONS_MISSING_NOTICE, at: expect.any(String) }])
    FakeNotification.made[1].fire('failed')
    FakeNotification.supported = false
    expect(d.showDesktop({ title: 'C', body: '', severity: 'danger' })).toBe(false)
    expect(FakeNotification.made).toHaveLength(2)
    expect(startupNotices()).toHaveLength(1)
  })

  it('on a Mac says so once when notifications aren’t supported at all', () => {
    FakeNotification.supported = false
    const e = electronStandIns()
    const d = desktopNotices({ app: e.app, Notification: FakeNotification }, () => e.win, 'darwin')
    expect(d.showDesktop({ title: 'A', body: '' })).toBe(false)
    expect(d.showDesktop({ title: 'B', body: '' })).toBe(false)
    expect(FakeNotification.made).toEqual([])
    expect(startupNotices().map((n) => n.message)).toEqual([NOTIFICATIONS_MISSING_NOTICE])
  })

  it('on Windows makes exactly { title, body } whatever the severity, and the click path is as it was', () => {
    const e = electronStandIns()
    const d = desktopNotices({ app: e.app, Notification: FakeNotification }, () => e.win, 'win32')
    let clicked = 0
    for (const severity of ['danger', 'warning', 'info', 'success', undefined] as const) {
      expect(d.showDesktop({ title: `T ${String(severity)}`, body: 'B', severity, onClick: () => (clicked += 1) })).toBe(true)
    }
    expect(FakeNotification.made.map((n) => n.options)).toStrictEqual(
      ['danger', 'warning', 'info', 'success', 'undefined'].map((severity) => ({ title: `T ${severity}`, body: 'B' }))
    )
    // Only today's two listeners: no 'failed' one.
    expect(FakeNotification.made.map((n) => [...n.listeners.keys()])).toEqual(Array(5).fill(['close', 'click']))
    FakeNotification.made[0].fire('click')
    expect(clicked).toBe(1)
    d.focusApp()
    // Restored, shown and focused, as before: app.focus is never called.
    expect(e.calls).toEqual(['restore', 'show', 'focus'])
    // A window not minimised is only shown and focused.
    const shown = electronStandIns(false)
    desktopNotices({ app: shown.app, Notification: FakeNotification }, () => shown.win, 'win32').focusApp()
    expect(shown.calls).toEqual(['show', 'focus'])
    // No window: nothing at all.
    const none = electronStandIns()
    desktopNotices({ app: none.app, Notification: FakeNotification }, () => null, 'win32').focusApp()
    expect(none.calls).toEqual([])
  })

  it('on Windows, unsupported notifications give false and leave no start-up notice', () => {
    FakeNotification.supported = false
    const e = electronStandIns()
    const d = desktopNotices({ app: e.app, Notification: FakeNotification }, () => e.win, 'win32')
    expect(d.showDesktop({ title: 'A', body: '', severity: 'danger' })).toBe(false)
    expect(FakeNotification.made).toEqual([])
    expect(startupNotices()).toEqual([])
  })
})
