/**
 * Activity → Today (records/insights/activity.ts): the day's changes from
 * the audit log with the client each is about, the kinds and their counts,
 * what staff see, the day's bounds in UK time, and health in plain words.
 */
import { describe, expect, it } from 'vitest'
import { recordChange, SYSTEM_ACTOR } from '@main/access/audit'
import { activityDay, activityHealth, dayBounds, kindOf, londonDayStart } from '@main/records/insights'
import { backupWords, databaseWords, licenceWords, whenWords, wordsFor } from '@main/records/insights/activity'
import { facts, local, manager, partner, practice, staff, NOW, TODAY } from './helpers'

describe('the day’s changes', () => {
  it('lists today’s changes with their client, newest first, and counts each kind', async () => {
    const p = practice()
    const alpha = await p.client('Alpha Ltd', { assignedToId: staff.id })
    const gamma = await p.client('Gamma Ltd', { assignedToId: manager.id })
    await p.task({ title: 'Chase', clientId: alpha, assigneeId: staff.id, dueDate: local(2) })
    recordChange(p.db, SYSTEM_ACTOR, { action: 'companies.check', entity: 'client', entityId: gamma, clientId: gamma, summary: 'Updated the company status from Companies House' }, NOW)
    recordChange(p.db, partner, { action: 'notifications.saveSettings', entity: 'settings', entityId: 'notifications.practice', summary: 'Changed the practice’s notification settings' }, NOW)

    const all = activityDay(p.db, partner, undefined, NOW)
    expect(all.day).toBe(TODAY)
    expect(all.items.slice(0, 3).map((i) => [i.who, i.byApp, i.kind, i.client?.name ?? null, i.summary])).toEqual([
      ['Pat Partner', false, 'settings', null, 'Changed the practice’s notification settings'],
      ['AETERNA CRM', true, 'clients', 'Gamma Ltd', 'Updated the company status from Companies House'],
      ['Pat Partner', false, 'work', 'Alpha Ltd', expect.stringMatching(/^Added the task “Chase”/)]
    ])
    expect(all.counts).toMatchObject({ settings: 1, work: 1 })
    expect(all.counts.clients).toBeGreaterThanOrEqual(3)
    expect(all.total).toBe(all.items.length)
    expect(all.truncated).toBe(false)

    // Staff: what they did, and what happened to their own clients.
    const mine = activityDay(p.db, staff, undefined, NOW)
    expect(mine.items.every((i) => i.client?.name === 'Alpha Ltd' || i.who === 'Sam Staff')).toBe(true)
    expect(mine.items.some((i) => i.kind === 'work')).toBe(true)
    expect(mine.items.some((i) => i.client?.name === 'Gamma Ltd')).toBe(false)
    expect(activityDay(p.db, partner, { who: 'me' }, NOW).items.every((i) => i.who === 'Pat Partner')).toBe(true)
  })

  it('reads another day, and refuses one that isn’t a date', async () => {
    const p = practice()
    await p.client('Alpha Ltd')
    expect(activityDay(p.db, partner, { day: local(-1) }, NOW).items).toEqual([])
    expect(activityDay(p.db, partner, { day: TODAY }, NOW).items.length).toBeGreaterThan(0)
    expect(await p.refused('partner', 'activity.day', { day: '19/10/2026' as never })).toMatchObject({ code: 'invalid', field: 'day' })
    expect(await p.refused('partner', 'activity.day', { who: 'them' as never })).toMatchObject({ code: 'invalid', field: 'who' })
  })

  it('lists the latest 500, while counting them all', () => {
    const p = practice()
    p.db.transaction(() => {
      for (let i = 0; i < 520; i++) recordChange(p.db, partner, { action: 'firm.update', entity: 'firm', entityId: 1, summary: `Change ${i}` }, NOW)
    })()
    const day = activityDay(p.db, partner, undefined, NOW)
    expect(day.items).toHaveLength(500)
    expect(day.truncated).toBe(true)
    expect(day.total).toBe(520)
    expect(day.counts).toEqual({ settings: 520 })
  })

  it('groups each kind of record, with imports by what was done', () => {
    expect(kindOf('client', 'clients.import')).toBe('imports')
    expect(kindOf('aml_check', 'aml.save')).toBe('aml')
    expect(kindOf('invoice', 'invoices.issue')).toBe('money')
    expect(kindOf('deadline', 'deadlines.markFiled')).toBe('compliance')
    expect(kindOf('backup', 'backup.create')).toBe('system')
    expect(kindOf('something', 'auth.signIn')).toBe('people')
    // What is done with a client's files stands with the documents (P11.70b); where the client folders are kept is a setting.
    expect(['client_file', 'file_folder', 'file_tag'].map((entity) => kindOf(entity, 'files.update'))).toEqual(['documents', 'documents', 'documents'])
    expect(kindOf('file_location', 'files.location.choose')).toBe('settings')
    // An enquiry stands with the clients, a held message with the communications, and how long they are kept is a setting.
    expect([kindOf('enquiry', 'enquiries.create'), kindOf('', 'enquiries.log')]).toEqual(['clients', 'clients'])
    expect([kindOf('message', 'messages.dismiss'), kindOf('', 'intake.settings')]).toEqual(['communications', 'settings'])
    expect(kindOf('thing', 'x')).toBe('other')
    expect(wordsFor('clients.update', 'client')).toBe('Changed the client')
    expect(wordsFor('invoices.markPaid', 'invoice')).toBe('Mark paid the invoice')
  })

  it('bounds a UK day in UTC, across the clock change', () => {
    expect(londonDayStart('2026-10-27')).toBe('2026-10-27T00:00:00.000Z')
    expect(londonDayStart('2026-07-01')).toBe('2026-06-30T23:00:00.000Z')
    expect(dayBounds('2026-10-25')).toEqual({ from: '2026-10-24T23:00:00.000Z', to: '2026-10-26T00:00:00.000Z' })
  })
})

