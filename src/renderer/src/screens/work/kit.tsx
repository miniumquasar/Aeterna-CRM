/**
 * Small pieces the work screens share: the status pills for tasks and
 * invoices, a task's due date with how far off it is, a client cell, a time
 * box that reads '1:30' or '90m', the form dialog every work record uses
 * (its save button explains itself while read-only), and the queries a
 * change makes stale. Owned by the work domain.
 *
 * The drawn pieces are in WorkKitView.tsx and re-exported here, so
 * importers do not change; ClientFilter and MinutesInput keep their names
 * and props and draw their views.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { ClientSearchResult } from '@shared/contracts/clients'
import { formatMinutes, parseMinutes } from '@shared/domain/work'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import type { SelectOption } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import { ClientFilterView, MinutesInputView } from './WorkKitView'

export { BulkBar, ClientCell, PriorityBadge, StandingBadge, Sub, TaskDueCell, TaskStatusBadge, WorkFormDialog } from './WorkKitView'
export type { WorkFormDialogProps } from './WorkKitView'

/** The design system's form problem and field pair, under the names this kit's screens use (D-05). */
export { FormProblem as Problem, FieldPair as Pair } from '@renderer/components/ui'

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
    <ClientFilterView
      value={value}
      label={label}
      onClear={() => onChange(null)}
      listId={listId}
      text={text}
      onText={(next) => {
        setText(next)
        setActive(0)
      }}
      onKeyDown={onKey}
      inputRef={input}
      query={query}
      rows={rows}
      active={active}
      onActive={setActive}
      onChoose={choose}
      searching={results.isFetching && !results.data}
    />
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
    <MinutesInputView
      text={shown}
      invalid={error !== null}
      autoFocus={autoFocus}
      onFocus={() => {
        if (error === null) setText(value === null ? '' : formatMinutes(value))
        setEditing(true)
      }}
      onText={(next) => {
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
