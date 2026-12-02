/**
 * The practice kit's drawn pieces: the status pills (renewals,
 * authorisations, posted codes, login flags), a section heading, the vault's
 * status pill and its line with Lock now, the unlock box, a secret shown for
 * a while with Copy and Hide, and a form's refusal that names no field.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): each takes what
 * it shows as props and gives callbacks out; the kit's state and actions are
 * kept apart from these, and kit.tsx re-exports both, so the Practice details
 * screen, the client file's References tab, Settings → Vault, the setup step
 * and the import's logins import from it unchanged. Owned by the references
 * domain.
 */
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react'
import type { AgentAuthorisation, VaultStatus } from '@shared/contracts/references'
import {
  AUTHORISATION_STATUS_TONES,
  CODE_STATUS_LABELS,
  CODE_STATUS_TONES,
  LOGIN_FLAG_HINTS,
  LOGIN_FLAG_LABELS,
  RENEWAL_STATE_LABELS,
  RENEWAL_STATE_TONES,
  type LoginFlag,
  type Renewal
} from '@shared/domain/reference-types'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { FormProblem, GlassBadge, GlassButton, SealedValue, Tooltip } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatDate, formatDateTime } from '@renderer/lib/format'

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

/** A section heading inside a card or dialog. */
export function SectionTitle({ children }: { children: string }): JSX.Element {
  return <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{children}</h3>
}

// ── The vault's status ──────────────────────────────────────────────────────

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

export interface VaultLineViewProps {
  status: VaultStatus
  className?: string
  /** True while Lock now runs. */
  locking: boolean
  onLock: () => void
}

/** The vault's line with Lock now: 'Unlocked until 10:15 · Lock now', or 'Locked'. */
export function VaultLineView({ status: s, className, locking, onLock }: VaultLineViewProps): JSX.Element {
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-2', className)}>
      <VaultStateBadge status={s} />
      {s.unlocked && (
        <GlassButton size="sm" variant="ghost" icon={LockKeyhole} loading={locking} onClick={onLock} data-print="hide">
          Lock now
        </GlassButton>
      )}
    </span>
  )
}

export interface VaultUnlockViewProps {
  status: VaultStatus
  compact?: boolean
  passphrase: string
  /** The passphrase typed; clears the box's refusal. */
  onPassphrase: (value: string) => void
  /** The refusal under the passphrase: none given, or the main process's answer. */
  error: string | null
  /** True when the pause after wrong passphrases still runs past the moment the box opened. */
  paused: boolean
  /** True while the unlock runs. */
  unlocking: boolean
  onSubmit: () => void
}

/**
 * The unlock box: the passphrase, for managers and partners, with the pause
 * after wrong passphrases shown. Anyone else is told who can unlock it.
 */
export function VaultUnlockView({ status: s, compact = false, passphrase, onPassphrase, error, paused, unlocking, onSubmit }: VaultUnlockViewProps): JSX.Element | null {
  if (!s.setUp) return <p className="text-[13px] leading-5 text-fg-muted">The vault hasn’t been set up yet. A partner sets it up once, with a passphrase, in Settings → Vault.</p>
  if (s.unlocked) return null
  if (!s.can.manage) return <p className="text-[13px] leading-5 text-fg-muted">The vault is locked. A partner or manager can unlock it.</p>
  return (
    <form
      className={cx('flex flex-col gap-3', compact ? 'sm:flex-row sm:items-end' : 'max-w-md')}
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      <PasswordField
        label="Vault passphrase"
        value={passphrase}
        onChange={onPassphrase}
        autoComplete="current-password"
        error={error}
        hint={paused ? `Too many wrong passphrases: try again after ${formatDateTime(s.pausedUntil).split(', ')[1]}.` : compact ? undefined : 'Unlocking keeps the vault open for 15 minutes without use.'}
        className={compact ? 'flex-1' : undefined}
        testId="vault-passphrase"
      />
      {/* Not a WriteButton: unlocking only records the look, and stays open while read-only. */}
      <GlassButton type="submit" variant="primary" icon={LockKeyholeOpen} loading={unlocking} className={compact ? 'shrink-0' : 'self-start'} data-testid="vault-unlock">
        Unlock the vault
      </GlassButton>
    </form>
  )
}

// ── Showing a secret ────────────────────────────────────────────────────────

export interface SecretRevealViewProps {
  what: string
  /** Shown instead of the Show button while it can't be opened ('Unlock the vault to show'). */
  blocked?: string | null
  /** How long the secret stays shown, for the draining bar. */
  seconds: number
  /** The secret while it is shown; null while hidden. */
  value: string | null
  /** True while the secret is being read. */
  busy: boolean
  /** True once the bar has started to drain. */
  draining: boolean
  onReveal: () => void
  onHide: () => void
  /** Copies the shown secret; left out while it is hidden. */
  onCopy?: () => void
}

/** A secret kept hidden until asked for, shown for a while with Copy and Hide, then hidden again; drawn by the design system's sealed value (D-05). */
export function SecretRevealView({ what, blocked, seconds, value, busy, draining, onReveal, onHide, onCopy }: SecretRevealViewProps): JSX.Element {
  if (blocked) return <span className="text-[13px] text-fg-muted">{blocked}</span>
  return (
    <span className="inline-flex max-w-full flex-col gap-1">
      <SealedValue label={what} revealed={value} busy={busy} onReveal={onReveal} onHide={onHide} onCopy={onCopy} />
      {value !== null && (
        <span aria-hidden className="block h-0.5 w-full overflow-hidden rounded bg-fg/[0.08]">
          <span className="block h-full bg-accent/60 motion-reduce:hidden" style={{ width: draining ? '0%' : '100%', transition: draining ? `width ${seconds}s linear` : 'none' }} />
        </span>
      )}
    </span>
  )
}

/** A form's refusal that names no field, shown above the buttons: the design system's form problem without the mark or the gap (D-05). */
export function Problem({ id, message }: { id: string; message: string | null }): JSX.Element | null {
  return <FormProblem id={id} message={message} icon={false} spaced={false} />
}
