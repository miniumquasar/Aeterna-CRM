/**
 * What the clients domain offers the other domains' main-process code.
 *
 *   registerClientDeleteCheck({ id, count, describe, tables? })
 *       Records the practice must keep (invoices, receipts, HMRC
 *       submissions, AML checks, documents, work in progress) stop a client
 *       being deleted, and the refusal names them. Call it from your
 *       registerXxxHandlers(); a table pointing at clients without
 *       ON DELETE CASCADE also stops it, found from the schema.
 *
 *   registerClientChangeListener({ id, onChange })
 *       Hears every change to a client in the same transaction: created,
 *       updated (with the fields), assigned, status, services, contacts,
 *       registers (a pension's duties start date, a PAYE scheme…) and
 *       deleting. Compliance keeps deadlines in step with it; work moves
 *       open tasks when a client is reassigned.
 *
 *   liveClientsSql('c'), noLongerClientSql('c'), clientViewSql(view, 'c')
 *       The one rule for who counts as a current client, as SQL.
 *
 *   clientDisplayName({ name, code }), isNoLongerClient(…), noLongerLabel(…)
 *       From @shared/domain/client-status, for both processes.
 *
 *   setClientStatus(db, actor, { ids, status }, now)
 *   setStopDates(db, actor, { clientId, ceasedOn?, tradingCeasedOn? }, now)
 *       For compliance's Stop deadlines… and its undo (07 §36.5): the status
 *       a stop changes and puts back, and the two stop dates, which
 *       clients.update refuses. Both are validated, audited and announced,
 *       and join the caller's transaction.
 *
 *   saveContact(db, actor, { clientId, values }, now)
 *       Adds a contact to a client (or changes one) with every rule
 *       clients.saveContact applies: client access, the checks on each
 *       field, the primary mark, the audit entry and the change
 *       announcement. The import domain adds the contact an email address
 *       it held back becomes once a partner attaches it to a client
 *       (07 §7.3); it joins the caller's transaction.
 *
 *   SEALED
 *       The field-crypto contexts the client's sealed columns use (the
 *       import domain seals NI numbers and authentication codes with them).
 *
 *   nameKey(name), searchText(text)
 *       How names are compared (import matches clients with the same rule).
 */
export {
  registerClientDeleteCheck,
  registerClientChangeListener,
  clearClientDeleteChecks,
  clearClientChangeListeners,
  keptRecordBlockers,
  type ClientDeleteCheck,
  type ClientChange,
  type ClientChangeContext,
  type ClientChangeListener,
  type ClientRegister
} from './hooks'
export { setClientStatus, setStopDates } from './clients'
export { saveContact } from './contacts'
export { SEALED, clientLabel } from './rows'
export { nameKey, searchText } from './search'
export { liveClientsSql, currentClientSql, noLongerClientSql, clientViewSql, clientDisplayName, isNoLongerClient, noLongerLabel } from '@shared/domain/client-status'
