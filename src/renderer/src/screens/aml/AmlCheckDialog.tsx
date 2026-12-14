/**
 * One AML check: recording customer due diligence, a periodic review or a
 * triggered review, or editing one. The risk level sets the review date;
 * high risk (or a PEP or sanctions match) needs enhanced due diligence
 * done, with what was done, before it saves; the ID document number is
 * sealed and never comes back to the form. Partners delete, once the
 * retention period has passed. Owned by the aml domain.
 *
 * The container: useAmlCheckDialog() holds the state and the calls, and
 * AmlCheckDialogView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import { AmlCheckDialogView } from './AmlCheckDialogView'
import { useAmlCheckDialog, type AmlCheckDialogProps } from './useAmlCheckDialog'

export type { AmlCheckDialogProps } from './useAmlCheckDialog'

export function AmlCheckDialog(props: AmlCheckDialogProps): JSX.Element {
  const state = useAmlCheckDialog(props)
  return <AmlCheckDialogView {...state} />
}
