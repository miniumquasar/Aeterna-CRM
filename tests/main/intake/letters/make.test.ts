/**
 * Making a letter into a PDF and filing it (block 11H; src/main/intake/letters/make.ts
 * and html.ts): what is drawn, where it goes, that a letter and its file come
 * together or not at all, and that nothing with a blank in it is made.
 * Everyone is made up.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEES_MARK, SIGNATURE_MARK } from '@shared/domain/letters'
import { letterHtml } from '@main/intake/letters/html'
import { removeLetter, saveLetter } from '@main/intake/letters/letters'
import { makeLetter } from '@main/intake/letters/make'
import { setEnquiryStatus } from '@main/intake/status'
import type * as Documents from '@main/records/comms/documents'
import { saveService } from '@main/records/clients/services'
import { contentOf, day, letterPractice, line, partner, refusalOf, staff, type LetterPractice } from './kit'

/** What was marked as from the internet, which Windows alone keeps with a file. */
const marked: string[] = []
vi.mock('@main/records/comms/documents', async (original) => ({ ...(await original<typeof Documents>()), markFromInternet: (path: string) => void marked.push(path) }))

let p: LetterPractice
beforeEach(async () => void (p = await letterPractice()))
afterEach(() => p.done())

/** Every PDF in the client folders, by its path from the top. */
const pdfs = (): string[] => readdirSync(p.root, { recursive: true }).map(String).filter((f) => f.endsWith('.pdf')).map((f) => f.replaceAll('\\', '/')).sort()

describe('making a letter', () => {
  it('fills it in, draws it, and files the PDF in the client’s folder, made if it isn’t there', async () => {
    const clientId = p.client()
    const made = await p.made('proposal', { clientId })
    expect(made).toMatchObject({ state: 'ready', title: 'Proposal for Ann Lee', file: { id: expect.any(Number), name: 'Proposal 2026-12-30.pdf' }, madeAt: day(0).toISOString(), next: ['sent', 'withdrawn'] })
    expect(made.body).toMatch(/^Ann Lee\n\nDear Ann\n\n\{services_and_fees\}/)
    const [path] = pdfs()
    expect(path).toMatch(/Ann Lee[^/]*\/Engagement and letters\/Proposal 2026-12-30\.pdf$/)
    expect(contentOf(join(p.root, path))).toBe('%PDF 1')
    expect(p.db.prepare('SELECT source FROM client_files WHERE id = ?').pluck().get(made.file?.id)).toBe('generated')
    expect(p.audits().at(-1)).toMatchObject({ action: 'letters.make', summary: 'Made a proposal into a PDF', client_id: clientId })
    // The app wrote it, so it isn't marked as something that came from outside.
    expect(marked).toEqual([])
    // A second of the same day gets a name of its own.
    expect((await p.made('proposal', { clientId })).file?.name).toBe('Proposal 2026-12-30 (2).pdf')
  })

  it('files an enquiry’s in the enquiry’s folder', async () => {
    const made = await p.made('proposal', { enquiryId: p.enquiry() })
    expect(made).toMatchObject({ state: 'ready', party: { kind: 'enquiry' }, title: 'Proposal for Harbour Test Ltd' })
    expect(pdfs()).toEqual([expect.stringMatching(/^Enquiries\/Harbour Test Ltd[^/]*\/Engagement and letters\/Proposal 2026-12-30\.pdf$/)])
  })

  it('isn’t changed or made once its enquiry is lost, and can be removed', async () => {
    const enquiryId = p.enquiry()
    const { id } = p.draft('proposal', { enquiryId })
    setEnquiryStatus(p.db, partner, { id: enquiryId, status: 'lost', reason: 'price' }, day(1))
    expect(await refusalOf(() => makeLetter(p.db, partner, id, p.make, day(1)))).toMatch(/lost/i)
    expect(await refusalOf(() => saveLetter(p.db, partner, { id, values: { title: 'x', body: 'x', lines: [line()], plusVat: false, validUntil: null, to: null } }, day(1)))).toMatch(/lost/i)
    expect([p.get(id).state, pdfs()]).toEqual(['draft', []])
    removeLetter(p.db, partner, id, day(1))
    expect(p.db.prepare('SELECT count(*) FROM letters').pluck().get()).toBe(0)
  })

  it('says what the record says on the day it is made, not when it was written', async () => {
    const clientId = p.client()
    const draft = p.draft('engagement', { clientId }, { body: `{today}\n${FEES_MARK}` })
    expect((await makeLetter(p.db, staff, draft.id, p.make, day(3))).body).toBe(`2 January 2027\n${FEES_MARK}`)
  })

  it('isn’t done with something missing in it, or no services', async () => {
    const clientId = p.client()
    const said = (over: object): Promise<string> => refusalOf(() => p.made('proposal', { clientId }, over))
    expect(await said({ body: `${FEES_MARK}\n[Your own wording]` })).toBe('Something is still missing in this letter: [Your own wording]. Fill it in, then make the PDF.')
    expect(await said({ body: `${FEES_MARK}\n{client_address} {utr} {vat_number} {trading_name} [Your own wording]` })).toMatch(/: \{client_address\}, \{utr\}, \{vat_number\} and 2 others\. Fill/)
    expect(await said({ lines: [] })).toBe('Add at least one service, then make the PDF.')
    expect([p.drawn.length, pdfs()]).toEqual([0, []])
  })

  it('files nothing, and leaves the draft, when the folders can’t be reached or it can’t be drawn', async () => {
    const { id } = p.draft('proposal', { clientId: p.client() })
    expect(await refusalOf(() => makeLetter(p.db, partner, id, { ...p.make, place: () => Promise.reject(new Error('Not today.')) }, day(0)))).toBe('Not today.')
    expect(p.drawn).toEqual([])
    expect(await refusalOf(() => makeLetter(p.db, partner, id, { ...p.make, platform: { renderPdf: () => Promise.reject(new Error('data:text/html,secret')) } }, day(0)))).toBe('The letter couldn’t be made into a PDF. Try again.')
    expect([p.get(id).state, pdfs()]).toEqual(['draft', []])
  })

  it('files nothing when somebody changed the letter, or made it, while it was being drawn', async () => {
    const clientId = p.client()
    const { id } = p.draft('proposal', { clientId })
    const meanwhile = { ...p.make, platform: { renderPdf: (html: string) => (saveLetter(p.db, staff, { id, values: p.start('proposal', { clientId }) }, day(1)), p.make.platform.renderPdf(html)) } }
    expect(await refusalOf(() => makeLetter(p.db, partner, id, meanwhile, day(1)))).toMatch(/was changed while its PDF was being made, so nothing was filed/)
    expect([p.get(id).state, pdfs(), p.db.prepare('SELECT count(*) FROM client_files').pluck().get()]).toEqual(['draft', [], 0])
    const both = await Promise.allSettled([makeLetter(p.db, partner, id, p.make, day(1)), makeLetter(p.db, partner, id, p.make, day(1))])
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(pdfs()).toHaveLength(1)
  })

  it('keeps its fees when the client’s record changes afterwards', async () => {
    const clientId = p.client()
    saveService(p.db, partner, { clientId, values: { service: 'accounts', frequency: 'annual', feePence: 10_000 } }, day(0))
    const made = await p.made('engagement', { clientId }, { lines: [line({ feePence: 10_000 })] })
    p.db.prepare('UPDATE client_services SET fee_pence = 1').run()
    expect(p.get(made.id).lines[0].feePence).toBe(10_000)
  })
})

