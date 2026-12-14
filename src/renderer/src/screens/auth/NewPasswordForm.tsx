/**
 * After signing in with a temporary password (a partner reset it): the
 * person chooses their own before anything else, then is signed in. When
 * their second factor is on, the authenticator app's code goes with it.
 * Owned by the auth domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useNewPasswordForm() holds
 * the boxes, their checks and the mutation; NewPasswordFormView draws what
 * it returns.
 */
import type { PasswordChangeNeeded } from '@shared/contracts/auth'
import { NewPasswordFormView } from './NewPasswordFormView'
import { useNewPasswordForm } from './useNewPasswordForm'

export function NewPasswordForm({ person, currentPassword, onBack }: { person: PasswordChangeNeeded; currentPassword: string; onBack: () => void }): JSX.Element {
  return <NewPasswordFormView person={person} onBack={onBack} {...useNewPasswordForm(person, currentPassword)} />
}
