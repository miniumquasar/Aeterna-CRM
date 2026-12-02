/**
 * The table's sort and row focus (docs/03_UI_Spec.md §7.1: a design-system
 * primitive's ephemeral state and effects live in its hook under
 * lib/design/, and the primitive calls it as its own container).
 * `components/ui/GlassTable.tsx` draws the table from what useGlassTable
 * returns; Column, SortState and RowKey stay there and come here as types.
 *
 * The table keeps its own sort (from `initialSort`) when the caller doesn't
 * control it; a sortable heading cycles ascending, descending, none, and
 * tells `onSortChange`. Text sorts in UK order and numbers numerically, with
 * empty values after the rest. One row at a time is in the Tab order (roving
 * `tabIndex`): ↑ ↓ Home End move it, Enter opens the row, Space ticks it.
 */
import { useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { Column, RowKey, SortState } from '../../components/ui/GlassTable'

export interface GlassTableOptions<T> {
  rows: readonly T[]
  columns: readonly Column<T>[]
  rowKey: (row: T) => RowKey
  /** The caller's sort, when it controls it (undefined: the table keeps its own). */
  sort: SortState | null | undefined
  onSortChange?: (sort: SortState | null) => void
  /** Where the table's own sort starts. */
  initialSort: SortState | null
  selectedKeys?: ReadonlySet<RowKey>
  onSelectionChange?: (keys: Set<RowKey>) => void
  onRowClick?: (row: T) => void
}

export interface GlassTableParts<T> {
  /** The sort in force: the caller's, else the table's own. */
  sort: SortState | null
  /** The rows in that order. */
  sorted: readonly T[]
  /** A sortable heading's press: ascending, then descending, then none. */
  setSort: (columnId: string) => void
  /** The table body, whose rows take focus. */
  body: RefObject<HTMLTableSectionElement>
  /** The row in the Tab order. */
  activeIndex: number
  /** Remembers the row that took focus. */
  onRowFocus: (index: number) => void
  /** A row's keys: ↑ ↓ Home End, Enter, Space. */
  onRowKey: (event: KeyboardEvent<HTMLTableRowElement>, row: T, index: number) => void
  /** Ticks or unticks a row. */
  toggle: (key: RowKey) => void
}

const collator = new Intl.Collator('en-GB', { numeric: true, sensitivity: 'base' })

function compare(a: string | number | null | undefined, b: string | number | null | undefined): number {
  const aEmpty = a === null || a === undefined || a === ''
  const bEmpty = b === null || b === undefined || b === ''
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return collator.compare(String(a), String(b))
}

export function useGlassTable<T>({
  rows,
  columns,
  rowKey,
  sort: controlledSort,
  onSortChange,
  initialSort,
  selectedKeys,
  onSelectionChange,
  onRowClick
}: GlassTableOptions<T>): GlassTableParts<T> {
  const [ownSort, setOwnSort] = useState<SortState | null>(initialSort)
  const sort = controlledSort !== undefined ? controlledSort : ownSort
  const [focusIndex, setFocusIndex] = useState(0)
  const body = useRef<HTMLTableSectionElement>(null)
  const selectable = selectedKeys !== undefined && onSelectionChange !== undefined

  const sorted = useMemo(() => {
    if (!sort) return rows
    const column = columns.find((c) => c.id === sort.columnId)
    if (!column?.sortValue) return rows
    const value = column.sortValue
    const out = [...rows].sort((a, b) => compare(value(a), value(b)))
    return sort.direction === 'desc' ? out.reverse() : out
  }, [rows, columns, sort])

  const setSort = (columnId: string): void => {
    const next: SortState | null =
      sort?.columnId !== columnId ? { columnId, direction: 'asc' } : sort.direction === 'asc' ? { columnId, direction: 'desc' } : null
    if (onSortChange) onSortChange(next)
    if (controlledSort === undefined) setOwnSort(next)
  }

  const focusRow = (index: number): void => {
    const clamped = Math.max(0, Math.min(sorted.length - 1, index))
    setFocusIndex(clamped)
    body.current?.querySelectorAll<HTMLTableRowElement>('tr[data-row]')[clamped]?.focus()
  }

  const onRowKey = (event: KeyboardEvent<HTMLTableRowElement>, row: T, index: number): void => {
    if (event.target !== event.currentTarget) return
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        focusRow(index + 1)
        break
      case 'ArrowUp':
        event.preventDefault()
        focusRow(index - 1)
        break
      case 'Home':
        event.preventDefault()
        focusRow(0)
        break
      case 'End':
        event.preventDefault()
        focusRow(sorted.length - 1)
        break
      case 'Enter':
        if (onRowClick) {
          event.preventDefault()
          onRowClick(row)
        }
        break
      case ' ':
        if (selectable) {
          event.preventDefault()
          toggle(rowKey(row))
        }
        break
    }
  }

  const toggle = (key: RowKey): void => {
    if (!selectable) return
    const next = new Set(selectedKeys)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    onSelectionChange(next)
  }

  const activeIndex = Math.min(focusIndex, Math.max(0, sorted.length - 1))

  return { sort, sorted, setSort, body, activeIndex, onRowFocus: setFocusIndex, onRowKey, toggle }
}
