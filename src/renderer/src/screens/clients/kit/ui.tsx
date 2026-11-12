/**
 * Small pieces the client list, the client file and its tabs share: the
 * status pill, a person, a reference with its copy button (sealed ones
 * masked until asked for), the client's error states, a definition list
 * and the form dialog every register uses. Owned by the clients domain.
 */
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Ban, Check, Copy, Eye, EyeOff, FileQuestion, TriangleAlert, type LucideIcon } from 'lucide-react'
import { CLIENT_TYPE_LABELS, type ClientType, type ReferenceNote, type RevealResult } from '@shared/contracts/clients'
import { CLIENT_STATUS_LABELS, CLIENT_STATUS_TONES, type ClientStatus } from '@shared/domain/client-status'
import { MASKED } from '@shared/domain/references'
import type { Channel } from '@shared/ipc/contract'
import { Avatar, EmptyState, GlassBadge, GlassButton, GlassModal, LoadProblem, Reference, Tooltip, toast, type ModalSize } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { ApiCallError, useApiMutation } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { navigate } from '@renderer/stores/router'

/** Every query a change to a client can affect, so the screens read them again. */
export const CLIENT_QUERIES: readonly Channel[] = [
  'clients.list',
  'clients.get',
  'clients.search',
  'clients.matchingIds',
  'clients.filterOptions',
  'clients.contacts',
  'clients.services',
  'clients.registers',
  'clients.deleteCheck'
]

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

/** Copies text, saying so; if the clipboard can't be reached, says what to do instead. */
export async function copyText(text: string, what: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
    return true
  } catch {
    toast.error(`The ${what.charAt(0).toLowerCase()}${what.slice(1)} couldn’t be copied`, { description: 'Select it and copy it with Ctrl+C instead.' })
    return false
  }
}

