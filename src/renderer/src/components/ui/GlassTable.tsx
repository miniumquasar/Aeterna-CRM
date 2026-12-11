/**
 * A table on glass: sortable columns, row click, sticky frosted header,
 * keyboard row navigation (↑ ↓ Home End, Enter opens), optional tick-box
 * selection, an optional highlighted row (the one a link points at, brought
 * into view), and an empty state when there are no rows. Figures are
 * tabular, so columns of money and dates line up; rows follow Settings →
 * Appearance → Density (44px Comfortable, 32px Compact). The sort and the
 * focused row live in useGlassTable (lib/design/glassTable.ts).
 */
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { cx } from '../../lib/cx'
import { useGlassTable } from '../../lib/design/glassTable'
import { isMac } from '../../lib/platform'
import { Checkbox } from './Checkbox'
import { Loading } from './Loading'

export type SortDirection = 'asc' | 'desc'
export interface SortState {
  columnId: string
  direction: SortDirection
}

/**
 * @prop id         Unique within the table.
 * @prop header     The column heading.
 * @prop cell       What a row shows in this column.
 * @prop sortValue  Makes the column sortable by this value (text sorts in UK order, numbers numerically, null last).
 * @prop align      'start' (default), 'end' (numbers, money) or 'center'.
 * @prop width      A CSS width for the column ('8rem', '20%').
 * @prop hideBelow  Hide the column on narrow windows: 'md' | 'lg' | 'xl'.
 */
export interface Column<T> {
  id: string
  header: ReactNode
  cell: (row: T) => ReactNode
  sortValue?: (row: T) => string | number | null | undefined
  align?: 'start' | 'end' | 'center'
  width?: string
  hideBelow?: 'md' | 'lg' | 'xl'
}

export type RowKey = string | number

/**
 * @prop caption           What the table holds; read by screen readers (shown when `showCaption`).
 * @prop columns, rows     The data.
 * @prop rowKey            A stable key per row.
 * @prop onRowClick        Makes rows open something (click, or Enter on the focused row).
 * @prop rowLabel          The accessible name of a row's action: (row) => `Open ${row.name}`.
 * @prop sort / onSortChange   Controlled sorting; or `initialSort` for the table to keep its own.
 * @prop selectedKeys / onSelectionChange   Turns on tick boxes for bulk actions.
 * @prop highlightKey      The row a link points at (the record a data issue concerns): drawn with the focus tint
 *                         and bar, marked `aria-current`, and brought into view as it is first drawn.
 * @prop empty             Shown instead of the body when there are no rows (an EmptyState).
 * @prop loading           Shows Loading in the body.
 * @prop stickyHeader      Default true. The header sticks while the table scrolls in its own box, so give the
 *                         table a `maxHeight`; a scrolling parent (the main panel) doesn't hold it.
 * @prop dense             Tighter rows (Compact, whatever the density setting).
 */
export interface GlassTableProps<T> {
  caption: string
  showCaption?: boolean
  columns: readonly Column<T>[]
  rows: readonly T[]
  rowKey: (row: T) => RowKey
  onRowClick?: (row: T) => void
  rowLabel?: (row: T) => string
  sort?: SortState | null
  onSortChange?: (sort: SortState | null) => void
  initialSort?: SortState | null
  selectedKeys?: ReadonlySet<RowKey>
  onSelectionChange?: (keys: Set<RowKey>) => void
  highlightKey?: RowKey
  empty?: ReactNode
  loading?: boolean
  stickyHeader?: boolean
  maxHeight?: string
  dense?: boolean
  className?: string
}

const HIDE: Record<NonNullable<Column<unknown>['hideBelow']>, string> = { md: 'hidden md:table-cell', lg: 'hidden lg:table-cell', xl: 'hidden xl:table-cell' }
const ALIGN = { start: 'text-left', end: 'text-right', center: 'text-center' } as const

/**
 * Brings the highlighted row into view. The callback is the same function on
 * every render, so React calls it only as the row is drawn (or becomes the
 * highlighted one), not again on each re-render or re-sort.
 */
function bringIntoView(row: HTMLTableRowElement | null): void {
  row?.scrollIntoView?.({ block: 'center' })
}

