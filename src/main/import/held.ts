/**
 * The rows the import held back (07 §7): email addresses the workbook never
 * matched to a client, and logins whose client is unknown (never with a
 * password), kept sealed for a partner to attach or discard until their
 * retention date (OD-20). Owned by the import domain.
 *
 *   heldSummary(db, actor, lastPasswords?)
 *       Partners only (OD-19 (a)). How many rows of each kind are in each
 *       state, the soonest day a held row's value is deleted, and, when the
 *       caller hands it the outcome counts of the last passwords preview a
 *       chosen file holds, the logins that preview waits on (needs
 *       permission · no client · switch off; 07 §4.2's tiles).
 *
 *   heldList(db, actor, { kind, status?, search? })
 *       Partners only. The rows of one kind, in workbook order: where each
 *       came from ("Email_Directory row 212 (EM-0457)"), the workbook's
 *       CLIENT_ID and MATCH_STATUS as written, its state, retention date and
 *       who resolved it when, and the value masked here in the main process
 *       ("j•••@example.org"; "ab•••" for a user ID). The payload is opened
 *       only to mask it: the value, the name on record and the notes never
 *       leave this file. A search matches the source ref, the CLIENT_ID and
 *       an email address's domain only, the parts the screen already shows,
 *       so it can't be used to probe the hidden part of a value.
 */
