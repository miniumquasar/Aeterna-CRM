/**
 * Checking the mailboxes (block 11D; src/main/messages/mail/check.ts) against
 * a stand-in server: what is read, in which order, from where, and what a
 * check that goes wrong leaves behind. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MailCheck } from '@shared/contracts/mailboxes'
import { checkMailboxes, MOST_EMAIL_BYTES, type CheckDeps } from '@main/messages/mail/check'
import { listMailboxes, readSoFar, removeMailbox, saveMailbox } from '@main/messages/mail/mailboxes'
import { MailError } from '@main/messages/mail/reader'
import { actorFor } from '../../../helpers/db'
import { NOW } from '../kit'
import { email, mailPractice, OFFICE, standIn, type MailPractice, type StandInServer } from './kit'

const partner = actorFor('partner')
let p: MailPractice
let server: StandInServer
let goOn: boolean
let taken: number
beforeEach(async () => {
  p = await mailPractice()
  server = standIn()
  goOn = true
  taken = 0
})
afterEach(() => p.done())

const deps = (): CheckDeps => ({ ...p.takeDeps(), open: server.open, follow: () => Promise.reject(new Error('none is at Microsoft 365')), now: () => NOW, mayGoOn: () => goOn, onTaken: () => void taken++ })
const check = (): Promise<MailCheck> => checkMailboxes(p.db, deps())
const from = (n: number, over: Parameters<typeof email>[0] = {}) => ({ uid: n, raw: email({ id: `m${n}@example.com`, from: `p${n}@example.com`, ...over }) })
const inbox = () => readSoFar(p.db, p.mailboxId, 'inbox')
const mailbox = () => listMailboxes(p.db, partner)[0]
const NOTHING: MailCheck = { read: 0, filed: 0, waiting: 0, leftOut: 0, problems: [] }

describe('a check', () => {
  it('reads what is new in each folder, what was sent first, and then only what has come since', async () => {
    p.clientWith('CL0101', 'Harbour Test Ltd', 'ann.lee@example.com')
    server.sent = [{ uid: 4, raw: email({ id: 's4@x', from: OFFICE, to: 'ann.lee@example.com' }) }, { uid: 5, raw: email({ id: 's5@x', from: OFFICE, to: 'nobody@example.com' }) }]
    server.inbox = [from(11), from(12, { from: 'ann.lee@example.com' })]
    expect(await check()).toEqual({ read: 4, filed: 2, waiting: 1, leftOut: 1, problems: [] })
    expect(server.asked).toEqual([`in ${OFFICE}`, 'read 4', 'read 5', 'read 11', 'read 12', 'out'])
    expect([taken, inbox()?.last_uid, readSoFar(p.db, p.mailboxId, 'sent')?.last_uid]).toEqual([3, 12, 5])
    expect(mailbox()).toMatchObject({ lastCheckedAt: NOW.toISOString(), lastReadAt: NOW.toISOString(), problem: null })

    server.asked = []
    expect(await check()).toEqual(NOTHING)
    server.inbox.push(from(13))
    expect(await check()).toMatchObject({ read: 1, waiting: 1 })
    expect(server.asked.filter((a) => a.startsWith('read'))).toEqual(['read 13'])
  })

  it('reads nothing from before the first day, and never looks at it again', async () => {
    server.inbox = [{ ...from(3), on: '2020-01-01' }, { ...from(9), on: '2020-01-02' }]
    expect(await check()).toEqual(NOTHING)
    expect(inbox()?.last_uid).toBe(9)
  })

  it('leaves the Sent folder alone where that is chosen or there is none, and a mailbox that is paused', async () => {
    server.sent = [{ uid: 1, raw: email({ from: OFFICE }) }]
    server.hasSent = false
    await check()
    server.hasSent = true
    const values = { name: 'Office', address: OFFICE, host: 'imap.alder.example', port: 993, security: 'tls' as const, username: OFFICE, readsSent: false }
    saveMailbox(p.db, partner, { id: p.mailboxId, values }, NOW)
    await check()
    expect(server.asked).not.toContain('read 1')
    saveMailbox(p.db, partner, { id: p.mailboxId, values: { ...values, paused: true } }, NOW)
    server.asked = []
    expect([await check(), server.asked]).toEqual([NOTHING, []])
  })

  it('starts again when the server has numbered its messages anew, and takes nothing twice', async () => {
    server.inbox = [from(11), from(12)]
    await check()
    server.uidValidity = '8'
    server.inbox = [{ ...from(11), uid: 1 }, { ...from(12), uid: 2 }, { ...from(13), uid: 3 }]
    expect(await check()).toMatchObject({ read: 1, waiting: 1 })
    expect(inbox()).toMatchObject({ uid_validity: '8', last_uid: 3 })
  })

  it('takes a very large email by its heading, and passes over one that has gone', async () => {
    server.inbox = [{ ...from(1), sizeBytes: MOST_EMAIL_BYTES + 1 }, { ...from(2), sizeBytes: MOST_EMAIL_BYTES }, from(3)]
    server.before = (uid) => {
      if (uid === 2) server.inbox.pop()
    }
    expect(await check()).toMatchObject({ read: 2, waiting: 2 })
    expect(server.asked.filter((a) => /\d$/.test(a))).toEqual(['headers 1', 'read 2', 'read 3'])
    expect(p.db.prepare('SELECT waits_for FROM messages ORDER BY id').pluck().all()).toEqual(['too_large', 'unknown'])
    expect(inbox()?.last_uid).toBe(3)
  })
})

describe('a check that goes wrong', () => {
  it('goes on from the email it stopped at, and says what was wrong until it goes through', async () => {
    server.inbox = [from(1), from(2), from(3)]
    server.breaksAt = 2
    expect(await check()).toEqual({ read: 1, filed: 0, waiting: 1, leftOut: 0, problems: [{ mailbox: 'Office', problem: 'The connection was lost.' }] })
    expect(inbox()?.last_uid).toBe(1)
    expect(mailbox()).toMatchObject({ problem: 'The connection was lost.', lastCheckedAt: NOW.toISOString(), lastReadAt: null })
    expect(server.asked.at(-1)).toBe('out')
    server.breaksAt = undefined
    expect(await check()).toMatchObject({ read: 2, problems: [] })
    expect(mailbox()).toMatchObject({ problem: null, lastReadAt: NOW.toISOString() })
  })

  it('doesn’t hold up the other mailboxes', async () => {
    saveMailbox(p.db, partner, { values: { name: 'Accounts', address: 'accounts@alder.example', host: 'imap.alder.example', port: 993, security: 'tls', username: 'accounts@alder.example', password: 'made-up', readsSent: false } }, NOW)
    server.inbox = [from(1)]
    const open = server.open
    server.open = (account) => (account.username.startsWith('accounts') ? Promise.reject(new MailError('The user name or the password isn’t right.', 'account')) : open(account))
    expect(await check()).toMatchObject({ read: 1, problems: [{ mailbox: 'Accounts', problem: 'The user name or the password isn’t right.' }] })
  })

  it('says nothing of a fault’s own words, and logs it', async () => {
    server.open = () => Promise.reject(new Error('ann.lee@example.com said hello'))
    expect(await check()).toMatchObject({ problems: [{ problem: 'Something went wrong while this mailbox was read. The next check tries again.' }] })
    expect(p.logged).toHaveLength(1)
  })

  it('stops between two emails when the app may no longer write, and remembers those it took', async () => {
    server.inbox = [from(1), from(2)]
    server.before = () => void (goOn = false)
    expect(await check()).toMatchObject({ read: 1, problems: [] })
    expect(inbox()?.last_uid).toBe(1)
    expect(mailbox()).toMatchObject({ lastCheckedAt: null, problem: null })
  })

  it('stops at a mailbox that is removed or changed meanwhile, and says nothing of it', async () => {
    server.inbox = [from(1), from(2)]
    server.before = () => removeMailbox(p.db, partner, p.mailboxId, NOW)
    expect(await check()).toMatchObject({ problems: [] })
    expect(p.db.prepare('SELECT count(*) FROM mailbox_folders').pluck().get()).toBe(0)
    // The one that was on its way is kept; the next was never asked for.
    expect(server.asked.filter((what) => what.startsWith('read'))).toEqual(['read 1'])
  })

  it('stops at one that is paused meanwhile, and goes on from there once it is read again', async () => {
    server.inbox = [from(1), from(2), from(3)]
    const values = { name: 'Office', address: OFFICE, host: 'imap.alder.example', port: 993, security: 'tls' as const, username: OFFICE, readsSent: false }
    server.before = () => void saveMailbox(p.db, partner, { id: p.mailboxId, values: { ...values, paused: true } }, new Date(NOW.getTime() + 1000))
    expect(await check()).toEqual({ read: 1, filed: 0, waiting: 1, leftOut: 0, problems: [] })
    expect([server.asked.filter((what) => what.startsWith('read')), inbox()?.last_uid]).toEqual([['read 1'], 1])
    server.before = undefined
    server.asked = []
    saveMailbox(p.db, partner, { id: p.mailboxId, values: { ...values, paused: false } }, new Date(NOW.getTime() + 2000))
    await check()
    expect(server.asked.filter((what) => what.startsWith('read'))).toEqual(['read 2', 'read 3'])
  })

  it('reads another folder from its start, even one that is numbered as the last was', async () => {
    server.sent = [from(1), from(2)]
    await check()
    server.asked = []
    server.sentPath = 'Sent Items'
    await check()
    expect(server.asked.filter((what) => what.startsWith('read'))).toEqual(['read 1', 'read 2'])
  })
})