export function GlassTable<T>({
  caption,
  showCaption = false,
  columns,
  rows,
  rowKey,
  onRowClick,
  rowLabel,
  sort: controlledSort,
  onSortChange,
  initialSort = null,
  selectedKeys,
  onSelectionChange,
  highlightKey,
  empty,
  loading = false,
  stickyHeader = true,
  maxHeight,
  dense = false,
  className
}: GlassTableProps<T>): JSX.Element {
  const { sort, sorted, setSort, body, activeIndex, onRowFocus, onRowKey, toggle } = useGlassTable({
    rows,
    columns,
    rowKey,
    sort: controlledSort,
    onSortChange,
    initialSort,
    selectedKeys,
    onSelectionChange,
    onRowClick
  })
  const selectable = selectedKeys !== undefined && onSelectionChange !== undefined

  const allKeys = sorted.map(rowKey)
  const selectedCount = selectable ? allKeys.filter((k) => selectedKeys.has(k)).length : 0
  const cellPad = dense ? 'px-3 py-1' : 'px-4 py-1.5'
  // Presenting mode (P9.74m, M-031): on a Mac each row is marked private, so it is blurred while presenting unless it
  // sits inside data-presenting-show (the client file, P9.74n). Off a Mac nothing is marked.
  const privateRow = isMac() ? '' : undefined
  const rowHeight = dense ? 'h-8' : 'h-row'
  const headerCell = cx('border-b hairline', stickyHeader && 'glass-header sticky top-0 z-10')

  return (
    // The frame draws the glass and its shadow; the box inside it scrolls. A sticky header's frosted
    // cells are drawn on their own layer, which a rounded overflow clip doesn't reach, so the scroller
    // clips with a rounded clip-path (15px: the frame's 16px corner less its border), off in print. On
    // the frame itself the clip-path would cut its shadow.
    <div className={cx('glass rounded-2xl', className)} data-print-flow>
      <div className="overflow-auto [clip-path:inset(0_round_15px)] print:[clip-path:none]" style={maxHeight ? { maxHeight } : undefined} data-print-flow>
        <table className="tabular w-full border-separate border-spacing-0 text-sm">
          <caption className={showCaption ? 'px-4 pb-2 pt-3.5 text-left text-[13px] font-semibold text-fg' : 'sr-only'}>{caption}</caption>
          <thead>
            <tr>
              {selectable && (
                <th scope="col" className={cx('w-11', headerCell, cellPad)}>
                  <Checkbox
                    checked={sorted.length > 0 && selectedCount === sorted.length}
                    indeterminate={selectedCount > 0 && selectedCount < sorted.length}
                    onChange={(on) => onSelectionChange(on ? new Set([...selectedKeys, ...allKeys]) : new Set([...selectedKeys].filter((k) => !allKeys.includes(k))))}
                    aria-label={selectedCount === sorted.length ? 'Untick every row' : 'Tick every row'}
                  />
                </th>
              )}
              {columns.map((c) => {
                const active = sort?.columnId === c.id
                const ariaSort = active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : c.sortValue ? 'none' : undefined
                const SortIcon = active ? (sort.direction === 'asc' ? ArrowUp : ArrowDown) : ChevronsUpDown
                return (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={ariaSort}
                    style={c.width ? { width: c.width } : undefined}
                    className={cx(
                      'h-10 whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted',
                      headerCell,
                      cellPad,
                      ALIGN[c.align ?? 'start'],
                      c.hideBelow && HIDE[c.hideBelow]
                    )}
                  >
                    {c.sortValue ? (
                      <button
                        type="button"
                        onClick={() => setSort(c.id)}
                        className={cx(
                          'group/sort -mx-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 uppercase tracking-[0.08em] transition-colors hover:text-fg',
                          active && 'text-fg',
                          c.align === 'end' && 'flex-row-reverse'
                        )}
                      >
                        {c.header}
                        <SortIcon size={13} aria-hidden className={cx('transition-opacity', active ? 'text-accent-text opacity-100' : 'opacity-40 group-hover/sort:opacity-80')} />
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody ref={body}>
            {loading ? (
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0)} className="p-8">
                  <Loading label={`Loading ${caption.charAt(0).toLowerCase()}${caption.slice(1)}…`} />
                </td>
              </tr>
            ) : sorted.length === 0 ? (
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0)} className="p-6">
                  {empty ?? <p className="py-4 text-center text-sm text-fg-muted">Nothing to show here yet.</p>}
                </td>
              </tr>
            ) : (
              sorted.map((row, index) => {
                const key = rowKey(row)
                const selected = selectable && selectedKeys.has(key)
                const highlighted = highlightKey !== undefined && key === highlightKey
                return (
                  <tr
                    key={key}
                    ref={highlighted ? bringIntoView : undefined}
                    data-row
                    data-private={privateRow}
                    tabIndex={index === activeIndex ? 0 : -1}
                    aria-selected={selectable ? selected : undefined}
                    aria-current={highlighted ? 'true' : undefined}
                    aria-label={onRowClick && rowLabel ? rowLabel(row) : undefined}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    onKeyDown={(e) => onRowKey(e, row, index)}
                    onFocus={() => onRowFocus(index)}
                    data-selected={selected || undefined}
                    data-highlighted={highlighted || undefined}
                    className={cx(
                      'group outline-none transition-colors duration-150',
                      onRowClick && 'cursor-pointer',
                      'hover:bg-fg/[0.035]',
                      // Focus, selection and the highlighted row: the accent tint and a 3px bar on the first cell (rows can't draw shadows).
                      'focus-visible:bg-accent-soft [&:focus-visible>td:first-child]:shadow-[inset_3px_0_0_0_rgb(var(--focus))]',
                      (selected || highlighted) && 'bg-accent-soft [&>td:first-child]:shadow-[inset_3px_0_0_0_rgb(var(--focus))]'
                    )}
                  >
                    {selectable && (
                      <td className={cx('border-b hairline group-last:border-b-0', rowHeight, cellPad)} onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={selected} onChange={() => toggle(key)} aria-label={rowLabel ? `Tick: ${rowLabel(row)}` : 'Tick this row'} />
                      </td>
                    )}
                    {columns.map((c) => (
                      <td key={c.id} className={cx('border-b hairline text-fg group-last:border-b-0', rowHeight, cellPad, ALIGN[c.align ?? 'start'], c.hideBelow && HIDE[c.hideBelow])}>
                        {c.cell(row)}
                      </td>
                    ))}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
