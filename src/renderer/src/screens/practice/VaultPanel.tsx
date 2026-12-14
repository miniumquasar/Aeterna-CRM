/**
 * Stored logins, the practice's own or a client's: the vault's state with
 * the unlock box, each login with its secrets (shown for 30 seconds with
 * the look recorded; a client's government sign-in asks whether the client
 * is present), its flags, and Store a login. Owned by the references domain.
 *
 * The container: useVaultPanel() holds the state and the calls, and
 * VaultPanelView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import { VaultPanelView } from './VaultPanelView'
import { useVaultPanel, type VaultPanelProps } from './useVaultPanel'

export type { VaultPanelProps } from './useVaultPanel'

export function VaultPanel(props: VaultPanelProps): JSX.Element {
  return <VaultPanelView {...props} {...useVaultPanel(props)} />
}
