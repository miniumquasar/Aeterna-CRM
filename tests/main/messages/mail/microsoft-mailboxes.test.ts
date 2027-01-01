/**
 * The practice's mailboxes at Microsoft 365 (block 11I;
 * src/main/messages/mail/microsoft-mailboxes.ts, check.ts): signing in to
 * one, what is kept of it, and reading it through to the records, with a
 * stand-in for Microsoft. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MailCheck, SignInMailboxInput } from '@shared/contracts/mailboxes'
import { setSetting } from '@main/db/settings'
import type { MailboxesRow } from '@main/db/schema.generated'
import { OWN_ID_HEADER } from '@main/email/microsoft'
import { checkMailboxes, MOST_EMAIL_BYTES, type CheckDeps } from '@main/messages/mail/check'
import { listMailboxes, mailboxFor, readSoFar, removeMailbox, saveMailbox, tryMailbox } from '@main/messages/mail/mailboxes'
import { openMicrosoftMailbox, signInToMailbox } from '@main/messages/mail/microsoft-mailboxes'
import { ownAddresses } from '@main/messages/mail/own'
import { recordMessage } from '@main/records/comms/communications'
import { actorFor } from '../../../helpers/db'
import { NOW } from '../kit'
import { email, mailPractice, standIn, type MailPractice } from './kit'
import { AT, CLIENT_ID, TENANT, microsoft365, type StandInMicrosoft } from './microsoft-365'

const partner = actorFor('partner')
const ACCOUNT = 'pat@alder.example'
const INFO = 'info@alder.example'
let p: MailPractice
let m: StandInMicrosoft
let goOn: () => boolean
beforeEach(async () => {
  p = await mailPractice()
  // The kit's own mailbox is read by IMAP; these tests are about the other kind.
  removeMailbox(p.db, partner, p.mailboxId, NOW)
  m = microsoft365(ACCOUNT)
  goOn = () => true
  setSetting(p.db, 'email', 'm365Tenant', TENANT, null)
  setSetting(p.db, 'email', 'm365ClientId', CLIENT_ID, null)
})
afterEach(() => p.done())

const NEW = { name: '', address: '', readsSent: true, readBack: 30 as const }
const signIn = (req: SignInMailboxInput = { values: NEW }, actor = partner): ReturnType<typeof signInToMailbox> => signInToMailbox(p.db, actor, req, { fetch: m.fetch, openBrowser: (url) => m.openBrowser(url), endpoints: AT }, () => NOW)
const said = async (work: Promise<unknown>): Promise<string> => work.then(() => 'not refused', (err: Error) => err.message)
const row = (): MailboxesRow => p.db.prepare('SELECT * FROM mailboxes ORDER BY id DESC').get() as MailboxesRow
const check = (): Promise<MailCheck> => {
  const deps: CheckDeps = { ...p.takeDeps(), open: standIn().open, follow: (mailbox) => openMicrosoftMailbox(p.db, mailbox, { fetch: m.fetch, endpoints: AT }), now: () => NOW, mayGoOn: () => goOn(), onTaken: () => undefined }
  return checkMailboxes(p.db, deps)
}

describe('signing in to a mailbox', () => {
  it('asks Microsoft for reading alone, and adds the mailbox of whoever signed in', async () => {
    const added = await signIn()
    expect(m.scopes.split(' ').map((s) => s.split('/').at(-1))).toEqual(['offline_access', 'User.Read', 'Mail.Read', 'Mail.Read.Shared'])
    expect(added).toMatchObject({ name: ACCOUNT, address: ACCOUNT, service: 'microsoft365', account: ACCOUNT, host: 'graph.microsoft.com', readsSent: true, readFrom: '2026-11-30', paused: false, problem: null })
    // What Microsoft gave is sealed, and in neither what a screen gets nor the audit log.
    expect(row().password_enc).not.toContain('refresh')
    expect(JSON.stringify(added) + p.audit()).not.toMatch(/refresh-|access-|password_enc/)
    expect(p.audit()).toContain(`Set up the mailbox ${ACCOUNT} at Microsoft 365, signed in as ${ACCOUNT}`)
    expect(ownAddresses(p.db).has(ACCOUNT)).toBe(true)
  })

  it('adds a shared mailbox for somebody who may read it, and nothing when they may not', async () => {
    const values = { ...NEW, name: 'Info', address: 'Info@Alder.example', readsSent: false }
    expect(await said(signIn({ values }))).toMatch(/no such mailbox/)
    m.mail[INFO] = { inbox: [], sentitems: [] }
    expect(await said(signIn({ values }))).toMatch(/may not read that mailbox/)
    expect(listMailboxes(p.db, partner)).toEqual([])
    m.shared.add(INFO)
    expect(await signIn({ values })).toMatchObject({ name: 'Info', address: INFO, account: ACCOUNT, readsSent: false })
    // Whoever signed in is the practice's own as well.
    expect([INFO, ACCOUNT].every((a) => ownAddresses(p.db).has(a))).toBe(true)
    // The same person's own mailbox can be read beside it, but none twice.
    await signIn()
    expect(await said(signIn({ values }))).toBe('This mailbox is set up already, as “Info”.')
  })

  it('refuses before the browser opens what couldn’t be stored', async () => {
    const opened = m.openBrowser
    let pages = 0
    m.openBrowser = (url) => (pages++, opened(url))
    expect(await said(signIn({ values: NEW }, actorFor('manager')))).toMatch(/partner/)
    expect(await said(signIn({ values: { ...NEW, address: 'info' } }))).toMatch(/shared mailbox’s email address/)
    expect(await said(signIn({ values: { ...NEW, readBack: 5 as never } }))).toBe('Choose how far back it is read.')
    expect(await said(signIn({ id: 99 }))).toBe('That mailbox is no longer here.')
    setSetting(p.db, 'email', 'm365ClientId', '', null)
    expect(await said(signIn())).toMatch(/^Enter the tenant ID and the application \(client\) ID first, in Settings → Email/)
    expect(pages).toBe(0)
  })

  it('is one of ten at most, those added while the browser was open with them', async () => {
    const imap = (n: number): unknown => saveMailbox(p.db, partner, { values: { name: '', address: `m${n}@x.example`, host: 'imap.x.example', port: 993, security: 'tls', username: `m${n}`, password: 'x', readsSent: true, readBack: 0 } }, NOW)
    for (let n = 1; n <= 9; n++) imap(n)
    const opened = m.openBrowser
    let pages = 0
    m.openBrowser = async (url) => {
      pages++
      if (pages === 1) imap(10)
      await opened(url)
    }
    expect(await said(signIn())).toBe('At most 10 mailboxes can be set up.')
    expect(pages).toBe(1)
    expect(await said(signIn())).toBe('At most 10 mailboxes can be set up.')
    expect([pages, listMailboxes(p.db, partner).length]).toEqual([1, 10])
  })

  it('says so when the one to sign in to again was removed while the browser was open', async () => {
    const { id } = await signIn()
    const opened = m.openBrowser
    m.openBrowser = async (url) => {
      removeMailbox(p.db, partner, id, NOW)
      await opened(url)
    }
    expect(await said(signIn({ id }))).toBe('That mailbox is no longer here.')
    expect(p.audit()).not.toContain('Signed in again')
  })

  it('stores nothing when Microsoft says no, or the page is closed', async () => {
    m.signedOut = true
    expect(await said(signIn())).toBe('The sign-in was cancelled, or permission wasn’t given.')
    m.signedOut = false
    m.says = 'error=consent_required&error_description=AADSTS65001'
    expect(await said(signIn())).toBe('An administrator needs to grant consent for Mail.Read, Mail.Read.Shared and User.Read to this app in the Microsoft Entra admin centre.')
    m.says = null
    m.answers = [{ to: 'mailFolders/inbox', status: 403 }]
    expect(await said(signIn())).toMatch(/An administrator has to allow it Mail\.Read/)
    expect(listMailboxes(p.db, partner)).toEqual([])
  })

  it('signs in again to one that is there, and changes nothing else of it', async () => {
    const { id } = await signIn({ values: { ...NEW, name: 'Pat' } })
    m.mail[ACCOUNT].inbox.push({ id: 'a', raw: email({ id: 'a@x' }) })
    await check()
    const mark = readSoFar(p.db, id, 'inbox')?.mark
    m.refreshToken = 'withdrawn'
    await check()
    expect(listMailboxes(p.db, partner)[0].problem).toBe('Microsoft 365 asks for a new sign-in to this mailbox. A partner signs in again in Settings → Mailboxes.')
    m.account = 'robin@alder.example'
    m.mail['robin@alder.example'] = { inbox: [], sentitems: [] }
    m.shared.add(ACCOUNT)
    expect(await signIn({ id })).toMatchObject({ id, name: 'Pat', address: ACCOUNT, account: 'robin@alder.example', problem: null })
    expect(readSoFar(p.db, id, 'inbox')?.mark).toBe(mark)
    expect(await check()).toMatchObject({ read: 0, problems: [] })
    expect(p.audit()).toContain('Signed in again to the mailbox Pat at Microsoft 365, as robin@alder.example')
  })

  it('has its name and what is read of it changed as any mailbox, and nothing that signing in settles', async () => {
    const { id } = await signIn()
    const values = { name: ' Pat’s ', address: 'other@x.example', host: 'imap.x.example', port: 993, security: 'tls' as const, username: 'other', password: 'secret', readsSent: false, paused: true }
    expect(saveMailbox(p.db, partner, { id, values }, NOW)).toMatchObject({ name: 'Pat’s', address: ACCOUNT, host: 'graph.microsoft.com', username: ACCOUNT, account: ACCOUNT, readsSent: false, paused: true })
    expect(saveMailbox(p.db, partner, { id, values: { ...values, name: '' } }, NOW).name).toBe(ACCOUNT)
    expect(() => saveMailbox(p.db, partner, { id, values: { ...values, name: 'a\nb' } }, NOW)).toThrow(/line break/)
    expect(() => saveMailbox(p.db, actorFor('manager'), { id, values }, NOW)).toThrow(/partner/)
    const sealed = row().password_enc
    expect(sealed).toBe(mailboxFor(p.db, id).password_enc)
    // One read by IMAP isn't signed in to this way.
    const imap = saveMailbox(p.db, partner, { values: { ...values, name: 'Other', username: 'other', paused: false } }, NOW)
    expect(await said(signIn({ id: imap.id }))).toBe('That mailbox isn’t read through Microsoft’s sign-in.')
    expect(await said(tryMailbox(p.db, partner, { id, values }, standIn().open))).toMatch(/Microsoft’s sign-in/)
  })
})

describe('a check of a mailbox at Microsoft 365', () => {
  it('reads what was sent first, then what came, puts both where they belong, and then only what is new', async () => {
    const client = p.clientWith('CL0101', 'Harbour Test Ltd', 'ann.lee@example.com')
    const { id } = await signIn()
    const at = (minute: number): string => `2026-12-29T18:${minute}:00Z`
    m.mail[ACCOUNT].sentitems.push({ id: 's1', raw: email({ id: 's1@x', from: ACCOUNT, to: 'ann.lee@example.com' }), at: at(31) }, { id: 's2', raw: email({ id: 's2@x', from: ACCOUNT, to: 'nobody@example.com' }), at: at(32) })
    m.mail[ACCOUNT].inbox.push({ id: 'i1', raw: email({ id: 'i1@x', files: [['Accounts.pdf', 'made-up figures']] }), at: at(33) }, { id: 'i2', raw: email({ id: 'i2@x', from: 'stranger@example.com' }), at: at(34) })
    expect(await check()).toEqual({ read: 4, filed: 2, waiting: 1, leftOut: 1, problems: [] })
    expect(m.scopes).toMatch(/Mail\.Read .*Mail\.Read\.Shared$/)
    expect(m.scopes).not.toMatch(/Mail\.Send/)
    expect(m.asked.filter((a) => a.endsWith('$value')).map((a) => a.split('/')[2])).toEqual(['s1', 's2', 'i1', 'i2'])
    expect(p.db.prepare('SELECT direction FROM communications WHERE client_id = ? ORDER BY id').pluck().all(client)).toEqual(['outgoing', 'incoming'])
    expect(p.under('CL0101 Harbour Test Ltd', 'Incoming').some((f) => f.endsWith('Accounts.pdf'))).toBe(true)
    expect(listMailboxes(p.db, partner)[0]).toMatchObject({ lastReadAt: NOW.toISOString(), problem: null })
    m.asked = []
    expect(await check()).toMatchObject({ read: 0, problems: [] })
    m.mail[ACCOUNT].inbox.push({ id: 'i3', raw: email({ id: 'i3@x', from: 'stranger@example.com' }) })
    expect(await check()).toMatchObject({ read: 1, waiting: 1 })
    expect(m.asked.filter((a) => a.endsWith('$value'))).toEqual(['me/messages/i3/$value'])
    m.asked = []
    expect(await check()).toMatchObject({ read: 0, problems: [] })
    expect(m.asked.filter((a) => a.endsWith('$value'))).toEqual([])
    // Each check used what the one before was given for staying signed in, and how the mailbox was changed last stays as it was.
    expect([m.refreshes, mailboxFor(p.db, id).updated_at]).toEqual([5, NOW.toISOString()])
  })

  it('leaves what was sent alone where that is chosen', async () => {
    await signIn({ values: { ...NEW, readsSent: false } })
    m.mail[ACCOUNT].sentitems.push({ id: 's1', raw: email({ id: 's1@x', from: ACCOUNT, to: 'a@example.com' }) })
    await check()
    expect(m.asked.some((a) => a.includes('sentitems'))).toBe(false)
  })

  it('goes on from the last few it finished when it has to end half way, and holds nothing twice', async () => {
    const { id } = await signIn({ values: { ...NEW, readsSent: false } })
    for (let n = 1; n <= 60; n++) m.mail[ACCOUNT].inbox.push({ id: `m${n}`, raw: email({ id: `m${n}@x`, from: `p${n}@example.com` }), at: `2026-12-10T10:${String(n % 60).padStart(2, '0')}:${n === 60 ? '01' : '00'}Z` })
    let given = 0
    m.before = () => void given++
    goOn = () => given < 53
    expect(await check()).toMatchObject({ read: 53, waiting: 53 })
    expect(listMailboxes(p.db, partner)[0].lastCheckedAt).toBeNull()
    expect(readSoFar(p.db, id, 'inbox')?.mark).toMatch(/skiptoken/)
    goOn = () => true
    given = 0
    expect(await check()).toMatchObject({ read: 7, waiting: 7 })
    expect(given).toBe(10)
    expect(Number(p.db.prepare('SELECT count(*) FROM messages').pluck().get())).toBe(60)
  })

  it('begins again from the first day when Microsoft no longer knows the mark, once, and passes over what it has', async () => {
    const { id } = await signIn({ values: { ...NEW, readsSent: false } })
    const { inbox } = m.mail[ACCOUNT]
    inbox.push({ id: 'a', raw: email({ id: 'a@x', from: 'one@example.com' }) })
    await check()
    m.forgetMarks()
    inbox.push({ id: 'b', raw: email({ id: 'b@x', from: 'two@example.com' }) })
    expect(await check()).toEqual({ read: 1, filed: 0, waiting: 1, leftOut: 0, problems: [] })
    expect(readSoFar(p.db, id, 'inbox')).toMatchObject({ path: 'inbox', last_uid: 0, mark: expect.stringMatching(/deltatoken/) })
    // Refused each time, it is a problem and not a circle.
    m.answers = Array.from({ length: 6 }, () => ({ to: 'delta', status: 410 }))
    expect((await check()).problems).toEqual([{ mailbox: ACCOUNT, problem: 'Microsoft 365 answered with an error (410). It is tried again at the next check.' }])
  })

  it('is a problem, and not a circle, when each mark is lost before the folder has been read to its end', async () => {
    await signIn({ values: { ...NEW, name: 'Pat', readsSent: false } })
    for (let n = 1; n <= 60; n++) m.mail[ACCOUNT].inbox.push({ id: `m${n}`, raw: email({ id: `m${n}@x`, from: `p${n}@example.com` }), at: `2026-12-10T10:${String(n % 60).padStart(2, '0')}:${n === 60 ? '01' : '00'}Z` })
    let given = 0
    m.before = () => void (++given % 50 === 0 && given <= 200 && m.forgetMarks())
    expect(await check()).toMatchObject({ read: 50, problems: [{ mailbox: 'Pat' }] })
    expect(given).toBe(100)
  })

  it('leaves a newer sign-in as it is when one was made while it was being opened', async () => {
    const { id } = await signIn()
    const [asks, newer] = [m.fetch, p.db.prepare('SELECT password_enc FROM mailboxes WHERE id = ?').pluck().get(id) as string]
    m.fetch = async (url, init) => {
      const said = await asks(url, init)
      if (url.endsWith('/token')) p.db.prepare('UPDATE mailboxes SET password_enc = ? WHERE id = ?').run(`${newer}`.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), id)
      return said
    }
    await check()
    expect(row().password_enc).toBe(newer.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')))
  })

  it('holds one that is too large by its heading alone, and passes over one that has gone', async () => {
    await signIn({ values: { ...NEW, readsSent: false } })
    const large = Buffer.concat([email({ id: 'large@x', from: 'big@example.com', subject: 'All our books' }), Buffer.alloc(MOST_EMAIL_BYTES, 'a')])
    m.mail[ACCOUNT].inbox.push({ id: 'gone', raw: email({ id: 'gone@x' }) }, { id: 'large', raw: large })
    m.before = (id) => void (id === 'gone' && (m.mail[ACCOUNT].inbox = m.mail[ACCOUNT].inbox.filter((k) => k.id !== 'gone')))
    expect(await check()).toMatchObject({ read: 1, waiting: 1, problems: [] })
    expect(p.db.prepare('SELECT subject, waits_for FROM messages').get()).toEqual({ subject: 'All our books', waits_for: 'too_large' })
  })

  it('keeps one that can’t be read from holding up the others, and says what is wrong', async () => {
    await signIn({ values: { ...NEW, name: 'Pat' } })
    m.mail[INFO] = { inbox: [{ id: 'i', raw: email({ id: 'i@x', from: 'one@example.com' }) }], sentitems: [] }
    m.shared.add(INFO)
    await signIn({ values: { ...NEW, name: 'Zoo', address: INFO } })
    // Each sign-in has its own way to stay signed in; the stand-in knows only the last, so Pat's is refused.
    expect(await check()).toMatchObject({ read: 1, problems: [{ mailbox: 'Pat', problem: expect.stringMatching(/asks for a new sign-in/) }] })
    setSetting(p.db, 'email', 'm365Tenant', '', null)
    expect((await check()).problems.map((x) => x.problem)).toEqual(Array.from({ length: 2 }, () => expect.stringMatching(/^Enter the tenant ID/)))
  })
})

describe('an email the app sent itself through Microsoft 365', () => {
  const OWN = 'own-1@alder.example'
  let id = 0
  beforeEach(async () => {
    const clientId = p.clientWith('CL0101', 'Harbour Test Ltd', 'ann.lee@example.com')
    const sent = { clientId, channel: 'email' as const, subject: 'Your VAT', body: 'Hello', recipients: 'ann.lee@example.com', status: 'pending' as const, sentVia: 'microsoft365' as const, templateKey: null, followUpOn: null }
    id = recordMessage(p.db, partner, sent, NOW)
    p.db.prepare("UPDATE communications SET status = 'sent', message_id = ? WHERE id = ?").run(OWN, id)
    await signIn()
  })
  const copy = (messageId: string, over: Parameters<typeof email>[0] = {}): Buffer => email({ id: messageId, from: ACCOUNT, to: 'ann.lee@example.com', headers: [`${OWN_ID_HEADER}: ${OWN}`], ...over })

  it('is known in Sent Items by the app’s own id, and from then on by the one Microsoft gave it', async () => {
    m.mail[ACCOUNT].sentitems.push({ id: 's', raw: copy('theirs@prod.outlook.example') })
    m.mail[ACCOUNT].inbox.push({ id: 'i', raw: email({ id: 'answer@x', from: 'ann.lee@elsewhere.example', headers: ['In-Reply-To: <theirs@prod.outlook.example>'] }) })
    // The answer comes from an address nobody has, and is hers all the same: it answers what the app sent her.
    expect(await check()).toMatchObject({ read: 1, problems: [] })
    expect(p.db.prepare('SELECT message_id FROM communications WHERE id = ?').pluck().get(id)).toBe('theirs@prod.outlook.example')
    expect(p.db.prepare("SELECT count(*) FROM communications WHERE direction = 'outgoing'").pluck().get()).toBe(1)
    expect(p.db.prepare("SELECT answers_id FROM messages WHERE outside_id LIKE '%answer@x%'").pluck().get()).toBe(id)
  })

  it('isn’t believed to be the app’s because somebody else wrote so, nor for an id the app never gave', async () => {
    m.mail[ACCOUNT].inbox.push({ id: 'i', raw: copy('in@x', { from: 'ann.lee@example.com', to: ACCOUNT }) })
    m.mail[ACCOUNT].sentitems.push({ id: 's', raw: copy('out@x', { headers: [`${OWN_ID_HEADER}: unknown@x`] }) })
    expect(await check()).toMatchObject({ read: 2, filed: 2 })
    expect(p.db.prepare('SELECT message_id FROM communications WHERE id = ?').pluck().get(id)).toBe(OWN)
  })
})
