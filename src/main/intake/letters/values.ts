/**
 * What the merge fields of a proposal or a letter are filled with (block 11H,
 * 08 §10): for a client what an email's are, off their record; for an enquiry
 * what is known of it; and the few that only a letter has. A field nothing is
 * known for stays as it is written, so that it is seen. Owned by the intake
 * domain.
 */
import type { LetterAddressee, LetterPreview } from '@shared/contracts/letters'
import { isPerson } from '@shared/domain/clients'
import { fillMergeFields } from '@shared/domain/comms'
import { formatCivilDate, type CivilDate } from '@shared/domain/dates'
import { missingIn, type LetterKind } from '@shared/domain/letters'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../../db/connection'
import { firstName, mergeContext } from '../../records/comms/templates'
import { enquiryFor } from '../access'

/** Whom a letter is for: a client or an enquiry, by its number. */
export type PartyId = { kind: 'client' | 'enquiry'; id: number }

/** What is filled in for one letter. */
export interface LetterFacts {
  kind: LetterKind
  party: PartyId
  validUntil: CivilDate | null
  to: LetterAddressee | null
}

const DEAR_ANYBODY = 'Dear Sir or Madam'

/** What is known of an enquiry, under the names a client's have. */
function ofEnquiry(db: Db, actor: Actor, id: number): Record<string, string> {
  const e = enquiryFor(db, actor, id)
  const person = e.contact_name ?? (e.type !== null && isPerson(e.type as never) ? e.name : null)
  return {
    client_name: e.name,
    company_number: e.company_number ?? '',
    client_email: e.email ?? '',
    client_phone: e.phone ?? '',
    contact_name: person ?? '',
    contact_first_name: person === null ? '' : firstName(person),
    contact_email: e.email ?? '',
    greeting: person === null ? DEAR_ANYBODY : `Dear ${firstName(person)}`
  }
}

export function letterValues(db: Db, actor: Actor, facts: LetterFacts, now: Date): Record<string, string> {
  const { party, to } = facts
  const known = party.kind === 'client' ? mergeContext(db, actor, party.id, now).values : { ...mergeContext(db, actor, null, now).values, ...ofEnquiry(db, actor, party.id) }
  return {
    ...known,
    valid_until: facts.validUntil === null ? '' : formatCivilDate(facts.validUntil, 'long'),
    ...(facts.kind === 'clearance' ? { previous_accountant: to?.name ?? '', previous_accountant_address: to?.address ?? '', greeting: DEAR_ANYBODY } : {})
  }
}

/** A title and a text with their fields filled in, and what is missing in them still. */
export function fillLetter(text: { title: string; body: string }, values: Readonly<Record<string, string>>): LetterPreview {
  const title = fillMergeFields(text.title, values)
  const body = fillMergeFields(text.body, values)
  // Looked for in the letter, not in what fills it in: a client's name can have brackets in it.
  const known = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value && 'x']))
  return { title, body, missing: missingIn(`${fillMergeFields(text.title, known)}\n${fillMergeFields(text.body, known)}`) }
}
