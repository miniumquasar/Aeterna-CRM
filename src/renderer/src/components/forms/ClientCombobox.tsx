import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { rankClients, type ClientLike } from '@renderer/navigation/search'
import { inputClass } from '@renderer/screens/crm/references/ui'
import { noLongerLabel } from '@shared/client-status'

export interface ClientOption extends ClientLike {
  ref: string | null
}

/**
 * Choosing a client in a form: type part of a name, code, trading name or
 * company number and pick from the list (arrow keys and Enter, or the mouse).
 * The chosen client's name shows in the box; typing again starts a new search.
 * Only clients with a client code can be chosen, since records are kept under it.
 */
export function ClientCombobox({
  clients,
  value,
  onChange,
  label = 'Client',
  hint,
  error,
  disabled = false,
  allowNone = false,
  noneLabel = 'No client',
  testid
}: {
  clients: readonly ClientOption[]
  /** The chosen client's code; null for none. */
  value: string | null
  onChange: (ref: string | null) => void
  label?: string
  hint?: string
  error?: string | null
  disabled?: boolean
  /** Offer "No client" (a practice task, say). */
  allowNone?: boolean
  noneLabel?: string
  testid?: string
}): JSX.Element {
  const id = useId()
  const listId = `${id}-list`
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const selected = useMemo(() => clients.find((c) => c.ref === value) ?? null, [clients, value])
  const coded = useMemo(() => clients.filter((c) => c.ref), [clients])
  const matches = useMemo(() => rankClients(coded, query, 8), [coded, query])
  const options = matches
  const showList = open && (allowNone || query.trim() !== '')

  useEffect(() => setActive(0), [query])

  const pick = (ref: string | null): void => {
    onChange(ref)
    setQuery('')
    setOpen(false)
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((a) => Math.min(a + 1, Math.max(options.length - 1, 0)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      if (open && options[active]) {
        e.preventDefault()
        pick(options[active].ref)
      } else if (open && query.trim() !== '') {
        e.preventDefault() // a search with no match: don't submit the form
      }
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation() // close the list, not the dialog
      setOpen(false)
      setQuery('')
    }
  }

  const shown = open ? query : selected ? `${selected.client_name}` : ''
  const optionId = (i: number): string => `${id}-option-${i}`

  return (
    <div className="relative flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-input`} className="text-xs text-white/55">
        {label}
      </label>
      <div className="relative">
        <input
          ref={input}
          id={`${id}-input`}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && options[active] ? optionId(active) : undefined}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          className={`${inputClass} pr-20`}
          placeholder={selected ? '' : 'Type a name or client code'}
          value={shown}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false)
            setQuery('')
          }}
          onKeyDown={onKey}
          data-testid={testid}
        />
        {selected?.ref && !open && (
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] text-white/60">{selected.ref}</span>
        )}
      </div>
      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label}: matches`}
          className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-white/10 bg-[#120e18] py-1 shadow-2xl"
        >
          {allowNone && (
            <li
              role="option"
              aria-selected={value === null}
              className="cursor-pointer px-3 py-2 text-sm text-white/60 hover:bg-white/[0.05]"
              onMouseDown={(e) => {
                e.preventDefault()
                pick(null)
              }}
            >
              {noneLabel}
            </li>
          )}
          {options.map((c, i) => (
            <li
              key={c.ref}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              className={`flex cursor-pointer justify-between gap-3 px-3 py-2 text-sm ${i === active ? 'bg-aether/[0.12] text-white' : 'text-white/80 hover:bg-white/[0.05]'}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(c.ref)
              }}
            >
              <span className="min-w-0 truncate">
                {c.client_name}
                {c.business_name && c.business_name !== c.client_name && <span className="ml-1 text-white/60">({c.business_name})</span>}
                {noLongerLabel(c) && <span className="ml-2 rounded-full border border-white/15 px-1.5 text-[11px] text-white/65">{noLongerLabel(c)}</span>}
              </span>
              <span className="shrink-0 font-mono text-xs text-white/60">{c.ref}</span>
            </li>
          ))}
          {query.trim() !== '' && options.length === 0 && <li className="px-3 py-2 text-sm text-white/60">No client matches “{query.trim()}”.</li>}
        </ul>
      )}
      {error ? <span className="text-xs text-rose-300">{error}</span> : hint ? <span className="text-xs text-white/60">{hint}</span> : null}
    </div>
  )
}
