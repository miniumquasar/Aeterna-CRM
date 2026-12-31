/**
 * A mail server's report that an email didn't arrive (block 11E;
 * src/main/messages/mail/returned.ts, take.ts; src/main/records/comms/
 * returns.ts). Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseEmail } from '@main/messages/mail/parse'
import { clientTimeline } from '@main/records/comms/communications'
import { actorFor } from '../../../helpers/db'
import { NOW } from '../kit'
import { mailPractice, type MailPractice } from './kit'
import { report } from './report'

describe('a report that an email didn’t arrive', () => {
  it('says which email, whom it didn’t reach and why, however it has the email with it', async () => {
    const said = { ids: ['own-1@alder.example'], gaveUp: true, address: 'ann.lee@example.com', reason: '550 5.1.1 <ann.lee@example.com>: Recipient address rejected: User unknown' }
    expect((await parseEmail(report())).returned).toEqual(said)
    expect((await parseEmail(report({ original: 'text/rfc822-headers' }))).returned).toEqual(said)
    expect((await parseEmail(report({ original: null, answers: 'own-1@alder.example' }))).returned).toEqual(said)
  })

  it('makes do with what it has, and takes nothing for an address that isn’t one', async () => {
    const { returned } = await parseEmail(report({ fields: ['Final-Recipient: rfc822; not an address', 'Action: failed', 'Status: 5.2.2'] }))
    expect(returned).toMatchObject({ gaveUp: true, address: null, reason: '5.2.2' })
    // The address the practice wrote to, where the server says what became of it on the way.
    const passedOn = report({ fields: ['Original-Recipient: rfc822; ann.lee@example.com', 'Final-Recipient: rfc822; box-7@mail.example.com', 'Action: failed'] })
    expect((await parseEmail(passedOn)).returned?.address).toBe('ann.lee@example.com')
    expect((await parseEmail(report({ fields: ['Action: failed'] }))).returned).toMatchObject({ gaveUp: true, address: null, reason: null })
  })

  it('has given up when one of those it was for wasn’t reached, and not while it is still trying', async () => {
    const two = report({ fields: ['Final-Recipient: rfc822; bob@example.com', 'Action: delivered', '', 'Final-Recipient: rfc822; ann.lee@example.com', 'Action: failed', 'Status: 5.1.1'] })
    expect((await parseEmail(two)).returned).toMatchObject({ gaveUp: true, address: 'ann.lee@example.com' })
    expect((await parseEmail(report({ action: 'delayed' }))).returned).toMatchObject({ gaveUp: false })
  })

  it('isn’t any other kind of report, nor an email that only says so in words', async () => {
    expect((await parseEmail(report({ kind: 'report-type=disposition-notification' }))).returned).toBeNull()
    expect((await parseEmail(Buffer.from('From: mailer-daemon@alder.example\r\nSubject: Undelivered Mail\r\n\r\nAction: failed'))).returned).toBeNull()
  })
})

describe('what becomes of one', () => {
  const partner = actorFor('partner')
  let p: MailPractice
  let client: number
  beforeEach(async () => {
    p = await mailPractice()
    client = p.clientWith('CL0101', 'Harbour Test Ltd', 'ann.lee@example.com')
  })
  afterEach(() => p.done())
  const sent = (direction = 'outgoing', author: number | null = partner.id): number =>
    Number(
      p.db
        .prepare("INSERT INTO communications (client_id, channel, direction, subject, body, status, message_id, happened_at, author_id) VALUES (?, 'email', ?, 'Your return', 'x', 'sent', 'own-1@alder.example', ?, ?)")
        .run(client, direction, NOW.toISOString(), author).lastInsertRowid
    )
  const notices = (): Array<Record<string, unknown>> => p.db.prepare('SELECT kind, recipient_id, audience, title, body, client_id FROM notifications ORDER BY id').all() as Array<Record<string, unknown>>
  const held = (): number => p.db.prepare('SELECT count(*) FROM messages').pluck().get() as number

  it('goes on the email it is about, once, and tells whoever sent it', async () => {
    const id = sent()
    expect(await p.take(report())).toEqual({ became: 'returned', clientId: client })
    const [item] = clientTimeline(p.db, partner, client, NOW).items
    expect([item.id, item.cameBack]).toEqual([id, { at: NOW.toISOString(), address: 'ann.lee@example.com', reason: '550 5.1.1 <ann.lee@example.com>: Recipient address rejected: User unknown' }])
    expect(notices()).toEqual([{ kind: 'comms.returned', recipient_id: partner.id, audience: null, title: 'An email to Harbour Test Ltd came back', body: expect.any(String), client_id: client }])
    expect(await p.take(report())).toEqual({ became: 'leftOut' })
    expect([notices().length, held()]).toEqual([1, 0])
    // The audit log has that it came back, and not whose address it was or what the server said.
    const audit = JSON.stringify(p.db.prepare("SELECT * FROM audit_log WHERE action = 'comms.returned'").all())
    expect(audit).toContain('An email to this client came back')
    expect(audit).not.toMatch(/ann\.lee|User unknown/i)
  })

  it('tells the managers when whoever sent it has left', async () => {
    p.db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(partner.id)
    sent()
    await p.take(report())
    expect(notices()).toMatchObject([{ recipient_id: null, audience: 'managers' }])
  })

  it('is left on the server while the server is still trying, and when the app doesn’t know the email or never sent it', async () => {
    expect(await p.take(report({ about: 'another@alder.example' }))).toEqual({ became: 'leftOut' })
    sent('incoming')
    expect(await p.take(report())).toEqual({ became: 'leftOut' })
    p.db.prepare("UPDATE communications SET direction = 'outgoing'").run()
    expect(await p.take(report({ action: 'delayed' }))).toEqual({ became: 'leftOut' })
    // One in the Sent folder is one somebody passed on, not news.
    expect(await p.take(report(), 'sent')).toEqual({ became: 'leftOut' })
    expect([notices(), held()]).toEqual([[], 0])
  })
})
