/**
 * Security → Audit log (partners and managers): every change made in the
 * app, newest first, a hundred at a time — who did what, to which record and
 * client, and the fields that changed in words — narrowed by days, person,
 * action, kind of record, client and words; each entry opens to its values
 * before and after; the chain check that names an entry changed outside the
 * app; and Save as CSV for an inspection. Owned by the aml domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useAuditLogTab() holds the
 * choices, the reads, the paging, the chain check and Save as CSV, and
 * AuditLogTabView draws what it returns.
 */
import { AuditLogTabView } from './AuditLogTabView'
import { useAuditLogTab } from './useAuditLogTab'

export { prettyValue, shortValue } from './useAuditLogTab'

export default function AuditLogTab(): JSX.Element {
  return <AuditLogTabView {...useAuditLogTab()} />
}
