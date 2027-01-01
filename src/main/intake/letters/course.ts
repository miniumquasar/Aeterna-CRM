/**
 * What becomes of a letter once it is made (block 11H, 08 §10; OD-158;
 * docs/04_TRD.md §9.25): it goes, however a person sent it, and is accepted,
 * signed or answered, declined, or withdrawn. Owned by the intake domain.
 *
 * What follows from it is done in the same change, by the other domains' own
 * writers, so that nobody has to say the same thing twice:
 *
 *   a proposal sent to an enquiry      moves the enquiry to *Proposal sent*
 *   a client's proposal accepted       puts its services and fees on their record, if asked to
 *   an engagement letter signed        writes the day on the client's record, and puts the signed copy on the step of their onboarding checklist
 *   a clearance letter sent, answered  settles that step of the checklist, or makes the next one received
 *
 * An enquiry's letters go with it when it becomes a client (passLetters()),
 * and the services of the proposal it accepted go on the new client's record.
 */
import type { Letter, MoveLetterInput } from '@shared/contracts/letters'
import { serviceLabel } from '@shared/domain/clients'
import { todayInLondon } from '@shared/domain/dates'
import { LETTER_LIMITS, isLetterOpen, letterStateLabel, nextLetterStates, type LetterKind, type LetterLine, type LetterState } from '@shared/domain/letters'
import { isSettled } from '@shared/domain/onboarding'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import type { Db } from '../../db/connection'
import type { ClientOnboardingStepsRow, LettersRow } from '../../db/schema.generated'
import { conflict, invalid } from '../../ipc/errors'
import { oneOf, optionalDate, optionalInteger, optionalText, record, requiredId } from '../../ipc/input'
import { updateClient } from '../../records/clients/clients'
import { REPEATABLE, listServices, saveService } from '../../records/clients/services'
import { enquiryFor } from '../access'
import { requireOpen } from '../enquiries'
import { addStepFiles, setStep } from '../onboarding/act'
import { openOnboarding } from '../onboarding/course'
import { stepRows } from '../onboarding/steps'
import { setEnquiryStatus } from '../status'
import { getLetter, letterChange, letterFor, linesOf, type LetterRecord } from './letters'

const TO = ['sent', 'accepted', 'declined', 'withdrawn'] as const

/** A file of the client's or the enquiry's, as the letter keeps it. */
function answerFile(db: Db, letter: LettersRow, fileId: number): { id: number; name: string } {
  const file = db
    .prepare('SELECT f.id, f.file_name AS name, d.client_id, e.id AS enquiry_id FROM client_files f JOIN file_folders d ON d.id = f.folder_id LEFT JOIN enquiries e ON e.folder_id = d.id WHERE f.id = ?')
    .get(fileId) as { id: number; name: string; client_id: number | null; enquiry_id: number | null } | undefined
  if (!file || (letter.client_id !== null ? file.client_id !== letter.client_id : file.enquiry_id !== letter.enquiry_id)) throw invalid('Choose one of their own files.', 'fileId')
  return { id: file.id, name: file.name }
}

/**
 * Puts a proposal's services and fees on the client's record. A service that
 * is running takes the new fee, and any other is added. A client has each of
 * most services once, so where a letter charges for one twice, as for payroll
 * each month and for setting it up, what is charged regularly is the service
 * and the other is put down as other work, under the name the letter gives it.
 */
export function putServices(db: Db, actor: Actor, clientId: number, lines: readonly LetterLine[], now: Date): string[] {
  const there = new Set<string>()
  const regularFirst = [...lines].sort((a, b) => Number(a.frequency === 'one_off') - Number(b.frequency === 'one_off'))
  for (const line of regularFirst) {
    const once = !REPEATABLE.has(line.service)
    const service = once && there.has(line.service) ? 'other' : line.service
    there.add(line.service)
    const running = once && service === line.service ? listServices(db, actor, clientId).find((s) => s.active && s.service === service) : undefined
    const notes = running?.notes ?? (line.label === serviceLabel(service) ? null : line.label)
    saveService(db, actor, { clientId, ...(running ? { id: running.id } : {}), values: { service, frequency: line.frequency, feePence: line.feePence, notes } }, now)
  }
  return lines.map((l) => l.label)
}

/** The step of the client's open checklist with this key, if the practice has it. */
function stepWith(db: Db, clientId: number, by: { key?: string; kind?: string }): ClientOnboardingStepsRow | undefined {
  const onboarding = openOnboarding(db, clientId)
  return onboarding && stepRows(db, onboarding.id).find((s) => s.key === by.key || s.kind === by.kind)
}

