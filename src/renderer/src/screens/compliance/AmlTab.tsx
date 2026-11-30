/**
 * The AML screen's list: every client with its AML standing, reviews
 * overdue first, then due soon, then those with no check yet; tiles for
 * what needs doing, chips with counts, filters by risk and person, and a
 * search; a row opens the client's AML tab; Record a check. Owned by the
 * aml domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useAmlTab() holds the list,
 * the search and filters, whether Record a check is open and where a row
 * goes; this draws AmlTabView with what it returns, filling the dialog slot
 * with AmlCheckDialog (no check, no client: one is chosen in the dialog)
 * while Record a check is open.
 */
import { AmlCheckDialog } from '@renderer/screens/aml/AmlCheckDialog'
import { AmlTabView } from './AmlTabView'
import { useAmlTab } from './useAmlTab'

export default function AmlTab(): JSX.Element {
  const s = useAmlTab()
  return <AmlTabView {...s} dialog={s.recording && <AmlCheckDialog check={null} client={null} onClose={s.closeRecord} />} />
}
