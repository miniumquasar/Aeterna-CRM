/**
 * One agent authorisation: the tax service, how it was asked for, where it
 * stands, the dates each status implies (filled in when left out), the code
 * HMRC posted (stored sealed in the vault and shown with the look recorded)
 * and notes. Owned by the references domain. The code is shown only to a
 * manager or a partner who entered their password lately (OD-7): a refusal
 * for want of it asks for the password and tries once more.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useAuthorisationDialog()
 * holds the form, the saves, the removal and the code, and
 * AuthorisationDialogView draws what it returns.
 */
import { AuthorisationDialogView } from './AuthorisationDialogView'
import { useAuthorisationDialog, type AuthorisationDialogProps } from './useAuthorisationDialog'

export type { AuthorisationDialogProps } from './useAuthorisationDialog'

export function AuthorisationDialog(props: AuthorisationDialogProps): JSX.Element {
  return <AuthorisationDialogView {...useAuthorisationDialog(props)} />
}
