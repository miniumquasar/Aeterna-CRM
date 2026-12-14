/**
 * Signing in: username and password, on a calm glass card with the firm's
 * name. Clear answers when something stops it (wrong password, the lock
 * nearing, a locked account, access turned off), a Caps Lock note and a
 * Show password button; why the person was signed out, if they didn't ask
 * to be; the code from their authenticator app when their second factor is
 * on (SecondFactorCard, through useSecondFactorSignIn); choosing their own
 * password in place of a temporary one; and joining the practice with an
 * invitation code. While the practice's data is closed after the last
 * sign-out, one quiet line under the form says so, worded from
 * `status.practiceData` (07 §53.10). Owned by the auth domain.
 *
 * The container (03_UI_Spec §7.1): useSignInScreen() holds the step shown,
 * the sign-in query and mutation and the card's state; SignInScreenView
 * draws what it returns.
 */
import type { AuthStatus } from '@shared/contracts/auth'
import { SignInScreenView } from './SignInScreenView'
import { useSignInScreen } from './useSignInScreen'

export function SignInScreen({ status }: { status: AuthStatus }): JSX.Element {
  return <SignInScreenView {...useSignInScreen(status)} />
}
