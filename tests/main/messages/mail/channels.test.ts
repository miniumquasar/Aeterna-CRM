/**
 * The mailboxes' channels and the check that runs by itself (block 11D;
 * src/main/ipc/mailboxes.ts), with a stand-in for the server: who is
 * answered, what the screens are told, and when nothing is read. Everyone is
 * made up.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mailboxesChannels, type MailboxInput } from '@shared/contracts/mailboxes'
import type { Channel } from '@shared/ipc/contract'
import { createMemoryLogger } from '@main/app/logger'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { setSetting } from '@main/db/settings'
import { newLocationId, recordPracticeLocation } from '@main/files/location'
import { MAILBOXES_OFF, MICROSOFT_MAILBOXES_OFF, setFilesSwitches } from '@main/files/switch'
import { clearSessionBindings } from '@main/ipc/context'
import { MAIL_JOB, MOST_MS, setMicrosoft, setOpenMailbox } from '@main/ipc/mailboxes'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs, registeredJobs, startJobs, stopJobs } from '@main/jobs'
import { setLicenceService } from '@main/licence/runtime'
import { MailError } from '@main/messages/mail/reader'
import { setDocumentsKey } from '@main/records/comms/documents'
import { setCommsPlatform } from '@main/records/comms/platform'
import { scopeKit, type ScopeKit } from '../../../helpers/access'
import { TEST_DB_KEY } from '../../../helpers/db'
import { registerAllForTest } from '../../../helpers/ipc'
import { fakePlatform } from '../../comms/helpers'
import { email, OFFICE, standIn, type StandInServer } from './kit'
import { AT, CLIENT_ID, TENANT, microsoft365 } from './microsoft-365'
import { report } from './report'

const VALUES: MailboxInput = { name: 'Office', address: OFFICE, host: 'imap.alder.example', port: 993, security: 'tls', username: OFFICE, password: 'made-up pass', readsSent: true, readBack: 90 }
let scratch = ''
let server: StandInServer
let kit: ScopeKit

function start(): void {
  registerAllForTest()
  kit = scopeKit()
  kit.signInAs('partner')
}
beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-mail-channels-'))
  setDataPaths(dataPathsFor(join(scratch, 'data')))
  setDocumentsKey(TEST_DB_KEY)
  setFilesSwitches({ enquiries: true, mailboxes: true, microsoftMailboxes: true })
  server = standIn()
  setOpenMailbox(server.open)
})
afterEach(() => {
  clearJobs()
  vi.useRealTimers()
  setOpenMailbox(null)
  setMicrosoft(null)
  setCommsPlatform(null)
  setLicenceService(null)
  setFilesSwitches(null)
  clearHandlers()
  clearSessionBindings()
  setDocumentsKey(undefined)
  rmSync(scratch, { recursive: true, force: true })
})

const told = (event: string): number => kit.ipc.events.filter((e) => e.event === event).length
const readOnly = (): void => setLicenceService({ isReadOnly: () => true } as never)

describe('the mailboxes’ channels', () => {
  it('answer that it isn’t switched on until the review list’s switch is on too, and register no job', async () => {
    setFilesSwitches({ mailboxes: true })
    start()
    for (const channel of Object.keys(mailboxesChannels) as Channel[]) {
      expect(await kit.ipc.call(channel, {} as never), channel).toMatchObject({ ok: false, error: { code: 'unavailable', message: MAILBOXES_OFF } })
    }
    expect(registeredJobs()).not.toContain(MAIL_JOB.name)
  })

  it('let a partner set one up, a manager see and check it, and staff neither', async () => {
    start()
    expect(await kit.ipc.ok('mailboxes.try', { values: VALUES })).toEqual({ inbox: 0, sent: 'Sent' })
    const { id } = await kit.ipc.ok('mailboxes.save', { values: VALUES })
    kit.signInAs('manager')
    expect(await kit.ipc.ok('mailboxes.list', undefined)).toMatchObject([{ id, name: 'Office' }])
    expect(await kit.ipc.call('mailboxes.try', { values: VALUES })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(await kit.ipc.call('mailboxes.save', { id, values: VALUES })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(await kit.ipc.call('mailboxes.remove', { id })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(await kit.ipc.ok('mailboxes.check', undefined)).toMatchObject({ read: 0, problems: [] })
    kit.signInAs('staff')
    for (const channel of Object.keys(mailboxesChannels) as Channel[]) expect(await kit.ipc.call(channel, { id, values: VALUES } as never), channel).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    kit.signInAs('partner')
    await kit.ipc.ok('mailboxes.remove', { id })
    expect(await kit.ipc.ok('mailboxes.list', undefined)).toEqual([])
    expect(await kit.ipc.call('mailboxes.check', undefined)).toMatchObject({ ok: false, error: { code: 'conflict', message: 'No mailbox is set up yet. A partner adds one in Settings → Mailboxes.' } })
  })

  it('say in words why a mailbox can’t be signed in to', async () => {
    start()
    server.refuses = new MailError('The mail server didn’t accept the user name or the password.', 'account')
    expect(await kit.ipc.call('mailboxes.try', { values: VALUES })).toMatchObject({ ok: false, error: { code: 'unavailable', message: 'The mail server didn’t accept the user name or the password.' } })
  })
})

describe('a mailbox at Microsoft 365', () => {
  const values = { name: 'Pat', address: '', readsSent: true, readBack: 7 as const }

  it('is signed in to by a partner and then read with the others', async () => {
    start()
    const m = microsoft365()
    setMicrosoft(AT)
    setCommsPlatform({ ...fakePlatform(), fetch: m.fetch, openBrowser: (url) => m.openBrowser(url) })
    for (const [key, value] of [['m365Tenant', TENANT], ['m365ClientId', CLIENT_ID]]) setSetting(kit.db, 'email', key, value, null)
    const before = told('mailboxes.changed')
    expect(await kit.ipc.ok('mailboxes.signIn', { values })).toMatchObject({ name: 'Pat', service: 'microsoft365', address: OFFICE })
    expect(told('mailboxes.changed')).toBe(before + 1)
    m.mail[OFFICE].inbox.push({ id: 'a', raw: email({ id: 'a@x' }) })
    await kit.ipc.ok('mailboxes.save', { values: { ...VALUES, username: 'other' } })
    expect(await kit.ipc.ok('mailboxes.check', undefined)).toMatchObject({ read: 1, waiting: 1, problems: [] })
    // The switch taken off again: it is left alone, and says why.
    setFilesSwitches({ enquiries: true, mailboxes: true })
    expect((await kit.ipc.ok('mailboxes.check', undefined)).problems).toEqual([{ mailbox: 'Pat', problem: MICROSOFT_MAILBOXES_OFF }])
  })

  it('isn’t offered while its own switch is off', async () => {
    setFilesSwitches({ enquiries: true, mailboxes: true })
    start()
    expect(await kit.ipc.call('mailboxes.signIn', { values })).toMatchObject({ ok: false, error: { code: 'unavailable', message: MICROSOFT_MAILBOXES_OFF } })
  })
})

describe('a check', () => {
  it('files and holds what is new, and tells the screens which', async () => {
    start()
    kit.db.prepare("UPDATE clients SET email = 'ann.lee@example.com' WHERE id = ?").run(kit.clientId)
    await kit.ipc.ok('mailboxes.save', { values: VALUES })
    server.inbox = [{ uid: 1, raw: email({ id: 'a@x' }) }, { uid: 2, raw: email({ id: 'b@x', from: 'bo@example.com' }) }]
    expect(await kit.ipc.ok('mailboxes.status', undefined)).toEqual({ mailboxes: 1, checking: false, lastCheckedAt: null, stopped: null, problems: [] })
    kit.ipc.events.length = 0
    expect(await kit.ipc.ok('mailboxes.check', undefined)).toEqual({ read: 2, filed: 1, waiting: 1, leftOut: 0, problems: [] })
    expect([told('messages.changed'), told('files.changed'), told('mailboxes.changed')]).toEqual([2, 1, 2])
    expect(kit.ipc.events.find((e) => e.event === 'files.changed')?.payload).toMatchObject({ clientIds: [kit.clientId] })
    expect(await kit.ipc.ok('mailboxes.status', undefined)).toMatchObject({ checking: false, lastCheckedAt: kit.now().toISOString() })
    expect((await kit.ipc.ok('comms.timeline', { clientId: kit.clientId })).items).toMatchObject([{ channel: 'email', direction: 'incoming', author: null }])
  })

  it('tells the conversation and the group reminders of an email that came back', async () => {
    start()
    await kit.ipc.ok('mailboxes.save', { values: VALUES })
    kit.db.prepare("INSERT INTO communications (client_id, channel, direction, subject, body, status, message_id, happened_at) VALUES (?, 'email', 'outgoing', 'x', 'x', 'sent', 'own-1@alder.example', ?)").run(kit.clientId, kit.now().toISOString())
    server.inbox = [{ uid: 1, raw: report() }, { uid: 2, raw: report({ about: 'another@alder.example' }) }]
    kit.ipc.events.length = 0
    expect(await kit.ipc.ok('mailboxes.check', undefined)).toEqual({ read: 2, filed: 0, waiting: 0, leftOut: 1, returned: 1, problems: [] })
    expect([told('messages.changed'), told('groupMessages.changed'), told('files.changed')]).toEqual([1, 1, 0])
  })

  it('runs once, whoever asks for it while it runs', async () => {
    start()
    await kit.ipc.ok('mailboxes.save', { values: VALUES })
    server.inbox = [{ uid: 1, raw: email() }]
    const [first, second] = await Promise.all([kit.ipc.ok('mailboxes.check', undefined), kit.ipc.ok('mailboxes.check', undefined)])
    expect(second).toEqual(first)
    expect(server.asked.filter((a) => a.startsWith('in'))).toHaveLength(1)
  })

  it('reads nothing while the client folders have a place this PC can’t reach, and says why', async () => {
    setFilesSwitches({ clientFolders: true, enquiries: true, mailboxes: true })
    start()
    await kit.ipc.ok('mailboxes.save', { values: VALUES })
    expect(await kit.ipc.ok('mailboxes.status', undefined)).toMatchObject({ stopped: null })
    recordPracticeLocation(kit.db, newLocationId(), null, kit.now())
    const { stopped } = await kit.ipc.ok('mailboxes.status', undefined)
    expect(stopped).toContain('This PC isn’t connected to the client folders')
    expect(await kit.ipc.call('mailboxes.check', undefined)).toMatchObject({ ok: false, error: { code: 'conflict', message: stopped } })
    expect(server.asked).toEqual([])
  })
})

describe('a check that is under way', () => {
  const two = [{ uid: 1, raw: email({ id: 'a@x' }) }, { uid: 2, raw: email({ id: 'b@x' }) }]
  const read = (): string[] => server.asked.filter((a) => a.startsWith('read'))
  beforeEach(async () => {
    start()
    await kit.ipc.ok('mailboxes.save', { values: VALUES })
    server.inbox = two
  })
  afterEach(() => void vi.restoreAllMocks())

  it('ends between two emails when the data becomes read-only, and the next goes on from there', async () => {
    server.before = () => readOnly()
    await kit.ipc.ok('mailboxes.check', undefined)
    expect(read()).toEqual(['read 1'])
    setLicenceService(null)
    server.before = undefined
    await kit.ipc.ok('mailboxes.check', undefined)
    expect(read()).toEqual(['read 1', 'read 2'])
  })

  it('ends between two emails once it has gone on for ten minutes', async () => {
    const clock = performance.now.bind(performance)
    let later = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock() + later)
    server.before = () => void (later = MOST_MS)
    await kit.ipc.ok('mailboxes.check', undefined)
    expect(read()).toEqual(['read 1'])
  })
})

describe('the hourly job', () => {
  const log = createMemoryLogger()
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }))
  const run = async (ms: number): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms)
    // What a check waits for is the disk, which no clock moves on.
    do await new Promise((next) => setImmediate(next))
    while ((await kit.ipc.ok('mailboxes.status', undefined)).checking)
  }
  const signIns = (): number => server.asked.filter((a) => a.startsWith('in')).length

  it('checks two minutes after start-up and then every hour, and not while the data is read-only', async () => {
    start()
    await kit.ipc.ok('mailboxes.save', { values: VALUES })
    server.inbox = [{ uid: 1, raw: email() }]
    startJobs({ db: kit.db, log, now: kit.now, emit: () => undefined }, [MAIL_JOB.name])
    await run(MAIL_JOB.firstRunAfterMs - 1)
    expect(signIns()).toBe(0)
    await run(1)
    expect(signIns()).toBe(1)
    await run(MAIL_JOB.everyMs)
    expect(signIns()).toBe(2)
    readOnly()
    await run(MAIL_JOB.everyMs)
    expect(signIns()).toBe(2)
    expect(log.lines.join('\n')).toContain('The mailboxes were checked: 1 new, of which 0 filed, 1 for the review list and 0 left alone.')
    expect(log.lines.join('\n')).not.toMatch(/Ann|example\.com/)
  })

  it('reads nothing while the client folders can’t be reached, and logs what went wrong without its words', async () => {
    setFilesSwitches({ clientFolders: true, enquiries: true, mailboxes: true })
    start()
    await kit.ipc.ok('mailboxes.save', { values: VALUES })
    server.inbox = [{ uid: 1, raw: email() }]
    server.before = () => {
      throw new Error('Ann Lee’s passport.pdf couldn’t be opened')
    }
    startJobs({ db: kit.db, log, now: kit.now, emit: () => undefined }, [MAIL_JOB.name])
    await run(MAIL_JOB.firstRunAfterMs)
    expect(signIns()).toBe(1)
    expect(log.lines.join('\n')).toMatch(/The mailbox \d+ couldn’t be read to the end\. \(Error\)/)
    expect(log.lines.join('\n')).not.toContain('Ann Lee')
    recordPracticeLocation(kit.db, newLocationId(), null, kit.now())
    await run(MAIL_JOB.everyMs)
    expect(signIns()).toBe(1)
  })

  it('ends a check that is running when the jobs are stopped, between two emails', async () => {
    start()
    await kit.ipc.ok('mailboxes.save', { values: VALUES })
    server.inbox = [{ uid: 1, raw: email({ id: 'a@x' }) }, { uid: 2, raw: email({ id: 'b@x' }) }]
    server.before = () => stopJobs()
    startJobs({ db: kit.db, log, now: kit.now, emit: () => undefined }, [MAIL_JOB.name])
    await run(MAIL_JOB.firstRunAfterMs)
    expect(server.asked.filter((a) => a.startsWith('read'))).toEqual(['read 1'])
    expect(kit.db.prepare('SELECT count(*) FROM messages').pluck().get()).toBe(1)
  })
})
