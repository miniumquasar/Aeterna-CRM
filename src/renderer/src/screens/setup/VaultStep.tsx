/**
 * The first-run wizard's Vault passphrase step: choose the passphrase that
 * seals stored logins and posted authorisation codes (never stored
 * anywhere), then print its sheet, the one chance while the app still holds
 * it. It can be left for Settings → Vault. Owned by the references domain.
 *
 * The container: useVaultStep() holds the state and the calls, and
 * VaultStepView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import type { SetupStepProps } from './steps'
import { VaultStepView } from './VaultStepView'
import { useVaultStep } from './useVaultStep'

export default function VaultStep({ next, back, isFirst }: SetupStepProps): JSX.Element {
  return <VaultStepView {...useVaultStep({ next, back, isFirst })} />
}
