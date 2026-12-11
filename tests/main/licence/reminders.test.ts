/**
 * The licence's background work: one desktop notification a day from 30
 * days before the end (and through the grace), a notification in the app for
 * partners and managers that a new key marks done, a click that opens the
 * Licence screen, and the clock job telling screens when read-only begins.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { LicenceStatus } from '@shared/contracts/licence'
import { createMemoryLogger } from '@main/app/logger'
import type { JobContext } from '@main/jobs'
import { clockTick, reminderTick, reminderWords } from '@main/licence/reminders'
import { setAppFocuser, setDesktopNotifier, setLicenceService, type DesktopNotice } from '@main/licence/runtime'
import { actorFor } from '../../helpers/db'
import { makeService, vendor, type ServiceKit } from './helpers'

afterEach(() => {
  setLicenceService(null)
  setDesktopNotifier(null)
  setAppFocuser(null)
})

function running(kit: ServiceKit): { ctx: JobContext; events: Array<{ event: string; payload: unknown }>; shown: DesktopNotice[] } {
  setLicenceService(kit.service)
  const events: Array<{ event: string; payload: unknown }> = []
  const shown: DesktopNotice[] = []
  setDesktopNotifier((n) => {
    shown.push(n)
    return true
  })
  const ctx: JobContext = { db: kit.db, log: createMemoryLogger(), now: kit.clock, emit: (event, payload) => void events.push({ event, payload }) }
  return { ctx, events, shown }
}

const notifications = (kit: ServiceKit) =>
  kit.db.prepare('SELECT audience, kind, severity, title, route, done_at FROM notifications ORDER BY id').all() as Array<{
    audience: string
    kind: string
    severity: string
    title: string
    route: string
    done_at: string | null
  }>

describe('what a reminder says', () => {
  const base = { readOnly: false, remind: true, licensedTo: 'Alder & Birch LLP', graceEndsOn: '2027-10-04', validUntil: '2027-10-01' } as LicenceStatus
  it('names the day, and what renewing early means', () => {
    expect(reminderWords({ ...base, state: 'licensed', daysRemaining: 12 })).toMatchObject({
      title: 'The licence ends in 12 days',
      listTitle: 'The licence ends on 1 Oct 2027',
      body: expect.stringContaining('renewing early loses nothing'),
      severity: 'info'
    })
    expect(reminderWords({ ...base, state: 'licensed', daysRemaining: 1 })?.title).toBe('The licence ends in 1 day')
    expect(reminderWords({ ...base, state: 'grace', daysRemaining: 2 })).toMatchObject({ title: 'The AETERNA CRM licence has ended', severity: 'danger', body: expect.stringContaining('until 4 Oct 2027') })
    expect(reminderWords({ ...base, state: 'trial', daysRemaining: 5, licensedTo: null })).toMatchObject({ title: 'The free trial ends in 5 days', severity: 'warning' })
  })
  it('says nothing when no reminder is due, or once read-only', () => {
    expect(reminderWords({ ...base, state: 'licensed', remind: false, daysRemaining: 90 })).toBeNull()
    expect(reminderWords({ ...base, state: 'expired', readOnly: true, remind: false, daysRemaining: 0 })).toBeNull()
  })
})

describe('the reminder job', () => {
  it('gives one desktop notification a day from 30 days, and one in the app for partners and managers', () => {
    const kit = makeService()
    const { ctx, shown } = running(kit)
    reminderTick(ctx)
    expect(shown).toEqual([])
    kit.clock.days(31) // 29 days left
    reminderTick(ctx)
    reminderTick(ctx)
    expect(shown.map((n) => n.title)).toEqual(['The free trial ends in 29 days'])
    expect(notifications(kit)).toEqual([{ audience: 'managers', kind: 'licence.reminder', severity: 'info', title: 'The free trial ends on 30 Nov 2026', route: 'licence', done_at: null }])
    kit.clock.days(1)
    reminderTick(ctx)
    expect(shown).toHaveLength(2)
    expect(notifications(kit)).toHaveLength(1) // the same subject: still the one
  })

  it('opens the Licence screen when the notification is clicked', () => {
    const kit = makeService()
    const { ctx, shown, events } = running(kit)
    let focused = 0
    setAppFocuser(() => void (focused += 1))
    kit.clock.days(40)
    reminderTick(ctx)
    shown[0].onClick?.()
    expect(focused).toBe(1)
    expect(events).toEqual([{ event: 'licence.reminderOpened', payload: { at: expect.any(String) } }])
  })

  it('marks the reminder done once a key is entered, and moves on to grace with a new one', () => {
    const v = vendor()
    const kit = makeService({ trusted: { 0: v.publicKey } })
    const { ctx } = running(kit)
    kit.service.activate(v.key({ serial: 1, issuedOn: '2026-10-02' }), actorFor('partner'))
    kit.clock.set('2027-09-20')
    reminderTick(ctx)
    kit.clock.set('2027-10-02')
    reminderTick(ctx)
    // [title, still open]: grace overtakes the earlier reminder.
    expect(notifications(kit).map((n) => [n.title, n.done_at === null])).toEqual([
      ['The licence ends on 1 Oct 2027', false],
      ['The licence ended on 1 Oct 2027', true]
    ])
    kit.service.activate(v.key({ serial: 2, issuedOn: '2027-10-02' }), actorFor('partner'))
    expect(notifications(kit).every((n) => n.done_at !== null)).toBe(true)
  })

  it('gives the desktop notice the reminder’s severity, as the bell has it (P9.76n)', () => {
    const v = vendor()
    const kit = makeService({ trusted: { 0: v.publicKey } })
    const { ctx, shown } = running(kit)
    kit.clock.days(31) // the trial: 29 days left
    reminderTick(ctx)
    kit.clock.days(23) // 6 days left
    reminderTick(ctx)
    kit.service.activate(v.key({ serial: 1, issuedOn: '2026-10-02' }), actorFor('partner'))
    kit.clock.set('2027-10-02') // the licence has ended: grace
    reminderTick(ctx)
    expect(shown.map((n) => [n.title, n.severity])).toEqual([
      ['The free trial ends in 29 days', 'info'],
      ['The free trial ends in 6 days', 'warning'],
      ['The AETERNA CRM licence has ended', 'danger']
    ])
    expect(notifications(kit).at(-1)).toMatchObject({ title: 'The licence ended on 1 Oct 2027', severity: 'danger' })
  })

  it('carries on without a desktop when the system can’t show notifications', () => {
    const kit = makeService()
    const { ctx } = running(kit)
    setDesktopNotifier(() => false)
    kit.clock.days(45)
    expect(() => reminderTick(ctx)).not.toThrow()
    expect(notifications(kit)).toHaveLength(1)
  })
})

describe('the clock job', () => {
  it('tells every screen when read-only begins, so it starts on time without a restart', () => {
    const kit = makeService()
    const { ctx, events } = running(kit)
    clockTick(ctx)
    expect(events).toEqual([])
    kit.clock.days(60)
    clockTick(ctx)
    expect(events).toEqual([{ event: 'licence.changed', payload: { readOnly: true } }])
  })
})
