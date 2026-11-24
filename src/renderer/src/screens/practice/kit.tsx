/**
 * Small pieces the Practice details screen, the client file's References
 * tab, Settings → Vault and the setup step share: the queries a change
 * makes stale, the status pills (renewals, authorisations, posted codes,
 * login flags), the vault's status with its lock countdown, the unlock box,
 * and a secret shown for 30 seconds with Copy (the clipboard is cleared 30
 * seconds after copying). Owned by the references domain.
 *
 * The drawn pieces are in PracticeKitView.tsx and re-exported here, so
 * importers do not change; VaultLine, VaultUnlock and SecretReveal keep
 * their names and props and draw their views.
 */
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { VaultStatus } from '@shared/contracts/references'
import { CLIPBOARD_CLEAR_SECONDS } from '@shared/domain/reference-types'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { SecretRevealView, VaultLineView, VaultUnlockView } from './PracticeKitView'

export { AuthorisationStatusBadge, CodeStatusBadge, LoginFlagBadges, Problem, RenewalBadge, RenewalCell, SectionTitle, VaultStateBadge, vaultWords } from './PracticeKitView'

/** The design system's fact, for a facts list (the References tab's rows), and its field (D-05). */
export { Fact, Field } from '@renderer/components/ui'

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

/** The vault's line with Lock now: 'Unlocked until 10:15 · Lock now', or 'Locked'. */
export function VaultLine({ status, className }: { status: VaultStatus; className?: string }): JSX.Element {
  const lock = useApiMutation('vault.lock', { invalidates: VAULT_QUERIES, onSuccess: () => toast.info('The vault is locked'), onError: (err) => toast.error('The vault couldn’t be locked', { description: err.message }) })
  return <VaultLineView status={status} className={className} locking={lock.isPending} onLock={() => lock.mutate(undefined)} />
}

/**
 * The unlock box: the passphrase, for managers and partners, with the pause
 * after wrong passphrases shown. Anyone else is told who can unlock it.
 */
export function VaultUnlock({ status: s, compact = false, onUnlocked }: { status: VaultStatus; compact?: boolean; onUnlocked?: () => void }): JSX.Element | null {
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
  return (
    <VaultUnlockView
      status={s}
      compact={compact}
      passphrase={passphrase}
      onPassphrase={(v) => {
        setPassphrase(v)
        setError(null)
      }}
      error={error}
      paused={Boolean(s.pausedUntil && Date.parse(s.pausedUntil) > openedAt)}
      unlocking={unlock.isPending}
      onSubmit={() => {
        if (!passphrase) {
          setError('Enter the vault passphrase.')
          return
        }
        unlock.mutate({ passphrase })
      }}
    />
  )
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

  return (
    <SecretRevealView
      what={what}
      blocked={blocked}
      seconds={seconds}
      value={value}
      busy={busy}
      draining={draining}
      onReveal={() => void show()}
      onHide={() => {
        setValue(null)
        setDraining(false)
      }}
      onCopy={value === null ? undefined : () => void copySecret(value, what)}
    />
  )
}
