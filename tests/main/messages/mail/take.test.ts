/**
 * What becomes of an email that was read from a mailbox (block 11D;
 * src/main/messages/mail/take.ts), over real files. Everyone is made up.
 */
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { saveEnquiry } from '@main/intake/enquiries'
import { candidatesFor } from '@main/messages/match'
import { heldMessage, heldMessages } from '@main/messages/messages'
import { blockSenderOf } from '@main/messages/senders'
import { NO_ADDRESS, TOO_LARGE_TEXT } from '@main/messages/mail/take'
import { getCommunication, updateCommunication } from '@main/records/comms/communications'
import { actorFor, addClient } from '../../../helpers/db'
import { NOW } from '../kit'
import { email, mailPractice, OFFICE, type MailPractice } from './kit'

const manager = actorFor('manager')
let p: MailPractice
beforeEach(async () => void (p = await mailPractice()))
afterEach(() => p.done())

const all = (table: string): Array<Record<string, unknown>> => p.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Array<Record<string, unknown>>
const waiting = () => heldMessages(p.db, manager, undefined).rows
const HARBOUR = 'CL0101 Harbour Test Ltd'
/** An email the app sent this client before, known by this id. */
const sentTo = (clientId: number, messageId: string): void =>
  void p.db
    .prepare("INSERT INTO communications (client_id, channel, direction, subject, body, status, message_id, happened_at) VALUES (?, 'email', 'outgoing', 'Your return', 'x', 'sent', ?, ?)")
    .run(clientId, messageId, NOW.toISOString())
const harbour = (): number => p.clientWith('CL0101', 'Harbour Test Ltd', 'ann.lee@example.com')

