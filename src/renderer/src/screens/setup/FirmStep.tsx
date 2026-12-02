/**
 * The wizard's first step: the firm's name, and its address and contact
 * details if they are to hand. Saved straight away (before anyone can sign
 * in), so the wizard carries on from here after a restart. The references
 * can wait for Settings → Firm details. Owned by the auth domain.
 *
 * The container: useFirmStep() holds the state and the calls, and
 * FirmStepView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { SetupStepProps } from './steps'
import { FirmStepView } from './FirmStepView'
import { useFirmStep } from './useFirmStep'

export default function FirmStep({ draft, updateDraft, next }: SetupStepProps): JSX.Element {
  return <FirmStepView {...useFirmStep({ draft, updateDraft, next })} />
}
