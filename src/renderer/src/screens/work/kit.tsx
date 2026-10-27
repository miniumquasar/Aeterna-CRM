/**
 * Small pieces the work screens share: the status pills for tasks and
 * invoices, a task's due date with how far off it is, a client cell, a time
 * box that reads '1:30' or '90m', the form dialog every work record uses
 * (its save button explains itself while read-only), and the queries a
 * change makes stale. Owned by the work domain.
 */
import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Search, TriangleAlert, X } from 'lucide-react'
import type { ClientSearchResult } from '@shared/contracts/clients'
import {
  INVOICE_STANDING_LABELS,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  formatMinutes,
  parseMinutes,
  taskDueWords,
  type InvoiceStanding,
  type TaskPriority,
  type TaskRow,
  type TaskStatus,
  type WorkClient
} from '@shared/contracts/work'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import { GlassBadge, GlassButton, GlassModal, Reference, TextInput, type BadgeTone, type ModalSize, type SelectOption } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatDate } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'

/** Every query a change to a task, entry, invoice or receipt can affect. */
export const WORK_QUERIES: readonly Channel[] = [
  'tasks.list',
  'tasks.get',
  'tasks.summary',
  'tasks.forClient',
  'wip.list',
  'wip.get',
  'wip.summary',
  'invoices.list',
  'invoices.get',
  'receipts.list',
  'receipts.get',
  'billing.summary',
  'billing.owedByClient',
  'billing.settings',
  'work.forClient',
  'clients.deleteCheck'
]

export const useToday = (): CivilDate => useMemo(() => todayInLondon(), [])

// ── Pills ───────────────────────────────────────────────────────────────────

const STANDING_TONE: Record<InvoiceStanding, BadgeTone> = { draft: 'neutral', open: 'info', part_paid: 'warning', overdue: 'danger', paid: 'success', cancelled: 'neutral', credit: 'accent' }

export function StandingBadge({ standing, size = 'sm' }: { standing: InvoiceStanding; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={STANDING_TONE[standing]} dot size={size}>
      {INVOICE_STANDING_LABELS[standing]}
    </GlassBadge>
  )
}

const TASK_TONE: Record<TaskStatus, BadgeTone> = { open: 'neutral', in_progress: 'info', done: 'success', cancelled: 'neutral' }

export function TaskStatusBadge({ status, size = 'sm' }: { status: TaskStatus; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={TASK_TONE[status]} dot size={size}>
      {TASK_STATUS_LABELS[status]}
    </GlassBadge>
  )
}

const PRIORITY_TONE: Record<TaskPriority, BadgeTone> = { urgent: 'danger', high: 'warning', normal: 'neutral', low: 'neutral' }

/** The priority as a pill; 'normal' says nothing (it is the usual case). */
export function PriorityBadge({ priority, size = 'sm', always = false }: { priority: TaskPriority; size?: 'sm' | 'md'; always?: boolean }): JSX.Element | null {
  if (priority === 'normal' && !always) return null
  return (
    <GlassBadge tone={PRIORITY_TONE[priority]} size={size}>
      {TASK_PRIORITY_LABELS[priority]}
    </GlassBadge>
  )
}

/** A task's due date with how far off it is ('3 days overdue', 'Due tomorrow'). */
export function TaskDueCell({ task, today }: { task: Pick<TaskRow, 'dueDate' | 'status' | 'daysLeft' | 'doneAt'>; today: CivilDate }): JSX.Element {
  const open = task.status === 'open' || task.status === 'in_progress'
  if (!task.dueDate) return <span className="text-fg-subtle">{open ? 'No date' : task.status === 'done' ? `Done ${formatDate(task.doneAt?.slice(0, 10))}` : 'Cancelled'}</span>
  const overdue = open && task.daysLeft !== null && task.daysLeft < 0
  return (
    <span className="block min-w-0">
      <span className="tabular block whitespace-nowrap font-medium text-fg">{formatDate(task.dueDate)}</span>
      <span className={cx('tabular block whitespace-nowrap text-xs', overdue ? 'font-medium text-danger' : 'text-fg-muted')}>
        {open ? taskDueWords(task.dueDate, today) : task.status === 'done' ? `Done ${formatDate(task.doneAt?.slice(0, 10))}` : 'Cancelled'}
      </span>
    </span>
  )
}

