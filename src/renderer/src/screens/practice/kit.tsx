/**
 * Small pieces the Practice details screen, the client file's References
 * tab, Settings → Vault and the setup step share: the queries a change
 * makes stale, the status pills (renewals, authorisations, posted codes,
 * login flags), the vault's status with its lock countdown, the unlock box,
 * and a secret shown for 30 seconds with Copy (the clipboard is cleared 30
 * seconds after copying). Owned by the references domain.
 *
 * The drawn pieces are in PracticeKitView.tsx and the state and actions in
 * usePracticeKit.ts; both are re-exported here, so importers do not change.
 * VaultLine, VaultUnlock and SecretReveal keep their names and props: each
 * takes its state from the hook and draws its view.
 */
import type { VaultStatus } from '@shared/contracts/references'
import { SecretRevealView, VaultLineView, VaultUnlockView } from './PracticeKitView'
import { SECRET_SHOWN_SECONDS, useSecretReveal, useVaultLock, useVaultUnlock } from './usePracticeKit'

export { AuthorisationStatusBadge, CodeStatusBadge, LoginFlagBadges, Problem, RenewalBadge, RenewalCell, SectionTitle, VaultStateBadge, vaultWords } from './PracticeKitView'
export { REFERENCE_QUERIES, SECRET_SHOWN_SECONDS, VAULT_QUERIES, copySecret, useVaultChanged, useVaultStatus } from './usePracticeKit'

/** The design system's fact, for a facts list (the References tab's rows), and its field (D-05). */
export { Fact, Field } from '@renderer/components/ui'

/** The vault's line with Lock now: 'Unlocked until 10:15 · Lock now', or 'Locked'. */
export function VaultLine({ status, className }: { status: VaultStatus; className?: string }): JSX.Element {
  const lock = useVaultLock()
  return <VaultLineView status={status} className={className} {...lock} />
}

/**
 * The unlock box: the passphrase, for managers and partners, with the pause
 * after wrong passphrases shown. Anyone else is told who can unlock it.
 */
export function VaultUnlock({ status, compact = false, onUnlocked }: { status: VaultStatus; compact?: boolean; onUnlocked?: () => void }): JSX.Element | null {
  const unlock = useVaultUnlock(status, onUnlocked)
  return <VaultUnlockView status={status} compact={compact} {...unlock} />
}

export interface SecretRevealProps {
  /** Loads the secret; null when refused (the refusal has been shown). */
  load: () => Promise<string | null>
  what: string
  /** Shown instead of the Show button while it can't be opened ('Unlock the vault to show'). */
  blocked?: string | null
  seconds?: number
}

/** A secret kept hidden until asked for, shown for a while with Copy and Hide, then hidden again; drawn by the design system's sealed value (D-05). */
export function SecretReveal({ load, what, blocked, seconds = SECRET_SHOWN_SECONDS }: SecretRevealProps): JSX.Element {
  const secret = useSecretReveal(load, what, seconds)
  return <SecretRevealView what={what} blocked={blocked} seconds={seconds} {...secret} />
}
