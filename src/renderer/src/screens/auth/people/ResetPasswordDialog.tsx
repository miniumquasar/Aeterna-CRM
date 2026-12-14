/**
 * A partner sets a temporary password for someone who has forgotten theirs
 * (or is locked out). The person chooses their own as soon as they sign in
 * with it. The partner's own password is asked for first if it hasn't been
 * confirmed in the last few minutes. Owned by the auth domain.
 *
 * The container: useResetPasswordDialog() holds the password, its check and
 * its setting, and ResetPasswordDialogView draws them (03_UI_Spec §7.1, OD-2
 * strict). The form is mounted only while the dialog is open, so it starts
 * afresh each time.
 */
import type { Person } from '@shared/contracts/auth'
import { ResetPasswordDialogView, ResetPasswordFormView } from './ResetPasswordDialogView'
import { useResetPasswordDialog, type ResetPasswordFormProps } from './useResetPasswordDialog'

export function ResetPasswordDialog({ person, open, onClose }: { person: Person; open: boolean; onClose: () => void }): JSX.Element {
  return (
    <ResetPasswordDialogView person={person} open={open} onClose={onClose}>
      {open && <ResetForm person={person} onClose={onClose} />}
    </ResetPasswordDialogView>
  )
}

function ResetForm(props: ResetPasswordFormProps): JSX.Element {
  return <ResetPasswordFormView {...useResetPasswordDialog(props)} />
}
