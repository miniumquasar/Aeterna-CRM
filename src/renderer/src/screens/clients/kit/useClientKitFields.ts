/**
 * The clients kit's fields' state: the client picker's search. The fields
 * themselves are drawn by ClientKitFieldsView.tsx, and fields.tsx puts the
 * two together under the names the client screens, their dialogs and the
 * other screens that pick a client import. Owned by the clients domain.
 *
 *   const picker = useClientPicker(value, onChange, excludeId)
 *   <ClientPickerView label={label} value={value} error={error} {...picker} />
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { ClientSearchResult } from '@shared/contracts/clients'
import { useApiQuery } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'

/** A client the picker has chosen. */
export interface ChosenClient {
  id: number
  name: string
  code: string
}

/** What the picker's view needs besides its label, the client chosen and its error. */
export interface ClientPickerState {
  /** Change: forgets the client chosen and what was typed. */
  onClear: () => void
  /** The id of the results list; each option's id is this and the client's id. */
  listId: string
  /** What is typed in the box. */
  text: string
  onText: (text: string) => void
  /** ↑ ↓ move through the results, Enter chooses. */
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void
  inputRef: RefObject<HTMLInputElement>
  /** The search once typing has settled. */
  query: string
  /** The clients found for it, six at most. */
  rows: ClientSearchResult[]
  /** The result ↑ ↓ have reached. */
  active: number
  onActive: (index: number) => void
  onChoose: (client: ClientSearchResult) => void
  /** Still looking, with nothing found yet. */
  searching: boolean
}

/**
 * Finds another client by name, code, other name or reference (the same
 * search as Go to…), once typing has settled and only while no client is
 * chosen, leaving out `excludeId` (the client the picker is for).
 */
export function useClientPicker(value: ChosenClient | null, onChange: (client: ChosenClient | null) => void, excludeId?: number): ClientPickerState {
  const id = useId()
  const listId = `${id}-results`
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const query = useDebounced(text.trim(), 150)
  const results = useApiQuery('clients.search', { query, limit: 6, excludeId }, { enabled: query.length > 0 && value === null })
  const inputRef = useRef<HTMLInputElement>(null)
  const rows: ClientSearchResult[] = useMemo(() => (query && results.data ? results.data : []), [query, results.data])

  const onClear = (): void => {
    onChange(null)
    setText('')
  }
  const onText = (typed: string): void => {
    setText(typed)
    setActive(0)
  }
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
    }
  }
  const searching = query.length > 0 && results.isFetching && !results.data
  return { onClear, listId, text, onText, onKeyDown, inputRef, query, rows, active, onActive: setActive, onChoose, searching }
}
