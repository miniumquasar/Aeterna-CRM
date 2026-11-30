/**
 * Form fields the client screens share: a reference box that checks as you
 * type (a gentle note, never a refusal), a sealed value's box, the year end,
 * a person picker and a client picker. Owned by the clients domain.
 *
 * The drawn fields are in ClientKitFieldsView.tsx and re-exported here, so
 * importers do not change. ClientPicker keeps its name and props: it holds
 * the picker's search and draws its view.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { ClientSearchResult } from '@shared/contracts/clients'
import { useApiQuery } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import { ClientPickerView } from './ClientKitFieldsView'

export { KEPT_ON_SAVE, PersonSelect, ReferenceField, SealedField, YearEndField, referenceAdvice } from './ClientKitFieldsView'
export type { ReferenceFieldProps } from './ClientKitFieldsView'

/**
 * Finds another client by name, code, other name or reference (the same
 * search as Go to…). ↑ ↓ move through the results, Enter chooses.
 */
export function ClientPicker({
  label,
  value,
  onChange,
  excludeId,
  error
}: {
  label: string
  value: { id: number; name: string; code: string } | null
  onChange: (client: { id: number; name: string; code: string } | null) => void
  excludeId?: number
  error?: string | null
}): JSX.Element {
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
  return (
    <ClientPickerView
      label={label}
      value={value}
      error={error}
      onClear={onClear}
      listId={listId}
      text={text}
      onText={onText}
      onKeyDown={onKeyDown}
      inputRef={inputRef}
      query={query}
      rows={rows}
      active={active}
      onActive={setActive}
      onChoose={onChoose}
      searching={searching}
    />
  )
}