export function ClientCell({ client, fallback = 'Practice' }: { client: WorkClient | null; fallback?: string }): JSX.Element {
  if (!client) return <span className="text-fg-subtle">{fallback}</span>
  return (
    <span className="block min-w-0">
      <span className="block truncate text-fg">
        {client.name}
        {client.noLonger && <span className="text-fg-muted"> · {client.noLonger}</span>}
      </span>
      <Reference className="block text-xs text-fg-muted">{client.code}</Reference>
    </span>
  )
}

/** A line of facts under a title ('Period · Client'). */
export function Sub({ children }: { children: ReactNode }): JSX.Element {
  return <span className="block truncate text-xs text-fg-muted">{children}</span>
}

// ── People ──────────────────────────────────────────────────────────────────

/** Everyone who can be given work, as select options (with the current person kept even if they have left). */
export function usePeopleOptions(keep?: { id: number; name: string } | null): { options: Array<SelectOption<string>>; loading: boolean } {
  const people = useApiQuery('people.directory', undefined, { staleTime: 60_000 })
  const options = useMemo(() => {
    const list = (people.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))
    if (keep && !list.some((o) => o.value === String(keep.id))) list.push({ value: String(keep.id), label: keep.name })
    return [{ value: 'none', label: 'Nobody yet' }, ...list]
  }, [people.data, keep])
  return { options, loading: people.isPending }
}

// ── A compact client filter ─────────────────────────────────────────────────

/**
 * Narrows a list to one client: a small box that finds clients as you type
 * (the same search as Go to…), showing the chosen one as a chip with a
 * clear button. ↑ ↓ move through the results, Enter chooses.
 */
