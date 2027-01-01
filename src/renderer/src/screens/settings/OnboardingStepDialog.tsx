/**
 * One step of the practice's onboarding checklist, to change or to add
 * (block 11G; 02_AppFlow §13.16). Owned by the intake domain. The container
 * (03_UI_Spec §7.1): useOnboardingStepDialog() holds the form;
 * OnboardingStepDialogView draws it.
 */
import { OnboardingStepDialogView } from './OnboardingStepDialogView'
import { useOnboardingStepDialog, type OnboardingStepDialogProps } from './useOnboardingStepDialog'

export function OnboardingStepDialog(props: OnboardingStepDialogProps): JSX.Element {
  return <OnboardingStepDialogView {...useOnboardingStepDialog(props)} />
}
