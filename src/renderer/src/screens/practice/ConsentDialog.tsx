/**
 * Recording a client's permission for the practice to hold their HMRC or
 * GOV.UK sign-in: the date it was given, how, where the signed authority is
 * filed, what it covers and notes. Owned by the references domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useConsentDialog() holds
 * the form and Record permission, and ConsentDialogView draws what it
 * returns.
 */
import { ConsentDialogView } from './ConsentDialogView'
import { useConsentDialog, type ConsentDialogProps } from './useConsentDialog'

export type { ConsentDialogProps } from './useConsentDialog'

export function ConsentDialog(props: ConsentDialogProps): JSX.Element {
  return <ConsentDialogView {...useConsentDialog(props)} />
}
