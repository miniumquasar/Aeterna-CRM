/**
 * The sign-in history: every sign-in, sign-out, wrong password and refused
 * attempt, newest first. Partners and managers see everyone's and can
 * narrow to one person; staff see their own. Owned by the analytics domain.
 *
 * The container: useSignInHistory() holds the period, the person, Only
 * failed attempts and the read of `security.signIns`, and SignInHistoryView
 * draws what it returns (03_UI_Spec §7.1, OD-2 strict).
 */
import { SignInHistoryView } from './SignInHistoryView'
import { useSignInHistory, type SignInHistoryProps } from './useSignInHistory'

export type { SignInHistoryProps } from './useSignInHistory'

export function SignInHistory(props: SignInHistoryProps): JSX.Element {
  return <SignInHistoryView {...useSignInHistory(props)} />
}
