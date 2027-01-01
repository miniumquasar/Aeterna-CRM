/**
 * Emailing a letter with its PDF (block 11H; src/main/intake/letters/send.ts,
 * src/main/email/service.ts): to a client, to an enquiry, to a previous
 * accountant, and through the mail app. The mail server is a stand-in on this
 * PC and the files are real. Everyone is made up.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SendLetterInput } from '@shared/contracts/letters'
import { setEmailFiles } from '@main/email/files'
import { saveEmailSettings } from '@main/email/service'
import { readEnquiryFile, showEnquiryFile } from '@main/files/enquiry-files'
import { emailFilesOf } from '@main/files/for-email'
import { enquiryTimeline } from '@main/intake/timeline'
import { moveLetter } from '@main/intake/letters/course'
import { setEnquiryStatus } from '@main/intake/status'
import { letterEmail, sendLetter, sentAsLetter, type SendDeps } from '@main/intake/letters/send'
import { takeEmail } from '@main/messages/mail/take'
import { parseEmail } from '@main/messages/mail/parse'
import { clientTimeline } from '@main/records/comms/communications'
import type { CommsPlatform } from '@main/records/comms/platform'
import { mailServer, type MailServer } from '../../comms/mail-server'
import { selfSignedCertificate } from '../../comms/test-cert'
import { day, letterPractice, partner, refusalOf, staff, type LetterPractice } from './kit'

vi.mock('electron', () => ({ session: { defaultSession: { resolveProxy: async () => 'DIRECT' } } }))

const TLS = selfSignedCertificate()
const LOGIN = { username: 'office@example.com', password: 'made-up pass' }
let p: LetterPractice
let server: MailServer
const showInFolder = vi.fn(async (_path: string) => undefined)
const openExternal = vi.fn(async (_url: string) => undefined)
const platform = { showInFolder, openExternal, copyToClipboard: vi.fn() } as unknown as CommsPlatform

const bySmtp = (): void => {
  const smtp = { host: '127.0.0.1', port: server.port, security: 'starttls' as const, username: LOGIN.username, from: LOGIN.username, password: LOGIN.password }
  saveEmailSettings(p.db, partner, { method: 'smtp', fromName: 'Alder & Birch', smtp }, day(0))
}
beforeEach(async () => {
  p = await letterPractice()
  server = await mailServer({ ...TLS, ...LOGIN, refuses: ['refused@example.com'] })
  setEmailFiles(emailFilesOf(() => ({ place: p.make.place, placeOrNone: p.make.place, platform, documents: () => ({ documentsRoot: p.root, dataRoot: p.root, platform }) })))
})
afterEach(async () => {
  setEmailFiles(null)
  vi.clearAllMocks()
  await server.close()
  p.done()
})

const deps = (): SendDeps => {
  const files = { place: p.make.place }
  const documents = (): never => {
    throw new Error('not asked')
  }
  return {
    platform, smtpTestCa: TLS.cert,
    enquiryFile: { read: (id, most) => readEnquiryFile(p.db, partner, id, most, files, day(1)), show: (id) => showEnquiryFile(p.db, partner, { id }, { ...files, platform, documents }, day(1)) }
  }
}
const send = (id: number, over: Partial<SendLetterInput> = {}, who = partner): ReturnType<typeof sendLetter> => sendLetter(p.db, who, { id, to: 'bo.reed@example.com', subject: 'Our proposal', body: 'Attached.', ...over }, deps(), day(1))

describe('the email a letter goes with', () => {
  it('is written from the practice’s own, to whom it is for, and says how its file goes', async () => {
    const enquiry = await p.made('proposal', { enquiryId: p.enquiry() })
    expect(letterEmail(p.db, partner, enquiry.id, day(1))).toEqual({ to: 'bo.reed@example.com', subject: 'Proposal for Harbour Test Ltd', body: 'Dear Bo\n\nAttached.\n\nPat Partner', how: 'dragged' })
    bySmtp()
    const clientId = p.client('Ann Lee', { email: 'ann.lee@example.com' })
    expect(letterEmail(p.db, staff, (await p.made('engagement', { clientId })).id, day(1))).toMatchObject({ to: 'ann.lee@example.com', how: 'attached' })
    expect(letterEmail(p.db, partner, (await p.made('clearance', { clientId })).id, day(1))).toMatchObject({ to: 'office@old.example', subject: 'Clearance: Ann Lee', body: 'Dear Sir or Madam\n\nAttached.\n\nPat Partner' })
    saveEmailSettings(p.db, partner, { method: 'resend', resend: { from: 'office@example.com', apiKey: 're_madeup123' } } as never, day(0))
    expect(letterEmail(p.db, partner, enquiry.id, day(1)).how).toBe('none')
    setEmailFiles(null)
    expect(letterEmail(p.db, partner, enquiry.id, day(1)).how).toBe('none')
  })

  it('is there for one that was made and not answered, with its file', async () => {
    const enquiryId = p.enquiry()
    expect(await refusalOf(() => letterEmail(p.db, partner, p.draft('proposal', { enquiryId }).id, day(1)))).toBe('Make the letter into a PDF first.')
    const { id } = await p.made('proposal', { enquiryId })
    moveLetter(p.db, partner, { id, to: 'withdrawn' }, day(1))
    expect(await refusalOf(() => letterEmail(p.db, partner, id, day(1)))).toMatch(/no longer waiting/)
    const gone = await p.made('proposal', { enquiryId })
    p.db.prepare('DELETE FROM client_files WHERE id = ?').run(gone.file?.id)
    expect(await refusalOf(() => letterEmail(p.db, partner, gone.id, day(1)))).toMatch(/no longer among their files/)
  })
})

describe('sending one to an enquiry', () => {
  it('goes with its PDF, is on the timeline, marks it as sent, and is known in the Sent folder', async () => {
    bySmtp()
    const enquiryId = p.enquiry()
    const { id } = await p.made('proposal', { enquiryId })
    expect(await send(id)).toMatchObject({ outcome: 'sent', error: null, letter: { state: 'sent', sentOn: '2026-12-31' } })
    const raw = Buffer.from(server.received[0].raw)
    const got = await parseEmail(raw)
    expect([server.received[0].to, got.subject, got.text, got.files.map((f) => [f.name, f.content.toString()])]).toEqual([['bo.reed@example.com'], 'Our proposal', 'Attached.', [['Proposal 2026-12-30.pdf', '%PDF 1']]])
    expect(enquiryTimeline(p.db, partner, enquiryId).map((e) => [e.kind, e.direction, e.subject, e.body, e.movedTo]).sort()).toEqual([['email', 'outgoing', 'Our proposal', 'Attached.', null], ['step', null, null, '', 'proposal_sent']])
    expect([sentAsLetter(p.db, got.id), sentAsLetter(p.db, `<${got.id}>`), sentAsLetter(p.db, 'other@example.com')]).toEqual([true, true, false])
    const take = { dataRoot: p.root, own: new Set(['office@example.com']), findPlace: p.make.place, log: vi.fn() } as never
    expect(await takeEmail(p.db, { mailboxId: 1, role: 'sent', raw, whole: true }, take, day(1))).toEqual({ became: 'known' })
  })

  it('stays as it was when it isn’t sent, and says why', async () => {
    bySmtp()
    const enquiryId = p.enquiry()
    const { id } = await p.made('proposal', { enquiryId })
    const said = await send(id, { to: 'refused@example.com' })
    expect(said).toMatchObject({ outcome: 'failed', error: expect.stringMatching(/\S/), letter: { state: 'ready' } })
    expect(enquiryTimeline(p.db, partner, enquiryId)).toEqual([])
    rmSync(join(p.root, 'Enquiries'), { recursive: true })
    expect(await refusalOf(() => send(id))).toMatch(/\S/)
    expect(p.get(id).state).toBe('ready')
  })

  it('is refused for a larger file than an email takes', async () => {
    bySmtp()
    saveEmailSettings(p.db, partner, { filesMb: 1 }, day(0))
    const made = await p.made('proposal', { enquiryId: p.enquiry() })
    const big = { ...deps(), enquiryFile: { read: (id: number) => readEnquiryFile(p.db, partner, id, 3, { place: p.make.place }, day(1)), show: async () => undefined } }
    expect(await refusalOf(() => sendLetter(p.db, partner, { id: made.id, to: 'bo.reed@example.com', subject: 'x', body: 'x' }, big, day(1)))).toMatch(/^Proposal 2026-12-30\.pdf is larger than an email from here takes/)
    expect(server.received).toEqual([])
  })

  it('a second time leaves the day it first went, and a new email on the timeline', async () => {
    bySmtp()
    const enquiryId = p.enquiry()
    const { id } = await p.made('proposal', { enquiryId })
    moveLetter(p.db, partner, { id, to: 'sent', on: '2026-12-30' }, day(1))
    expect((await send(id)).letter).toMatchObject({ state: 'sent', sentOn: '2026-12-30' })
    expect(enquiryTimeline(p.db, partner, enquiryId).filter((e) => e.kind === 'email')).toHaveLength(1)
  })
})

describe('sending one through the mail app', () => {
  it('opens the email, shows the PDF to be dragged in, and leaves it to a person to say it went', async () => {
    const enquiryId = p.enquiry()
    const { id } = await p.made('proposal', { enquiryId })
    expect(await send(id)).toMatchObject({ outcome: 'opened', onClipboard: false, letter: { state: 'ready' } })
    expect(openExternal).toHaveBeenCalledWith(expect.stringMatching(/^mailto:bo\.reed@example\.com\?subject=Our%20proposal&body=Attached\.$/))
    expect(showInFolder).toHaveBeenCalledWith(expect.stringMatching(/Proposal 2026-12-30\.pdf$/))
    expect(enquiryTimeline(p.db, partner, enquiryId)).toEqual([])
    const client = await p.made('engagement', { clientId: p.client() })
    expect(await send(client.id)).toMatchObject({ outcome: 'opened', letter: { state: 'ready' } })
  })

  it('isn’t done once the enquiry is lost', async () => {
    const enquiryId = p.enquiry()
    const { id } = await p.made('proposal', { enquiryId })
    setEnquiryStatus(p.db, partner, { id: enquiryId, status: 'lost', reason: 'price' }, day(1))
    expect(await refusalOf(() => send(id))).toMatch(/lost/i)
    expect(openExternal).not.toHaveBeenCalled()
  })
})

describe('sending one about a client', () => {
  it('is in the client’s conversation, with its file, and marks it as sent; a clearance letter too', async () => {
    bySmtp()
    const clientId = p.client('Ann Lee', { email: 'ann.lee@example.com' })
    const [letter, clearance] = [await p.made('engagement', { clientId }), await p.made('clearance', { clientId })]
    expect(await send(letter.id, { to: 'ann.lee@example.com' }, staff)).toMatchObject({ outcome: 'sent', letter: { state: 'sent' } })
    expect(await send(clearance.id, { to: 'office@old.example' })).toMatchObject({ outcome: 'sent', letter: { state: 'sent' } })
    const items = clientTimeline(p.db, partner, clientId, day(1)).items
    expect(items.map((i) => [i.recipients, i.files?.find((f) => f.part === 'file')?.name]).sort()).toEqual([['ann.lee@example.com', 'Engagement letter 2026-12-30.pdf'], ['office@old.example', 'Clearance letter 2026-12-30.pdf']])
  })

  it('is refused while no file can go with an email', async () => {
    const { id } = await p.made('engagement', { clientId: p.client() })
    setEmailFiles(null)
    expect(await refusalOf(() => send(id))).toMatch(/^Files can’t go with an email in this version/)
    setEmailFiles(emailFilesOf(() => ({}) as never))
    saveEmailSettings(p.db, partner, { method: 'resend', resend: { from: 'office@example.com', apiKey: 're_madeup123' } } as never, day(0))
    expect(await refusalOf(() => send(id))).toMatch(/Choose the SMTP server in Settings → Email/)
    const enquiry = await p.made('proposal', { enquiryId: p.enquiry() })
    expect(await refusalOf(() => send(enquiry.id))).toMatch(/Choose the SMTP server in Settings → Email/)
    expect(p.get(id).state).toBe('ready')
  })
})