import { HELD_ROW_KINDS, HELD_ROW_STATUSES, type HeldListQuery, type HeldLoginsWaiting, type HeldRow, type HeldRowKind, type HeldRowStatus, type HeldSummary } from '@shared/contracts/import'
import type { WorkbookLoginOutcome } from '@shared/contracts/references'
import type { CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { requireRole } from '../access/policy'
import type { Db } from '../db/connection'
import type { ImportHeldRowsRow } from '../db/schema.generated'
import { oneOf, optionalOneOf, optionalText, record } from '../ipc/input'
import { decryptField } from '../security/field-crypto'
import { HELD_PAYLOAD_CONTEXT } from './core/project'

/** What the screen asks of a partner (OD-19 (a)): "Only a partner can see what the import held back." */
const SEE = 'see what the import held back'

/** The longest search a list takes. */
const MAX_SEARCH = 200

const MASK = '•••'

/** At most `keep` leading characters of `text`, and always fewer than all of them, so a mask never shows a whole value. */
function lead(text: string, keep: number): string {
  const chars = Array.from(text)
  return chars.slice(0, Math.max(0, Math.min(keep, chars.length - 1))).join('')
}

/** 'jane@example.org' → 'j•••@example.org': the first character and the domain. Without an @, the first character only. */
export function maskEmail(address: string): string {
  const at = address.lastIndexOf('@')
  if (at <= 0) return `${lead(address, 1)}${MASK}`
  return `${lead(address.slice(0, at), 1)}${MASK}@${address.slice(at + 1)}`
}

/** 'ab12345' → 'ab•••': the first two characters. */
export function maskUserId(loginId: string): string {
  return `${lead(loginId, 2)}${MASK}`
}

/** The sealed payload opened, or null when there is none or it can't be opened. */
function openPayload(stored: string | null): Record<string, unknown> | null {
  if (!stored) return null
  try {
    const parsed: unknown = JSON.parse(decryptField(stored, HELD_PAYLOAD_CONTEXT) ?? 'null')
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/** The masked value and, for an email address, its domain (the search's only key into the value). */
function maskedOf(kind: HeldRowKind, stored: string | null): { masked: string | null; domain: string | null } {
  const payload = openPayload(stored)
  if (kind === 'email') {
    const address = textOf(payload?.address)
    if (!address) return { masked: null, domain: null }
    const at = address.lastIndexOf('@')
    return { masked: maskEmail(address), domain: at > 0 ? address.slice(at + 1) : null }
  }
  const loginId = textOf(payload?.loginId)
  return { masked: loginId ? maskUserId(loginId) : null, domain: null }
}

/** "Email_Directory row 212 (EM-0457)". */
export const heldSourceRef = (r: Pick<ImportHeldRowsRow, 'source_sheet' | 'source_row' | 'source_id'>): string => `${r.source_sheet} row ${r.source_row} (${r.source_id})`

const noCounts = (): Record<HeldRowStatus, number> => Object.fromEntries(HELD_ROW_STATUSES.map((s) => [s, 0])) as Record<HeldRowStatus, number>

export function heldSummary(db: Db, actor: Actor, lastPasswords: Record<WorkbookLoginOutcome, number> | null = null): HeldSummary {
  requireRole(actor, 'partner', SEE)
  const counts = Object.fromEntries(HELD_ROW_KINDS.map((k) => [k, noCounts()])) as HeldSummary['counts']
  const grouped = db.prepare('SELECT kind, status, COUNT(*) AS n FROM import_held_rows GROUP BY kind, status').all() as Array<{ kind: HeldRowKind; status: HeldRowStatus; n: number }>
  // The table's CHECKs hold kind and status to the contract's lists.
  for (const g of grouped) counts[g.kind][g.status] = g.n
  const next = db.prepare("SELECT MIN(expires_on) AS next FROM import_held_rows WHERE status = 'held'").get() as { next: CivilDate | null }
  const loginsWaiting: HeldLoginsWaiting | null = lastPasswords ? { needsPermission: lastPasswords.needs_permission, noClient: lastPasswords.unknown_client, switchOff: lastPasswords.switch_off } : null
  return { counts, nextExpiry: next.next ?? null, loginsWaiting }
}

/** A listed row as read, with the name of whoever resolved it; the kind, state and date are the table's own. */
type ListedRow = Pick<ImportHeldRowsRow, 'id' | 'source_sheet' | 'source_row' | 'source_id' | 'client_ref' | 'match_words' | 'payload_enc' | 'resolved_at' | 'resolved_by'> & {
  kind: HeldRowKind
  status: HeldRowStatus
  expires_on: CivilDate
  resolved_by_name: string | null
}

export function heldList(db: Db, actor: Actor, req: HeldListQuery | undefined): HeldRow[] {
  requireRole(actor, 'partner', SEE)
  const body = record(req)
  const kind = oneOf(body.kind, HELD_ROW_KINDS, 'kind', 'The kind of held row')
  const status = optionalOneOf(body.status, HELD_ROW_STATUSES, 'status', 'The state')
  const search = optionalText(body.search, 'search', 'The search', { max: MAX_SEARCH })?.toLowerCase() ?? null
  const rows = db
    .prepare(
      `SELECT h.id, h.kind, h.source_sheet, h.source_row, h.source_id, h.client_ref, h.match_words, h.payload_enc,
              h.status, h.expires_on, h.resolved_at, h.resolved_by, u.name AS resolved_by_name
         FROM import_held_rows h LEFT JOIN users u ON u.id = h.resolved_by
        WHERE h.kind = ? AND (? IS NULL OR h.status = ?)
        ORDER BY h.source_sheet, h.source_row, h.id`
    )
    .all(kind, status, status) as ListedRow[]
  const out: HeldRow[] = []
  for (const r of rows) {
    const sourceRef = heldSourceRef(r)
    const { masked, domain } = maskedOf(kind, r.payload_enc)
    if (search !== null && ![sourceRef, r.client_ref, domain].some((v) => v !== null && v.toLowerCase().includes(search))) continue
    out.push({
      id: r.id,
      kind: r.kind,
      sourceRef,
      clientRef: r.client_ref,
      matchWords: r.match_words,
      status: r.status,
      expiresOn: r.expires_on,
      resolvedAt: r.resolved_at,
      resolvedBy: r.resolved_by !== null && r.resolved_by_name !== null ? { id: r.resolved_by, name: r.resolved_by_name } : null,
      masked
    })
  }
  return out
}
