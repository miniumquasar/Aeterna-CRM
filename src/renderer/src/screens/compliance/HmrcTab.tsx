/**
 * The HMRC submissions log: every return filed, newest first, with filters
 * by kind, outcome, person and dates and a search; a row opens it to edit;
 * Log a submission; partners delete. Owned by the compliance domain.
 *
 * The container (03_UI_Spec §7.1): useHmrcTab() holds the read, the search
 * and filters and the submission dialog; HmrcTabView draws what it returns.
 */
import { HmrcTabView } from './HmrcTabView'
import { useHmrcTab } from './useHmrcTab'

export default function HmrcTab(): JSX.Element {
  return <HmrcTabView {...useHmrcTab()} />
}