describe('an email from somebody the practice knows', () => {
  it('is on the client’s record at once, with itself and its files in the client’s folder', async () => {
    const id = harbour()
    const raw = email({ id: 'm1@example.com', files: [['Bank statement.pdf', 'made up'], ['run.exe', 'made up']] })
    expect(await p.take(raw)).toEqual({ became: 'filed', clientId: id, enquiryId: null })
    expect(p.under(HARBOUR)).toEqual(['Correspondence/2026-12-29 Ann Lee - Our accounts.eml', 'Incoming/2026-12-29 Ann Lee - Bank statement.pdf'])
    expect(p.read(HARBOUR, 'Correspondence/2026-12-29 Ann Lee - Our accounts.eml')).toBe(raw.toString())
    expect(p.held()).toEqual([])
    expect(all('communications')).toMatchObject([
      {
        client_id: id, channel: 'email', direction: 'incoming', subject: 'Our accounts', body: 'Here they are.', status: 'logged', happened_at: '2026-12-29T18:30:00.000Z',
        with_whom: 'Ann Lee (ann.lee@example.com)', message_id: 'm1@example.com', author_id: null, created_by: null
      }
    ])
    expect(all('messages')).toMatchObject([{ state: 'filed', client_id: id, mailbox_id: p.mailboxId, waits_for: null, decided_by: null, body: null }])
    expect(all('client_files').map((f) => [f.source, f.added_by])).toEqual([['email', null], ['email', null]])
    expect(waiting()).toEqual([])
    expect(all('audit_log').filter((a) => a.action === 'messages.fileToClient')).toMatchObject([{ actor_id: null, actor_name: 'AETERNA CRM', summary: 'Filed an email with this client', client_id: id }])
  })

  it('has the client’s folder made for it when they were added since the last scan, and never made again once it has gone', async () => {
    const id = addClient(p.db, { code: 'CL0102', name: 'Quay New Ltd' })
    p.db.prepare("UPDATE clients SET email = 'ann.lee@example.com' WHERE id = ?").run(id)
    expect(await p.take(email({ id: 'm1@example.com' }))).toMatchObject({ became: 'filed', clientId: id })
    expect(p.under('CL0102 Quay New Ltd')).toEqual(['Correspondence/2026-12-29 Ann Lee - Our accounts.eml'])
    rmSync(join(p.root, 'CL0102 Quay New Ltd'), { recursive: true })
    expect(await p.take(email({ id: 'm2@example.com' }))).toEqual({ became: 'waiting' })
    expect([existsSync(join(p.root, 'CL0102 Quay New Ltd')), waiting()[0].subject]).toEqual([false, 'Our accounts'])
  })

  it('goes by a contact’s address as by the client’s own, however it is written', async () => {
    const id = p.client('CL0101', 'Harbour Test Ltd')
    p.db.prepare("INSERT INTO client_contacts (client_id, name, email) VALUES (?, 'Ann Lee', ' Ann.LEE@Example.com ')").run(id)
    expect(await p.take(email())).toMatchObject({ became: 'filed', clientId: id })
  })

  it('has its files encrypted, and no copy of itself, while there are no client folders', async () => {
    const id = harbour()
    p.reach(false)
    expect(await p.take(email({ files: [['Bank statement.pdf', 'made up']] }))).toMatchObject({ became: 'filed', clientId: id })
    expect(p.under(HARBOUR)).toEqual([])
    expect(all('documents')).toMatchObject([{ client_id: id, file_name: 'Bank statement.pdf', category: 'general', added_by: null }])
    expect([all('message_files').length, p.held()]).toEqual([1, []])
  })

  it('goes on an open enquiry’s record in the same way, and not on one that is lost', async () => {
    const { id } = saveEnquiry(p.db, manager, { values: { name: 'Ann Lee', email: 'ann.lee@example.com' } }, NOW)
    expect(await p.take(email({ id: 'a@x', files: [['Bank statement.pdf', 'made up']] }))).toEqual({ became: 'filed', clientId: null, enquiryId: id })
    expect(all('enquiry_entries')).toMatchObject([{ enquiry_id: id, kind: 'email', direction: 'incoming', body: 'Here they are.', author_id: null }])
    expect(p.under('Enquiries').map((f) => f.split('/').slice(1).join('/'))).toEqual(['Correspondence/2026-12-29 Ann Lee - Our accounts.eml', 'Incoming/2026-12-29 Ann Lee - Bank statement.pdf'])
    p.db.prepare("UPDATE enquiries SET status = 'lost', lost_reason = 'other', lost_on = '2026-12-30', erase_on = '2027-03-30' WHERE id = ?").run(id)
    expect(await p.take(email({ id: 'b@x' }))).toEqual({ became: 'waiting' })
  })

  it('is a record nobody can reword, though its follow-up can be set', async () => {
    harbour()
    await p.take(email({ id: 'm1@example.com' }))
    const said = getCommunication(p.db, manager, 1, NOW)
    expect(said.can.change).toBe(false)
    expect(() => updateCommunication(p.db, manager, { id: 1, values: { body: 'Something else' } }, NOW)).toThrow('An email read from a mailbox is a record of what it said')
    expect(updateCommunication(p.db, manager, { id: 1, values: { followUpOn: '2027-01-05' } }, NOW).followUpOn).toBe('2027-01-05')
  })

  it('waits with why when a file of it can’t be put in the folder, and loses nothing', async () => {
    p.clientWith('CL0101', 'Harbour Test Ltd', 'ann.lee@example.com')
    p.db.prepare("UPDATE file_folders SET missing_since = ?").run(NOW.toISOString())
    const { rmSync } = await import('node:fs')
    rmSync(`${p.root}/${HARBOUR}`, { recursive: true })
    expect(await p.take(email({ files: [['Bank statement.pdf', 'made up']] }))).toEqual({ became: 'waiting' })
    expect(waiting()).toMatchObject([{ waitsFor: 'folder', files: 1 }])
    expect(p.held()).toHaveLength(2)
    expect(p.logged).toHaveLength(1)
    expect(p.logged[0]).not.toMatch(/Ann|accounts|statement/)
  })
})

