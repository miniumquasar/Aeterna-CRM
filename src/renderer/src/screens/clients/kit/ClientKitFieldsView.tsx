/**
 * The clients kit's drawn fields: a reference box that checks as you type (a
 * gentle note, never a refusal), a sealed value's box, the year end, a
 * person picker, and the client picker's box and results. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): each takes what it shows
 * as props and gives callbacks out; the client picker's search is kept apart
 * from these, and fields.tsx re-exports them, so the client screens, their
 * dialogs and the other screens that pick a client import from it unchanged.
 * Owned by the clients domain.
 */
import { useId, type KeyboardEvent, type RefObject } from 'react'
import { Search, X } from 'lucide-react'
import type { YearEnd } from '@shared/contracts/clients'
import { maxYearEndDay } from '@shared/domain/clients'
import { MASKED, MAX_REFERENCE_LENGTH, compactReference, type ReferenceResult } from '@shared/domain/references'
import { MONTHS_LONG } from '@shared/domain/dates'
import { Field, GlassBadge, GlassButton, Reference, Select, TextInput, type SelectOption } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import type { PickerRow } from './useClientKitFields'

export const KEPT_ON_SAVE = 'Saving keeps it as entered and flags it under Issues.'

/** What the shared check says about a typed reference: a hint, a warning, or nothing. */
export function referenceAdvice(raw: string, check: (raw: string) => ReferenceResult, format?: (v: string) => string): { hint: string | null; warning: string | null } {
  const text = raw.trim()
  if (!text) return { hint: null, warning: null }
  if (text.length > MAX_REFERENCE_LENGTH) return { hint: null, warning: `That’s longer than any reference (${MAX_REFERENCE_LENGTH} characters at most).` }
  const r = check(text)
  if (r.verdict === 'invalid') return { hint: null, warning: `${r.note ?? 'It doesn’t pass its check.'} ${KEPT_ON_SAVE}` }
  if (r.verdict === 'unusual') return { hint: null, warning: r.note }
  // Only worth saying when saving changes more than spacing and capitals ('1234567' → '01234567').
  if (compactReference(r.value) === compactReference(text)) return { hint: null, warning: null }
  return { hint: `Saved as ${format ? format(r.value) : r.value}`, warning: null }
}

export interface ReferenceFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  check: (raw: string) => ReferenceResult
  /** How the tidy value reads ('12345 67890'). */
  format?: (value: string) => string
  /** The shape, shown while the box is empty ('10 digits'). */
  shape?: string
  error?: string | null
  placeholder?: string
  /** The box the surrounding dialog focuses first (marked data-autofocus; lib/focus.ts). */
  firstFocus?: boolean
  optional?: boolean
}

export function ReferenceField({ label, value, onChange, check, format, shape, error, placeholder, firstFocus, optional = true }: ReferenceFieldProps): JSX.Element {
  const advice = referenceAdvice(value, check, format)
  return (
    <Field label={label} optional={optional} hint={advice.hint ?? (value.trim() ? undefined : shape)} warning={error ? null : advice.warning} error={error}>
      <TextInput value={value} onChange={(e) => onChange(e.target.value)} className="ref-figures" placeholder={placeholder} autoComplete="off" spellCheck={false} data-autofocus={firstFocus || undefined} />
    </Field>
  )
}

/**
 * A sealed value's box. One held shows only as dots, with Change and Remove;
 * the value itself is never sent to the screen for editing.
 *
 * `value` is undefined (keep what's held), null (remove it) or the new text.
 */
export function SealedField({
  label,
  held,
  value,
  onChange,
  check,
  shape,
  error
}: {
  label: string
  held: boolean
  value: string | null | undefined
  onChange: (value: string | null | undefined) => void
  check: (raw: string) => ReferenceResult
  shape: string
  error?: string | null
}): JSX.Element {
  if (held && value === undefined) {
    return (
      <Field label={label} optional>
        <div className="flex items-center gap-2">
          <span className="field-control flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 text-sm text-fg-muted" aria-label={`${label}: held, sealed`}>
            <Reference>{MASKED}</Reference>
            <span className="truncate text-xs">held, sealed</span>
          </span>
          <GlassButton size="sm" onClick={() => onChange('')}>
            Change
          </GlassButton>
          <GlassButton size="sm" variant="ghost" onClick={() => onChange(null)}>
            Remove
          </GlassButton>
        </div>
      </Field>
    )
  }
  if (held && value === null) {
    return (
      <Field label={label} optional hint="It will be removed when you save.">
        <div className="flex items-center gap-2">
          <span className="field-control flex h-9 flex-1 items-center rounded-xl px-3 text-sm text-fg-subtle line-through">
            <Reference>{MASKED}</Reference>
          </span>
          <GlassButton size="sm" variant="ghost" onClick={() => onChange(undefined)}>
            Keep it
          </GlassButton>
        </div>
      </Field>
    )
  }
  return (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1">
        <ReferenceField label={label} value={value ?? ''} onChange={(v) => onChange(v)} check={check} shape={shape} error={error} firstFocus={held} />
      </div>
      {held && (
        <GlassButton size="sm" variant="ghost" className="mb-0.5" onClick={() => onChange(undefined)}>
          Keep the one held
        </GlassButton>
      )}
    </div>
  )
}

