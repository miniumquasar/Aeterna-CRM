import type { RegisterColumn, RegisterPage, RegisterValue } from '@shared/types'
import { formatPence, penceToPounds } from '@shared/money'

/** Money arrives in whole pence and is shown in pounds. */
const display = (v: RegisterValue, treatment: RegisterColumn['treatment']): JSX.Element | string =>
  v === null ? <span className="text-white/55">—</span>
    : treatment === 'money' && typeof v === 'number' ? formatPence(v)
    : typeof v === 'number' ? v.toLocaleString('en-GB') : v

/** One page of a register: sortable headers, client codes that open the client, older columns dimmed. */
export function RegisterTable({
  page,
  sort,
  onSort,
  onOpenClient
}: {
  page: RegisterPage
  sort?: { column: string; direction: 'asc' | 'desc' }
  onSort?: (column: string) => void
  onOpenClient?: (clientRef: string) => void
}): JSX.Element {
  const clientIndex = page.clientColumn ? page.columns.findIndex((c) => c.name === page.clientColumn) : -1
  if (page.rows.length === 0) return <p className="text-sm text-white/60">No rows.</p>
  return (
    <div className="max-h-[32rem] overflow-auto rounded-xl border border-white/10">
      <table className="min-w-full text-left text-sm">
        <thead className="sticky top-0 z-10 bg-[#0b0f17]/90 text-xs text-white/50 backdrop-blur">
          <tr>
            {page.columns.map((c) => (
              <th
                key={c.name}
                scope="col"
                className="whitespace-nowrap px-3 py-2 font-normal"
                aria-sort={sort?.column === c.name ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
              >
                {onSort && (c.treatment === 'shown' || c.treatment === 'money') ? (
                  <button type="button" className="hover:text-white/80" onClick={() => onSort(c.name)}>
                    {c.label}
                    {sort?.column === c.name ? (sort.direction === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                ) : (
                  c.label
                )}
                {c.supersededBy && (
                  <span title={`Older column: this information now lives in ${c.supersededBy}`} className="ml-1.5 rounded border border-white/15 px-1 text-[10px] text-white/60">
                    older
                  </span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {page.rows.map((row, i) => (
            <tr key={i} className="hover:bg-white/[0.03]">
              {row.map((v, j) => (
                <td
                  key={j}
                  title={v === null ? undefined : page.columns[j].treatment === 'money' && typeof v === 'number' ? formatPence(v) : String(v)}
                  className={`max-w-[18rem] truncate whitespace-nowrap px-3 py-1.5 ${page.columns[j].supersededBy ? 'text-white/60' : 'text-white/80'} ${page.columns[j].treatment === 'masked' ? 'font-mono' : ''} ${page.columns[j].treatment === 'money' ? 'text-right tabular-nums' : ''}`}
                >
                  {j === clientIndex && v !== null && onOpenClient ? (
                    <button type="button" className="font-mono hover:underline" onClick={() => onOpenClient(String(v))}>
                      {String(v)}
                    </button>
                  ) : (
                    display(v, page.columns[j].treatment)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Tab-separated copy of a page, with the column labels as the first line. Money is copied in pounds (1250.00). */
export const pageAsTsv = (page: RegisterPage): string =>
  [page.columns.map((c) => c.label), ...page.rows.map((r) => r.map((v, j) =>
    v === null ? '' : page.columns[j].treatment === 'money' && typeof v === 'number' ? penceToPounds(v) : String(v).replace(/[\t\r\n]+/g, ' ')))]
    .map((line) => line.join('\t'))
    .join('\n')
