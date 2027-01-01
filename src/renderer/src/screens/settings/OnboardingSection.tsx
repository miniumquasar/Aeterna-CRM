/**
 * Settings → Onboarding (block 11G, 08 §9; listed for managers and partners
 * while the `onboarding` switch is on): the steps a client goes through
 * before they are made active, and how often a client is asked again. Owned
 * by the intake domain.
 *
 * The container (03_UI_Spec §7.1): useOnboardingSection() holds the read and
 * the changes; this picks the loading or problem state, or
 * OnboardingSectionView with what the hook returns and the step dialog that
 * is open.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import { OnboardingSectionView } from './OnboardingSectionView'
import { OnboardingStepDialog } from './OnboardingStepDialog'
import { useOnboardingSection } from './useOnboardingSection'

export default function OnboardingSection(): JSX.Element {
  const o = useOnboardingSection()
  if (o.state === 'loading') return <Loading label="Loading the steps…" />
  if (o.state === 'error') return <LoadProblem size="sm" title="The steps couldn’t be loaded" error={o.error} onRetry={o.retry} retrying={o.retrying} />
  return <OnboardingSectionView {...o} dialog={o.editing && <OnboardingStepDialog step={o.editing === 'new' ? null : o.editing} steps={o.steps} save={o.saveSteps} saving={o.saving} onClose={o.closeEdit} />} />
}
