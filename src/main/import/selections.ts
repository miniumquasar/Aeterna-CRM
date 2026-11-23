/**
 * The files a person has chosen, held in the main process behind opaque
 * tokens. The renderer never sees or supplies a path: it holds a token that
 * expires after IMPORT_TOKEN_MINUTES, and the commit re-hashes the file so
 * a byte changed since the preview is noticed.
 */
import { randomUUID } from 'node:crypto'
import { IMPORT_TOKEN_MINUTES } from '@shared/contracts/import'
import type { CivilDate } from '@shared/domain/dates'
import { UserFacingError } from '../ipc/errors'
import type { SourceFile } from './core/canonical'
import type { ImportOmission } from './pipeline'

export interface Selection {
  token: string
  file: SourceFile
  expires: number
  /**
   * The last preview of this file, which a commit must match, with the
   * SHA-256 of the file it was made from and the omission set it was made
   * with, replayed at commit as `today` is.
   */
  preview: { fingerprint: string; today: CivilDate; omit: ImportOmission; markdown: string; sha256: string } | null
  /** The last preview of its passwords, which a load must match. */
  passwords: { fingerprint: string } | null
}

const MAX_SELECTIONS = 20
const TTL_MS = IMPORT_TOKEN_MINUTES * 60_000

const selections = new Map<string, Selection>()

function purgeExpired(now: number): void {
  for (const [token, s] of selections) if (s.expires < now) selections.delete(token)
}

/** Remembers a chosen file and returns its token. */
export function rememberSelection(file: SourceFile, now: Date = new Date()): Selection {
  purgeExpired(now.getTime())
  while (selections.size >= MAX_SELECTIONS) selections.delete(selections.keys().next().value as string)
  const s: Selection = { token: randomUUID(), file, expires: now.getTime() + TTL_MS, preview: null, passwords: null }
  selections.set(s.token, s)
  return s
}

/** The selection behind a token, with its life extended; a plain refusal when it has expired. */
export function selectionFor(token: unknown, now: Date = new Date()): Selection {
  purgeExpired(now.getTime())
  const s = typeof token === 'string' && token.length <= 64 ? selections.get(token) : undefined
  if (!s) throw new UserFacingError('not_found', 'That file choice has expired. Choose the workbook again.')
  s.expires = now.getTime() + TTL_MS
  return s
}

export function forgetSelection(token: string): void {
  selections.delete(token)
}

/** Forgets every selection (tests). */
export function clearSelections(): void {
  selections.clear()
}
