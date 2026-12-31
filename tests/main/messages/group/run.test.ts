/**
 * Sending a group reminder, one client at a time (block 11E;
 * src/main/messages/group/run.ts), with a stand-in for what sends one email.
 * Everyone is made up.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GroupDraft } from '@shared/contracts/group-messages'
import type { Db } from '@main/db/connection'
import { saveEmailSettings } from '@main/email/service'
import { UserFacingError } from '@main/ipc/errors'
import { groupMessageDetail, pauseGroup, previewGroup, resumeGroup, setTakesGroupMessages, startGroup, stopGroup, tryGroupAgain } from '@main/messages/group/batches'
import { beingSent, pauseInterrupted, sendNext, type RunDeps, type Step } from '@main/messages/group/run'
import { clientTimeline } from '@main/records/comms/communications'
import { recordReturn } from '@main/records/comms/returns'
import { actorFor } from '../../../helpers/db'
import { clientWith, draft, later, practice, standIn } from './kit'

const manager = actorFor('manager')
const partner = actorFor('partner')
let db: Db
let mail: ReturnType<typeof standIn>
let seconds: number
let clients: number[]
const log = vi.fn()
const deps = (): RunDeps => ({ send: mail.send, now: () => later((seconds += 1)), log })
const step = (): Promise<Step> => sendNext(db, deps())
const start = async (over: Partial<GroupDraft> = {}): Promise<number> => (await startGroup(db, manager, { ...draft(over), key: (await previewGroup(db, manager, draft(over), later(0))).key, leaveOut: [] }, later(seconds))).id
const refusalOf = (work: () => unknown): string => {
  try {
    work()
    return 'not refused'
  } catch (err) {
    return (err as Error).message
  }
}
const shown = (id: number) => groupMessageDetail(db, manager, id)
const notices = (): Array<Record<string, unknown>> => db.prepare('SELECT kind, audience, title, body, done_at IS NOT NULL AS done FROM notifications ORDER BY id').all() as Array<Record<string, unknown>>

beforeEach(() => {
  db = practice()
  mail = standIn()
  seconds = 0
  log.mockReset()
  clients = ['Alder Ltd', 'Birch Ltd', 'Cedar Ltd', 'Dogwood Ltd'].map((name) => clientWith(db, name, `${name[0].toLowerCase()}@x.example`))
})

describe('a group reminder that is being sent', () => {
  it('goes to one client after another, each in their own conversation, and is done after the last', async () => {
    const id = await start()
    expect(await step()).toEqual({ groupId: id, clientId: clients[0], tried: true })
    expect(mail.sent).toEqual([{ clientId: clients[0], to: 'a@x.example', subject: 'Records for Alder Ltd', body: 'Dear Sir or Madam\n\nPlease send your records.', templateKey: null }])
    expect(shown(id)).toMatchObject({ state: 'sending', counts: { sent: 1, waiting: 3 } })
    for (let i = 0; i < 3; i++) await step()
    expect(await step()).toEqual({ groupId: id, clientId: null, tried: false })
    expect(shown(id)).toMatchObject({ state: 'done', counts: { sent: 4, waiting: 0 } })
    expect(await step()).toBeNull()
    expect(clientTimeline(db, manager, clients[3], later(seconds)).items).toMatchObject([{ subject: 'Records for Dogwood Ltd', status: 'sent', author: { name: 'Morgan Manager' } }])
    // The text is in the conversation, and no longer here.
    expect(db.prepare('SELECT count(*) FROM group_message_clients WHERE body IS NOT NULL OR subject IS NOT NULL').pluck().get()).toBe(0)
  })

  it('goes on past one that can’t be sent, and says why', async () => {
    const id = await start()
    mail.refuses = 'The mail server didn’t accept the address.'
    await step()
    mail.refuses = null
    mail.throws = new UserFacingError('not_found', 'That client no longer exists.')
    await step()
    mail.throws = null
    await step()
    expect(shown(id).clients.map((c) => [c.state, c.problem])).toEqual([['failed', 'The mail server didn’t accept the address.'], ['failed', 'That client no longer exists.'], ['sent', null], ['waiting', null]])
    expect(log).not.toHaveBeenCalled()
  })

  it('sends those that couldn’t go once more, to the address each client has now, and no other', async () => {
    const id = await start()
    mail.refuses = 'No such mailbox.'
    await step()
    mail.refuses = null
    expect(refusalOf(() => tryGroupAgain(db, manager, id, later(seconds)))).toMatch(/still being sent/)
    for (let i = 0; i < 4; i++) await step()
    expect(shown(id)).toMatchObject({ state: 'done', counts: { sent: 3, failed: 1 } })
    db.prepare("UPDATE clients SET email = 'right@x.example', name = 'Alder & Co Ltd' WHERE id = ?").run(clients[0])
    mail.sent.length = 0
    expect(tryGroupAgain(db, partner, id, later(seconds))).toMatchObject({ state: 'sending', finishedAt: null, counts: { waiting: 1, failed: 0, sent: 3 } })
    await step()
    await step()
    // Word for word what was looked at.
    expect(mail.sent).toMatchObject([{ clientId: clients[0], to: 'right@x.example', subject: 'Records for Alder Ltd' }])
    expect(mail.by.at(-1)).toBe(partner.name)
    expect(shown(id)).toMatchObject({ state: 'done', counts: { sent: 4, failed: 0 } })
    // One that may have gone isn't one that couldn't go.
    db.prepare("UPDATE group_message_clients SET state = 'unsure' WHERE client_id = ?").run(clients[1])
    db.prepare("UPDATE group_message_clients SET state = 'failed', subject = 'Records', body = 'Please.' WHERE client_id = ?").run(clients[2])
    expect(tryGroupAgain(db, manager, id, later(seconds)).counts).toMatchObject({ waiting: 1, unsure: 1, failed: 0 })
    for (let i = 0; i < 2; i++) await step()
    expect(refusalOf(() => tryGroupAgain(db, manager, id, later(seconds)))).toMatch(/has gone/)
  })

  it('tries none again once it was stopped, and keeps their words no longer', async () => {
    const id = await start()
    mail.refuses = 'Too many emails.'
    for (let i = 0; i < 3; i++) await step()
    expect(shown(id)).toMatchObject({ state: 'paused' })
    // Three that failed before don’t pause it once they are tried again.
    mail.refuses = null
    tryGroupAgain(db, manager, id, later(seconds))
    expect(notices()[0].done).toBe(1)
    mail.refuses = 'No such mailbox.'
    await step()
    expect(shown(id)).toMatchObject({ state: 'sending', counts: { failed: 1, waiting: 3 } })
    stopGroup(db, manager, id, later(seconds))
    expect(refusalOf(() => tryGroupAgain(db, manager, id, later(seconds)))).toMatch(/was stopped/)
    expect(db.prepare('SELECT count(*) FROM group_message_clients WHERE body IS NOT NULL OR subject IS NOT NULL').pluck().get()).toBe(0)
  })

  it('stops after three in a row that can’t be, tells the managers, and goes on when one says so', async () => {
    const id = await start()
    mail.refuses = 'Too many emails.'
    for (let i = 0; i < 3; i++) await step()
    expect(shown(id)).toMatchObject({ state: 'paused', pausedFor: 'failing', counts: { failed: 3, waiting: 1 } })
    expect(notices()).toEqual([{ kind: 'comms.groupPaused', audience: 'managers', title: 'The group reminder “Records for {client_name}” is paused', body: expect.stringMatching(/^The last 3 emails couldn’t be sent/), done: 0 }])
    expect(await step()).toBeNull()
    mail.refuses = null
    resumeGroup(db, manager, id, later(seconds))
    expect(notices()[0].done).toBe(1)
    await step()
    expect(shown(id).counts).toMatchObject({ failed: 3, sent: 1 })
  })

  it('says something went wrong, and logs it without a name, when what sends it breaks', async () => {
    const id = await start()
    await sendNext(db, { ...deps(), send: () => Promise.reject(new Error('boom a@x.example')) })
    expect(shown(id).clients[0]).toMatchObject({ state: 'failed', problem: 'Something went wrong while it was being sent.' })
    expect(log.mock.calls[0][0]).toBe(`An email of the group reminder ${id} couldn’t be sent.`)
  })

  it('leaves out a client who meanwhile takes none, or is one no longer, without waiting its turn', async () => {
    const id = await start()
    setTakesGroupMessages(db, manager, clients[0], false, later(seconds))
    db.prepare("UPDATE clients SET status = 'former_client' WHERE id = ?").run(clients[1])
    expect([await step(), await step()]).toEqual([{ groupId: id, clientId: clients[0], tried: false }, { groupId: id, clientId: clients[1], tried: false }])
    expect(shown(id).clients.map((c) => c.leftOutFor)).toEqual(['takes_none', 'not_current', null, null])
    expect(mail.sent).toEqual([])
  })

  it('waits for somebody else when whoever started it can’t send any more, and for the settings when email can’t be sent', async () => {
    const id = await start()
    db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(manager.id)
    expect(await step()).toEqual({ groupId: id, clientId: null, tried: false })
    expect(shown(id)).toMatchObject({ state: 'paused', pausedFor: 'sender' })
    resumeGroup(db, actorFor('partner'), id, later(seconds))
    await step()
    expect(mail.by).toEqual(['Pat Partner'])
    db.prepare("UPDATE users SET role = 'staff' WHERE id = ?").run(actorFor('partner').id)
    await step()
    expect(shown(id)).toMatchObject({ state: 'paused', pausedFor: 'sender' })
    db.prepare("UPDATE users SET role = 'partner' WHERE id = ?").run(actorFor('partner').id)
    resumeGroup(db, actorFor('partner'), id, later(seconds))
    saveEmailSettings(db, actorFor('partner'), { method: 'mail_app' }, later(seconds))
    await step()
    expect(shown(id)).toMatchObject({ state: 'paused', pausedFor: 'not_ready' })
    expect(mail.sent).toHaveLength(1)
  })

  it('stays paused or stopped when that is said while one is on its way, and that one is still counted', async () => {
    const id = await start()
    const during = (act: () => void) => sendNext(db, { ...deps(), send: async (...args) => (act(), mail.send(...args)) })
    await during(() => void pauseGroup(db, manager, id, later(seconds)))
    expect(shown(id)).toMatchObject({ state: 'paused', pausedFor: 'person', counts: { sent: 1, waiting: 3 } })
    resumeGroup(db, manager, id, later(seconds))
    mail.refuses = 'No.'
    await step()
    await step()
    await during(() => void stopGroup(db, manager, id, later(seconds)))
    expect(shown(id)).toMatchObject({ state: 'stopped', pausedFor: null, counts: { sent: 1, failed: 3, waiting: 0 } })
  })

  it('is taken after one that was started before it', async () => {
    const first = await start()
    seconds += 10
    const second = await start({ subject: 'Another' })
    const order: number[] = []
    for (let s = await step(); s; s = await step()) if (s.tried) order.push(s.groupId)
    expect(order).toEqual([...Array(4).fill(first), ...Array(4).fill(second)])
  })
})

describe('one the app was closed on', () => {
  it('is paused, tells the managers, and doesn’t send again what may have gone', async () => {
    const id = await start()
    await step()
    db.prepare("UPDATE group_message_clients SET state = 'sending' WHERE client_id = ?").run(clients[1])
    expect(pauseInterrupted(db, [], later(seconds))).toBe(0)
    expect(pauseInterrupted(db, beingSent(db), later(seconds))).toBe(1)
    expect(shown(id)).toMatchObject({ state: 'paused', pausedFor: 'closed', counts: { sent: 1, unsure: 1, waiting: 2 } })
    expect(notices()).toMatchObject([{ title: 'The group reminder “Records for {client_name}” is paused', done: 0 }])
    expect(pauseInterrupted(db, [id], later(seconds))).toBe(0)
    resumeGroup(db, manager, id, later(seconds))
    while (await step());
    expect(mail.sent.map((m) => m.clientId)).toEqual([clients[0], clients[2], clients[3]])
    expect(shown(id).state).toBe('done')
  })
})

describe('emails of one that came back', () => {
  it('are counted and shown with why, and told once for all of them', async () => {
    const id = await start()
    await step()
    await step()
    const sent = db.prepare('SELECT communication_id FROM group_message_clients WHERE communication_id IS NOT NULL ORDER BY id').pluck().all() as number[]
    recordReturn(db, sent[0], { address: 'a@x.example', reason: '550 no such user' }, later(seconds))
    recordReturn(db, sent[1], { address: null, reason: null }, later(seconds))
    expect(shown(id)).toMatchObject({ cameBack: 2, clients: [{ cameBack: '550 no such user' }, { cameBack: 'The mail server gave no reason.' }, {}, {}] })
    expect(shown(id).clients[2]).not.toHaveProperty('cameBack')
    expect(notices()).toMatchObject([{ kind: 'comms.groupReturned', title: 'Some emails of “Records for {client_name}” came back' }])
  })
})
