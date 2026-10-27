/**
 * Small pieces the Practice details screen, the client file's References
 * tab, Settings → Vault and the setup step share: the queries a change
 * makes stale, the status pills (renewals, authorisations, posted codes,
 * login flags), the vault's status with its lock countdown, the unlock box,
 * and a secret shown for 30 seconds with Copy (the clipboard is cleared 30
 * seconds after copying). Owned by the references domain.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Copy, Eye, EyeOff, LockKeyhole, LockKeyholeOpen } from 'lucide-react'
import type { AgentAuthorisation, VaultStatus } from '@shared/contracts/references'
import {
  AUTHORISATION_STATUS_TONES,
  CLIPBOARD_CLEAR_SECONDS,
  CODE_STATUS_LABELS,
  CODE_STATUS_TONES,
  LOGIN_FLAG_HINTS,
  LOGIN_FLAG_LABELS,
  RENEWAL_STATE_LABELS,
  RENEWAL_STATE_TONES,
  type LoginFlag,
  type Renewal
} from '@shared/domain/reference-types'
import type { Channel } from '@shared/ipc/contract'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, GlassBadge, GlassButton, Reference, Tooltip, toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatDate, formatDateTime } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'

/** Every query a change to references, authorisations or the vault can affect. */
export const REFERENCE_QUERIES: readonly Channel[] = ['practice.overview', 'references.forClient', 'references.lookup', 'onboarding.gaps', 'onboarding.forClient', 'issues.list', 'issues.summary', 'clients.deleteCheck']
export const VAULT_QUERIES: readonly Channel[] = ['vault.status', 'practice.overview', 'references.forClient', 'setup.status']

/** How many seconds a shown secret stays on screen. */
export const SECRET_SHOWN_SECONDS = 30

// ── Status pills ────────────────────────────────────────────────────────────

export function RenewalBadge({ renewal, size = 'sm' }: { renewal: Renewal; size?: 'sm' | 'md' }): JSX.Element {
  if (renewal.state === 'none') return <span className="text-fg-subtle">No renewal date</span>
  return (
    <GlassBadge tone={RENEWAL_STATE_TONES[renewal.state]} dot size={size}>
      {renewal.words ?? RENEWAL_STATE_LABELS[renewal.state]}
    </GlassBadge>
  )
}

/** The renewal date with how far off it is underneath. */
export function RenewalCell({ renewalDue, renewal }: { renewalDue: string | null; renewal: Renewal }): JSX.Element {
  if (!renewalDue) return <span className="text-fg-subtle">—</span>
  return (
    <span className="block min-w-0">
      <span className="tabular block font-medium text-fg">{formatDate(renewalDue)}</span>
      <span className={cx('tabular block text-xs', renewal.state === 'overdue' ? 'font-medium text-danger' : renewal.state === 'due_soon' ? 'font-medium text-warning' : 'text-fg-muted')}>{renewal.words}</span>
    </span>
  )
}

export function AuthorisationStatusBadge({ authorisation: a, size = 'sm' }: { authorisation: Pick<AgentAuthorisation, 'status' | 'statusLabel' | 'overdue'>; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={a.overdue ? 'danger' : AUTHORISATION_STATUS_TONES[a.status]} dot size={size}>
      {a.overdue ? `${a.statusLabel}, overdue` : a.statusLabel}
    </GlassBadge>
  )
}

export function CodeStatusBadge({ authorisation: a, size = 'sm' }: { authorisation: Pick<AgentAuthorisation, 'codeStatus' | 'codeHeld'>; size?: 'sm' | 'md' }): JSX.Element {
  if (a.codeStatus === 'none') return <span className="text-fg-subtle">—</span>
  return (
    <GlassBadge tone={CODE_STATUS_TONES[a.codeStatus]} dot size={size}>
      {CODE_STATUS_LABELS[a.codeStatus]}
      {a.codeHeld ? ' · held' : ''}
    </GlassBadge>
  )
}

export function LoginFlagBadges({ flags }: { flags: readonly LoginFlag[] }): JSX.Element | null {
  if (flags.length === 0) return null
  return (
    <span className="inline-flex flex-wrap gap-1">
      {flags.map((f) => (
        <Tooltip key={f} content={LOGIN_FLAG_HINTS[f]} describe={false}>
          <GlassBadge tone="warning" size="sm" tabIndex={0}>
            {LOGIN_FLAG_LABELS[f]}
          </GlassBadge>
        </Tooltip>
      ))}
    </span>
  )
}

/** A label above a value, for a facts list (the References tab's rows). */
export function Fact({ label, children, className }: { label: string; children: ReactNode; className?: string }): JSX.Element {
  return (
    <div className={cx('min-w-0', className)}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-sm leading-6 text-fg">{children}</dd>
    </div>
  )
}

/** A section heading inside a card or dialog. */
export function SectionTitle({ children }: { children: string }): JSX.Element {
  return <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{children}</h3>
}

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

