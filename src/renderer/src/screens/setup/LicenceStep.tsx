/**
 * The first-run wizard's Trial or licence step: start the 60-day free trial
 * (recorded, so the wizard knows the step is done), or enter the firm's key
 * now. A PC whose trial has already been used is told so and offered the
 * key; one already licensed just carries on. Skip for now leaves it for
 * Settings → Licence (the trial runs either way). Owned by the licence domain.
 *
 * The container: useLicenceStep() holds the read, the trial's start and the
 * card chosen, and LicenceStepView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { SetupStepProps } from './steps'
import { LicenceStepView } from './LicenceStepView'
import { useLicenceStep } from './useLicenceStep'

export default function LicenceStep({ next, back, isFirst }: SetupStepProps): JSX.Element {
  return <LicenceStepView {...useLicenceStep({ next, back, isFirst })} />
}
