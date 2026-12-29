/**
 * The Licence Desk's list (docs/04_TRD.md §12.9): the register as a table,
 * newest first, with a box to find a firm or a number and, on a licence's
 * row, Renew, Send again and Withdraw. A presenter: the rows come in as
 * props and every press goes out through a callback.
 */
import type { LicenceList, LicenceRow, RowState } from '../../contract'

export interface LicencesProps {
  /** Null while the register is being read. */
  list: LicenceList | null
  filter: string
  onFilter(text: string): void
  onRenew(row: LicenceRow): void
  onShow(row: LicenceRow): void
  onWithdraw(row: LicenceRow): void
  /** From an empty register: to the page that issues the first licence. */
  onNew(): void
}

const STATE: Record<RowState, string> = { current: 'Current', 'starts-later': 'Starts later', ended: 'Ended', withdrawn: 'Withdrawn' }

/** The rows whose number, firm or reference holds the text typed, whatever its case. */
export function matching(rows: readonly LicenceRow[], filter: string): readonly LicenceRow[] {
  const wanted = filter.trim().toLocaleLowerCase('en-GB')
  if (!wanted) return rows
  return rows.filter((row) => [row.label, row.firm, row.reference ?? ''].some((text) => text.toLocaleLowerCase('en-GB').includes(wanted)))
}

function Row({ row, onRenew, onShow, onWithdraw }: { row: LicenceRow } & Pick<LicencesProps, 'onRenew' | 'onShow' | 'onWithdraw'>): JSX.Element {
  const named = `${row.label}, ${row.firm}`
  return (
    <tr className={row.state === 'withdrawn' ? 'withdrawn' : undefined}>
      <td className="mono">{row.label}</td>
      <th scope="row">{row.firm}</th>
      <td className="covers">{row.covers}</td>
      <td className="mono">{row.machineCode ?? 'Any'}</td>
      <td>{row.reference ?? ''}</td>
      <td>{row.state ? <span className={`state ${row.state}`}>{row.withdrawn ? `Withdrawn: ${row.withdrawn}` : STATE[row.state]}</span> : null}</td>
      <td className="row-actions">
        {row.kind === 'licence' ? (
          <>
            {row.state === 'withdrawn' ? null : (
              <button type="button" className="button small" aria-label={`Renew ${named}`} onClick={() => onRenew(row)}>
                Renew
              </button>
            )}
            <button type="button" className="button small" aria-label={`Send ${named} again`} onClick={() => onShow(row)}>
              Send again
            </button>
            {row.state === 'withdrawn' ? null : (
              <button type="button" className="button small" aria-label={`Withdraw ${named}`} onClick={() => onWithdraw(row)}>
                Withdraw
              </button>
            )}
          </>
        ) : null}
      </td>
    </tr>
  )
}

export function LicencesView({ list, filter, onFilter, onRenew, onShow, onWithdraw, onNew }: LicencesProps): JSX.Element {
  const heading = <h1 id="page-title">Licences</h1>
  if (!list) {
    return (
      <section className="page" aria-labelledby="page-title">
        {heading}
        <p className="lead">Reading the register…</p>
      </section>
    )
  }
  if (!list.ok) {
    return (
      <section className="page" aria-labelledby="page-title">
        {heading}
        <div className="result refused" role="alert">
          <h2>The register can’t be trusted</h2>
          <p className="lines">{list.error}</p>
          <p className="lines">Nothing can be issued until register.jsonl in the licensing folder is put back from a backup.</p>
        </div>
      </section>
    )
  }
  if (!list.rows.length) {
    return (
      <section className="page" aria-labelledby="page-title">
        {heading}
        <p className="lead">No licence has been issued from this folder yet.</p>
        <div className="actions">
          <button type="button" className="button primary" onClick={onNew}>
            Issue the first licence
          </button>
        </div>
      </section>
    )
  }
  const rows = matching(list.rows, filter)
  return (
    <section className="page wide" aria-labelledby="page-title">
      {heading}
      <div className="field find">
        <label htmlFor="licences-find">Find a firm, a number or a reference</label>
        <input id="licences-find" type="search" value={filter} spellCheck={false} autoComplete="off" onChange={(event) => onFilter(event.target.value)} />
      </div>
      {rows.length ? (
        <table>
          <caption>Everything issued from this folder, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Number</th>
              <th scope="col">Firm</th>
              <th scope="col">Covers</th>
              <th scope="col">Computer</th>
              <th scope="col">Reference</th>
              <th scope="col">State</th>
              <th scope="col">
                <span className="visually-hidden">What to do</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Row key={row.id} row={row} onRenew={onRenew} onShow={onShow} onWithdraw={onWithdraw} />
            ))}
          </tbody>
        </table>
      ) : (
        <p className="lead" role="status">
          Nothing issued matches “{filter.trim()}”.
        </p>
      )}
    </section>
  )
}
