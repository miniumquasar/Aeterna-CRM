/**
 * An email with a client's files (block 11D, 08 §7.4): what the mail server
 * is given, what the conversation has, and the copy in the client's folder
 * (src/main/email/service.ts, compose.ts; src/main/files/for-email.ts). The
 * server is a stand-in on this PC and the files are real. Everyone is made up.
 */
import { appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmailSendResult, SendEmailInput } from '@shared/contracts/comms'
import { composeEmail } from '@main/email/compose'
import { setEmailFiles } from '@main/email/files'
import { OWN_ID_HEADER, type FetchLike } from '@main/email/microsoft'
import { emailStatus, microsoftSignIn, saveEmailSettings, sendEmail, type EmailDeps } from '@main/email/service'
import { addFiles, addSealedFiles } from '@main/files/add'
import { emailFilesOf } from '@main/files/for-email'
import { parseEmail } from '@main/messages/mail/parse'
import { clientTimeline } from '@main/records/comms/communications'
import type { CommsPlatform } from '@main/records/comms/platform'
import { actorFor } from '../../../helpers/db'
import { mailServer, type MailServer } from '../../comms/mail-server'
import { selfSignedCertificate } from '../../comms/test-cert'
import { NOW } from '../kit'
import { email, mailPractice, OFFICE, type MailPractice } from './kit'
import { AT, CLIENT_ID, TENANT, microsoft365 } from './microsoft-365'

vi.mock('electron', () => ({ session: { defaultSession: { resolveProxy: async () => 'DIRECT' } } }))

const TLS = selfSignedCertificate()
const LOGIN = { username: OFFICE, password: 'made-up pass' }
const HARBOUR = 'CL0101 Harbour Test Ltd'
const partner = actorFor('partner')
let p: MailPractice
let server: MailServer
let client: number
const showInFolder = vi.fn(async (_path: string) => undefined)
const openExternal = vi.fn(async (_url: string) => undefined)
const platform = { showInFolder, openExternal, copyToClipboard: vi.fn() } as unknown as CommsPlatform
let placed = true

beforeEach(async () => {
  p = await mailPractice()
  client = p.clientWith('CL0101', 'Harbour Test Ltd', 'ann.lee@example.com')
  server = await mailServer({ ...TLS, ...LOGIN })
  placed = true
  const place = { root: p.root, dataRoot: p.dataRoot }
  setEmailFiles(emailFilesOf(() => ({ place: async () => place, placeOrNone: async () => (placed ? place : null), platform, documents: () => ({ documentsRoot: p.deps.documentsRoot, dataRoot: p.dataRoot, platform }) })))
  saveEmailSettings(p.db, partner, { method: 'smtp', fromName: 'Alder Accounts', smtp: { host: '127.0.0.1', port: server.port, security: 'starttls', username: LOGIN.username, from: OFFICE, password: LOGIN.password } }, NOW)
})
afterEach(async () => {
  setEmailFiles(null)
  vi.clearAllMocks()
  await server.close()
  p.done()
})

const deps = (): EmailDeps => ({ platform, smtpTestCa: TLS.cert })
const send = (over: Partial<SendEmailInput> = {}, actor = partner): Promise<EmailSendResult> =>
  sendEmail(p.db, actor, { clientId: client, to: 'ann.lee@example.com', subject: 'Your accounts', body: 'Here they are.\nPlease sign them.', ...over }, deps(), NOW)
const refusal = (over: Partial<SendEmailInput>): Promise<string> => send(over).then(() => 'nothing was refused', (err: Error) => err.message)

/** A file in the client's folder, or sealed in the store. */
async function file(name: string, content: string, sealed = false, of = client): Promise<number> {
  const path = join(p.scratch, name)
  writeFileSync(path, content)
  const place = { root: p.root, dataRoot: p.dataRoot, documentsRoot: p.deps.documentsRoot }
  const { added } = sealed ? await addSealedFiles(p.db, partner, { clientId: of, sealAs: 'identity' }, [path], 'app', place, NOW) : await addFiles(p.db, partner, { clientId: of, subFolder: 'Accounts' }, [path], 'app', place, NOW)
  return added[0].id
}

