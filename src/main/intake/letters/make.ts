/**
 * Making a letter: its fields are filled in, it is drawn as a PDF, and the PDF
 * is filed in the client's folder, or the enquiry's, in *Engagement and
 * letters* (block 11H, 08 §10; docs/04_TRD.md §9.25). Owned by the intake
 * domain.
 *
 * From then on the letter is what was made: its text is stored as it was
 * filled in and is no longer changed. It is made once. The letter's record is
 * written inside the change that records its file, so there is never a file
 * without its letter or a letter made without its file; if somebody changed or
 * made it while it was being drawn, nothing is filed.
 *
 * One with a blank or a field left in it isn't made, nor one with no services
 * where its text has their table.
 */
import { open } from 'node:fs/promises'
import type { Letter } from '@shared/contracts/letters'
import { LETTER_KIND_LABELS, type LetterKind } from '@shared/domain/letters'
import { todayInLondon } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { readFirm } from '../../auth/firm'
import type { BackupPlatform } from '../../backup/platform'
import type { Db } from '../../db/connection'
import { addEnquiryFiles, addFiles, type AddDeps, type FileToWrite } from '../../files/add'
import { makeFirstFolder } from '../../files/folders'
import { UserFacingError, conflict } from '../../ipc/errors'
import { enquiryFor } from '../access'
import { giveFolder } from '../folders'
import { letterHtml, showsFees, type Letterhead } from './html'
import { draftFor, factsOf, getLetter, letterChange, linesOf, partyOf, type LetterRecord } from './letters'
import { fillLetter, letterValues } from './values'

/** Where letters are filed, in a client's folder and in an enquiry's. */
export const LETTERS_FOLDER = 'Engagement and letters'

const CHANGED_MEANWHILE = 'This letter was changed while its PDF was being made, so nothing was filed. Look at it again, then make it.'
const NOT_DRAWN = 'The letter couldn’t be made into a PDF. Try again.'

export interface MakeDeps {
  /** The client folders, ready on this PC; refused in words when they aren't. */
  place(): Promise<AddDeps>
  platform: Pick<BackupPlatform, 'renderPdf'>
}

export function letterhead(db: Db): Letterhead | null {
  const firm = readFirm(db)
  if (!firm) return null
  const lines = [firm.addressLine1, firm.addressLine2, firm.town, firm.county, firm.postcode].map((v) => (v ?? '').trim()).filter(Boolean)
  return { name: firm.name, addressLines: lines, phone: firm.phone, email: firm.email, website: firm.website, companyNumber: firm.companyNumber, vatNumber: firm.vatNumber }
}

/** What is missing, in words: '[Your own wording], {client_address} and 2 others'. */
function missingWords(missing: readonly string[]): string {
  const more = missing.length - 3
  return more > 0 ? `${missing.slice(0, 3).join(', ')} and ${more === 1 ? '1 other' : `${more} others`}` : missing.join(', ')
}

/** Files the PDF with the letter's own record in the same change, and gives the reason where it couldn't be. */
async function fileIt(db: Db, actor: Actor, row: LetterRecord, file: FileToWrite, deps: MakeDeps, now: Date): Promise<string | null> {
  const place = await deps.place()
  if (row.client_id !== null) {
    await makeFirstFolder(db, row.client_id, place, now)
    return (await addFiles(db, actor, { clientId: row.client_id, subFolder: LETTERS_FOLDER }, [file], 'generated', place, now)).skipped[0]?.reason ?? null
  }
  const folderId = giveFolder(db, enquiryFor(db, actor, row.enquiry_id as number), actor, now)
  return (await addEnquiryFiles(db, actor, { folderId, subFolder: LETTERS_FOLDER }, [file], 'generated', place, now)).skipped[0]?.reason ?? null
}

export async function makeLetter(db: Db, actor: Actor, id: number, deps: MakeDeps, now: Date): Promise<Letter> {
  const row = draftFor(db, actor, id)
  const kind = row.kind as LetterKind
  const label = LETTER_KIND_LABELS[kind]
  const filled = fillLetter(row, letterValues(db, actor, factsOf(row), now))
  if (filled.missing.length > 0) throw conflict(`Something is still missing in this letter: ${missingWords(filled.missing)}. Fill it in, then make the PDF.`, 'body')
  const lines = linesOf(db, id)
  if (showsFees(row.body) && lines.length === 0) throw conflict('Add at least one service, then make the PDF.', 'lines')
  // Before anything is drawn, so that a folder that can't be reached is said at once.
  await deps.place()
  let pdf: Buffer
  try {
    pdf = await deps.platform.renderPdf(letterHtml({ ...filled, lines, plusVat: row.plus_vat === 1, firm: letterhead(db), signedBy: row.client_name ?? row.enquiry_name ?? '' }))
  } catch {
    throw new UserFacingError('unavailable', NOT_DRAWN)
  }

  let changed = false
  const reason = await fileIt(
    db,
    actor,
    row,
    {
      fileName: `${label} ${todayInLondon(now)}.pdf`,
      sizeBytes: pdf.length,
      ownWork: true,
      async writeTo(target) {
        const file = await open(target, 'wx')
        try {
          await file.writeFile(pdf)
        } finally {
          await file.close()
        }
      },
      recorded(fileId) {
        const at = now.toISOString()
        const name = db.prepare('SELECT file_name FROM client_files WHERE id = ?').pluck().get(fileId) as string
        const set = db
          .prepare("UPDATE letters SET state = 'ready', title = ?, body = ?, made_at = ?, client_file_id = ?, file_name = ?, updated_at = ?, updated_by = ? WHERE id = ? AND state = 'draft' AND updated_at = ?")
          .run(filled.title, filled.body, at, fileId, name, at, actor.id, id, row.updated_at)
        changed = set.changes !== 1
        if (changed) throw conflict(CHANGED_MEANWHILE)
        recordChange(db, actor, letterChange(row, 'make', (what) => `Made ${what} into a PDF`, { file_id: fileId, party: partyOf(row).kind }), now)
      }
    },
    deps,
    now
  )
  if (reason !== null) throw conflict(changed ? CHANGED_MEANWHILE : reason)
  return getLetter(db, actor, id, now)
}
