/**
 * The wizard's last step: what was done, what was left for later and where
 * to find it, then into the app. Owned by the auth domain.
 *
 * The container: useDoneStep() holds the state and the calls, and
 * DoneStepView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { SetupStepProps } from './steps'
import { DoneStepView } from './DoneStepView'
import { useDoneStep } from './useDoneStep'

export default function DoneStep({ status, back }: SetupStepProps): JSX.Element {
  return <DoneStepView {...useDoneStep({ status, back })} />
}