describe('an email with files', () => {
  it('goes with them, is written down with them, and is kept in the client’s folder as it went', async () => {
    const files = [await file('Accounts é.pdf', 'the accounts, made up'), await file('Passport.pdf', 'a passport, made up', true)]
    const sent = await send({ files, cc: 'bo@example.com' })
    expect(sent).toMatchObject({ outcome: 'sent', via: 'smtp', communication: { status: 'sent', recipients: 'ann.lee@example.com; cc bo@example.com' } })
    expect(sent.copyNotKept).toBeUndefined()
    const [{ raw, from, to }] = server.received
    expect([from, to]).toEqual([OFFICE, ['ann.lee@example.com', 'bo@example.com']])
    const got = await parseEmail(Buffer.from(raw))
    expect(got).toMatchObject({ from: { name: 'Alder Accounts', address: OFFICE }, subject: 'Your accounts', text: 'Here they are.\nPlease sign them.', sentAt: NOW.toISOString(), id: sent.communication.messageId })
    expect(got.id).toMatch(/^[0-9a-f-]{36}@alder\.example$/)
    expect(got.files.map((f) => [f.name, f.content.toString()])).toEqual([['Accounts é.pdf', 'the accounts, made up'], ['Passport.pdf', 'a passport, made up']])

    const copy = 'Correspondence/2026-12-30 to ann.lee@example.com - Your accounts.eml'
    expect(p.under(HARBOUR)).toEqual(['Accounts/Accounts é.pdf', copy])
    expect(p.read(HARBOUR, copy).trimEnd()).toBe(raw.trimEnd())
    const [item] = clientTimeline(p.db, partner, client, NOW).items
    expect(item.files).toEqual([
      { fileId: files[0], name: 'Accounts é.pdf', sizeBytes: 21, part: 'file' },
      { fileId: files[1], name: 'Passport.pdf', sizeBytes: 19, part: 'file' },
      { fileId: expect.any(Number), name: copy.split('/')[1], sizeBytes: Buffer.byteLength(p.read(HARBOUR, copy)), part: 'email' }
    ])
  })

  it('is known when the mailbox’s Sent folder is read, and an answer to it is the client’s', async () => {
    p.clientWith('CL0102', 'Quayside Test Ltd', 'ann.lee@example.com')
    const { communication } = await send()
    expect(await p.take(Buffer.from(server.received[0].raw), 'sent')).toEqual({ became: 'known' })
    const answer = email({ id: 'a@x', headers: [`In-Reply-To: <${communication.messageId}>`] })
    expect(await p.take(answer)).toMatchObject({ became: 'filed', clientId: client })
  })

  it('answers one of the client’s, by its own headers, and never one of another’s', async () => {
    await p.take(email({ id: 'q1@example.com' }))
    const [asked] = clientTimeline(p.db, partner, client, NOW).items
    await send({ answers: asked.id })
    const head = server.received[0].raw
    expect(head).toMatch(/^In-Reply-To: <q1@example\.com>\r?$/m)
    expect(head).toMatch(/^References: <q1@example\.com>\r?$/m)
    const other = p.client('CL0102', 'Quayside Test Ltd')
    await expect(sendEmail(p.db, partner, { clientId: other, to: 'a@example.com', subject: 'x', body: 'x', answers: asked.id }, deps(), NOW)).rejects.toThrow('no longer in the client’s conversation')
  })

  it('is refused before anything goes when a file isn’t the client’s, has gone, or they are too much', async () => {
    const other = p.client('CL0102', 'Quayside Test Ltd')
    const theirs = await file('Theirs.pdf', 'x', false, other)
    expect(await refusal({ files: [theirs] })).toContain('belongs to another client')
    const mine = await file('Mine.pdf', 'made up')
    rmSync(join(p.root, HARBOUR, 'Accounts', 'Mine.pdf'))
    expect(await refusal({ files: [mine] })).toContain('is missing from the client’s folder')
    saveEmailSettings(p.db, partner, { filesMb: 1 }, NOW)
    const big = await file('Big.pdf', 'x'.repeat(1024 * 1024 + 1))
    expect(await refusal({ files: [big] })).toContain('The files come to 1 MB together, and an email from here takes at most 1 MB.')
    const grows = await file('Grows.pdf', 'x')
    appendFileSync(join(p.root, HARBOUR, 'Accounts', 'Grows.pdf'), 'x'.repeat(1024 * 1024))
    expect(await refusal({ files: [grows] })).toContain('at most 1 MB')
    expect(await refusal({ files: ['x'] as never })).toBe('Choose the files again.')
    expect(await refusal({ files: Array.from({ length: 21 }, (_, i) => i + 1) })).toContain('at most 20 files')
    expect([server.received, clientTimeline(p.db, partner, client, NOW).items]).toEqual([[], []])
  })

  it('is written from what it is given, and from no path or address', async () => {
    const path = join(p.scratch, 'private.txt')
    writeFileSync(path, 'made-up secret')
    for (const content of [{ path }, { href: 'http://127.0.0.1:9/x' }]) {
      const mail = { to: ['ann.lee@example.com'], cc: [], subject: 'x', body: 'x', files: [{ id: 1, name: 'x.txt', content: content as never }] }
      await expect(composeEmail({ name: 'Alder', address: OFFICE }, null, mail, 'x@alder.example', NOW)).rejects.toThrow(/access rejected/)
    }
  })

  it('is one staff can send to their own client alone', async () => {
    const id = await file('Accounts.pdf', 'made up')
    await expect(send({ files: [id] }, actorFor('staff'))).rejects.toThrow('isn’t assigned to you')
    p.db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(actorFor('staff').id, client)
    expect(await send({ files: [id] }, actorFor('staff'))).toMatchObject({ outcome: 'sent' })
  })

  it('is kept in a folder made for it when the client was added since the last scan', async () => {
    p.db.prepare('DELETE FROM file_folders WHERE client_id = ?').run(client)
    rmSync(join(p.root, HARBOUR), { recursive: true })
    const sent = await send()
    expect(sent.copyNotKept).toBeUndefined()
    expect(p.under(HARBOUR)).toEqual([expect.stringMatching(/^Correspondence\/.*\.eml$/)])
  })

  it('stays sent when its copy can’t be kept, and says why; with no place there is none to keep', async () => {
    rmSync(join(p.root, HARBOUR), { recursive: true })
    const sent = await send()
    expect(sent).toMatchObject({ outcome: 'sent', copyNotKept: expect.any(String) })
    expect(sent.copyNotKept).not.toContain(p.root)
    placed = false
    const again = await send({ subject: 'Again' })
    expect([again.outcome, again.copyNotKept, again.communication.files]).toEqual(['sent', undefined, undefined])
  })

  it('is written down as not sent, with its files, when the server refuses it, and keeps no copy', async () => {
    const id = await file('Accounts.pdf', 'made up')
    saveEmailSettings(p.db, partner, { smtp: { password: 'wrong' } }, NOW)
    expect(await send({ files: [id] })).toMatchObject({ outcome: 'failed', communication: { status: 'failed', files: [{ fileId: id }] } })
    expect(p.under(HARBOUR)).toEqual(['Accounts/Accounts.pdf'])
  })
})

