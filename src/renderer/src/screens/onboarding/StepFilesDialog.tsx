/**
 * Chooses files of the client's to put on a step of their onboarding
 * checklist (block 11G; 02_AppFlow §13.16). Owned by the intake domain. The
 * container (03_UI_Spec §7.1): useStepFilesDialog() holds the list and what
 * is ticked; StepFilesDialogView draws it.
 */
import { StepFilesDialogView } from './StepFilesDialogView'
import { useStepFilesDialog, type StepFilesDialogProps } from './useStepFilesDialog'

export function StepFilesDialog(props: StepFilesDialogProps): JSX.Element {
  return <StepFilesDialogView {...useStepFilesDialog(props)} />
}
