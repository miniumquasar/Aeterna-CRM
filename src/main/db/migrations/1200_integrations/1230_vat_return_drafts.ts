/**
 * The VAT return drafts kept between sittings (07 §27.2 row 1230, §30.3 "A
 * draft is saved locally (never sent)", §30.7 staff prepare and managers and
 * partners file, §26.6, OD-68 (a), OD-51):
 *
 *  - vat_return_drafts: at most one row per environment, client and
 *    `vat_obligations` row. It keeps the nine boxes in whole pence as the
 *    person left them, the client's approval of the figures as far as it has
 *    been recorded (the date, how they approved, and an optional document, as
 *    `vat_returns` holds them), who prepared the draft and who last changed
 *    it, and when.
 *
 * A draft is work in progress, so every box and every part of the approval
 * may be empty: a half-entered return can be kept, and so can figures the
 * dialog's checks still flag. The arithmetic and HMRC's ranges are the pure
 * rules' (P8.37) and are enforced on `vat_returns`, the row written when the
 * return is filed; nothing here is ever sent to HMRC. The code removes the
 * draft once HMRC accepts the return.
 *
 * The draft lives in the encrypted database so that a restart keeps it and a
 * manager on another PC opens what a member of staff prepared. It holds no
 * period key and no VAT number (the period key stays on `vat_obligations`,
 * §27.3; the VRN on the client record) and no token.
 *
 * A draft is not a filing attempt, so, unlike `vat_returns` (OD-69), it goes
 * with its client and with its obligation (ON DELETE CASCADE) and keeps
 * neither. A person deleted leaves the draft, without their name (ON DELETE
 * SET NULL), and so does the approval document (the date and method stay).
 * Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const BOXES = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

export const migration1230VatReturnDrafts: Migration = {
  id: '1230_vat_return_drafts',
  up(db) {
    db.exec(`
CREATE TABLE vat_return_drafts (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  -- A draft goes with its client (§26.6); it is not a filing attempt.
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- The obligation the draft is for; an obligation deleted takes its draft. Its period key is never copied here.
  obligation_id INTEGER NOT NULL REFERENCES vat_obligations(id) ON DELETE CASCADE,
  -- The nine boxes as the person left them, in whole pence; null where nothing has been entered yet.
${BOXES.map((n) => `  box${n}_pence INTEGER,`).join('\n')}
  -- The client's approval of the figures (OD-51), as far as recorded: the civil date, how they approved, and an optional document.
  client_approved_on TEXT ${dateCheck('client_approved_on')},
  client_approval_method TEXT CHECK (client_approval_method IS NULL OR length(trim(client_approval_method)) > 0),
  client_approval_document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  -- Who first saved the draft, and who saved it last; a person deleted leaves the draft.
  prepared_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ${TIMESTAMPS},
  CHECK (updated_at >= created_at)
) STRICT;
-- At most one draft per environment, client and obligation; also the client's drafts for the HMRC tab, and the index a client delete walks.
CREATE UNIQUE INDEX vat_return_drafts_one ON vat_return_drafts(client_id, environment, obligation_id);
-- An obligation deleted finds its draft without scanning the table.
CREATE INDEX vat_return_drafts_obligation ON vat_return_drafts(obligation_id);
-- A person or a document deleted finds its drafts without scanning the table.
CREATE INDEX vat_return_drafts_prepared_by ON vat_return_drafts(prepared_by) WHERE prepared_by IS NOT NULL;
CREATE INDEX vat_return_drafts_updated_by ON vat_return_drafts(updated_by) WHERE updated_by IS NOT NULL;
CREATE INDEX vat_return_drafts_approval_document ON vat_return_drafts(client_approval_document_id) WHERE client_approval_document_id IS NOT NULL;
`)
  }
}
