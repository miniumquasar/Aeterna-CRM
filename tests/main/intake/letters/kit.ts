/**
 * A practice that writes letters, for the tests of block 11H: a firm, its
 * settings, a place for the client folders in a scratch folder, a stand-in for
 * what draws a PDF, clients and enquiries. Everyone in it is made up, and the
 * phone numbers are Ofcom's for drama.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Letter, LetterValues, SaveLetterInput } from '@shared/contracts/letters'
import type { EnquiryInput } from '@shared/contracts/intake'
import { FEES_MARK, SIGNATURE_MARK, type LetterKind, type LetterLine } from '@shared/domain/letters'
import type { Db } from '@main/db/connection'
import { setEnquiryKeeper } from '@main/files/enquiry-folders'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { saveEnquiry } from '@main/intake/enquiries'
import { enquiryFolderKeeper } from '@main/intake/folders'
import { getLetter, saveLetter, startLetter } from '@main/intake/letters/letters'
import { makeLetter, type MakeDeps } from '@main/intake/letters/make'
import { saveLetterSettings } from '@main/intake/letters/settings'
import { quickAddClient, updateClient } from '@main/records/clients/clients'
import { actorFor, createTestDb } from '../../../helpers/db'

/** So many days after the thirtieth of December 2026, in the morning. */
export const day = (n: number): Date => new Date(Date.UTC(2026, 11, 30 + n, 9))
export const partner = actorFor('partner')
export const manager = actorFor('manager')
export const staff = actorFor('staff')

export const BODY = `{client_name}\n\n{greeting}\n\n${FEES_MARK}\n\nWe start when you say so.\n\n${SIGNATURE_MARK}`
const CLEARANCE = '{previous_accountant}\n{previous_accountant_address}\n\nWe have been asked to act for {client_name}.'
export const line = (over: Partial<LetterLine> = {}): LetterLine => ({ service: 'accounts', label: 'Annual accounts', about: 'Accounts for Companies House', frequency: 'annual', feePence: 60_000, ...over })

export interface LetterPractice {
  db: Db
  root: string
  /** What was asked to be drawn, the newest last. */
  drawn: string[]
  make: MakeDeps
  client(name?: string, over?: Record<string, unknown>): number
  enquiry(over?: EnquiryInput): number
  /** What a new one starts with, with the services given. */
  start(kind: LetterKind, party: { clientId?: number; enquiryId?: number }, over?: Partial<LetterValues>): LetterValues
  /** A draft; made into a PDF as well by `made`. */
  draft(kind: LetterKind, party: { clientId?: number; enquiryId?: number }, over?: Partial<LetterValues>, at?: Date): Letter
  made(kind: LetterKind, party: { clientId?: number; enquiryId?: number }, over?: Partial<LetterValues>, at?: Date): Promise<Letter>
  get(id: number, at?: Date): Letter
  audits(): Array<{ action: string; summary: string; client_id: number | null }>
  done(): void
}

export async function letterPractice(): Promise<LetterPractice> {
  const { db } = createTestDb()
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-letters-')))
  const root = join(scratch, 'Client folders')
  const dataRoot = join(scratch, 'Data')
  mkdirSync(root)
  mkdirSync(dataRoot)
  const locationId = newLocationId()
  recordPracticeLocation(db, locationId, null, day(0))
  await writeMarker(root, locationId)
  if (!existsSync(join(root, MARKER_FILE))) throw new Error('no marker')
  setEnquiryKeeper(enquiryFolderKeeper)
  const firm = { name: 'Alder & Birch LLP', address_line1: '12 Market Row', town: 'Leeds', postcode: 'LS1 4AP', phone: '0113 496 0000', email: 'office@example.com' }
  db.prepare("INSERT INTO firm (id, name) VALUES (1, 'x') ON CONFLICT (id) DO NOTHING").run()
  db.prepare(`UPDATE firm SET ${Object.keys(firm).map((c) => `${c} = @${c}`).join(', ')}`).run(firm)
  const email = '{greeting}\n\nAttached.\n\n{your_name}'
  const wording = {
    proposal: { title: 'Proposal for {client_name}', body: `${BODY}\n\nOpen until {valid_until}.`, email },
    engagement: { title: 'Engagement: {client_name}', body: BODY, email },
    clearance: { title: 'Clearance: {client_name}', body: CLEARANCE, email }
  }
  saveLetterSettings(db, partner, { wording }, day(0))
  const drawn: string[] = []
  const p: LetterPractice = {
    db, root, drawn,
    make: { place: () => Promise.resolve({ root, dataRoot }), platform: { renderPdf: (html) => (drawn.push(html), Promise.resolve(Buffer.from(`%PDF ${drawn.length}`))) } },
    client(name = 'Ann Lee', over = {}) {
      const { id } = quickAddClient(db, partner, { name, type: 'individual', status: 'active', assignedToId: staff.id } as never, day(0))
      if (Object.keys(over).length > 0) updateClient(db, partner, { id, values: over }, day(0))
      return id
    },
    enquiry: (over = {}) => saveEnquiry(db, partner, { values: { name: 'Harbour Test Ltd', type: 'company', contactName: 'Bo Reed', email: 'bo.reed@example.com', phone: '07700 900123', ownerId: staff.id, ...over } }, day(0)).id,
    start: (kind, party, over = {}) => ({
      ...startLetter(db, partner, { kind, ...party }, day(0)),
      ...(kind === 'clearance' ? { to: { name: 'Old & Co', email: 'office@old.example', address: '1 High Street, Leeds' } } : { lines: [line()] }),
      ...over
    }),
    draft: (kind, party, over = {}, at = day(0)) => saveLetter(db, partner, { kind, ...party, values: p.start(kind, party, over) } satisfies SaveLetterInput, at),
    made: async (kind, party, over = {}, at = day(0)) => makeLetter(db, partner, p.draft(kind, party, over, at).id, p.make, at),
    get: (id, at = day(0)) => getLetter(db, partner, id, at),
    audits: () => db.prepare("SELECT action, summary, client_id FROM audit_log WHERE action LIKE 'letters.%' AND action <> 'letters.saveSettings' ORDER BY id").all() as Array<{ action: string; summary: string; client_id: number | null }>,
    done() {
      setEnquiryKeeper(null)
      db.close()
      rmSync(scratch, { recursive: true, force: true })
    }
  }
  return p
}

export async function refusalOf(work: () => unknown): Promise<string> {
  try {
    await work()
    return 'not refused'
  } catch (err) {
    return (err as Error).message
  }
}

export const contentOf = (path: string): string => readFileSync(path, 'utf8')