describe('the page', () => {
  const page = (over: object = {}): string => letterHtml({
    title: 'Proposal for <Ann> & Co', body: `# Fees\n${FEES_MARK}\n- First & last\nOne\nTwo\n${SIGNATURE_MARK}`, lines: [line({ label: 'A <b>', about: 'x & y' }), line({ frequency: 'monthly', feePence: 3_000 })], plusVat: true,
    firm: { name: 'Alder "&" Birch</style>', addressLines: ['12 Market Row', 'Leeds'], phone: '0113 496 0000', email: null, website: null, companyNumber: '01234567', vatNumber: null }, signedBy: 'Ann & Co', ...over
  })

  it('has the firm’s heading, each part of the text, the fees with what they come to, and where to sign', () => {
    const html = page()
    expect(html).toContain('12 Market Row\nLeeds\n0113 496 0000')
    expect(html).toContain('<h2>Fees</h2>')
    expect(html).toContain('<th class="n">Fee, plus VAT</th>')
    expect(html).toContain('£600.00 a year')
    expect(html).toMatch(/<tfoot><tr><td>Together<\/td><td class="n"><div>£30\.00 a month<\/div><div>£600\.00 a year<\/div>/)
    expect(html).toContain('<span class="mark">•</span><span>First &amp; last</span>')
    expect(html).toContain('<p>One<br>Two</p>')
    expect(html).toContain('For Ann &amp; Co')
    expect(page({ plusVat: false, lines: [line()] })).toMatch(/<th class="n">Fee<\/th>/)
    // One service comes to what it costs, so nothing is added up.
    expect(page({ lines: [line()] })).not.toContain('<tfoot>')
  })

  it('takes nothing a person wrote as markup or as style', () => {
    const html = page()
    expect(html).not.toMatch(/<Ann>|A <b>|Birch<\/style>/)
    expect(html).toContain('<title>Proposal for &lt;Ann&gt; &amp; Co</title>')
    expect(html.match(/<\/style>/g)).toHaveLength(1)
    expect(html).toContain('content: "Alder \\22 &\\22  Birch\\3c /style> · Company number 01234567"')
    expect(html).not.toMatch(/<script|https?:/)
  })

  it('keeps the place to sign with the words just above it, on one page', () => {
    const kept = (body: string): string[] => page({ body }).match(/<div class="together">[\s\S]*?<div class="sign">/g) ?? []
    expect(kept('# Agreement\n\nFirst.\n\nWe agree.\n\n{signature}')).toEqual(['<div class="together"><p>We agree.</p>\n<div class="sign">'])
    expect(page()).toContain('.together { break-inside: avoid; }')
    // Nothing stands above it, so it stands alone.
    expect(kept('{signature}\n\nAfter.')).toEqual([])
    expect(page({ body: '{signature}' })).toContain('<div class="sign">')
  })

  it('is drawn without a firm’s details too', () => {
    expect(page({ firm: null })).toContain('<div class="name"></div>')
  })
})

it('is filed where the scan finds it, under a name it keeps', async () => {
  const made = await p.made('engagement', { clientId: p.client() })
  const row = p.db.prepare('SELECT rel_path, state FROM client_files WHERE id = ?').get(made.file?.id) as { rel_path: string; state: string }
  expect(row).toEqual({ rel_path: 'Engagement and letters/Engagement letter 2026-12-30.pdf', state: 'present' })
  expect(pdfs().every((f) => existsSync(join(p.root, f)))).toBe(true)
})
