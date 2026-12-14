/**
 * References kept as entered, and flagged.
 *
 * The practice's rule: a reference that fails its check (a UTR whose check
 * digit is wrong, a PAYE reference with no office number) is saved as it
 * was typed, never refused, and a data issue is raised so it isn't
 * forgotten. When the reference is corrected or cleared, or its record is
 * removed, the issue resolves itself. A person who waived it keeps it
 * waived while the value stays wrong (raiseIssue keeps waivers).
 *
 * One issue per place: the dedupe key names the record and the field
 * ('reference:client:42:utr'), so saving the same wrong value again
 * changes nothing. The issue says what fails and where, never the number.
 */
import type { ReferenceResult } from '@shared/domain/references'
import type { ReferenceNote } from '@shared/contracts/clients'
import { raiseIssue, resolveIssue, resolveIssuesNotIn } from '../../access/issues'
import type { Db } from '../../db/connection'

export type ReferenceEntity = 'client' | 'payroll_scheme' | 'pension_scheme' | 'sa_registration' | 'client_member' | 'client_contact'

export interface ReferencePlace {
  entity: ReferenceEntity
  entityId: number
  /** The column, as stored: 'utr', 'paye_reference'. */
  field: string
  clientId: number
  /** What the reference is, in a sentence: 'The UTR', 'The PAYE reference of a payroll scheme'. */
  what: string
}

export const referenceIssueKey = (p: Pick<ReferencePlace, 'entity' | 'entityId' | 'field'>): string => `reference:${p.entity}:${p.entityId}:${p.field}`

/**
 * Raises the issue for a reference that fails its check, or resolves it
 * when the reference passes (an unusual-looking one passes) or was cleared.
 */
export function settleReference(db: Db, place: ReferencePlace, result: ReferenceResult | null, resolvedBy: number | null, now: Date): void {
  const key = referenceIssueKey(place)
  if (result && result.verdict === 'invalid') {
    raiseIssue(
      db,
      {
        dedupeKey: key,
        source: 'reference_check',
        kind: `${place.field}_check`,
        severity: 'warning',
        title: `${place.what} doesn’t pass its check`,
        detail: `${result.note ?? ''} It was saved as entered; once it’s corrected, this resolves itself.`.trim(),
        clientId: place.clientId,
        entity: place.entity,
        entityId: place.entityId,
        field: place.field
      },
      now
    )
  } else {
    resolveIssue(db, key, resolvedBy, now)
  }
}

/** Resolves every open reference issue on a record that was removed. */
export function settleRemovedRecord(db: Db, entity: ReferenceEntity, entityId: number, now: Date): void {
  resolveIssuesNotIn(db, `reference:${entity}:${entityId}:`, new Set(), now)
}

/** The note to keep beside a reference that doesn't pass, for the screens. */
export function noteFor(result: ReferenceResult | null): ReferenceNote | undefined {
  if (!result || result.verdict === 'valid' || !result.note) return undefined
  return { verdict: result.verdict, note: result.note }
}

/** The sentence after saving: 'The UTR doesn’t pass its check, so it’s been flagged to look at.' */
export function savedNote(what: string, result: ReferenceResult): string | null {
  if (result.verdict === 'invalid') return `${what} doesn’t pass its check, so it was saved as entered and flagged under Issues.`
  if (result.verdict === 'unusual') return `${what} looks unusual: ${result.note ?? 'worth a second look.'}`
  return null
}
