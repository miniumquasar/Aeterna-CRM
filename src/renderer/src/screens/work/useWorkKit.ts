/**
 * The work kit's state and queries: the queries a change to a task, entry,
 * invoice or receipt makes stale, today's date, everyone who can be given
 * work as select options, the compact client filter's search, and the time
 * box that reads '1:30' or '90m' (03_UI_Spec §7.1, OD-2 strict). The kit's
 * drawn pieces are in WorkKitView.tsx; kit.tsx re-exports both and draws
 * ClientFilter and MinutesInput from them, so the Tasks, Work in progress
 * and Billing screens, their dialogs, the client file's Work tab and the
 * calendar import from it unchanged. Owned by the work domain.
 *
 * The channels:
 *  - `people.directory`, for the people options, kept for a minute;
 *  - `clients.search`, for the client filter, once typing has settled and
 *    only while no client is chosen.
 * The kit changes nothing itself; the screens that do invalidate through
 * WORK_QUERIES.
 *
 *   const filter = useClientFilter(value, onChange)
 *   <ClientFilterView value={value} label={label} {...filter} />
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { ClientSearchResult } from '@shared/contracts/clients'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { formatMinutes, parseMinutes } from '@shared/domain/work'
import type { Channel } from '@shared/ipc/contract'
import type { SelectOption } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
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

/** A client the filter has chosen. */
export interface ChosenClient {
  id: number
  name: string
  code: string
}

/** What the client filter's view draws, beyond the client chosen and its label. */
export interface ClientFilterState {
  onClear: () => void
  listId: string
  text: string
  onText: (text: string) => void
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void
  inputRef: RefObject<HTMLInputElement>
  query: string
  rows: ClientSearchResult[]
  active: number
  onActive: (index: number) => void
  onChoose: (client: ClientSearchResult) => void
  searching: boolean
}

/**
 * The client filter's search: what is typed, the clients found once typing
 * has settled (the same search as Go to…, only while no client is chosen),
 * the result ↑ ↓ have reached, Enter to choose and Escape to clear what is
 * typed.
 */
export function useClientFilter(value: ChosenClient | null, onChange: (client: ChosenClient | null) => void): ClientFilterState {
  const id = useId()
  const listId = `${id}-results`
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const query = useDebounced(text.trim(), 150)
  const results = useApiQuery('clients.search', { query, limit: 6 }, { enabled: query.length > 0 && value === null })
  const inputRef = useRef<HTMLInputElement>(null)
  const rows: ClientSearchResult[] = useMemo(() => (query && results.data ? results.data : []), [query, results.data])
  const onChoose = (r: ClientSearchResult): void => {
    onChange({ id: r.id, name: r.name, code: r.code })
    setText('')
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' && rows.length) {
      e.preventDefault()
      setActive((a) => Math.min(rows.length - 1, a + 1))
    } else if (e.key === 'ArrowUp' && rows.length) {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter' && rows[active]) {
      e.preventDefault()
      onChoose(rows[active])
    } else if (e.key === 'Escape' && text) {
      e.preventDefault()
      e.stopPropagation()
      setText('')
    }
  }
  return {
    onClear: () => onChange(null),
    listId,
    text,
    onText: (next) => {
      setText(next)
      setActive(0)
    },
    onKeyDown,
    inputRef,
    query,
    rows,
    active,
    onActive: setActive,
    onChoose,
    searching: results.isFetching && !results.data
  }
}

// ── Time ────────────────────────────────────────────────────────────────────

/** What the time box's view draws, beyond autoFocus. */
export interface MinutesInputState {
  text: string
  invalid: boolean
  onFocus: () => void
  onText: (text: string) => void
  onBlur: () => void
}

/**
 * The time box's state: the text as typed while it is being edited or
 * refused, otherwise the minutes tidied ('1h 30m'); a time that can't be
 * read is reported through onValidityChange, and an empty box is no time.
 */
export function useMinutesInput(value: number | null, onChange: (minutes: number | null) => void, onValidityChange?: (error: string | null) => void): MinutesInputState {
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return {
    text: editing || error !== null ? text : value === null ? '' : formatMinutes(value),
    invalid: error !== null,
    onFocus: () => {
      if (error === null) setText(value === null ? '' : formatMinutes(value))
      setEditing(true)
    },
    onText: (next) => {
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
    },
    onBlur: () => setEditing(false)
  }
}
