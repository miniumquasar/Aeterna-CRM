/**
 * The job that erases lost enquiries (src/main/ipc/intake.ts): that there is
 * one only with enquiries switched on, when it runs, what it tells the screens
 * and the log, and that it changes nothing while the app is read-only. What it
 * erases is erase.test.ts's. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import type { Db } from '@main/db/connection'
import { setEnquiryKeeper } from '@main/files/enquiry-folders'
import { setFilesSwitches } from '@main/files/switch'
import { giveFolder } from '@main/intake/folders'
import { ERASE_JOB } from '@main/ipc/intake'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs, registeredJobs, startJobs } from '@main/jobs'
import { setLicenceService } from '@main/licence/runtime'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { actorFor, createTestDb } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

const NOW = new Date('2027-03-30T09:00:00.000Z')

let db: Db
let log: ReturnType<typeof createMemoryLogger>
let events: Array<{ event: string; payload: unknown }>
beforeEach(() => {
  db = createTestDb().db
  log = createMemoryLogger()
  events = []
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})
afterEach(() => {
  clearJobs()
  vi.useRealTimers()
  setLicenceService(null)
  setFilesSwitches(null)
  setEnquiryKeeper(null)
  clearHandlers()
  clearSessionBindings()
  clearClientChangeListeners()
  clearClientDeleteChecks()
})

/** An enquiry lost 90 days ago. */
const lost = (name: string): number => Number(db.prepare("INSERT INTO enquiries (name, status, lost_reason, lost_on, erase_on) VALUES (?, 'lost', 'price', '2026-12-30', '2027-03-30')").run(name).lastInsertRowid)
const left = (): unknown => db.prepare('SELECT count(*) FROM enquiries').pluck().get()
/** Registers everything with the switches as given, and starts the job. */
function started(enquiries = true): void {
  setFilesSwitches({ enquiries })
  registerAllForTest()
  startJobs({ db, log, now: () => NOW, emit: (event, payload) => void events.push({ event, payload }) }, [ERASE_JOB.name])
}
const minutes = (n: number): Promise<unknown> => vi.advanceTimersByTimeAsync(n * 60_000)

describe('the job intake.erase', () => {
  it('is there only while enquiries are switched on', () => {
    started(false)
    expect(registeredJobs()).not.toContain('intake.erase')
    clearJobs()
    clearHandlers()
    started()
    expect(registeredJobs()).toContain('intake.erase')
  })

  it('runs five minutes after start-up and then every day, and says how many went, and no name', async () => {
    lost('Harbour Test Ltd')
    started()
    await minutes(4)
    expect(left()).toBe(1)
    await minutes(1)
    expect(left()).toBe(0)
    const at = NOW.toISOString()
    expect(events).toEqual([{ event: 'enquiries.changed', payload: { enquiryId: null, at } }, { event: 'files.changed', payload: { clientIds: [], enquiries: true, at } }])
    lost('Quay Test LLP')
    await minutes(24 * 60 - 1)
    expect(left()).toBe(1)
    await minutes(1)
    expect(left()).toBe(0)
    expect(log.lines).toEqual([1, 2].map(() => expect.stringContaining('Lost enquiries whose time was up: 1 erased.')))
    expect(log.lines.join()).not.toMatch(/Harbour|Quay/)
  })

  it('leaves one whose folder can’t be reached, tells no screen, and says so in the log', async () => {
    const id = lost('Harbour Test Ltd')
    const folder = giveFolder(db, { id, name: 'Harbour Test Ltd', folder_id: null }, actorFor('partner'), NOW)
    db.prepare('UPDATE file_folders SET made_at = ? WHERE id = ?').run(NOW.toISOString(), folder)
    started()
    await minutes(5)
    expect(left()).toBe(1)
    expect(events).toEqual([])
    expect(log.lines).toEqual([expect.stringMatching(/warn.*Lost enquiries whose time is up: 1 left/i)])
  })

  it('erases nothing while the app is read-only', async () => {
    lost('Harbour Test Ltd')
    setLicenceService({ isReadOnly: () => true } as never)
    started()
    await minutes(5)
    expect(left()).toBe(1)
    expect(log.lines).toEqual([])
  })
})
