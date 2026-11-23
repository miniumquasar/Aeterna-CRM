/**
 * Data issues: everything in the data that needs a person's look, raised by
 * the reference checks, imports and the other parts of the app; the most
 * serious first; narrowed by view (open, everything, resolved, waived),
 * severity, source and words; worked through one at a time, or many with
 * the tick boxes. The route accepts { view, severity, source, search,
 * clientId }. Owned by the aml domain.
 *
 * The container (03_UI_Spec §7.1): useIssuesScreen() holds the queries, the
 * filters, the tick boxes and the dialog; IssuesScreenView draws what it
 * returns.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { IssuesScreenView } from './IssuesScreenView'
import { useIssuesScreen } from './useIssuesScreen'

export default function IssuesScreen({ params }: ScreenProps): JSX.Element {
  return <IssuesScreenView {...useIssuesScreen(params)} />
}
