/**
 * One stored login, the practice's own or a client's: the platform, the
 * user ID, the sign-in page, notes, and the secrets to add or replace
 * (password, recovery word, backup codes, memorable information, PIN).
 * A government sign-in says what it needs (the practice's switch, the
 * client's permission) before it saves. Owned by the references domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useLoginDialog() holds the
 * form, the secrets, the save and the removal, and LoginDialogView draws
 * what it returns.
 */
import { LoginDialogView } from './LoginDialogView'
import { useLoginDialog, type LoginDialogProps } from './useLoginDialog'

export type { LoginDialogProps } from './useLoginDialog'

export function LoginDialog(props: LoginDialogProps): JSX.Element {
  return <LoginDialogView {...useLoginDialog(props)} />
}
