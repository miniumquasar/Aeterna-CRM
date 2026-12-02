/**
 * Import corrections, the Left out tab (07 §4.2, §5): what each import left
 * out on purpose, as its batch recorded it, newest first. Each import that
 * left anything out is a card: when it was made and by whom, whether it has
 * been undone since, how many clients and sheets it left out, what leaving
 * the clients out also left out per register (the cascade, without the
 * clients' own rows), and which they are. **Import again** opens Import,
 * where the workbook is previewed without them left out: only what is
 * missing is added. "No imports yet" before the first import, and "Nothing
 * was left out" when every import took the whole workbook. Visual only: the
 * read and the way out are in useCorrections.ts (`useLeftOut`). Owned by
 * the import domain.
 */
import { FileSpreadsheet, ListX } from 'lucide-react'
import { EmptyState, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem } from '@renderer/components/ui'
import { formatCount, formatDateTime, plural } from '@renderer/lib/format'
import { useLeftOut, type LeftOutBatch } from './useCorrections'

export default function LeftOutTab(): JSX.Element {
  const l = useLeftOut()
  if (l.state === 'loading') return <Loading label="Reading what each import left out…" />
  if (l.state === 'error') return <LoadProblem title="What each import left out couldn’t be read" error={l.error} onRetry={l.retry} retrying={l.retrying} />
  if (l.imports === 0)
    return (
      <EmptyState
        size="sm"
        icon={FileSpreadsheet}
        title="No imports yet"
        body="Once the workbook is imported, anything you leave out of it on purpose is listed here."
        action={
          <GlassButton size="sm" variant="secondary" icon={FileSpreadsheet} onClick={l.importAgain} data-testid="left-out-open-import">
            Open Import
          </GlassButton>
        }
      />
    )
  if (l.batches.length === 0) return <EmptyState size="sm" icon={ListX} tone="success" title="Nothing was left out" body="Every import so far took the whole workbook." />
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" role="region" aria-label="Actions on what was left out" data-print="hide">
        <p className="max-w-3xl text-[13px] leading-5 text-fg-muted">Run the import again without them left out to bring them in: only what is missing is added, and nothing already in place changes.</p>
        <GlassButton size="sm" variant="primary" icon={FileSpreadsheet} className="ml-auto" onClick={l.importAgain} data-testid="left-out-import-again">
          Import again
        </GlassButton>
      </div>
      {l.batches.map((b) => (
        <BatchCard key={b.id} b={b} />
      ))}
    </div>
  )
}

/** One import's left-out clients and sheets, and what leaving the clients out also left out. */
function BatchCard({ b }: { b: LeftOutBatch }): JSX.Element {
  const counted = [b.clientKeys.length > 0 && plural(b.clientKeys.length, 'client'), b.sheets.length > 0 && plural(b.sheets.length, 'sheet')].filter(Boolean).join(' and ')
  return (
    <GlassCard
      title={b.fileName}
      subtitle={`Imported ${formatDateTime(b.committedAt)}${b.committedBy ? ` by ${b.committedBy}` : ''}`}
      actions={
        <GlassBadge size="sm" dot tone={b.undone ? 'neutral' : 'success'}>
          {b.undone ? 'Undone' : 'In place'}
        </GlassBadge>
      }
      padding="sm"
      data-testid={`left-out-batch-${b.id}`}
    >
      <p className="text-[13px] leading-5 text-fg-muted">
        {counted} left out
        {b.alsoRows > 0 ? `; this also left out ${plural(b.alsoRows, 'row that belongs', 'rows that belong')} to ${b.clientKeys.length === 1 ? 'that client' : 'those clients'}:` : '.'}
        {b.undone ? ' The import has been undone since, so nothing it brought in is in place.' : ''}
      </p>
      {b.also.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg">
          {b.also.map((c) => (
            <li key={c.table}>
              {c.label} <span className="tabular text-fg-muted">{formatCount(c.count)}</span>
            </li>
          ))}
        </ul>
      )}
      <dl className="mt-2 flex flex-col gap-1 text-[13px] leading-5">
        {b.clientKeys.length > 0 && (
          <div>
            <dt className="inline font-medium text-fg">Clients: </dt>
            <dd className="inline text-fg-muted">{b.clientKeys.join(', ')}</dd>
          </div>
        )}
        {b.sheets.length > 0 && (
          <div>
            <dt className="inline font-medium text-fg">Sheets, which were not read, so nothing on them was imported or checked: </dt>
            <dd className="inline text-fg-muted">{b.sheets.join(', ')}</dd>
          </div>
        )}
      </dl>
    </GlassCard>
  )
}
