/**
 * Practice details: the firm's own identifiers (agent codes, AML
 * supervision, ICO, professional body, insurance, ACSP, …) with the dates
 * their renewals fall due, the firm's details and references from Settings
 * → Firm details, the authorisation requests and posted codes still waiting
 * on clients, and the practice's own stored logins. Owned by the references
 * domain.
 *
 * The container (03_UI_Spec §7.1): usePracticeScreen() holds the read, the
 * reference dialog and the figures the screen draws; PracticeScreenView
 * draws what it returns.
 */
import { PracticeScreenView } from './PracticeScreenView'
import { usePracticeScreen } from './usePracticeScreen'

export default function PracticeScreen(): JSX.Element {
  return <PracticeScreenView {...usePracticeScreen()} />
}