/** 'Unlocked until 10:15' / 'Locked'. */
export function vaultWords(s: Pick<VaultStatus, 'setUp' | 'unlocked' | 'locksAt'>): string {
  if (!s.setUp) return 'Not set up'
  if (!s.unlocked || !s.locksAt) return 'Locked'
  const time = formatDateTime(s.locksAt).split(', ')[1] ?? ''
  return `Unlocked until ${time}`
}

export function VaultStateBadge({ status: s, size = 'sm' }: { status: Pick<VaultStatus, 'setUp' | 'unlocked' | 'locksAt'>; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={!s.setUp ? 'neutral' : s.unlocked ? 'success' : 'info'} icon={s.unlocked ? LockKeyholeOpen : LockKeyhole} size={size}>
      {vaultWords(s)}
    </GlassBadge>
  )
}

/** The vault's line with Lock now: 'Unlocked until 10:15 · Lock now', or 'Locked'. */
export function VaultLine({ status: s, className }: { status: VaultStatus; className?: string }): JSX.Element {
  const lock = useApiMutation('vault.lock', { invalidates: VAULT_QUERIES, onSuccess: () => toast.info('The vault is locked'), onError: (err) => toast.error('The vault couldn’t be locked', { description: err.message }) })
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-2', className)}>
      <VaultStateBadge status={s} />
      {s.unlocked && (
        <GlassButton size="sm" variant="ghost" icon={LockKeyhole} loading={lock.isPending} onClick={() => lock.mutate(undefined)} data-print="hide">
          Lock now
        </GlassButton>
      )}
    </span>
  )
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
  if (!s.setUp) return <p className="text-[13px] leading-5 text-fg-muted">The vault hasn’t been set up yet. A partner sets it up once, with a passphrase, in Settings → Vault.</p>
  if (s.unlocked) return null
  if (!s.can.manage) return <p className="text-[13px] leading-5 text-fg-muted">The vault is locked. A partner or manager can unlock it.</p>
  const paused = s.pausedUntil && Date.parse(s.pausedUntil) > openedAt
  return (
    <form
      className={cx('flex flex-col gap-3', compact ? 'sm:flex-row sm:items-end' : 'max-w-md')}
      onSubmit={(e) => {
        e.preventDefault()
        if (!passphrase) {
          setError('Enter the vault passphrase.')
          return
        }
        unlock.mutate({ passphrase })
      }}
    >
      <PasswordField
        label="Vault passphrase"
        value={passphrase}
        onChange={(v) => {
          setPassphrase(v)
          setError(null)
        }}
        autoComplete="current-password"
        error={error}
        hint={paused ? `Too many wrong passphrases: try again after ${formatDateTime(s.pausedUntil).split(', ')[1]}.` : compact ? undefined : 'Unlocking keeps the vault open for 15 minutes without use.'}
        className={compact ? 'flex-1' : undefined}
        testId="vault-passphrase"
      />
      {/* Not a WriteButton: unlocking only records the look, and stays open while read-only. */}
      <GlassButton type="submit" variant="primary" icon={LockKeyholeOpen} loading={unlock.isPending} className={compact ? 'shrink-0' : 'self-start'} data-testid="vault-unlock">
        Unlock the vault
      </GlassButton>
    </form>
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

/** A secret kept hidden until asked for, shown for a while with Copy and Hide, then hidden again. */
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

  if (blocked) return <span className="text-[13px] text-fg-muted">{blocked}</span>
  if (value === null) {
    return (
      <GlassButton size="sm" variant="ghost" icon={Eye} loading={busy} onClick={() => void show()} aria-label={`Show the ${what.toLowerCase()} (recorded in the audit log)`} data-print="hide">
        Show
      </GlassButton>
    )
  }
  return (
    <span className="inline-flex max-w-full flex-col gap-1">
      <span className="flex flex-wrap items-center gap-1.5">
        <Reference className="select-all whitespace-pre-wrap break-all rounded-lg bg-surface px-2 py-1 text-sm">{value}</Reference>
        <Tooltip content={`Copy the ${what.toLowerCase()}`} describe={false}>
          <GlassButton size="sm" variant="ghost" iconOnly icon={Copy} aria-label={`Copy the ${what.toLowerCase()}`} onClick={() => void copySecret(value, what)} />
        </Tooltip>
        <Tooltip content="Hide" describe={false}>
          <GlassButton
            size="sm"
            variant="ghost"
            iconOnly
            icon={EyeOff}
            aria-label={`Hide the ${what.toLowerCase()}`}
            onClick={() => {
              setValue(null)
              setDraining(false)
            }}
          />
        </Tooltip>
      </span>
      <span aria-hidden className="block h-0.5 w-full overflow-hidden rounded bg-fg/[0.08]">
        <span className="block h-full bg-accent/60 motion-reduce:hidden" style={{ width: draining ? '0%' : '100%', transition: draining ? `width ${seconds}s linear` : 'none' }} />
      </span>
    </span>
  )
}

/** A form's refusal that names no field, shown above the buttons. */
export function Problem({ id, message }: { id: string; message: string | null }): JSX.Element | null {
  if (!message) return null
  return (
    <p id={id} role="alert" className="flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
      {message}
    </p>
  )
}

export { Field }
