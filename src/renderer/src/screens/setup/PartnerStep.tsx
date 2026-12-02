/**
 * The first partner's account: who you are, the username you'll type and a
 * password only you know. Creating it signs you in, and the rest of the
 * wizard is yours. Owned by the auth domain.
 *
 * The container: usePartnerStep() holds the state and the call, and
 * PartnerStepView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { SetupStepProps } from './steps'
import { PartnerStepView } from './PartnerStepView'
import { usePartnerStep } from './usePartnerStep'

export default function PartnerStep({ draft, next, back }: SetupStepProps): JSX.Element {
  return <PartnerStepView {...usePartnerStep({ draft, next, back })} />
}
