/**
 * Stored logins, the practice's own or a client's: state and actions for
 * VaultPanelView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the references domain.
 *
 * The channels:
 *  - `vault.changed` (through useVaultChanged()): re-reads the vault's state
 *    and the screens that show it whenever the main process says it changed,
 *    and once the vault is due to lock itself;
 *  - `vault.reveal`: loads one secret to show it, the look recorded, saying
 *    whether the client is present (asked for a client's government
 *    sign-in); a refusal is shown as a toast;
 *  - `vault.removeSecret`: removes one secret from a login, after asking
 *    first, with its own toasts, invalidating through REFERENCE_QUERIES and
 *    VAULT_QUERIES.
 *
 * Also here: the login dialog's open state (LoginDialog runs its own saves)
 * and which secrets have Client present ticked.
 *
 *   const p = useVaultPanel({ vault, logins })
 *   <VaultPanelView {...props} {...p} />
 */
import { useState } from 'react'
import type { VaultEntry, VaultSecretInfo, VaultStatus } from '@shared/contracts/references'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { invoke, useApiMutation } from '@renderer/lib/api'
import { REFERENCE_QUERIES, VAULT_QUERIES, useVaultChanged } from './kit'

export interface VaultPanelProps {
  owner: 'client' | 'practice'
  client?: { id: number; name: string; hasPermission: boolean } | null
  logins: VaultEntry[]
  vault: VaultStatus
  /** Managers and partners see and change stored logins. */
  canManage: boolean
  /** The practice's own logins, on the Practice screen. */
  title?: string
}

export interface VaultPanelState {
  /** The login dialog, open on a login or to store one; null when shut. */
  dialog: { entry: VaultEntry | null } | null
  openLogin: (entry: VaultEntry | null) => void
  closeLogin: () => void
  /** Whether Client present is ticked for a secret. */
  clientPresent: (secret: VaultSecretInfo) => boolean
  setClientPresent: (secret: VaultSecretInfo, present: boolean) => void
  /** Loads a secret to show it, saying whether the client is present; null when refused (the refusal has been shown). */
  reveal: (secret: VaultSecretInfo) => () => Promise<string | null>
  /** Asks first, then removes one secret; the login itself stays. */
  removeSecret: (entry: VaultEntry, secret: VaultSecretInfo) => void
}

export function useVaultPanel({ vault, logins }: Pick<VaultPanelProps, 'vault' | 'logins'>): VaultPanelState {
  const [dialog, setDialog] = useState<{ entry: VaultEntry | null } | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<number>>(() => new Set())
  useVaultChanged(vault.locksAt)
  const confirm = useConfirm()
  const remove = useApiMutation('vault.removeSecret', { invalidates: [...REFERENCE_QUERIES, ...VAULT_QUERIES], onSuccess: () => toast.success('Secret removed'), onError: (err) => toast.error('The secret wasn’t removed', { description: err.message }) })

  // A tick lasts while its secret is listed, as the row's own state did, so a
  // secret stored later under a number used before never starts ticked.
  const listed = new Set(logins.flatMap((e) => e.secrets.map((s) => s.id)))
  const present = [...ticked].every((id) => listed.has(id)) ? ticked : new Set([...ticked].filter((id) => listed.has(id)))
  if (present !== ticked) setTicked(present)

  const reveal = (s: VaultSecretInfo) => async (): Promise<string | null> => {
    const r = await invoke('vault.reveal', { secretId: s.id, clientPresent: present.has(s.id) })
    if (!r.ok) {
      toast.error(`The ${s.fieldLabel.toLowerCase()} couldn’t be shown`, { description: r.error.message })
      return null
    }
    return r.data.value
  }

  const removeSecret = async (entry: VaultEntry, s: VaultSecretInfo): Promise<void> => {
    const ok = await confirm({ title: `Remove the ${s.fieldLabel.toLowerCase()} stored for ${entry.platform}?`, body: 'It leaves the vault for good. The login itself stays.', confirmLabel: 'Remove secret', tone: 'danger' })
    if (ok) remove.mutate({ id: s.id })
  }

  return {
    dialog,
    openLogin: (entry) => setDialog({ entry }),
    closeLogin: () => setDialog(null),
    clientPresent: (s) => present.has(s.id),
    setClientPresent: (s, on) =>
      setTicked((prev) => {
        const next = new Set(prev)
        if (on) next.add(s.id)
        else next.delete(s.id)
        return next
      }),
    reveal,
    removeSecret: (entry, s) => void removeSecret(entry, s)
  }
}
