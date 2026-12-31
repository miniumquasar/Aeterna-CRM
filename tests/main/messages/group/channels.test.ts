/**
 * Group reminders' channels and the job that sends them (block 11E;
 * src/main/ipc/group-messages.ts), with a stand-in for what sends one email.
 * Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { groupMessagesChannels, type GroupDraft, type GroupMessageDetail } from '@shared/contracts/group-messages'
import type { Channel } from '@shared/ipc/contract'
import { createMemoryLogger } from '@main/app/logger'
import { saveEmailSettings } from '@main/email/service'
import { GROUP_REMINDERS_OFF, setFilesSwitches } from '@main/files/switch'
import { clearSessionBindings } from '@main/ipc/context'
import { GROUP_JOB, setGroupSend, wakeGroupMessages } from '@main/ipc/group-messages'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs, registeredJobs, startJobs, stopJobs } from '@main/jobs'
import { setLicenceService } from '@main/licence/runtime'
import { saveGroupSeconds } from '@main/messages/group/batches'
import { proveClientScoping, scopeKit, type ScopeKit } from '../../../helpers/access'
import { actorFor } from '../../../helpers/db'
import { registerAllForTest } from '../../../helpers/ipc'
import { draft, standIn, type StandIn } from './kit'

let mail: StandIn
let kit: ScopeKit
const memory = createMemoryLogger()

/** The clients' addresses, and a way of sending from the app. */
function ready(k: ScopeKit): void {
  saveEmailSettings(k.db, actorFor('partner'), { method: 'smtp', smtp: { host: 'smtp.alder.example', port: 587, security: 'starttls', username: '', from: 'office@alder.example' } }, k.now())
  k.db.prepare("UPDATE clients SET email = lower(code) || '@x.example'").run()
}
/** A group reminder to every client, as the database has it once one was started. */
function started(k: ScopeKit): number {
  ready(k)
  const at = k.now().toISOString()
  const id = Number(k.db.prepare("INSERT INTO group_messages (name, subject, body, chosen, started_at, created_by, updated_by) VALUES ('Records', 'Records', 'Please.', '{}', ?, 2, 2)").run(at).lastInsertRowid)
  k.db.prepare("INSERT INTO group_message_clients (group_message_id, client_id, address, subject, body) SELECT ?, id, email, 'Records', 'Please.' FROM clients ORDER BY id").run(id)
  return id
}

beforeEach(() => {
  setFilesSwitches({ groupReminders: true })
  mail = standIn()
  setGroupSend(mail.send)
})
afterEach(() => {
  clearJobs()
  vi.useRealTimers()
  setGroupSend(null)
  setLicenceService(null)
  setFilesSwitches(null)
  clearHandlers()
  clearSessionBindings()
})

proveClientScoping({
  'groupMessages.preview': {
    arrange: (k) => {
      ready(k)
      return draft()
    },
    shows: (found, k) => found.clients.some((c) => c.client.id === k.clientId),
    minRole: 'manager'
  },
  'groupMessages.start': {
    arrange: async (k) => {
      ready(k)
      k.signInAs('manager')
      return { ...draft(), key: (await k.ipc.ok('groupMessages.preview', draft())).key, leaveOut: [] }
    },
    shows: 'refused',
    minRole: 'manager'
  },
  'groupMessages.list': { arrange: (k) => void started(k), shows: ({ messages }) => messages.length > 0, minRole: 'manager' },
  'groupMessages.get': { arrange: (k) => ({ id: started(k) }), shows: 'refused', minRole: 'manager' },
  'groupMessages.pause': { arrange: (k) => ({ id: started(k) }), shows: 'refused', minRole: 'manager' },
  'groupMessages.resume': {
    arrange: (k) => {
      const id = started(k)
      k.db.prepare("UPDATE group_messages SET state = 'paused', paused_for = 'person'").run()
      return { id }
    },
    shows: 'refused',
    minRole: 'manager'
  },
  'groupMessages.tryAgain': {
    arrange: (k) => {
      const id = started(k)
      k.db.prepare("UPDATE group_message_clients SET state = 'failed'").run()
      k.db.prepare("UPDATE group_messages SET state = 'paused', paused_for = 'failing'").run()
      return { id }
    },
    shows: 'refused',
    minRole: 'manager'
  },
  'groupMessages.stop': { arrange: (k) => ({ id: started(k) }), shows: 'refused', minRole: 'manager' },
  'groupMessages.takes': { arrange: (k) => ({ clientId: k.clientId }), shows: 'refused' },
  'groupMessages.setTakes': { arrange: (k) => ({ clientId: k.clientId, takes: false }), shows: 'refused' }
})

describe('group reminders’ channels', () => {
  it('answer that they aren’t switched on while they are off, and nothing is sent', async () => {
    setFilesSwitches({ clientFolders: true, enquiries: true, mailboxes: true })
    registerAllForTest()
    kit = scopeKit()
    kit.signInAs('partner')
    for (const channel of Object.keys(groupMessagesChannels) as Channel[]) {
      expect(await kit.ipc.call(channel, {} as never), channel).toMatchObject({ ok: false, error: { code: 'unavailable', message: GROUP_REMINDERS_OFF } })
    }
    expect(registeredJobs()).not.toContain(GROUP_JOB)
  })

  it('take a yes or a no for whether a client takes them, and nothing else for one', async () => {
    registerAllForTest()
    kit = scopeKit()
    kit.signInAs('staff')
    expect(await kit.ipc.call('groupMessages.setTakes', { clientId: kit.clientId, takes: 'no' } as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'takes' } })
    expect(await kit.ipc.ok('groupMessages.takes', { clientId: kit.clientId })).toEqual({ takes: true })
  })
})

