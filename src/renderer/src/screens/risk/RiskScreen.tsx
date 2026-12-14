/**
 * Risk: every live client the person may see, ranked by what needs
 * attention — overdue deadlines, fees, AML, the engagement letter, the
 * 64-8, data issues and Companies House — scored out of 100. Every point
 * has a reason, and each reason opens where it is dealt with. Gaps across
 * the whole practice are shown once. Staff see their own clients. Owned by
 * the analytics domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useRiskScreen() holds the
 * query, the save, the filters and the rows opened; RiskScreenView draws
 * what it returns.
 */
import { RiskScreenView } from './RiskScreenView'
import { useRiskScreen } from './useRiskScreen'

export default function RiskScreen(): JSX.Element {
  return <RiskScreenView {...useRiskScreen()} />
}
