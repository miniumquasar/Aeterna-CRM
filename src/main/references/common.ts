/**
 * Small pieces the references domain's services share: who a row names,
 * the note kept beside a reference that doesn't pass, the data issue it
 * raises, and a few row helpers. Owned by the references domain.
 */
import type { PersonRef, ReferenceNote } from '@shared/contracts/clients'
import { REFERENCE_CATEGORY_LABELS, type ReferenceKind, type ReferenceResult } from '@shared/domain/references'
import { referenceTypeOf } from '@shared/domain/reference-types'
import { raiseIssue, resolveIssue } from '../access/issues'
import type { Db } from '../db/connection'
import { invalid } from '../ipc/errors'

export const person = (id: number | null | undefined, name: string | null | undefined): PersonRef | null => (id !== null && id !== undefined && name ? { id, name } : null)

export const LIMITS = { value: 200, issuer: 200, context: 300, notes: 2000, platform: 120, loginId: 200, url: 500, secret: 4000, label: 60, code: 40 } as const

/** The note to keep beside a reference, for the screens; null when it passes. */
export function noteOf(result: ReferenceResult | null): ReferenceNote | null {
  if (!result || result.verdict === 'valid' || !result.note) return null
  return { verdict: result.verdict, note: result.note }
}

/** A stored note's two columns back into a note. */
export function storedNote(verdict: string | null, note: string | null): ReferenceNote | null {
  if ((verdict === 'invalid' || verdict === 'unusual') && note) return { verdict, note }
  return null
}

/** The sentence after saving a reference that doesn't pass, or null. */
export function savedNote(what: string, result: ReferenceResult): string | null {
  if (result.verdict === 'invalid') return `${what} doesn’t pass its check, so it was saved as entered and flagged under Issues.`
  if (result.verdict === 'unusual') return `${what} looks unusual: ${result.note ?? 'worth a second look.'}`
  return null
}

/** The kind a request names, or a refusal naming the box. */
export function kindOrInvalid(key: unknown, scope: 'practice' | 'client'): ReferenceKind {
  const kind = typeof key === 'string' ? referenceTypeOf(key) : undefined
  if (!kind) throw invalid('Choose what kind of reference this is.', 'kind')
  if (kind.scope !== scope) throw invalid(scope === 'practice' ? 'That isn’t one of the practice’s own reference types.' : 'That isn’t a client reference type.', 'kind')
  return kind
}

export const categoryLabel = (kind: ReferenceKind): string => REFERENCE_CATEGORY_LABELS[kind.category]

/**
 * Raises the data issue for a reference that fails its check, or resolves
 * it when the reference passes or was removed. One issue per row.
 */
export function settleIdentifierIssue(
  db: Db,
  place: { entity: 'practice_identifier' | 'client_identifier'; entityId: number; clientId: number | null; what: string },
  result: ReferenceResult | null,
  resolvedBy: number | null,
  now: Date
): void {
  const key = `reference:${place.entity}:${place.entityId}:value`
  if (result && result.verdict === 'invalid') {
    raiseIssue(
      db,
      {
        dedupeKey: key,
        source: 'reference_check',
        kind: 'reference_value_check',
        severity: 'warning',
        title: `${place.what} doesn’t pass its check`,
        detail: `${result.note ?? ''} It was saved as entered; once it’s corrected, this resolves itself.`.trim(),
        clientId: place.clientId,
        entity: place.entity,
        entityId: place.entityId,
        field: 'value'
      },
      now
    )
  } else {
    resolveIssue(db, key, resolvedBy, now)
  }
}

export const isUniqueViolation = (err: unknown): boolean => err instanceof Error && /UNIQUE constraint failed/i.test(err.message)

export const nowIso = (now: Date): string => now.toISOString()

/** A label inside a sentence: 'Agent reference number (ARN)' → 'agent reference number (ARN)'; 'ICO registration number' keeps its capitals. */
export function inSentence(label: string): string {
  const first = label.split(/\s/)[0]
  if (first.length > 1 && first === first.toUpperCase()) return label
  return label.charAt(0).toLowerCase() + label.slice(1)
}

/** `${n} things`, in words. */
export const many = (n: number, one: string, more = `${one}s`): string => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-GB')} ${more}`)