/** What follows in the client's record and checklist. */
function follow(db: Db, actor: Actor, letter: LetterRecord, to: LetterState, on: string, fileId: number | null, now: Date): void {
  const clientId = letter.client_id
  if (clientId === null) {
    const { status } = enquiryFor(db, actor, letter.enquiry_id as number)
    if (to === 'sent' && (status === 'new' || status === 'contacted')) setEnquiryStatus(db, actor, { id: letter.enquiry_id as number, status: 'proposal_sent' }, now)
    return
  }
  if (letter.kind === 'engagement' && to === 'accepted') {
    const step = stepWith(db, clientId, { kind: 'engagement_letter' })
    if (step && fileId !== null) addStepFiles(db, actor, { id: step.id, fileIds: [fileId] }, now)
    updateClient(db, actor, { id: clientId, values: { engagementLetterOn: on } }, now)
  }
  if (letter.kind === 'clearance' && (to === 'sent' || to === 'accepted')) {
    const step = stepWith(db, clientId, { key: to === 'sent' ? 'clearance_asked' : 'clearance_reply' })
    if (!step || isSettled(step.state as never)) return
    if (to === 'sent') setStep(db, actor, { id: step.id, state: 'verified' }, now)
    else if (fileId !== null) addStepFiles(db, actor, { id: step.id, fileIds: [fileId] }, now)
    else setStep(db, actor, { id: step.id, state: 'received' }, now)
  }
}

/** Says what became of a letter. */
export function moveLetter(db: Db, actor: Actor, req: MoveLetterInput | undefined, now: Date): Letter {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The letter')
  const to = oneOf(body.to, TO, 'to', 'What became of it')
  const today = todayInLondon(now)
  const on = optionalDate(body.on, 'on', 'The day') ?? today
  if (on > today) throw invalid('The day can’t be in the future.', 'on')
  return db.transaction(() => {
    const letter = letterFor(db, actor, id)
    const kind = letter.kind as LetterKind
    const from = letter.state as LetterState
    if (letter.enquiry_id !== null && (to === 'sent' || to === 'accepted')) requireOpen(enquiryFor(db, actor, letter.enquiry_id))
    if (from === 'draft') throw conflict('Make the letter into a PDF first.')
    if (!nextLetterStates(kind, from).includes(to)) throw conflict(`This letter is ${letterStateLabel(kind, from).toLowerCase()}, so that can’t be said of it now. Look at it again.`)
    if (letter.sent_on !== null && on < letter.sent_on) throw invalid('That is before the day it was sent.', 'on')
    const answered = to === 'accepted' || to === 'declined'
    const fileId = answered ? optionalInteger(body.fileId, 'fileId', 'The file', { min: 1 }) : null
    const file = fileId === null ? null : answerFile(db, letter, fileId)
    const note = to === 'sent' ? null : optionalText(body.note, 'note', 'The note', { max: LETTER_LIMITS.note })
    // OD-158: that a letter was signed is recorded with the signed copy.
    if (kind === 'engagement' && to === 'accepted' && !file && !note) throw invalid('Choose the signed copy, or say where it is kept.', 'fileId')
    db.prepare(
      `UPDATE letters SET state = @to, sent_on = CASE @to WHEN 'sent' THEN @on ELSE sent_on END, closed_on = CASE @to WHEN 'sent' THEN NULL ELSE @on END,
         answer_file_id = @fileId, answer_file_name = @fileName, answer_note = @note, updated_at = @at, updated_by = @by WHERE id = @id`
    ).run({ to, on, fileId: file?.id ?? null, fileName: file?.name ?? null, note, at: now.toISOString(), by: actor.id, id })
    follow(db, actor, letter, to, on, file?.id ?? null, now)
    const put = to === 'accepted' && kind === 'proposal' && letter.client_id !== null && body.putServices === true ? putServices(db, actor, letter.client_id, linesOf(db, id), now) : []
    recordChange(db, actor, letterChange(letter, 'mark', (what) => `Marked ${what} as ${letterStateLabel(kind, to).toLowerCase()}`, { state: to, on, ...(put.length > 0 ? { services: put } : {}) }), now)
    return getLetter(db, actor, id, now)
  })()
}

/**
 * Passes an enquiry's letters on to the client it has just become, and puts
 * the services of the proposal it accepted on their record. Runs inside the
 * conversion's own transaction, and says what it did, for the person.
 */
export function passLetters(db: Db, actor: Actor, enquiryId: number, clientId: number, now: Date): string[] {
  const letters = db.prepare('SELECT * FROM letters WHERE enquiry_id = ? ORDER BY closed_on DESC, id DESC').all(enquiryId) as LettersRow[]
  if (letters.length === 0) return []
  db.prepare('UPDATE letters SET client_id = ?, enquiry_id = NULL WHERE enquiry_id = ?').run(clientId, enquiryId)
  const accepted = letters.find((l) => l.state === 'accepted')
  if (accepted) {
    putServices(db, actor, clientId, linesOf(db, accepted.id), now)
    return ['The services and fees of the proposal they accepted are on their record.']
  }
  return letters.some((l) => isLetterOpen(l.state as LetterState) && l.state !== 'draft') ? ['Their proposal isn’t marked as accepted, so its services aren’t on their record yet.'] : []
}