describe('health in plain words', () => {
  it('describes the database, the licence and backups as whole sentences', () => {
    expect(databaseWords({ health: 'ok', message: null, freeBytes: 120 * 1024 * 1024 * 1024 })).toMatchObject({ tone: 'ok', text: 'Encrypted and saved on this PC. 120.0 GB free on the data folder’s drive.' })
    expect(databaseWords({ health: 'locked', message: null, freeBytes: null }).tone).toBe('problem')
    expect(databaseWords({ health: 'low_space', message: 'Only 300 MB are free.', freeBytes: 300 * 1024 * 1024 })).toMatchObject({ tone: 'attention', text: 'Only 300 MB are free.' })
    expect(databaseWords({ health: 'not_saving', message: null, freeBytes: null }).text).toMatch(/\.$/)

    const trial = facts().licence(NOW)!
    expect(licenceWords(trial)).toEqual({ tone: 'ok', text: 'Free trial until 6 December 2026 (41 days left).', state: 'trial' })
    expect(licenceWords({ ...trial, state: 'licensed', licensedTo: 'Made-Up Accountants Ltd', daysRemaining: 13, validUntil: '2026-11-09' })).toEqual({ tone: 'attention', text: 'Licensed to Made-Up Accountants Ltd until 9 November 2026 (13 days left).', state: 'licensed' })
    expect(licenceWords({ ...trial, state: 'grace', validUntil: '2026-10-20', graceEndsOn: '2026-10-23' })).toMatchObject({ tone: 'problem', text: 'The licence ended on 20 October 2026. Everything keeps working until 23 October 2026.' })
    expect(licenceWords({ ...trial, state: 'expired', readOnly: true })).toMatchObject({ tone: 'problem', text: 'Read-only: enter a licence key to make changes.' })
    expect(licenceWords(null)).toMatchObject({ tone: 'off', state: null })

    const now = new Date('2026-10-27T15:00:00Z')
    const b = facts().backup(undefined as never, partner, now)!
    expect(backupWords(b, now)).toMatchObject({ tone: 'ok', text: 'Last backup yesterday at 23:30.', lastAt: '2026-10-26T23:30:00.000Z' })
    expect(backupWords({ ...b, lastBackup: { ...b.lastBackup!, at: '2026-10-09T11:30:00.000Z' }, automatic: false }, now)).toMatchObject({ tone: 'attention', text: 'Last backup 18 days ago. Automatic backups are off.' })
    expect(backupWords({ ...b, problem: 'The last automatic backup didn’t work: the drive is full.' }, now)).toMatchObject({ tone: 'problem', text: 'The last automatic backup didn’t work: the drive is full.' })
    expect(backupWords({ ...b, lastBackup: null }, now).text).toBe('No backup has been made yet.')
    expect(backupWords({ ...b, available: false, unavailableReason: 'The database key can’t be read.' }, now)).toMatchObject({ tone: 'problem', text: 'The database key can’t be read.' })
    expect(backupWords(null, now)).toMatchObject({ tone: 'off' })
    expect(whenWords('2026-10-27T11:05:00Z', now)).toBe('today at 11:05')
    expect(whenWords('2026-07-01T11:05:00Z', new Date('2026-07-01T15:00:00Z'))).toBe('today at 12:05')
  })

  it('puts the tiles together for the person, backups for managers only', async () => {
    const p = practice()
    const h = activityHealth(p.db, partner, NOW, facts())
    expect(h).toMatchObject({ database: { tone: 'ok' }, licence: { tone: 'ok', state: 'trial' }, backups: { tone: 'ok' }, notices: [], notifications: { open: 0 }, checkedAt: NOW.toISOString() })
    expect(activityHealth(p.db, staff, NOW, facts()).backups).toBeNull()
    expect(await p.ok('manager', 'activity.health', undefined)).toMatchObject({ database: expect.any(Object), licence: expect.any(Object) })
  })
})