export function ClientFilter({ value, onChange, label = 'Client' }: { value: { id: number; name: string; code: string } | null; onChange: (client: { id: number; name: string; code: string } | null) => void; label?: string }): JSX.Element {
  const id = useId()
  const listId = `${id}-results`
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const query = useDebounced(text.trim(), 150)
  const results = useApiQuery('clients.search', { query, limit: 6 }, { enabled: query.length > 0 && value === null })
  const input = useRef<HTMLInputElement>(null)
  const rows: ClientSearchResult[] = useMemo(() => (query && results.data ? results.data : []), [query, results.data])
  if (value) {
    return (
      <span className="field-control flex h-8 max-w-[18rem] items-center gap-2 rounded-[10px] pl-3 pr-1 text-[13px] text-fg" data-testid="client-filter">
        <span className="truncate font-medium">{value.name}</span>
        <Reference className="shrink-0 text-xs text-fg-muted">{value.code}</Reference>
        <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label={`Stop filtering by ${value.name}`} onClick={() => onChange(null)} />
      </span>
    )
  }
  const choose = (r: ClientSearchResult): void => {
    onChange({ id: r.id, name: r.name, code: r.code })
    setText('')
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' && rows.length) {
      e.preventDefault()
      setActive((a) => Math.min(rows.length - 1, a + 1))
    } else if (e.key === 'ArrowUp' && rows.length) {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter' && rows[active]) {
      e.preventDefault()
      choose(rows[active])
    } else if (e.key === 'Escape' && text) {
      e.preventDefault()
      e.stopPropagation()
      setText('')
    }
  }
  return (
    <span className="relative block w-56">
      <TextInput
        ref={input}
        size="sm"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setActive(0)
        }}
        onKeyDown={onKey}
        role="combobox"
        aria-label={label}
        aria-expanded={rows.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={rows[active] ? `${listId}-${rows[active].id}` : undefined}
        placeholder="Any client"
        leading={<Search size={14} aria-hidden />}
        autoComplete="off"
      />
      {query.length > 0 && (
        <ul id={listId} role="listbox" aria-label={`${label}: results`} className="glass-raised absolute inset-x-0 top-full z-20 mt-1.5 max-h-64 w-72 overflow-auto rounded-xl p-1">
          {rows.map((r, i) => (
            <li
              key={r.id}
              id={`${listId}-${r.id}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault()
                choose(r)
              }}
              onMouseEnter={() => setActive(i)}
              className={cx('flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm', i === active ? 'bg-accent-soft text-fg' : 'text-fg')}
            >
              <span className="block truncate font-medium">{r.name}</span>
              <Reference className="shrink-0 text-xs text-fg-muted">{r.code}</Reference>
            </li>
          ))}
          {rows.length === 0 && <li className="px-3 py-2 text-sm text-fg-muted">{results.isFetching && !results.data ? 'Searching…' : `No client matches “${query}”.`}</li>}
        </ul>
      )}
    </span>
  )
}

// ── Time ────────────────────────────────────────────────────────────────────

/** Time typed as '1:30', '1h 30m', '90m' or '1.5', held as minutes; tidied to '1h 30m' when you leave it. */
export function MinutesInput({ value, onChange, onValidityChange, autoFocus }: { value: number | null; onChange: (minutes: number | null) => void; onValidityChange?: (error: string | null) => void; autoFocus?: boolean }): JSX.Element {
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const shown = editing || error !== null ? text : value === null ? '' : formatMinutes(value)
  return (
    <TextInput
      inputMode="text"
      autoComplete="off"
      autoFocus={autoFocus}
      className="tabular"
      value={shown}
      invalid={error !== null || undefined}
      placeholder="1:30, 45m or 1.5"
      onFocus={() => {
        if (error === null) setText(value === null ? '' : formatMinutes(value))
        setEditing(true)
      }}
      onChange={(e) => {
        const next = e.target.value
        setText(next)
        if (next.trim() === '') {
          setError(null)
          onValidityChange?.(null)
          onChange(null)
          return
        }
        const minutes = parseMinutes(next)
        const message = minutes === null ? 'Enter the time like 1:30, 45m or 1.5 (hours).' : null
        setError(message)
        onValidityChange?.(message)
        if (minutes !== null) onChange(minutes)
      }}
      onBlur={() => setEditing(false)}
    />
  )
}

// ── The form dialog ─────────────────────────────────────────────────────────

export interface WorkFormDialogProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  size?: ModalSize
  saveLabel: string
  saving: boolean
  onSave: () => void
  /** Shows a Delete (or Remove) button at the left. */
  onRemove?: () => void
  removeLabel?: string
  removing?: boolean
  /** A refusal that names no field, shown above the buttons. */
  problem?: string | null
  /** Another action beside the main one ('Save and issue'). */
  secondary?: ReactNode
  /** What saving does, for the read-only note ('add tasks'). */
  what: string
  children: ReactNode
  testId?: string
}

export function WorkFormDialog({ open, onClose, title, description, size = 'md', saveLabel, saving, onSave, onRemove, removeLabel = 'Delete', removing, problem, secondary, what, children, testId }: WorkFormDialogProps): JSX.Element {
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
        onSave()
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
          <WriteButton variant="primary" type="submit" loading={saving} aria-describedby={problem ? problemId : undefined} data-testid={testId}>
            {saveLabel}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what={what} />
        {children}
      </div>
      {problem && <Problem id={problemId}>{problem}</Problem>}
    </GlassModal>
  )
}

export function Problem({ id, children }: { id?: string; children: ReactNode }): JSX.Element {
  return (
    <p id={id} role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
      <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
      {children}
    </p>
  )
}

/** Two fields side by side on a wide window, one above the other on a narrow one. */
export function Pair({ children }: { children: ReactNode }): JSX.Element {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
}

/** A ticked-rows bar: what is ticked and what can be done with it. */
export function BulkBar({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div role="region" aria-label={label} className="glass-raised sticky bottom-3 z-10 mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-surface px-4 py-3" data-print="hide">
      {children}
    </div>
  )
}
