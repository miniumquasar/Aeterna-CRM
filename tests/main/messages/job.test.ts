/**
 * What the messages domain registers (block 11C; src/main/ipc/messages.ts):
 * the job that deletes messages whose day has come, what the intake domain
 * asks of it, and who is kept for having decided on one. What is deleted, and
 * what is left, is dismiss.test.ts's. Everyone is made up.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { personLinks } from '@main/auth'
import type { Db } from '@main/db/connection'
import { setEnquiryKeeper } from '@main/files/enquiry-folders'
import { setFilesSwitches } from '@main/files/switch'
import { messagesKeeper, setMessagesKeeper } from '@main/intake/messages-keeper'
import { clearSessionBindings } from '@main/ipc/context'
import { TIDY_JOB } from '@main/ipc/messages'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs, registeredJobs, startJobs } from '@main/jobs'
import { setLicenceService } from '@main/licence/runtime'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { actorFor, createTestDb } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

const NOW = new Date('2027-03-30T09:00:00.000Z')

let db: Db
let dir = ''
let log: ReturnType<typeof createMemoryLogger>
let events: Array<{ event: string; payload: unknown }>
beforeEach(() => {
  db = createTestDb().db
  dir = mkdtempSync(join(tmpdir(), 'aeterna-messages-job-'))
  setDataPaths(dataPathsFor(dir))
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
  setMessagesKeeper(null)
  clearHandlers()
  clearSessionBindings()
  clearClientChangeListeners()
  clearClientDeleteChecks()
  rmSync(dir, { recursive: true, force: true })
})

/** A message that was to be deleted today. */
const due = (): void =>
  void db
    .prepare("INSERT INTO messages (channel, sender_name, sender_address, sender_key, body, sent_at, delete_on) VALUES ('email', 'Ann Lee', ?, ?, 'Can you help?', '2026-12-30T09:00:00.000Z', '2027-03-30')")
    .run('ann.lee@example.com', 'ann.lee@example.com')
const waiting = (): unknown => db.prepare("SELECT count(*) FROM messages WHERE state = 'held'").pluck().get()
function started(enquiries = true): void {
  setFilesSwitches({ enquiries })
  registerAllForTest()
  startJobs({ db, log, now: () => NOW, emit: (event, payload) => void events.push({ event, payload }) }, [TIDY_JOB.name])
}
const minutes = (n: number): Promise<unknown> => vi.advanceTimersByTimeAsync(n * 60_000)

describe('the job messages.tidy', () => {
  it('is there only while enquiries are switched on, and so is what the intake domain asks', () => {
    started(false)
    expect([registeredJobs().includes('messages.tidy'), messagesKeeper()]).toEqual([false, null])
    clearJobs()
    clearHandlers()
    started()
    expect(registeredJobs()).toContain('messages.tidy')
    expect(Object.keys(messagesKeeper() ?? {}).sort()).toEqual(['converting', 'dueBy', 'erased', 'moveTo'])
  })

  it('runs ten minutes after start-up and then every day, and says how many went, and no name', async () => {
    due()
    mkdirSync(join(dir, 'documents', '.held'), { recursive: true })
    writeFileSync(join(dir, 'documents', '.held', '99'), 'of no message')
    utimesSync(join(dir, 'documents', '.held', '99'), new Date('2027-03-01'), new Date('2027-03-01'))
    started()
    await minutes(9)
    expect(waiting()).toBe(1)
    await minutes(1)
    expect([waiting(), existsSync(join(dir, 'documents', '.held', '99'))]).toEqual([0, false])
    expect(events).toEqual([{ event: 'messages.changed', payload: { at: NOW.toISOString() } }])
    expect(log.lines).toEqual([expect.stringContaining('Messages nobody had acted on, whose time was up: 1 deleted.'), expect.stringContaining('Encrypted files no message has any more: 1 removed.')])
    due()
    await minutes(24 * 60 - 1)
    expect(waiting()).toBe(1)
    await minutes(1)
    expect(waiting()).toBe(0)
    expect(log.lines.join()).not.toMatch(/Ann|example\.com/)
  })

  it('says nothing when there is nothing to do, and deletes nothing while the app is read-only', async () => {
    started()
    await minutes(10)
    expect([events, log.lines]).toEqual([[], []])
    due()
    setLicenceService({ isReadOnly: () => true } as never)
    await minutes(24 * 60)
    expect([waiting(), log.lines]).toEqual([1, []])
  })
})

it.each([true, false])('keeps a person who decided on a message, with the switch on or off (%s)', (enquiries) => {
  started(enquiries)
  const { id } = actorFor('manager')
  const words = (): string[] => personLinks(db, id).map((link) => link.label).filter((text) => text.includes('decided'))
  expect(words()).toEqual([])
  for (const n of [1, 2]) db.prepare("INSERT INTO messages (channel, state, outside_id, decided_at, decided_by) VALUES ('email', 'dismissed', ?, ?, ?)").run(`<${n}>`, NOW.toISOString(), id)
  expect(words()).toEqual(['2 messages they decided on'])
})
