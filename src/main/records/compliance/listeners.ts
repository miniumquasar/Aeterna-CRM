/**
 * Keeping compliance in step with clients: every change the clients domain
 * announces (hooks.ts there) arrives here inside the change's own
 * transaction. Deadlines are worked out again when what they come from
 * changes (services, the year end, VAT periods, the incorporation date, the
 * type or status, the company's status at Companies House, the VAT number
 * and the NI number, which HMRC's obligations are fetched by, the two stop
 * dates, PAYE schemes, pensions, the Self Assessment registration); open deadlines follow a client given to someone else; and
 * onboarding marks the record now covers are dropped. Owned by the
 * compliance domain.
 */
import type { ClientChange, ClientChangeContext } from '../clients'
import { registerClientChangeListener } from '../clients'
import type { Db } from '../../db/connection'
import { followAssignment, regenerateDeadlines } from './deadlines'
import { settleClientMarks } from './onboarding'

/**
 * The client record's fields (the contract's names) that deadlines come
 * from. A corrected VAT number or NI number reworks them at once rather than
 * at the next six-hourly check (C10.6b); so does either stop date, which
 * setStopDates() announces as an update (07 §36.5, C15.21).
 */
export const DEADLINE_FIELDS: ReadonlySet<string> = new Set([
  'yearEnd',
  'type',
  'incorporationDate',
  'vatStagger',
  'companyNumber',
  'status',
  'companyStatus',
  'vatNumber',
  'nino',
  'ceasedOn',
  'tradingCeasedOn'
])

/** The registers that deadlines come from. */
const DEADLINE_REGISTERS: ReadonlySet<string> = new Set(['payroll', 'pensions', 'selfAssessment'])

export function onClientChange(db: Db, change: ClientChange, ctx: ClientChangeContext): void {
  switch (change.kind) {
    case 'created':
    case 'services':
    case 'status':
      regenerateDeadlines(db, change.clientId, ctx)
      break
    case 'updated':
      if (change.fields.some((f) => DEADLINE_FIELDS.has(f))) regenerateDeadlines(db, change.clientId, ctx)
      break
    case 'registers':
      if (DEADLINE_REGISTERS.has(change.register)) regenerateDeadlines(db, change.clientId, ctx)
      break
    case 'assigned':
      followAssignment(db, change.clientId, change.from, change.to, ctx)
      break
    case 'contacts':
    case 'deleting':
      break
  }
  if (change.kind === 'updated' || change.kind === 'contacts' || change.kind === 'registers' || change.kind === 'services') settleClientMarks(db, change.clientId, ctx)
}

/** Called from registerComplianceHandlers(). */
export function listenToClients(): void {
  registerClientChangeListener({ id: 'compliance', onChange: onClientChange })
}
