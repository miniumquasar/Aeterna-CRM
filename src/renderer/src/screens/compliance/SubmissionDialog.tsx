/**
 * One HMRC submission: logging a return filed (optionally the open
 * deadline it files, which is then marked filed), or editing one; partners
 * can delete. An open deadline whose period is still running is listed but
 * can't be chosen (the filing guard). Owned by the compliance domain.
 *
 * The container: useSubmissionDialog() holds the state and the calls, and
 * SubmissionDialogView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import { SubmissionDialogView } from './SubmissionDialogView'
import { useSubmissionDialog, type SubmissionDialogProps } from './useSubmissionDialog'

export type { SubmissionDialogProps } from './useSubmissionDialog'

export function SubmissionDialog(props: SubmissionDialogProps): JSX.Element {
  const state = useSubmissionDialog(props)
  return <SubmissionDialogView {...state} />
}
