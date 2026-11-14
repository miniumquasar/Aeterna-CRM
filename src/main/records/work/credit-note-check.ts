/**
 * Credit notes against nothing (R-16, GAP_ANALYSIS; KL-08, PRD).
 *
 * A credit note keeps existing if its invoice goes (`credits_invoice_id …
 * ON DELETE SET NULL`, 0601_work.ts). Deleting an invoice is now refused
 * while credit notes point at it, but older versions allowed it, so a
 * database can hold issued credit notes that point at nothing: they count
 * as money on account and nothing records the invoice they put right.
 *
 * The daily check raises one data issue per such credit note (source
 * 'work', one dedupe key per credit note's id), naming the credit note and
 * its client, so a partner can look. Running it again raises nothing new:
 * the issue is refreshed, and a waived one stays waived (a credit note
 * meant as money on account is waived once). When the credit note is no
 * longer against nothing (cancelled, deleted, or deleted with its client),
 * its issue resolves itself. Drafts and cancelled credit notes count for
 * nothing, so they aren't raised.
 */
import { formatCivilDate, type CivilDate } from '@shared/domain/dates'
import { formatPence } from '@shared/domain/money'
import { raiseIssue, resolveIssuesNotIn } from '../../access/issues'
import type { Db } from '../../db/connection'
import type { ClientsRow, InvoicesRow } from '../../db/schema.generated'

export const ORPHAN_CREDIT_NOTE_PREFIX = 'work:credit_note_without_invoice:'

export const orphanCreditNoteKey = (creditNoteId: number): string => `${ORPHAN_CREDIT_NOTE_PREFIX}${creditNoteId}`

/** An issued credit note whose invoice has gone, with its client's name. */
type OrphanCreditNote = Pick<InvoicesRow, 'id' | 'number' | 'client_id' | 'gross_pence' | 'invoice_date'> & {
  client_name: ClientsRow['name']
}

export interface CreditNoteCheckResult {
  /** Credit notes against nothing, found by this run. */
  found: number
  /** Of them, the ones raised for the first time or raised again after being resolved. */
  raised: number
  /** Issues resolved because their credit note is no longer against nothing. */
  resolved: number
}

/** Raises an issue for every issued credit note whose invoice has gone, and resolves the ones that no longer apply. */
export function checkCreditNotes(db: Db, now: Date): CreditNoteCheckResult {
  return db.transaction((): CreditNoteCheckResult => {
    const rows = db
      .prepare(
        `SELECT i.id, i.number, i.client_id, c.name AS client_name, i.gross_pence, i.invoice_date
           FROM invoices i JOIN clients c ON c.id = i.client_id
          WHERE i.kind = 'credit_note' AND i.credits_invoice_id IS NULL AND i.status IN ('open', 'paid')
          ORDER BY i.sequence, i.id`
      )
      .all() as OrphanCreditNote[]
    const stillTrue = new Set<string>()
    let raised = 0
    for (const r of rows) {
      const key = orphanCreditNoteKey(r.id)
      stillTrue.add(key)
      const outcome = raiseIssue(
        db,
        {
          dedupeKey: key,
          source: 'work',
          kind: 'credit_note_without_invoice',
          severity: 'warning',
          title: `Credit note ${r.number} for ${r.client_name} isn’t against an invoice`,
          detail:
            `Credit note ${r.number}${r.invoice_date ? ` of ${formatCivilDate(r.invoice_date as CivilDate)}` : ''} for ${formatPence(r.gross_pence)} points at no invoice, so it counts as money on account. ` +
            'An earlier version let the invoice it was against be deleted, and the link was lost. Check which invoice it put right; if it is meant as money on account, waive this.',
          clientId: r.client_id,
          entity: 'invoice',
          entityId: r.id,
          field: 'credits_invoice_id'
        },
        now
      ).outcome
      if (outcome !== 'updated') raised += 1
    }
    const resolved = resolveIssuesNotIn(db, ORPHAN_CREDIT_NOTE_PREFIX, stillTrue, now)
    return { found: rows.length, raised, resolved }
  })()
}
