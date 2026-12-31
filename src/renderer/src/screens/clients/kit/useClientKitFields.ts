/**
 * The clients kit's fields' state: the client picker's search. The fields
 * themselves are drawn by ClientKitFieldsView.tsx, and fields.tsx puts the
 * two together under the names the client screens, their dialogs and the
 * other screens that pick a client import. Owned by the clients domain.
 *
 *   const picker = useClientPicker(value, onChange, excludeId)
 *   <ClientPickerView label={label} value={value} error={error} {...picker} />
 *
 * usePicker() is the box itself, whatever is looked for: the enquiries'
 * picker (screens/enquiries/EnquiryPicker.tsx) is the same box with a search
 * of its own.
 */
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { ClientSearchResult } from '@shared/contracts/clients'
import { useApiQuery } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'

/** A client the picker has chosen. */
export interface ChosenClient {
  id: number
  name: string
  code: string
}

/** A result as the picker's view draws it. One that has no code (an enquiry) gives an empty one. */
export type PickerRow = Pick<ClientSearchResult, 'id' | 'name' | 'code' | 'matchedOn' | 'noLonger'>

/** What is found for what was typed. It is asked only once something is, and while nothing is chosen. */
export type PickerSearch = (query: string, wanted: boolean) => { rows: readonly PickerRow[]; searching: boolean }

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
  rows: readonly PickerRow[]
  /** The result ↑ ↓ have reached. */
  active: number
  onActive: (index: number) => void
  onChoose: (client: PickerRow) => void
  /** Still looking, with nothing found yet. */
  searching: boolean
}

/**
 * Finds another client by name, code, other name or reference (the same
 * search as Go to…), once typing has settled and only while no client is
 * chosen, leaving out `excludeId` (the client the picker is for).
 */
export function useClientPicker(value: ChosenClient | null, onChange: (client: ChosenClient | null) => void, excludeId?: number): ClientPickerState {
  return usePicker(value, onChange, function useClientSearch(query, wanted) {
    const results = useApiQuery('clients.search', { query, limit: 6, excludeId }, { enabled: wanted })
    return { rows: results.data ?? [], searching: results.isFetching && !results.data }
  })
}

/** The picker's box, whatever `useSearch` looks for: a hook, the same one at every render. */
export function usePicker(value: ChosenClient | null, onChange: (chosen: ChosenClient | null) => void, useSearch: PickerSearch): ClientPickerState {
  const id = useId()
  const listId = `${id}-results`
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const query = useDebounced(text.trim(), 150)
  const found = useSearch(query, query.length > 0 && value === null)
  const inputRef = useRef<HTMLInputElement>(null)
  const rows = query ? found.rows : []

  const onClear = (): void => {
    onChange(null)
    setText('')
  }
  const onText = (typed: string): void => {
    setText(typed)
    setActive(0)
  }
  const onChoose = (r: PickerRow): void => {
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
  const searching = query.length > 0 && found.searching
  return { onClear, listId, text, onText, onKeyDown, inputRef, query, rows, active, onActive: setActive, onChoose, searching }
}