describe('the job that sends them', () => {
  const emit = ((event: string, payload: unknown) => void kit.ipc.events.push({ event, payload } as never)) as never
  const job = (mayRun?: () => boolean): void => void startJobs({ db: kit.db, log: memory, now: () => kit.now(), emit, ...(mayRun ? { mayRun } : {}) }, [GROUP_JOB])
  /** Lets this many seconds pass, and what they bring. */
  const pass = (seconds: number): Promise<unknown> => vi.advanceTimersByTimeAsync(seconds * 1000)
  const told = (): number => kit.ipc.events.filter((e) => e.event === 'groupMessages.changed').length
  const state = async (id: number): Promise<GroupMessageDetail> => kit.ipc.ok('groupMessages.get', { id })
  const go = async (over: Partial<GroupDraft> = {}): Promise<number> => (await kit.ipc.ok('groupMessages.start', { ...draft(over), key: (await kit.ipc.ok('groupMessages.preview', draft(over))).key, leaveOut: [] })).id

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    registerAllForTest()
    kit = scopeKit()
    ready(kit)
    kit.signInAs('manager')
  })

  it('sends one as soon as it is started, then one every so many seconds, and tells the screens', async () => {
    job()
    await pass(100)
    expect(mail.sent).toHaveLength(0)
    const id = await go()
    const clients = (await state(id)).counts.waiting + mail.sent.length
    expect(clients).toBeGreaterThan(1)
    await pass(1)
    expect(mail.sent).toHaveLength(1)
    const before = told()
    await pass(18)
    expect(mail.sent).toHaveLength(1)
    await pass(2)
    expect(mail.sent).toHaveLength(2)
    expect(told()).toBeGreaterThan(before)
    saveGroupSeconds(kit.db, actorFor('manager'), { seconds: 5 }, kit.now())
    wakeGroupMessages()
    await pass(5 * clients)
    expect(await state(id)).toMatchObject({ state: 'done', counts: { sent: clients, waiting: 0 } })
  })

  it('keeps to the pace when it is paused and goes on at once', async () => {
    job()
    const id = await go()
    await pass(1)
    await kit.ipc.ok('groupMessages.pause', { id })
    await pass(60)
    expect(mail.sent).toHaveLength(1)
    await kit.ipc.ok('groupMessages.resume', { id })
    await pass(1)
    expect(mail.sent).toHaveLength(2)
    await kit.ipc.ok('groupMessages.pause', { id })
    await kit.ipc.ok('groupMessages.resume', { id })
    await pass(1)
    expect(mail.sent).toHaveLength(2)
  })

  it('goes past a client who is left out after all without waiting its turn', async () => {
    job()
    const id = await go()
    const first = (await state(id)).clients[0].client.id
    await kit.ipc.ok('groupMessages.setTakes', { clientId: first, takes: false })
    await pass(1)
    expect([mail.sent.length, (await state(id)).counts.left_out]).toEqual([1, 1])
  })

  it('stops though an email is on its way, and sends no other', async () => {
    const quick = mail.send
    setGroupSend(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return quick(...args)
    })
    job()
    await go()
    await pass(0.5)
    stopJobs()
    await pass(120)
    expect(mail.sent).toHaveLength(1)
  })

  it('pauses nothing as it starts while the data is read-only', async () => {
    job()
    const id = await go()
    stopJobs()
    setLicenceService({ isReadOnly: () => true } as never)
    job()
    await pass(120)
    setLicenceService(null)
    expect((await state(id)).state).toBe('sending')
    // Once it can be written again it is paused, and never goes on by itself; one started meanwhile is let be.
    const other = await go({ subject: 'Another' })
    await pass(120)
    expect(mail.sent.map((m) => m.subject)).toEqual(['Another', 'Another'])
    expect([(await state(id)).pausedFor, (await state(other)).state]).toEqual(['closed', 'done'])
  })

  it('sends nothing while the data is read-only or another PC may have it, and goes on after', async () => {
    let may = false
    job(() => may)
    await go()
    await pass(120)
    expect(mail.sent).toHaveLength(0)
    may = true
    setLicenceService({ isReadOnly: () => true } as never)
    await pass(120)
    expect(mail.sent).toHaveLength(0)
    setLicenceService(null)
    await pass(60)
    expect(mail.sent.length).toBeGreaterThan(0)
  })

  it('stops with the other jobs, and pauses what it was sending when it starts again', async () => {
    job()
    const id = await go()
    await pass(1)
    stopJobs()
    await pass(300)
    expect([mail.sent.length, (await state(id)).state]).toEqual([1, 'sending'])
    job()
    await pass(300)
    expect(mail.sent).toHaveLength(1)
    expect(await state(id)).toMatchObject({ state: 'paused', pausedFor: 'closed' })
    // Paused once: when a person goes on with it, it goes on to the end.
    await kit.ipc.ok('groupMessages.resume', { id })
    await pass(300)
    expect([mail.sent.length > 1, (await state(id)).state]).toEqual([true, 'done'])
  })
})