export function CopyButton({ value, what, size = 'sm' }: { value: string; what: string; size?: 'sm' | 'md' }): JSX.Element {
  const [done, setDone] = useState(false)
  return (
    <Tooltip content={`Copy the ${what.charAt(0).toLowerCase()}${what.slice(1)}`} describe={false}>
      <GlassButton
        variant="ghost"
        size={size}
        iconOnly
        icon={done ? Check : Copy}
        aria-label={`Copy the ${what.charAt(0).toLowerCase()}${what.slice(1)}`}
        data-print="hide"
        onClick={(e) => {
          // Inside a clickable row, copying doesn't open the row too.
          e.stopPropagation()
          void copyText(value, what).then((ok) => {
            if (!ok) return
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          })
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
      <span tabIndex={0} role="img" aria-label={label} className="inline-flex rounded text-warning outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
        <TriangleAlert size={14} aria-hidden />
      </span>
    </Tooltip>
  )
}

/** A reference with its label, a note when it doesn't pass, and a copy button. */
export function KeyReference({ label, value, display, note, className }: { label: string; value: string; display?: string; note?: ReferenceNote; className?: string }): JSX.Element {
  return (
    <div className={cx('min-w-0', className)}>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{label}</dt>
      <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-fg">
        <Reference className="truncate">{display ?? value}</Reference>
        {note && <NoteMark note={note} />}
        <CopyButton value={value} what={label} />
      </dd>
    </div>
  )
}

/**
 * A sealed value (an NI number, an authentication code): dots until asked
 * for. Showing or copying it is recorded in the audit log. An NI number is
 * shown only to a manager or a partner who entered their password lately: a
 * refusal for want of it asks for the password and tries once more.
 */
export function SealedReference({
  label,
  set,
  reveal,
  note,
  bare = false,
  className
}: {
  label: string
  set: boolean
  reveal: { kind: 'client' | 'member'; id: number; field: 'nino' | 'chAuthCode' }
  note?: ReferenceNote
  /** Just the value and its buttons (in a table cell), without the label above it. */
  bare?: boolean
  className?: string
}): JSX.Element {
  const [shown, setShown] = useState<{ value: string; display: string } | null>(null)
  const look = useApiMutation('clients.reveal')
  const open = async (): Promise<{ value: string; display: string } | null> => {
    if (shown) return shown
    let r: RevealResult
    try {
      // An NI number asks for the password again when it wasn't given lately (OD-7); the question is answered here, not as an error.
      r = await withReauth(() => look.mutateAsync(reveal), { action: reveal.field === 'nino' ? 'show the NI number' : `show the ${label.toLowerCase()}` })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error(`The ${label.toLowerCase()} couldn’t be shown`, { description: err instanceof Error ? err.message : String(err) })
      return null
    }
    if (!r.value) return null
    const v = { value: r.value, display: r.display ?? r.value }
    setShown(v)
    return v
  }
  const value = !set ? (
    <span className="text-fg-subtle">Not held</span>
  ) : (
    <>
      <Reference className="truncate">{shown ? shown.display : MASKED}</Reference>
      {note && <NoteMark note={note} />}
      <Tooltip content={shown ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()} (recorded in the audit log)`} describe={false}>
        <GlassButton
          variant="ghost"
          size="sm"
          iconOnly
          icon={shown ? EyeOff : Eye}
          loading={look.isPending}
          aria-label={shown ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()}`}
          data-print="hide"
          onClick={(e) => {
            e.stopPropagation()
            if (shown) setShown(null)
            else void open()
          }}
        />
      </Tooltip>
      <Tooltip content={`Copy the ${label.toLowerCase()}`} describe={false}>
        <GlassButton
          variant="ghost"
          size="sm"
          iconOnly
          icon={Copy}
          aria-label={`Copy the ${label.toLowerCase()}`}
          data-print="hide"
          onClick={(e) => {
            e.stopPropagation()
            void open().then((v) => v && copyText(v.value, label))
          }}
        />
      </Tooltip>
    </>
  )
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

/** Not found and not yours get calm explanations; anything else, the problem and Try again. */
export function ClientProblem({ error, onRetry, retrying, size = 'md', what = 'This' }: { error: unknown; onRetry: () => void; retrying?: boolean; size?: 'sm' | 'md'; what?: string }): JSX.Element {
  if (error instanceof ApiCallError && error.code === 'not_found') {
    return (
      <EmptyState
        size={size}
        icon={FileQuestion}
        title="This client isn’t in the practice"
        body="It may have been deleted, or the link is out of date. Find the client in the list, or with Go to… (Ctrl+K)."
        action={
          <GlassButton onClick={() => navigate('clients')} variant="secondary">
            Open the client list
          </GlassButton>
        }
      />
    )
  }
  if (error instanceof ApiCallError && error.code === 'forbidden') {
    return <EmptyState size={size} icon={Ban} tone="warning" title="Not one of your clients" body={error.message} action={<GlassButton onClick={() => navigate('clients', { assignee: 'me' })}>Show my clients</GlassButton>} />
  }
  return <LoadProblem size={size} title={`${what} couldn’t be loaded`} error={error} onRetry={onRetry} retrying={retrying} />
}

// ── The form dialog every register uses ─────────────────────────────────────

/** The field a refusal names, so the dialog can show it under the right box. */
export function refusedField(error: unknown): { field: string | null; message: string } {
  if (error instanceof ApiCallError) return { field: error.field ?? null, message: error.message }
  return { field: null, message: 'Something went wrong, so that wasn’t saved. Try again, and if it keeps happening, restart AETERNA CRM.' }
}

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

export function FormDialog({ open, onClose, title, description, size = 'md', saveLabel, saving, onSave, onRemove, removeLabel = 'Remove', removing, problem, secondary, what, children }: FormDialogProps): JSX.Element {
  const problemId = useId()
  const { readOnly } = useReadOnly()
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
        // Enter in a box can still submit the form: while read-only the note above says why nothing is saved.
        if (!readOnly) onSave()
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
      {problem && (
        <p id={problemId} role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
          <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
          {problem}
        </p>
      )}
    </GlassModal>
  )
}

/** Two fields side by side on a wide window, one above the other on a narrow one. */
export function Pair({ children }: { children: ReactNode }): JSX.Element {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
}