describe('an email the app can’t place', () => {
  it('waits when nobody has its sender’s address, with what it said and its files', async () => {
    expect(await p.take(email({ files: [['Bank statement.pdf', 'made up']] }))).toEqual({ became: 'waiting' })
    expect(waiting()).toMatchObject([{ senderName: 'Ann Lee', senderAddress: 'ann.lee@example.com', waitsFor: 'unknown', files: 1 }])
    expect(heldMessage(p.db, manager, 1)).toMatchObject({ body: 'Here they are.', files: [{ fileName: 'Bank statement.pdf' }] })
    expect(p.held()).toHaveLength(2)
  })

  it('waits when two have it, and never picks one', async () => {
    harbour()
    p.clientWith('CL0102', 'Quayside Test Ltd', 'ann.lee@example.com')
    expect(await p.take(email())).toEqual({ became: 'waiting' })
    expect([waiting()[0].waitsFor, all('communications')]).toEqual(['several', []])
  })

  it('is one client’s of the several when it answers an email of theirs', async () => {
    harbour()
    const quay = p.clientWith('CL0102', 'Quayside Test Ltd', 'ann.lee@example.com')
    sentTo(quay, '<ours@alder.example>')
    expect(await p.take(email({ id: 'a@x', headers: ['In-Reply-To: <ours@alder.example>'] }))).toMatchObject({ became: 'filed', clientId: quay })
  })

  it('says what it answers, and waits, when the answer comes from an address nobody has', async () => {
    const id = p.client('CL0101', 'Harbour Test Ltd')
    sentTo(id, 'ours@alder.example')
    expect(await p.take(email({ headers: ['References: <else@x> <ours@alder.example>'] }))).toEqual({ became: 'waiting' })
    expect(heldMessage(p.db, manager, 1).answers).toEqual({ subject: 'Your return', sentAt: NOW.toISOString(), clientName: 'Harbour Test Ltd' })
    // Whose email it answers is offered first, and still only offered.
    p.clientWith('CL0102', 'Ann Lee', 'other@example.com')
    expect(candidatesFor(p.db, manager, 1).map((c) => [c.name, c.by, c.answered])).toEqual([['Harbour Test Ltd', [], true], ['Ann Lee', ['name'], undefined]])
  })

  it('waits by its heading alone when it is too large, whoever sent it', async () => {
    harbour()
    expect(await p.take(email().subarray(0, email().indexOf('\r\n\r\n') + 4), 'inbox', false)).toEqual({ became: 'waiting' })
    expect(waiting()).toMatchObject([{ waitsFor: 'too_large', senderAddress: 'ann.lee@example.com', files: 0 }])
    expect([heldMessage(p.db, manager, 1).body, p.held()]).toEqual([TOO_LARGE_TEXT, []])
  })

  it('waits when it names no sender, or isn’t an email at all', async () => {
    expect(await p.take(email({ from: 'nobody at all', id: 'a@x' }))).toEqual({ became: 'waiting' })
    expect(await p.take(Buffer.from([0, 255, 1, 2]))).toEqual({ became: 'waiting' })
    expect(waiting().map((m) => [m.senderAddress, m.waitsFor])).toEqual([[NO_ADDRESS, 'unreadable'], [NO_ADDRESS, 'unreadable']])
  })

  it('waits, plainly a client’s though it is, when a file of it couldn’t be kept', async () => {
    harbour()
    // What a full disk does, in a way a test can have it: nothing can be written there.
    rmSync(p.deps.heldRoot, { recursive: true, force: true })
    writeFileSync(p.deps.heldRoot, '')
    expect(await p.take(email({ id: 'm1@example.com', files: [['Bank statement.pdf', 'made up']] }))).toEqual({ became: 'waiting' })
    expect(waiting()).toMatchObject([{ waitsFor: 'unreadable', files: 0, preview: 'Here they are.' }])
  })

  it('has now for its time when it gives none, or one still to come', async () => {
    await p.take(email({ id: 'a@x', date: '' }))
    await p.take(email({ id: 'b@x', date: 'Wed, 30 Dec 2026 23:00:00 +0000' }))
    expect(waiting().map((m) => m.sentAt)).toEqual([NOW.toISOString(), NOW.toISOString()])
  })
})

describe('an email that is left on the server', () => {
  it('is one the practice’s own people sent each other, but not what a website’s form sends as the practice', async () => {
    p.db.prepare("UPDATE users SET email = 'sam@alder.example' WHERE id = (SELECT min(id) FROM users)").run()
    if (all('users').length === 0) p.db.prepare("INSERT INTO users (username, name, email, role) VALUES ('sam', 'Sam Staff', 'sam@alder.example', 'staff')").run()
    expect(await p.take(email({ id: 'a@x', from: 'Sam Staff <sam@alder.example>' }))).toEqual({ became: 'leftOut' })
    expect(await p.take(email({ id: 'b@x', from: `Website <${OFFICE}>`, headers: [`Reply-To: ${OFFICE}`] }))).toEqual({ became: 'leftOut' })
    expect(await p.take(email({ id: 'c@x', from: `Website <${OFFICE}>`, headers: ['Reply-To: Ann Lee <ann.lee@example.com>'] }))).toEqual({ became: 'waiting' })
    expect(waiting().map((m) => m.senderAddress)).toEqual(['ann.lee@example.com'])
  })

  it('is a blocked sender’s, which is counted, and a newsletter’s from somebody nobody knows', async () => {
    blockSenderOf(p.db, manager, { channel: 'email', key: 'ann.lee@example.com', address: 'ann.lee@example.com' }, 0, NOW)
    expect(await p.take(email({ id: 'a@x' }))).toEqual({ became: 'leftOut' })
    expect(await p.take(email({ id: 'b@x', from: 'news@shop.example', headers: ['List-Unsubscribe: <https://shop.example>'] }))).toEqual({ became: 'leftOut' })
    expect([all('messages'), p.held()]).toEqual([[], []])
    expect(all('message_senders')).toMatchObject([{ turned_away: 1 }])
  })

  it('is not a newsletter of a client’s', async () => {
    const id = harbour()
    expect(await p.take(email({ headers: ['List-Unsubscribe: <https://example.com>'] }))).toMatchObject({ became: 'filed', clientId: id })
  })
})

