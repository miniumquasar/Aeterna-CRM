/**
 * Settings → Vault (partners): where the vault stands (set up, locked or
 * unlocked and until when, how many logins and which to follow up), setting
 * it up with its passphrase, the practice's switch for storing HMRC and
 * GOV.UK sign-ins, changing the passphrase (everything is sealed again at
 * once), and the passphrase sheet: printed once just after the passphrase
 * is chosen, or again with the passphrase typed and checked first. Owned by
 * the references domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): the hooks in
 * useVaultSection.ts hold the status, the calls and what is typed, and
 * VaultSectionView.tsx draws them. The section's state starts afresh
 * whenever the status is shown again after a problem, and each dialog's
 * whenever it opens.
 */
import type { VaultStatus } from '@shared/contracts/references'
import { Loading, LoadProblem } from '@renderer/components/ui'
import { ChangePassphraseDialogView, TypedSheetDialogView, VaultSectionView, VaultSetUpView } from './VaultSectionView'
import { useChangePassphrase, useTypedSheet, useVault, useVaultSection, useVaultSetUp, type SheetMethod, type VaultSheetState } from './useVaultSection'

export default function VaultSection(): JSX.Element {
  const v = useVaultSection()
  if (v.state === 'loading') return <Loading label="Reading the vault…" />
  if (v.state === 'error') return <LoadProblem size="sm" title="The vault couldn’t be read" error={v.error} onRetry={v.retry} retrying={v.retrying} />
  return <Vault status={v.status} />
}

function Vault({ status }: { status: VaultStatus }): JSX.Element {
  const v = useVault(status)
  return (
    <VaultSectionView {...v} setUpForm={<SetUp />}>
      {v.changing && <ChangePassphraseDialog onClose={v.closeChange} />}
      {v.printing && <TypedSheetDialog method={v.printing} onClose={v.closePrinting} run={v.sheet.run} />}
    </VaultSectionView>
  )
}

/** Setting the vault up: here, and in the setup wizard's vault step. */
export function SetUp({ onDone }: { onDone?: () => void } = {}): JSX.Element {
  return <VaultSetUpView {...useVaultSetUp(onDone)} />
}

function ChangePassphraseDialog({ onClose }: { onClose: () => void }): JSX.Element {
  return <ChangePassphraseDialogView {...useChangePassphrase(onClose)} />
}

function TypedSheetDialog({ method, onClose, run }: { method: SheetMethod; onClose: () => void; run: VaultSheetState['run'] }): JSX.Element {
  return <TypedSheetDialogView {...useTypedSheet(method, onClose, run)} />
}
