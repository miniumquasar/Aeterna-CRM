/**
 * Reports: the practice report — clients, deadlines, money owed, open work
 * and compliance, real figures only, the same ones Home, Deadlines, Billing
 * and AML show — and Export PDF, which saves the report naming the
 * licensed firm on every page. Staff see their own clients. Owned by the
 * analytics domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useReportsScreen() holds
 * the report, Export PDF, the charts' figures and colours and where
 * everything goes; this draws ReportsScreenView with what it returns.
 */
import { ReportsScreenView } from './ReportsScreenView'
import { useReportsScreen } from './useReportsScreen'

export default function ReportsScreen(): JSX.Element {
  const reports = useReportsScreen()
  return <ReportsScreenView {...reports} />
}
