/**
 * The work kit's drawn pieces: the status pills for tasks and invoices, a
 * task's due date with how far off it is, a client cell, a line of facts
 * under a title, the compact client filter, the time box that reads '1:30'
 * or '90m', the form dialog every work record uses (its save button explains
 * itself while read-only) and the ticked-rows bar. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): each takes what it shows as props and
 * gives callbacks out; the kit's state and actions are kept apart from these,
 * and kit.tsx re-exports both, so the Tasks, Work in progress and Billing
 * screens, their dialogs, the client file's Work tab and the calendar import
 * from it unchanged. Owned by the work domain.
 */
import { useId, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Search, X } from 'lucide-react'
import type { ClientSearchResult } from '@shared/contracts/clients'
import type { TaskRow, WorkClient } from '@shared/contracts/work'
import type { CivilDate } from '@shared/domain/dates'
import {
  INVOICE_STANDING_LABELS,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  isOpenTaskStatus,
  taskDueWords,
  type InvoiceStanding,
  type TaskPriority,
  type TaskStatus
} from '@shared/domain/work'
import { FormProblem, GlassBadge, GlassButton, GlassModal, Reference, TextInput, type BadgeTone, type ModalSize } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { cx } from '@renderer/lib/cx'
import { formatDate } from '@renderer/lib/format'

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
  const open = isOpenTaskStatus(task.status)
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

// ── A compact client filter ─────────────────────────────────────────────────

/** A client the filter has chosen. */
export interface FilterClient {
  id: number
  name: string
  code: string
}

export interface ClientFilterViewProps {
  /** The client chosen, shown as a chip with a clear button; null shows the search box. */
  value: FilterClient | null
  /** What the box is called, for a screen reader ('Client'). */
  label: string
  /** Stops filtering (the chip's clear button). */
  onClear: () => void
  /** The id of the results list; each option's id is this and the client's id. */
  listId: string
  /** What is typed in the box. */
  text: string
  onText: (text: string) => void
  /** ↑ ↓ move through the results, Enter chooses, Escape clears what is typed. */
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void
  inputRef: RefObject<HTMLInputElement>
  /** The search once typing has settled; the list shows only while it is not empty. */
  query: string
  /** The clients found for it. */
  rows: readonly ClientSearchResult[]
  /** The result ↑ ↓ have reached. */
  active: number
  onActive: (index: number) => void
  onChoose: (client: ClientSearchResult) => void
  /** Still looking, with nothing found yet. */
  searching: boolean
}

/**
 * Narrows a list to one client: a small box that finds clients as you type
 * (the same search as Go to…), showing the chosen one as a chip with a
 * clear button. ↑ ↓ move through the results, Enter chooses.
 */
export function ClientFilterView({ value, label, onClear, listId, text, onText, onKeyDown, inputRef, query, rows, active, onActive, onChoose, searching }: ClientFilterViewProps): JSX.Element {
  if (value) {
    return (
      <span className="field-control flex h-8 max-w-[18rem] items-center gap-2 rounded-[10px] pl-3 pr-1 text-[13px] text-fg" data-testid="client-filter">
        <span className="truncate font-medium">{value.name}</span>
        <Reference className="shrink-0 text-xs text-fg-muted">{value.code}</Reference>
        <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label={`Stop filtering by ${value.name}`} onClick={onClear} />
      </span>
    )
  }
  return (
    <span className="relative block w-56">
      <TextInput
        ref={inputRef}
        size="sm"
        value={text}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={onKeyDown}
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
                onChoose(r)
              }}
              onMouseEnter={() => onActive(i)}
              className={cx('flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm', i === active ? 'bg-accent-soft text-fg' : 'text-fg')}
            >
              <span className="block truncate font-medium">{r.name}</span>
              <Reference className="shrink-0 text-xs text-fg-muted">{r.code}</Reference>
            </li>
          ))}
          {rows.length === 0 && <li className="px-3 py-2 text-sm text-fg-muted">{searching ? 'Searching…' : `No client matches “${query}”.`}</li>}
        </ul>
      )}
    </span>
  )
}

// ── Time ────────────────────────────────────────────────────────────────────

export interface MinutesInputViewProps {
  /** What the box shows: the text as typed while it is being edited or refused, otherwise the time tidied ('1h 30m'). */
  text: string
  /** The text typed can't be read as a time. */
  invalid: boolean
  autoFocus?: boolean
  onFocus: () => void
  onText: (text: string) => void
  onBlur: () => void
}

/** Time typed as '1:30', '1h 30m', '90m' or '1.5', held as minutes; tidied to '1h 30m' when you leave it. */
export function MinutesInputView({ text, invalid, autoFocus, onFocus, onText, onBlur }: MinutesInputViewProps): JSX.Element {
  return (
    <TextInput
      inputMode="text"
      autoComplete="off"
      autoFocus={autoFocus}
      className="tabular"
      value={text}
      invalid={invalid || undefined}
      placeholder="1:30, 45m or 1.5"
      onFocus={onFocus}
      onChange={(e) => onText(e.target.value)}
      onBlur={onBlur}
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
      <FormProblem id={problemId}>{problem}</FormProblem>
    </GlassModal>
  )
}

/** A ticked-rows bar: what is ticked and what can be done with it. */
export function BulkBar({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div role="region" aria-label={label} className="glass-raised sticky bottom-3 z-10 mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-surface px-4 py-3" data-print="hide">
      {children}
    </div>
  )
}
