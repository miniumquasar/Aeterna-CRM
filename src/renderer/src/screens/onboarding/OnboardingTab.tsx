/**
 * The clients being onboarded (block 11G, 08 §9; 02_AppFlow §11.4): a tab of
 * the Clients screen while the `onboarding` switch is on. Staff see their own
 * clients. Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useOnboardingTab() holds the
 * query; OnboardingTabView draws what it returns.
 */
import { OnboardingTabView } from './OnboardingTabView'
import { useOnboardingTab } from './useOnboardingTab'

export default function OnboardingTab(): JSX.Element {
  return <OnboardingTabView {...useOnboardingTab()} />
}
