/**
 * The clients kit's drawn pieces: the status pill, a person, a copy button,
 * a reference with its note and copy button, a sealed value (dots until
 * asked for), a quiet empty section, a definition list, the client's error
 * states and the form dialog every register uses. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): each takes what it shows and does as
 * props; the kit's state and actions are in useClientKitUi.ts, and ui.tsx
 * joins the two under the names the client list, the client file and its
 * tabs import. Owned by the clients domain.
 */
import { useId, type FormEvent, type ReactNode } from 'react'
import { Ban, Check, Copy, FileQuestion, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ClientType, ReferenceNote } from '@shared/contracts/clients'
import { CLIENT_TYPE_LABELS } from '@shared/domain/clients'
import { CLIENT_STATUS_LABELS, CLIENT_STATUS_TONES, type ClientStatus } from '@shared/domain/client-status'
import { MASKED } from '@shared/domain/references'
import { Avatar, EmptyState, FormProblem, GlassBadge, GlassButton, GlassModal, LoadProblem, Reference, SealedValue, Tooltip, type ModalSize } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { cx } from '@renderer/lib/cx'
import type { ClientProblemState, CopyButtonState, FormDialogState, SealedReferenceState } from './useClientKitUi'

/** "Authentication code" as it reads inside a sentence: "the authentication code". */
const inSentence = (what: string): string => `${what.charAt(0).toLowerCase()}${what.slice(1)}`

// ── Status, type, people ────────────────────────────────────────────────────

export function StatusBadge({ status, size = 'md' }: { status: ClientStatus; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={CLIENT_STATUS_TONES[status]} dot size={size}>
      {CLIENT_STATUS_LABELS[status]}
    </GlassBadge>
  )
}

export const typeLabel = (type: ClientType): string => CLIENT_TYPE_LABELS[type]

export function PersonChip({ person, fallback = 'Nobody yet', size = 'xs' }: { person: { name: string } | null; fallback?: string; size?: 'xs' | 'sm' }): JSX.Element {
  if (!person) return <span className="text-fg-subtle">{fallback}</span>
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar name={person.name} size={size} decorative />
      <span className="truncate">{person.name}</span>
    </span>
  )
}

// ── Copying ─────────────────────────────────────────────────────────────────

/** A copy button: `what` names the value in its label; `done` shows the tick once it has been copied. */
export function CopyButtonView({ what, size = 'sm', done, onCopy }: { what: string; size?: 'sm' | 'md' } & CopyButtonState): JSX.Element {
  return (
    <Tooltip content={`Copy the ${inSentence(what)}`} describe={false}>
      <GlassButton
        variant="ghost"
        size={size}
        iconOnly
        icon={done ? Check : Copy}
        aria-label={`Copy the ${inSentence(what)}`}
        data-print="hide"
        onClick={(e) => {
          // Inside a clickable row, copying doesn't open the row too.
          e.stopPropagation()
          onCopy()
        }}
      />
    </Tooltip>
  )
}

