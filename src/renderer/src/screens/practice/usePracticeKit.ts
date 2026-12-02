/**
 * The practice kit's state and actions: the queries a change to references,
 * authorisations or the vault makes stale, the vault's status with its lock
 * countdown, Lock now, the unlock box, and a secret shown for a while with
 * Copy (the clipboard is cleared 30 seconds after copying) (03_UI_Spec §7.1,
 * OD-2 strict). The kit's drawn pieces are in PracticeKitView.tsx; kit.tsx
 * re-exports both and draws VaultLine, VaultUnlock and SecretReveal from
 * them, so the Practice details screen, the client file's References tab,
 * Settings → Vault, the setup step and the import's logins import from it
 * unchanged. Owned by the references domain.
 *
 * The channels:
 *  - `vault.status`, read again when the `vault.changed` event says so, once
 *    a minute, and once the vault is due to lock itself, through
 *    VAULT_QUERIES;
 *  - `vault.lock` (Lock now) and `vault.unlock` (the unlock box), each
 *    invalidating through VAULT_QUERIES, with its own toast.
 *
 *   const unlock = useVaultUnlock(status, onUnlocked)
 *   <VaultUnlockView status={status} {...unlock} />
 */
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { VaultStatus } from '@shared/contracts/references'
import { CLIPBOARD_CLEAR_SECONDS } from '@shared/domain/reference-types'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'

/** Every query a change to references, authorisations or the vault can affect. */
export const REFERENCE_QUERIES: readonly Channel[] = ['practice.overview', 'references.forClient', 'references.lookup', 'onboarding.gaps', 'onboarding.forClient', 'issues.list', 'issues.summary', 'clients.deleteCheck']
export const VAULT_QUERIES: readonly Channel[] = ['vault.status', 'practice.overview', 'references.forClient', 'setup.status']

/** How many seconds a shown secret stays on screen. */
export const SECRET_SHOWN_SECONDS = 30

// ── The vault's status ──────────────────────────────────────────────────────

/** The vault's status, re-read whenever the main process says it changed, and once a minute for the lock countdown. */
export function useVaultStatus(enabled = true): ReturnType<typeof useApiQuery<'vault.status'>> {
  const queryClient = useQueryClient()
  const q = useApiQuery('vault.status', undefined, { enabled, staleTime: 15_000, refetchInterval: enabled ? 60_000 : false })
  useApiEvent('vault.changed', () => {
    for (const c of VAULT_QUERIES) void queryClient.invalidateQueries({ queryKey: [c] })
  })
  return q
}

/**
 * Re-reads the vault's state and the screens that show it whenever the main
 * process says it changed (unlocked, locked, set up, the switch), and once
 * the vault is due to lock itself, so a panel never shows a stale lock.
 */
export function useVaultChanged(locksAt: string | null): void {
  const queryClient = useQueryClient()
  const refresh = (): void => {
    for (const c of VAULT_QUERIES) void queryClient.invalidateQueries({ queryKey: [c] })
  }
  useApiEvent('vault.changed', refresh)
  useEffect(() => {
    if (!locksAt) return
    const ms = Date.parse(locksAt) - Date.now() + 1_000
    const timer = window.setTimeout(refresh, Math.max(1_000, ms))
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locksAt])
}

// ── Lock now and the unlock box ─────────────────────────────────────────────

/** What VaultLineView takes besides the status. */
export interface VaultLock {
  locking: boolean
  onLock: () => void
}

/** Lock now, with its toasts. */
export function useVaultLock(): VaultLock {
  const lock = useApiMutation('vault.lock', { invalidates: VAULT_QUERIES, onSuccess: () => toast.info('The vault is locked'), onError: (err) => toast.error('The vault couldn’t be locked', { description: err.message }) })
  return { locking: lock.isPending, onLock: () => lock.mutate(undefined) }
}

/** What VaultUnlockView takes besides the status and the compact layout. */
export interface VaultUnlockState {
  passphrase: string
  onPassphrase: (value: string) => void
  error: string | null
  paused: boolean
  unlocking: boolean
  onSubmit: () => void
}

/**
 * The unlock box's passphrase and refusal, the pause after wrong
 * passphrases (still on past the moment the box opened), and the unlock,
 * with its toast; `onUnlocked` runs once the vault opens.
 */
export function useVaultUnlock(status: Pick<VaultStatus, 'pausedUntil'>, onUnlocked?: () => void): VaultUnlockState {
  const [passphrase, setPassphrase] = useState('')
  const [error, setError] = useState<string | null>(null)
  // The moment the box opened, for "still paused".
  const [openedAt] = useState(() => Date.now())
  const unlock = useApiMutation('vault.unlock', {
    invalidates: VAULT_QUERIES,
    onSuccess: () => {
      setPassphrase('')
      setError(null)
      toast.success('The vault is unlocked', { description: 'It locks itself after 15 minutes without use.' })
      onUnlocked?.()
    },
    onError: (err) => setError(refusedField(err).message)
  })
  return {
    passphrase,
    onPassphrase: (v) => {
      setPassphrase(v)
      setError(null)
    },
    error,
    paused: Boolean(status.pausedUntil && Date.parse(status.pausedUntil) > openedAt),
    unlocking: unlock.isPending,
    onSubmit: () => {
      if (!passphrase) {
        setError('Enter the vault passphrase.')
        return
      }
      unlock.mutate({ passphrase })
    }
  }
}

// ── Showing a secret ────────────────────────────────────────────────────────

/** Copies text; 30 seconds later the clipboard is cleared, unless something else was copied since. */
export async function copySecret(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`, { description: `It is cleared from the clipboard after ${CLIPBOARD_CLEAR_SECONDS} seconds.` })
    window.setTimeout(() => {
      void navigator.clipboard
        .readText()
        .then((now) => (now === text ? navigator.clipboard.writeText('') : undefined))
        .catch(() => navigator.clipboard.writeText('').catch(() => undefined))
    }, CLIPBOARD_CLEAR_SECONDS * 1000)
  } catch {
    toast.error(`The ${what.toLowerCase()} couldn’t be copied`, { description: 'Select it and copy it with Ctrl+C instead.' })
  }
}

/** What SecretRevealView takes besides what it is, the block and the seconds. */
export interface SecretRevealState {
  value: string | null
  busy: boolean
  draining: boolean
  onReveal: () => void
  onHide: () => void
  onCopy?: () => void
}

/**
 * A secret kept hidden until asked for: `load` reads it (null when refused,
 * the refusal shown), then it stays shown for `seconds`, the bar draining,
 * and is hidden again; Copy goes through copySecret.
 */
export function useSecretReveal(load: () => Promise<string | null>, what: string, seconds: number): SecretRevealState {
  const [value, setValue] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [draining, setDraining] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    if (value === null) return
    const start = window.setTimeout(() => setDraining(true), 20)
    timer.current = window.setTimeout(() => {
      setValue(null)
      setDraining(false)
    }, seconds * 1000)
    return () => {
      window.clearTimeout(start)
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [value, seconds])

  const show = async (): Promise<void> => {
    setBusy(true)
    const v = await load()
    setBusy(false)
    if (v !== null) setValue(v)
  }

  return {
    value,
    busy,
    draining,
    onReveal: () => void show(),
    onHide: () => {
      setValue(null)
      setDraining(false)
    },
    onCopy: value === null ? undefined : () => void copySecret(value, what)
  }
}