describe('the other ways of sending', () => {
  it('show the files for a person to drag when the mail app opens the email', async () => {
    const files = [await file('A.pdf', 'a'), await file('B.pdf', 'b')]
    saveEmailSettings(p.db, partner, { method: 'mail_app' }, NOW)
    expect(emailStatus(p.db, partner).files).toEqual({ how: 'dragged', mostBytes: 20 * 1024 * 1024 })
    expect(await send({ files })).toMatchObject({ outcome: 'opened', filesShown: true, communication: { files: [{ name: 'A.pdf' }, { name: 'B.pdf' }] } })
    expect(showInFolder.mock.calls).toEqual([[join(p.root, HARBOUR, 'Accounts', 'A.pdf')]])
    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(await send()).not.toHaveProperty('filesShown')
  })

  it('by Microsoft 365, which says no id, take the app’s own along, once the files domain has its side in', async () => {
    const m = microsoft365(OFFICE)
    const posted: Array<{ message: { internetMessageHeaders?: Array<{ name: string; value: string }> } }> = []
    const fetch: FetchLike = async (url, init) => {
      if (init?.method !== 'POST' || !url.endsWith('/me/sendMail')) return m.fetch(url, init)
      posted.push(JSON.parse(init.body as string))
      return { status: 202, headers: { get: () => null }, text: async () => '' }
    }
    const byMicrosoft: EmailDeps = { platform: { ...platform, fetch, openBrowser: (url: string) => m.openBrowser(url) }, microsoft: AT }
    const microsoft = { microsoft365: { tenant: TENANT, clientId: CLIENT_ID } }
    saveEmailSettings(p.db, partner, microsoft, NOW)
    await microsoftSignIn(p.db, partner, byMicrosoft, NOW)
    saveEmailSettings(p.db, partner, { method: 'microsoft365' }, NOW)
    const go = (): Promise<EmailSendResult> => sendEmail(p.db, partner, { clientId: client, to: 'ann.lee@example.com', subject: 'Your accounts', body: 'Here they are.' }, byMicrosoft, NOW)
    const idOf = (sent: EmailSendResult): unknown => p.db.prepare('SELECT message_id FROM communications WHERE id = ?').pluck().get(sent.communication.id)
    const first = await go()
    expect([first.outcome, posted[0].message.internetMessageHeaders]).toEqual(['sent', [{ name: OWN_ID_HEADER, value: idOf(first) }]])
    expect(idOf(first)).toMatch(/^[0-9a-f-]{36}@alder\.example$/)
    // Its copy is kept with the same id.
    expect(p.under(HARBOUR).filter((f) => f.endsWith('.eml')).map((f) => p.read(HARBOUR, f))).toEqual([expect.stringContaining(String(idOf(first)))])
    setEmailFiles(null)
    const second = await go()
    expect([posted[1].message.internetMessageHeaders, idOf(second)]).toEqual([undefined, null])
  })

  it('take none by Microsoft 365 or Resend, and none anywhere until the files domain has its side in', async () => {
    const id = await file('A.pdf', 'a')
    saveEmailSettings(p.db, partner, { method: 'resend', resend: { from: OFFICE, apiKey: 're_madeup_12345678' } }, NOW)
    expect(emailStatus(p.db, partner).files?.how).toBe('refused')
    expect(await refusal({ files: [id] })).toBe('Files can’t be sent by Resend from here. Choose the SMTP server in Settings → Email to send files.')
    setEmailFiles(null)
    saveEmailSettings(p.db, partner, { method: 'smtp' }, NOW)
    expect(emailStatus(p.db, partner)).not.toHaveProperty('files')
    expect(await refusal({ files: [id] })).toContain('Files can’t be sent')
    expect(await send()).toMatchObject({ outcome: 'sent' })
    expect(p.under(HARBOUR)).toEqual(['Accounts/A.pdf'])
  })

  it('have a limit a manager sets', () => {
    expect(saveEmailSettings(p.db, partner, { filesMb: 35 }, NOW).filesMb).toBe(35)
    for (const mb of [0, 51, 1.5, 'x']) expect(() => saveEmailSettings(p.db, partner, { filesMb: mb as number }, NOW), String(mb)).toThrow()
  })
})