/** A reference's note, as a small warning mark with the sentence for hover, focus and screen readers. */
export function NoteMark({ note }: { note: ReferenceNote }): JSX.Element {
  const label = note.verdict === 'invalid' ? `Doesn’t pass its check: ${note.note}` : `Looks unusual: ${note.note}`
  return (
    <Tooltip content={label} describe={false}>
      {/* Takes focus so the keyboard can show the hint, which Tooltip adds by cloning this element, out of the rule's sight. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <span tabIndex={0} role="img" aria-label={label} className="inline-flex rounded text-warning outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
        <TriangleAlert size={14} aria-hidden />
      </span>
    </Tooltip>
  )
}

/** A reference with its label, a note when it doesn't pass, and a copy button (`done` and `onCopy` are the button's). */
export function KeyReferenceView({ label, value, display, note, className, done, onCopy }: { label: string; value: string; display?: string; note?: ReferenceNote; className?: string } & CopyButtonState): JSX.Element {
  return (
    <div className={cx('min-w-0', className)}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-fg">
        <Reference className="truncate">{display ?? value}</Reference>
        {note && <NoteMark note={note} />}
        <CopyButtonView what={label} done={done} onCopy={onCopy} />
      </dd>
    </div>
  )
}

export interface SealedReferenceViewProps extends SealedReferenceState {
  label: string
  /** Whether a value is held at all ("Not held" and no buttons otherwise). */
  set: boolean
  note?: ReferenceNote
  /** Just the value and its buttons (in a table cell), without the label above it. */
  bare?: boolean
  className?: string
}

/**
 * A sealed value (an NI number, an authentication code): dots until asked
 * for, drawn by the design system's sealed value (D-05), with its label
 * above unless `bare`.
 */
export function SealedReferenceView({ label, set, note, bare = false, className, revealed, busy, onReveal, onHide, onCopy }: SealedReferenceViewProps): JSX.Element {
  const value = <SealedValue label={label} held={set} masked={MASKED} revealed={revealed} busy={busy} onReveal={onReveal} onHide={onHide} onCopy={onCopy} after={note && <NoteMark note={note} />} />
  if (bare) return <span className={cx('flex min-w-0 items-center gap-1.5 text-sm text-fg', className)}>{value}</span>
  return (
    <div className={cx('min-w-0', className)}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-fg">{value}</dd>
    </div>
  )
}

// ── A quiet empty section ───────────────────────────────────────────────────

/** An empty section inside a card: what's missing and what to do, in one calm line. */
export function QuietEmpty({ icon: Icon, title, body, action }: { icon: LucideIcon; title: string; body?: ReactNode; action?: ReactNode }): JSX.Element {
  return (
    <div className="flex items-start gap-3 py-1">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text" aria-hidden>
        <Icon size={17} strokeWidth={1.7} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-5 text-fg">{title}</p>
        {body && <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">{body}</p>}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  )
}

// ── Facts ───────────────────────────────────────────────────────────────────

export interface Fact {
  label: string
  value: ReactNode
  /** Shown instead when the value is empty. */
  empty?: string
}

/** A tidy two-column list of facts: label above value. */
export function Facts({ items, columns = 2 }: { items: readonly Fact[]; columns?: 1 | 2 | 3 }): JSX.Element {
  return (
    <dl className={cx('grid gap-x-6 gap-y-3.5', columns === 1 ? 'grid-cols-1' : columns === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3')}>
      {items.map((f) => (
        <div key={f.label} className="min-w-0">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{f.label}</dt>
          <dd className="mt-0.5 break-words text-sm leading-6 text-fg">
            {f.value === null || f.value === undefined || f.value === '' ? <span className="text-fg-subtle">{f.empty ?? '—'}</span> : f.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

// ── When a client can't be read ─────────────────────────────────────────────

export interface ClientProblemViewProps extends ClientProblemState {
  error: unknown
  onRetry: () => void
  retrying?: boolean
  size?: 'sm' | 'md'
  /** What couldn't be loaded, as the sentence starts ("This", "The contacts"). */
  what?: string
}

/** Not found and not yours get calm explanations; anything else, the problem and Try again. */
export function ClientProblemView({ kind, message, onOpenList, onShowMine, error, onRetry, retrying, size = 'md', what = 'This' }: ClientProblemViewProps): JSX.Element {
  if (kind === 'not_found') {
    return (
      <EmptyState
        size={size}
        icon={FileQuestion}
        title="This client isn’t in the practice"
        body="It may have been deleted, or the link is out of date. Find the client in the list, or with Go to… (Ctrl+K)."
        action={
          <GlassButton onClick={onOpenList} variant="secondary">
            Open the client list
          </GlassButton>
        }
      />
    )
  }
  if (kind === 'forbidden') {
    return <EmptyState size={size} icon={Ban} tone="warning" title="Not one of your clients" body={message} action={<GlassButton onClick={onShowMine}>Show my clients</GlassButton>} />
  }
  return <LoadProblem size={size} title={`${what} couldn’t be loaded`} error={error} onRetry={onRetry} retrying={retrying} />
}

// ── The form dialog every register uses ─────────────────────────────────────

export interface FormDialogProps {
  open: boolean
  onClose: () => void
  title: string
  description?: ReactNode
  size?: ModalSize
  saveLabel: string
  saving: boolean
  onSave: () => void
  /** Shows a Remove button at the left (an existing record). */
  onRemove?: () => void
  removeLabel?: string
  removing?: boolean
  /** A refusal that names no field, shown above the buttons. */
  problem?: string | null
  /** Another button, beside the main one ('Add and start another'): a WriteButton when it saves. */
  secondary?: ReactNode
  /** What saving does, for the read-only note: finishes "You can’t … while …" ('add clients'). */
  what: string
  children: ReactNode
}

/** The form dialog, drawn: `onSubmit` (from useFormDialog) saves, unless the app is read-only. */
export type FormDialogViewProps = Omit<FormDialogProps, 'onSave'> & FormDialogState

export function FormDialogView({ open, onClose, title, description, size = 'md', saveLabel, saving, onSubmit, onRemove, removeLabel = 'Remove', removing, problem, secondary, what, children }: FormDialogViewProps): JSX.Element {
  const problemId = useId()
  return (
    <GlassModal
      open={open}
      onClose={saving ? () => undefined : onClose}
      title={title}
      description={description}
      size={size}
      closeOnBackdrop={false}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        onSubmit()
      }}
      footer={
        <>
          {onRemove && (
            <WriteButton variant="ghost" className="mr-auto text-danger" onClick={onRemove} loading={removing} disabled={saving}>
              {removeLabel}
            </WriteButton>
          )}
          <GlassButton variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </GlassButton>
          {secondary}
          <WriteButton variant="primary" type="submit" loading={saving} aria-describedby={problem ? problemId : undefined}>
            {saveLabel}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what={what} />
        {children}
      </div>
      <FormProblem id={problemId}>{problem}</FormProblem>
    </GlassModal>
  )
}
