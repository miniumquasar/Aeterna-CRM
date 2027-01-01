/**
 * Setting up a mailbox (block 11D; src/main/messages/mail/mailboxes.ts): who
 * may, what is asked for, what becomes of its password, and how far it has
 * been read. Everyone is made up.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { MailboxInput } from '@shared/contracts/mailboxes'
import type { MailboxesRow } from '@main/db/schema.generated'
import type { Db } from '@main/db/connection'
import { accountOf, listMailboxes, mailboxRows, readSoFar, rememberChecked, rememberRead, removeMailbox, saveMailbox, tryMailbox, TYPE_IT_AGAIN } from '@main/messages/mail/mailboxes'
import { MailError, type MailAccount, type MailSession } from '@main/messages/mail/reader'
import { actorFor, createTestDb } from '../../../helpers/db'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const partner = actorFor('partner')
const PASSWORD = ' made-up pass '
const OFFICE: MailboxInput = { name: 'Office', address: 'Office@Alder.example', host: 'IMAP.Alder.example', port: 993, security: 'tls', username: 'office@alder.example', password: PASSWORD, readsSent: true }

let db: Db
beforeEach(() => (db = createTestDb().db))
const save = (values: Partial<MailboxInput> = {}, id: number | null = null) => saveMailbox(db, partner, { id, values: { ...OFFICE, ...values } }, NOW)
const row = (id = 1): MailboxesRow => mailboxRows(db).find((r) => r.id === id) as MailboxesRow
const auditLog = (): string => JSON.stringify(db.prepare('SELECT * FROM audit_log').all())

describe('a mailbox', () => {
  it('is set up by a partner, read from today, and seen by managers', () => {
    expect(save()).toEqual({
      id: 1, name: 'Office', address: 'office@alder.example', service: 'imap', account: null, host: 'imap.alder.example', port: 993, security: 'tls', username: 'office@alder.example',
      readsSent: true, readFrom: '2026-12-30', paused: false, lastCheckedAt: null, lastReadAt: null, problem: null
    })
    expect(listMailboxes(db, actorFor('manager'))).toHaveLength(1)
    expect(() => listMailboxes(db, actorFor('staff'))).toThrow(/manager/)
    expect(() => saveMailbox(db, actorFor('manager'), { values: OFFICE }, NOW)).toThrow(/partner/)
    expect(() => removeMailbox(db, actorFor('manager'), 1, NOW)).toThrow(/partner/)
  })

  it('is read a while back where that is chosen, and by its address where it has no name', () => {
    expect(save({ readBack: 30, name: '' })).toMatchObject({ readFrom: '2026-11-30', name: 'Office@Alder.example' })
    expect(() => save({ readBack: 14 as never, username: 'b' })).toThrow('Choose how far back')
  })

  it('has its password sealed, and never gives it back, logs it or audits it', () => {
    save()
    expect(row().password_enc).toMatch(/^v\d+:/)
    expect(accountOf(row())).toEqual({ host: 'imap.alder.example', port: 993, security: 'tls', username: 'office@alder.example', password: PASSWORD })
    save({ password: 'another made-up' }, 1)
    expect(accountOf(row()).password).toBe('another made-up')
    expect(JSON.stringify(listMailboxes(db, partner))).not.toMatch(/made-up|v\d+:/)
    expect(auditLog()).not.toMatch(/made-up|password_enc/)
    expect(auditLog()).toContain('Changed the mailbox Office, with a new password')
  })

  it('keeps its password only for the server and the person it was typed for', () => {
    save()
    expect(save({ name: 'The office', password: null, readsSent: false, paused: true }, 1)).toMatchObject({ name: 'The office', readsSent: false, paused: true })
    expect(accountOf(row()).password).toBe(PASSWORD)
    for (const elsewhere of [{ host: 'thief.example' }, { username: 'sam' }, { port: 143 }, { security: 'starttls' as const }]) expect(() => save({ ...elsewhere, password: undefined }, 1)).toThrow(TYPE_IT_AGAIN)
    expect(() => save({ password: '' })).toThrow('Enter the password')
  })

  it('says so when its password can’t be read any more', () => {
    save()
    db.prepare("UPDATE mailboxes SET password_enc = 'v1:AAAA:BBBB'").run()
    expect(() => accountOf(row())).toThrow('Type it again')
  })

  it('is set up once, and there are only so many', () => {
    save()
    expect(() => save({ host: 'imap.alder.example', username: 'OFFICE@alder.example' })).toThrow('set up already, as “Office”')
    for (let i = 2; i <= 10; i++) save({ username: `person${i}` })
    expect(() => save({ username: 'one too many' })).toThrow('At most 10')
  })

  it('asks for what is missing or wrong, box by box', () => {
    const refused = (values: Partial<Record<keyof MailboxInput, unknown>>): unknown => {
      try {
        save(values as Partial<MailboxInput>)
        return 'saved'
      } catch (err) {
        return (err as { field?: string }).field
      }
    }
    expect(refused({ address: 'office' })).toBe('address')
    expect(refused({ host: 'http://x' })).toBe('host')
    expect(refused({ host: '' })).toBe('host')
    expect(refused({ port: 0 })).toBe('port')
    expect(refused({ port: null })).toBe('port')
    expect(refused({ security: 'none' })).toBe('security')
    expect(refused({ username: 'a\r\nb' })).toBe('username')
    expect(refused({ password: 'a\nb' })).toBe('password')
    expect(refused({ password: 7 })).toBe('password')
    expect(mailboxRows(db)).toEqual([])
  })

  it('goes with its password and how far it was read, and nothing else', () => {
    save()
    rememberRead(db, 1, 'inbox', { path: 'INBOX', uidValidity: '7', lastUid: 12 }, NOW)
    db.prepare(
      "INSERT INTO messages (channel, source, outside_id, sender_address, sender_key, body, sent_at, delete_on, mailbox_id) VALUES ('email', 'mailbox', 'a@b', 'x@example.com', 'x@example.com', 'Hello', '2026-12-29T10:00:00.000Z', '2027-03-30', 1)"
    ).run()
    removeMailbox(db, partner, 1, NOW)
    expect(mailboxRows(db)).toEqual([])
    expect(db.prepare('SELECT count(*) FROM mailbox_folders').pluck().get()).toBe(0)
    expect(db.prepare('SELECT mailbox_id, state FROM messages').get()).toEqual({ mailbox_id: null, state: 'held' })
    expect(() => removeMailbox(db, partner, 1, NOW)).toThrow('no longer here')
  })
})

describe('how far it has been read', () => {
  it('is remembered folder by folder, and forgotten for another mailbox', () => {
    save({ readBack: 90 })
    expect(readSoFar(db, 1, 'inbox')).toBeNull()
    rememberRead(db, 1, 'inbox', { path: 'INBOX', uidValidity: '7', lastUid: 12 }, NOW)
    rememberRead(db, 1, 'sent', { path: 'Sent', uidValidity: '9', lastUid: 3 }, NOW)
    rememberRead(db, 1, 'inbox', { path: 'INBOX', uidValidity: '7', lastUid: 15 }, NOW)
    expect([readSoFar(db, 1, 'inbox'), readSoFar(db, 1, 'sent')]).toMatchObject([{ uid_validity: '7', last_uid: 15 }, { path: 'Sent', last_uid: 3 }])
    save({ port: 1993, password: 'x' }, 1)
    expect(readSoFar(db, 1, 'inbox')).not.toBeNull()
    const changed = save({ host: 'imap.birch.example', port: 1993, password: 'x' }, 1)
    expect(readSoFar(db, 1, 'inbox')).toBeNull()
    // Another mailbox is read from the day it is set up: nobody was asked how far back.
    expect(changed.readFrom).toBe('2026-12-30')
  })

  it('has when it was checked, when it was last read to the end, and what went wrong', () => {
    save()
    rememberChecked(db, 1, null, true, NOW)
    rememberChecked(db, 1, 'The mail server couldn’t be reached.', false, new Date('2026-12-30T11:00:00.000Z'))
    expect(listMailboxes(db, partner)[0]).toMatchObject({ lastCheckedAt: '2026-12-30T11:00:00.000Z', lastReadAt: NOW.toISOString(), problem: 'The mail server couldn’t be reached.' })
    // Changing it is somebody dealing with that.
    expect(save({ password: 'x' }, 1).problem).toBeNull()
  })
})

describe('trying one', () => {
  const session = (over: Partial<MailSession> = {}): MailSession & { closed: number } => ({
    inbox: 'INBOX', sent: 'Sent', closed: 0, open: async () => ({ uidValidity: '1', newest: 4, count: 3 }), newer: async () => [], read: async () => null, readHeaders: async () => null,
    async close() {
      this.closed++
    },
    ...over
  })

  it('signs in with what was typed, or with what is held, and says what was found', async () => {
    const used: MailAccount[] = []
    const mail = session()
    const open = async (account: MailAccount): Promise<MailSession> => (used.push(account), mail)
    expect(await tryMailbox(db, partner, { values: OFFICE }, open)).toEqual({ inbox: 3, sent: 'Sent' })
    expect(mailboxRows(db)).toEqual([])
    save()
    await tryMailbox(db, partner, { id: 1, values: { ...OFFICE, password: null } }, open)
    expect(used.map((a) => a.password)).toEqual([PASSWORD, PASSWORD])
    await expect(tryMailbox(db, partner, { id: 1, values: { ...OFFICE, host: 'thief.example', password: null } }, open)).rejects.toThrow(TYPE_IT_AGAIN)
    expect(used).toHaveLength(2)
    expect(mail.closed).toBe(2)
    await expect(tryMailbox(db, actorFor('manager'), { values: OFFICE }, open)).rejects.toThrow(/partner/)
  })

  it('is let go of when it can’t be read', async () => {
    const mail = session({ open: () => Promise.reject(new MailError('No Inbox', 'account')) })
    await expect(tryMailbox(db, partner, { values: OFFICE }, async () => mail)).rejects.toThrow('No Inbox')
    expect(mail.closed).toBe(1)
  })
})