describe('an email the practice sent', () => {
  const sent = { from: OFFICE, to: `Ann Lee <ann.lee@example.com>, ${OFFICE}`, subject: 'Your accounts' }

  it('is on the client’s record as sent, with its files beside it', async () => {
    const id = harbour()
    expect(await p.take(email({ ...sent, id: 's1@alder.example', files: [['Accounts.pdf', 'made up']] }), 'sent')).toMatchObject({ became: 'filed', clientId: id })
    expect(all('communications')).toMatchObject([{ direction: 'outgoing', with_whom: 'Ann Lee (ann.lee@example.com)', status: 'logged', message_id: 's1@alder.example' }])
    expect(p.under(HARBOUR)).toEqual(['Correspondence/2026-12-29 to Ann Lee - Accounts.pdf', 'Correspondence/2026-12-29 to Ann Lee - Your accounts.eml'])
  })

  it('is the client’s it went to, though another client’s record has the practice’s own address', async () => {
    const id = harbour()
    p.clientWith('CL0103', 'Pier Test Ltd', OFFICE)
    expect(await p.take(email({ ...sent, id: 's1@alder.example' }), 'sent')).toMatchObject({ became: 'filed', clientId: id })
  })

  it('doesn’t bring a file the client’s folder has already, and says which it was', async () => {
    harbour()
    await p.take(email({ id: 'a@x', files: [['Accounts.pdf', 'made up']] }))
    const [there] = all('client_files').filter((f) => String(f.file_name).endsWith('.pdf'))
    await p.take(email({ ...sent, id: 's1@alder.example', files: [['Accounts signed.pdf', 'made up']] }), 'sent')
    expect(all('client_files').filter((f) => String(f.file_name).endsWith('.pdf'))).toHaveLength(1)
    expect(all('message_files').filter((f) => f.file_name === 'Accounts signed.pdf')).toMatchObject([{ state: 'filed', client_file_id: there.id }])
    expect(p.held()).toEqual([])
  })

  it('is left alone when it went to nobody the practice knows, and waits when it went to two', async () => {
    expect(await p.take(email({ ...sent, id: 'a@x' }), 'sent')).toEqual({ became: 'leftOut' })
    harbour()
    p.clientWith('CL0102', 'Quayside Test Ltd', 'bo@example.com')
    expect(await p.take(email({ ...sent, id: 'b@x', to: 'ann.lee@example.com, bo@example.com' }), 'sent')).toEqual({ became: 'waiting' })
    expect(waiting()).toMatchObject([{ sent: true, waitsFor: 'several' }])
  })

  it('is taken even when its reader’s own emails are blocked', async () => {
    const id = harbour()
    blockSenderOf(p.db, manager, { channel: 'email', key: 'ann.lee@example.com', address: 'ann.lee@example.com' }, 0, NOW)
    expect(await p.take(email({ ...sent, id: 'a@x' }), 'sent')).toMatchObject({ became: 'filed', clientId: id })
  })
})

describe('an email that is known', () => {
  it('is taken once, whichever mailbox it is read from again, and never again after it was dismissed', async () => {
    harbour()
    await p.take(email({ id: 'a@x' }))
    expect(await p.take(email({ id: 'a@x' }))).toEqual({ became: 'known' })
    await p.take(email({ id: 'b@x', from: 'bo@example.com' }))
    expect(await p.take(email({ id: 'b@x', from: 'bo@example.com' }))).toEqual({ became: 'known' })
    expect(await p.take(email({ from: 'cy@example.com' }))).toEqual({ became: 'waiting' })
    expect(await p.take(email({ from: 'cy@example.com' }))).toEqual({ became: 'known' })
    expect([all('communications').length, all('messages').length]).toEqual([1, 3])
  })

  it('is passed over when the app itself sent it', async () => {
    const id = harbour()
    sentTo(id, '<ours@alder.example>')
    expect(await p.take(email({ id: 'ours@alder.example', from: OFFICE, to: 'ann.lee@example.com' }), 'sent')).toEqual({ became: 'known' })
    expect(all('messages')).toEqual([])
  })
})
