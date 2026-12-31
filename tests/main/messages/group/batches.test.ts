/**
 * Who a group reminder goes to and what is kept of it (block 11E;
 * src/main/messages/group/recipients.ts and batches.ts). Everyone is made up.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { GroupDraft, GroupMessage } from '@shared/contracts/group-messages'
import type { Db } from '@main/db/connection'
import { setSetting } from '@main/db/settings'
import { saveEmailSettings } from '@main/email/service'
import { groupMessageDetail, groupSeconds, listGroupMessages, pauseGroup, previewGroup, resumeGroup, saveGroupSeconds, setTakesGroupMessages, startGroup, stopGroup, takesGroupMessages } from '@main/messages/group/batches'
import { actorFor } from '../../../helpers/db'
import { clientWith, draft, NOW, practice } from './kit'

const manager = actorFor('manager')
const staff = actorFor('staff')
let db: Db
beforeEach(() => void (db = practice()))

const preview = (over: Partial<GroupDraft> = {}) => previewGroup(db, manager, draft(over), NOW)
const start = async (over: Partial<GroupDraft> = {}, leaveOut: number[] = []): Promise<GroupMessage> => startGroup(db, manager, { ...draft(over), key: (await preview(over)).key, leaveOut }, NOW)
const rows = (table: string): Array<Record<string, unknown>> => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Array<Record<string, unknown>>
const refusal = async (what: () => unknown): Promise<string> => {
  try {
    await what()
    return 'nothing was refused'
  } catch (err) {
    return (err as Error).message
  }
}

describe('who gets a group reminder', () => {
  it('is every client of the group, each at their own address or else a contact’s, the main one first', async () => {
    clientWith(db, 'Alder Ltd', 'office@alder-ltd.example')
    const birch = clientWith(db, 'Birch Ltd', ' ')
    db.prepare("INSERT INTO client_contacts (client_id, name, email, is_primary) VALUES (?, 'Bo Birch', 'bo@birch.example', 0), (?, 'Jo Birch', 'jo@birch.example', 1)").run(birch, birch)
    const { clients, ready, from, problem } = await preview()
    expect(clients.map((c) => [c.client.name, c.to, c.leftOutFor])).toEqual([['Alder Ltd', 'office@alder-ltd.example', null], ['Birch Ltd', 'jo@birch.example', null]])
    expect([ready, from, problem]).toEqual([2, 'Alder Accounts <office@alder.example> via SMTP server', null])
  })

  it('leaves out, and says why, whoever has no address, takes none, or whose record can’t fill in a blank', async () => {
    clientWith(db, 'Alder Ltd', 'a@a.example')
    const none = clientWith(db, 'Cedar Ltd', 'c@c.example')
    clientWith(db, 'Dogwood Ltd', 'not an address')
    db.prepare("UPDATE clients SET vat_number = '123456782' WHERE name <> 'Alder Ltd'").run()
    setTakesGroupMessages(db, staffOf(none), none, false, NOW)
    const { clients, ready } = await preview({ body: 'Your VAT number is {vat_number}.', })
    expect(clients.map((c) => [c.client.name, c.leftOutFor, c.blanks])).toEqual([['Alder Ltd', 'not_filled', ['{vat_number}']], ['Cedar Ltd', 'takes_none', undefined], ['Dogwood Ltd', 'no_address', undefined]])
    expect(ready).toBe(0)
  })

  it('takes a client’s name with brackets in it for a name, and a blank in the message for a blank', async () => {
    clientWith(db, 'Elm [Holdings] {uk} Ltd', 'e@e.example')
    expect((await preview()).ready).toBe(1)
    expect((await preview({ body: 'Please come on [date].' })).clients[0]).toMatchObject({ leftOutFor: 'not_filled', blanks: ['[date]'] })
  })

  it('is the client list’s own filter, and never a client the practice no longer acts for', async () => {
    clientWith(db, 'Fir Ltd', 'f@f.example', { assignedTo: staff.id })
    clientWith(db, 'Gorse Trader', 'g@g.example', { type: 'sole_trader' })
    clientWith(db, 'Hazel Ltd', 'h@h.example', { status: 'former_client' })
    const names = async (filter: GroupDraft['filter']): Promise<string[]> => (await preview({ filter })).clients.map((c) => c.client.name)
    expect(await names({})).toEqual(['Fir Ltd', 'Gorse Trader'])
    expect(await names({ type: 'sole_trader' })).toEqual(['Gorse Trader'])
    expect(await names({ assignee: staff.id })).toEqual(['Fir Ltd'])
    expect(await names({ status: 'former_client' })).toEqual([])
    // Whatever a screen says of which clients to look among.
    expect(await names({ view: 'all' } as never)).toEqual(['Fir Ltd', 'Gorse Trader'])
  })

  it('says how many share an address, since each gets one of their own', async () => {
    clientWith(db, 'Ivy Ltd', 'sam@s.example')
    clientWith(db, 'Juniper Ltd', 'Sam@S.example')
    clientWith(db, 'Kerria Ltd', 'k@k.example')
    expect((await preview()).clients.map((c) => c.sharedWith)).toEqual([1, 1, undefined])
  })

  it('is for managers and partners, and for so many at most', async () => {
    expect(await refusal(() => previewGroup(db, staff, draft(), NOW))).toMatch(/manager/)
    expect(await refusal(() => startGroup(db, staff, { ...draft(), key: 'x', leaveOut: [] }, NOW))).toMatch(/manager/)
    const add = db.prepare("INSERT INTO clients (code, name, type, status) VALUES (?, ?, 'company', 'active')")
    for (let i = 0; i < 501; i++) add.run(`Z${i}`, `Z${i}`)
    expect(await refusal(() => preview())).toBe('That’s 501 clients, and a group reminder goes to at most 500. Narrow the group first.')
  })
})
const staffOf = (clientId: number) => (db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(staff.id, clientId), staff)

describe('starting one', () => {
  it('writes down each email as it will go, before any has, with those who get none', async () => {
    const alder = clientWith(db, 'Alder Ltd', 'a@a.example')
    clientWith(db, 'Birch Ltd', null)
    expect(await start()).toMatchObject({ name: 'Records for {client_name}', state: 'sending', startedBy: 'Morgan Manager', counts: { waiting: 1, left_out: 1, sent: 0 } })
    expect(rows('group_message_clients')).toMatchObject([
      { client_id: alder, address: 'a@a.example', subject: 'Records for Alder Ltd', body: 'Dear Sir or Madam\n\nPlease send your records.', state: 'waiting' },
      { address: null, subject: null, body: null, state: 'left_out', left_out_for: 'no_address' }
    ])
    expect(rows('audit_log').at(-1)).toMatchObject({ action: 'groupMessages.start', actor_name: 'Morgan Manager', summary: 'Started the group reminder “Records for {client_name}” to 1 client' })
    // What the log says of it names nobody it goes to.
    expect(JSON.stringify(rows('audit_log').at(-1))).not.toMatch(/a@a\.example|Alder Ltd/)
  })

  it('is refused when anything that would go has changed since it was looked at', async () => {
    const id = clientWith(db, 'Alder Ltd', 'a@a.example')
    const { key } = await preview()
    const go = (): Promise<string> => refusal(() => startGroup(db, manager, { ...draft(), key, leaveOut: [] }, NOW))
    for (const change of ["email = 'new@a.example'", "email = 'a@a.example', name = 'Alder & Co Ltd'", "name = 'Alder Ltd', status = 'ceased'"]) {
      db.prepare(`UPDATE clients SET ${change} WHERE id = ?`).run(id)
      expect(await go()).toMatch(/has changed since you looked/)
    }
    db.prepare("UPDATE clients SET status = 'active' WHERE id = ?").run(id)
    clientWith(db, 'Birch Ltd', 'b@b.example')
    expect(await go()).toMatch(/has changed since you looked/)
    expect(rows('group_messages')).toEqual([])
  })

  it('leaves out whoever was ticked off, and says so on its record', async () => {
    clientWith(db, 'Alder Ltd', 'a@a.example')
    const by = clientWith(db, 'Birch Ltd', 'b@b.example')
    expect(await start({}, [by])).toMatchObject({ counts: { waiting: 1, left_out: 1 } })
    expect(rows('group_message_clients')[1]).toMatchObject({ client_id: by, address: 'b@b.example', subject: null, body: null, state: 'left_out', left_out_for: 'by_hand' })
    expect(await refusal(() => start({}, ['x'] as never))).toBe('Choose who is left out again.')
  })

  it('is started once, however often it is asked for, until it has ended', async () => {
    clientWith(db, 'Alder Ltd', 'a@a.example')
    const { id } = await start()
    const again = 'This message to this group has been started already, and hasn’t ended. It is in the list: go on with it or stop it there.'
    expect(await refusal(() => start())).toBe(again)
    pauseGroup(db, manager, id, NOW)
    expect(await refusal(() => start({ filter: { search: 'x' } as never }))).toBe(again)
    expect((await start({ filter: { type: 'company' } })).id).not.toBe(id)
    stopGroup(db, manager, id, NOW)
    expect((await start()).id).toBeGreaterThan(id)
    expect(rows('group_messages').map((g) => g.chosen)).toEqual(['{}', '{"type":"company"}', '{}'])
  })

  it('is refused when nobody would get it, and while emails open in the mail app', async () => {
    clientWith(db, 'Birch Ltd', null)
    expect(await refusal(() => start())).toBe('Nobody in this group would get it.')
    const cedar = clientWith(db, 'Cedar Ltd', 'c@c.example')
    expect(await refusal(() => start({}, [cedar]))).toBe('Nobody in this group would get it.')
    saveEmailSettings(db, manager, { method: 'mail_app' }, NOW)
    clientWith(db, 'Alder Ltd', 'a@a.example')
    expect((await preview()).problem).toMatch(/open in the mail app/)
    expect(await refusal(() => start())).toMatch(/open in the mail app/)
  })

  it('is called by its template’s name, and refuses a message with nothing in it', async () => {
    clientWith(db, 'Alder Ltd', 'a@a.example')
    db.prepare("INSERT INTO email_templates (key, name, channel, subject, body) VALUES ('records', 'Records please', 'email', 's', 'b')").run()
    expect((await start({ templateKey: 'records' })).name).toBe('Records please')
    expect(await refusal(() => preview({ body: ' ' }))).toMatch(/message/i)
    expect(await refusal(() => preview({ subject: 'Two\nlines' }))).toBe('The subject is one line.')
  })
})

describe('one that was started', () => {
  let id: number
  beforeEach(async () => {
    clientWith(db, 'Alder Ltd', 'a@a.example')
    clientWith(db, 'Birch Ltd', 'b@b.example')
    id = (await start()).id
  })

  it('is paused, goes on in the name of whoever says so, and is stopped for good', () => {
    expect(pauseGroup(db, manager, id, NOW)).toMatchObject({ state: 'paused', pausedFor: 'person' })
    expect(resumeGroup(db, actorFor('partner'), id, NOW)).toMatchObject({ state: 'sending', pausedFor: null })
    expect(rows('group_messages')[0]).toMatchObject({ created_by: manager.id, updated_by: actorFor('partner').id })
    expect(stopGroup(db, manager, id, NOW)).toMatchObject({ state: 'stopped', finishedAt: NOW.toISOString(), counts: { waiting: 0, left_out: 2 } })
    expect(rows('group_message_clients').map((x) => [x.left_out_for, x.body])).toEqual([['stopped', null], ['stopped', null]])
    expect(() => resumeGroup(db, manager, id, NOW)).toThrow('This group reminder has ended, so it can’t go on. Start a new one.')
    expect(stopGroup(db, manager, id, NOW).state).toBe('stopped')
    expect(pauseGroup(db, manager, id, NOW).state).toBe('stopped')
    expect(rows('audit_log').slice(-3).map((a) => a.action)).toEqual(['groupMessages.pause', 'groupMessages.resume', 'groupMessages.stop'])
  })

  it('doesn’t go on while emails can’t be sent from the app', () => {
    pauseGroup(db, manager, id, NOW)
    saveEmailSettings(db, manager, { method: 'mail_app' }, NOW)
    expect(() => resumeGroup(db, manager, id, NOW)).toThrow(/open in the mail app/)
  })

  it('is listed with the newest first, and shown with each client', async () => {
    const second = await start({ subject: 'Another' })
    expect(listGroupMessages(db, manager).messages.map((m) => m.id)).toEqual([second.id, id])
    expect(groupMessageDetail(db, manager, id)).toMatchObject({ id, body: draft().body, cameBack: 0, clients: [{ client: { name: 'Alder Ltd' }, to: 'a@a.example', state: 'waiting' }, { client: { name: 'Birch Ltd' } }] })
    expect(() => groupMessageDetail(db, manager, 99)).toThrow('That group reminder is no longer here.')
    for (const act of [() => listGroupMessages(db, staff), () => groupMessageDetail(db, staff, id), () => pauseGroup(db, staff, id, NOW), () => resumeGroup(db, staff, id, NOW), () => stopGroup(db, staff, id, NOW)]) expect(act).toThrow(/manager/)
  })
})

describe('the pace, and who takes none', () => {
  it('is 20 seconds until a manager says otherwise, within limits', () => {
    expect(groupSeconds(db)).toBe(20)
    expect(saveGroupSeconds(db, manager, { seconds: 60 }, NOW)).toEqual({ seconds: 60 })
    expect([groupSeconds(db), listGroupMessages(db, manager).seconds]).toEqual([60, 60])
    for (const seconds of [4, 301, 1.5]) expect(() => saveGroupSeconds(db, manager, { seconds }, NOW)).toThrow()
    expect(() => saveGroupSeconds(db, staff, { seconds: 30 }, NOW)).toThrow(/manager/)
    // Whatever is stored, never faster than the limit, nor so slow that it stands still.
    for (const stored of [0, 100_000, '60']) {
      setSetting(db, 'messages', 'groupSeconds', stored, null)
      expect(groupSeconds(db), String(stored)).toBe(20)
    }
  })

  it('is said of a client by whoever sees them, and once', () => {
    const id = clientWith(db, 'Alder Ltd', 'a@a.example', { assignedTo: staff.id })
    const other = clientWith(db, 'Birch Ltd', 'b@b.example')
    expect(takesGroupMessages(db, staff, id)).toEqual({ takes: true })
    const audited = rows('audit_log').length
    expect(setTakesGroupMessages(db, staff, id, false, NOW)).toEqual({ takes: false })
    expect(setTakesGroupMessages(db, staff, id, false, NOW)).toEqual({ takes: false })
    expect([takesGroupMessages(db, staff, id).takes, rows('audit_log').length]).toEqual([false, audited + 1])
    expect(setTakesGroupMessages(db, staff, id, true, NOW)).toEqual({ takes: true })
    expect(rows('group_opt_outs')).toEqual([])
    expect(() => setTakesGroupMessages(db, staff, other, false, NOW)).toThrow()
  })
})