const MONTH_OPTIONS: Array<SelectOption<string>> = MONTHS_LONG.map((m, i) => ({ value: String(i + 1), label: m }))

/** The year end as a day and a month (no year: it comes round every year). */
export function YearEndField({ value, onChange, error }: { value: YearEnd | null; onChange: (v: YearEnd | null) => void; error?: string | null }): JSX.Element {
  const id = useId()
  const month = value?.month ?? null
  const days = month ? maxYearEndDay(month) : 31
  const dayOptions: Array<SelectOption<string>> = Array.from({ length: days }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))
  return (
    <Field label="Year end" optional hint="The day and month the accounting year ends" error={error} id={`${id}-day`}>
      <div className="flex gap-2">
        <Select
          className="w-24"
          aria-label="Year end: day"
          value={value ? String(value.day) : ''}
          placeholder="Day"
          options={dayOptions}
          onChange={(d) => onChange({ month: month ?? 3, day: Number(d) })}
        />
        <Select
          className="flex-1"
          aria-label="Year end: month"
          value={month ? String(month) : ''}
          placeholder="Month"
          options={MONTH_OPTIONS}
          onChange={(m) => {
            const mm = Number(m)
            const max = maxYearEndDay(mm)
            onChange({ month: mm, day: Math.min(value?.day ?? max, max) })
          }}
        />
        {value && (
          <GlassButton variant="ghost" size="md" iconOnly icon={X} aria-label="Clear the year end" onClick={() => onChange(null)} />
        )}
      </div>
    </Field>
  )
}

/** Choose a person: everyone who can sign in (from the list's filter choices). */
export function PersonSelect({
  label,
  value,
  onChange,
  people,
  emptyLabel = 'Nobody yet',
  hint,
  error,
  disabled
}: {
  label: string
  value: number | null
  onChange: (id: number | null) => void
  people: ReadonlyArray<{ id: number; name: string }>
  emptyLabel?: string
  hint?: string
  error?: string | null
  disabled?: boolean
}): JSX.Element {
  const options: Array<SelectOption<string>> = [{ value: 'none', label: emptyLabel }, ...people.map((p) => ({ value: String(p.id), label: p.name }))]
  return (
    <Field label={label} hint={hint} error={error}>
      <Select value={value === null ? 'none' : String(value)} onChange={(v) => onChange(v === 'none' ? null : Number(v))} options={options} disabled={disabled} />
    </Field>
  )
}

// ── The client picker ───────────────────────────────────────────────────────

/** A client the picker has chosen. */
export interface PickedClient {
  id: number
  name: string
  code: string
}

export interface ClientPickerViewProps {
  label: string
  /** The client chosen, shown with Change; null shows the search box. */
  value: PickedClient | null
  error?: string | null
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
  /** The search once typing has settled; the list shows only while it is not empty. */
  query: string
  /** The clients found for it. */
  rows: readonly PickerRow[]
  /** The result ↑ ↓ have reached. */
  active: number
  onActive: (index: number) => void
  onChoose: (client: PickerRow) => void
  /** Still looking, with nothing found yet. */
  searching: boolean
  /** What to type, and what is said when nothing matches, where it isn't clients that are looked for. */
  hint?: string
  noMatch?: (query: string) => string
}

/**
 * Finds another client by name, code, other name or reference (the same
 * search as Go to…). ↑ ↓ move through the results, Enter chooses.
 */
export function ClientPickerView({ label, value, error, hint = 'Type a name, code or reference', noMatch = (q) => `No client matches “${q}”.`, ...picker }: ClientPickerViewProps): JSX.Element {
  const { onClear, listId, text, onText, onKeyDown, inputRef, query, rows, active, onActive, onChoose, searching } = picker
  if (value) {
    return (
      <Field label={label} error={error}>
        <div className="flex items-center gap-2">
          <span className="field-control flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 text-sm text-fg">
            <span className="truncate font-medium">{value.name}</span>
            <Reference className="text-fg-muted">{value.code}</Reference>
          </span>
          <GlassButton size="sm" variant="ghost" onClick={onClear}>
            Change
          </GlassButton>
        </div>
      </Field>
    )
  }
  return (
    <Field label={label} error={error} hint={hint}>
      <div className="relative">
        <TextInput
          ref={inputRef}
          value={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows[active] ? `${listId}-${rows[active].id}` : undefined}
          leading={<Search size={15} aria-hidden />}
          autoComplete="off"
        />
        {query.length > 0 && (
          <ul id={listId} role="listbox" aria-label={`${label}: results`} className="glass-raised absolute inset-x-0 top-full z-20 mt-1.5 max-h-64 overflow-auto rounded-xl p-1">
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
                <span className="min-w-0">
                  <span className="block truncate font-medium">{r.name}</span>
                  {r.matchedOn && <span className="block truncate text-xs text-fg-muted">{r.matchedOn}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {r.noLonger && (
                    <GlassBadge size="sm" tone="neutral">
                      {r.noLonger}
                    </GlassBadge>
                  )}
                  <Reference className="text-xs text-fg-muted">{r.code}</Reference>
                </span>
              </li>
            ))}
            {rows.length === 0 && <li className="px-3 py-2 text-sm text-fg-muted">{searching ? 'Searching…' : noMatch(query)}</li>}
          </ul>
        )}
      </div>
    </Field>
  )
}
