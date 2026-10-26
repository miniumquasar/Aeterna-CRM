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
export { SEALED, clientLabel } from './rows'
export { nameKey, searchText } from './search'
export { liveClientsSql, currentClientSql, noLongerClientSql, clientViewSql, clientDisplayName, isNoLongerClient, noLongerLabel } from '@shared/domain/client-status'
