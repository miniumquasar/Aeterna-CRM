/**
 * The import kit's drawn pieces: the words for a count, a file's size, an
 * import's standing and its totals, the issue and batch pills, the dry run's
 * report laid out in the order someone checking it needs it (each fold-out
 * section open or closed as it is told), and the list of earlier imports
 * with Undo. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * each takes what it shows as props and gives callbacks out; the kit's state
 * and actions are kept apart from these, and kit.tsx re-exports both, so the
 * Import screen, Settings → Import, the setup step and the data explorer
 * import from it unchanged. Owned by the import domain.
 *
 * The report draws no way anywhere itself: the host passes `heldAction` to
 * put one under each *Held for later* line (07 §4.3), so nothing here moves
 * to another screen. What a preview leaves out on purpose (07 §5) is drawn
 * near the top, as the Markdown has it: how many, what leaving the clients
 * out also leaves out, which they are, and how to bring them in.
 *
 *   <ImportReportView report={report} open={open} onToggle={onToggle} />
 *   <BatchListView batches={batches} emptyIcon={History} undoing={undoing} onUndo={onUndo} />
 */
import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight, History, RotateCcw, type LucideIcon } from 'lucide-react'
import { IMPORT_SEVERITY_LABELS, type ImportBatch, type ImportExclusion, type ImportIssueSeverity, type ImportLeftOut, type ImportReport } from '@shared/contracts/import'
import { Banner } from '@renderer/components/system/Banner'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassBadge, GlassTable, StatTile, type Column } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatDate, formatDateTime, plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'

export const n = (v: number): string => v.toLocaleString('en-GB')

export const sizeWords = (bytes: number): string => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

const SEVERITY_TONE: Record<ImportIssueSeverity, 'danger' | 'warning' | 'info'> = { error: 'danger', warning: 'warning', info: 'info' }

export function SeverityBadge({ severity }: { severity: ImportIssueSeverity }): JSX.Element {
  return (
    <GlassBadge tone={SEVERITY_TONE[severity]} dot size="sm">
      {IMPORT_SEVERITY_LABELS[severity]}
    </GlassBadge>
  )
}

export function BatchStatusBadge({ batch }: { batch: Pick<ImportBatch, 'status'> }): JSX.Element {
  return batch.status === 'committed' ? (
    <GlassBadge tone="success" dot size="sm">
      In place
    </GlassBadge>
  ) : (
    <GlassBadge tone="neutral" dot size="sm">
      Undone
    </GlassBadge>
  )
}

/** 'Imported 20 Oct 2026 by Pat Partner'. */
export function batchWords(b: ImportBatch): string {
  const who = b.committedBy ? ` by ${b.committedBy.name}` : ''
  if (b.status === 'undone') return `Imported ${formatDateTime(b.committedAt)}${who}, undone ${formatDateTime(b.undoneAt)}${b.undoneBy ? ` by ${b.undoneBy.name}` : ''}`
  return `Imported ${formatDateTime(b.committedAt)}${who}`
}

export function totalsWords(t: ImportBatch['totals']): string {
  return `${n(t.insert)} new, ${n(t.update)} changed, ${n(t.link)} linked, ${n(t.unchanged)} already the same${t.conflicts ? `, ${n(t.conflicts)} kept as they were` : ''}`
}

// ── A fold-out section of the report ────────────────────────────────────────

/** The report's fold-out sections, by name; which are open is the kit's state. */
export type ReportFold = 'tables' | 'insights' | 'issues' | 'conflicts' | 'dueDates' | 'excluded'

function Fold({ title, count, children, open, onToggle, testId }: { title: string; count?: number | string; children: ReactNode; open: boolean; onToggle: () => void; testId?: string }): JSX.Element {
  return (
    <section className="hairline rounded-xl border" data-testid={testId}>
      <button type="button" className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium text-fg hover:bg-surface-raised/40 rounded-xl" aria-expanded={open} onClick={onToggle}>
        {open ? <ChevronDown size={16} aria-hidden className="shrink-0 text-fg-muted" /> : <ChevronRight size={16} aria-hidden className="shrink-0 text-fg-muted" />}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {count !== undefined && <span className="tabular text-xs text-fg-muted">{typeof count === 'number' ? n(count) : count}</span>}
      </button>
      {open && <div className="hairline border-t px-4 py-3">{children}</div>}
    </section>
  )
}

interface TableRow {
  table: string
  label: string
  stats: ImportReport['tables'][number]['stats']
}

const tableColumns: Array<Column<TableRow>> = [
  { id: 'label', header: 'Register', cell: (r) => r.label, sortValue: (r) => r.label },
  { id: 'insert', header: 'New', align: 'end', width: '6rem', cell: (r) => <span className={cx('tabular', r.stats.insert ? 'text-fg' : 'text-fg-subtle')}>{n(r.stats.insert)}</span>, sortValue: (r) => r.stats.insert },
  { id: 'update', header: 'Changed', align: 'end', width: '6rem', cell: (r) => <span className={cx('tabular', r.stats.update ? 'text-fg' : 'text-fg-subtle')}>{n(r.stats.update)}</span>, sortValue: (r) => r.stats.update },
  { id: 'unchanged', header: 'Same', align: 'end', width: '6rem', hideBelow: 'md', cell: (r) => <span className={cx('tabular', r.stats.unchanged ? 'text-fg' : 'text-fg-subtle')}>{n(r.stats.unchanged)}</span>, sortValue: (r) => r.stats.unchanged },
  { id: 'link', header: 'Linked', align: 'end', width: '6rem', hideBelow: 'md', cell: (r) => <span className={cx('tabular', r.stats.link ? 'text-fg' : 'text-fg-subtle')}>{n(r.stats.link)}</span>, sortValue: (r) => r.stats.link },
  { id: 'conflicts', header: 'Kept as is', align: 'end', width: '7rem', cell: (r) => <span className={cx('tabular', r.stats.conflicts ? 'font-medium text-warning' : 'text-fg-subtle')}>{n(r.stats.conflicts)}</span>, sortValue: (r) => r.stats.conflicts }
]

const conflictColumns: Array<Column<ImportReport['conflicts'][number] & { i: number }>> = [
  { id: 'table', header: 'Register', width: '10rem', cell: (c) => c.tableLabel },
  { id: 'key', header: 'Row', width: '8rem', cell: (c) => <span className="ref-figures">{c.key}</span> },
  { id: 'column', header: 'Field', width: '10rem', cell: (c) => c.columnLabel },
  { id: 'crm', header: 'Here (kept)', cell: (c) => <span className="font-medium text-fg">{c.crm ?? '—'}</span> },
  { id: 'source', header: 'Workbook', cell: (c) => <span className="text-fg-muted">{c.source ?? '—'}</span> }
]

export interface ImportReportViewProps {
  report: ImportReport
  /** The fold-out sections open now. */
  open: ReadonlySet<ReportFold>
  /** Opens a closed section, or closes an open one. */
  onToggle: (fold: ReportFold) => void
  /**
   * Drawn under each *Held for later* line's *Loaded later*: the host's way
   * to where that line is dealt with (07 §4.3). *Left out* lines get none,
   * and without it the fold has no action.
   */
  heldAction?: (item: ImportExclusion) => ReactNode
}

/** The dry run's report, in the order someone checking it needs it. */
export function ImportReportView({ report, open, onToggle, heldAction }: ImportReportViewProps): JSX.Element {
  const t = report.totals
  const m = report.clientMatching
  const matched = m.linked + m.legacyRef + m.companyNumber + m.utr + m.name
  const how = [m.linked && `${n(m.linked)} from an earlier import`, m.legacyRef && `${n(m.legacyRef)} by workbook id or code`, m.companyNumber && `${n(m.companyNumber)} by company number`, m.utr && `${n(m.utr)} by UTR`, m.name && `${n(m.name)} by exact name`].filter(Boolean).join(', ')
  const tables = report.tables.filter((r) => r.stats.insert + r.stats.update + r.stats.unchanged + r.stats.link + r.stats.conflicts > 0)
  const fold = (name: ReportFold): { open: boolean; onToggle: () => void } => ({ open: open.has(name), onToggle: () => onToggle(name) })
  return (
    <div className="flex flex-col gap-4" data-testid="import-report">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatTile label="New records" value={n(t.insert)} tone={t.insert ? 'success' : 'neutral'} countUp={false} />
        <StatTile label="Changed" value={n(t.update)} tone={t.update ? 'accent' : 'neutral'} countUp={false} />
        <StatTile label="Already the same" value={n(t.unchanged)} countUp={false} />
        <StatTile label="Linked" value={n(t.link)} countUp={false} hint="Matched here for the first time" />
        <StatTile label="Kept as they are" value={n(t.conflicts)} tone={t.conflicts ? 'warning' : 'neutral'} countUp={false} hint={t.conflicts ? 'The value here wins' : undefined} />
        <StatTile label="Data issues" value={n(t.issues)} tone={report.issues.bySeverity.error ? 'danger' : t.issues ? 'warning' : 'neutral'} countUp={false} />
      </div>
      <p className="text-[13px] leading-5 text-fg-muted">
        Clients: {n(m.new)} new{matched ? `, ${n(matched)} matched to clients already here (${how})` : ''}. Read as {report.adapter.label} on {formatDate(report.today)} with deadline rules {report.rulesVersion}.
        {t.conflicts > 0 && ' Where a value here differs from the workbook, the value here is kept, and listed below.'}
      </p>

      <LeftOutOnPurpose leftOut={report.leftOut} />

      {report.warnings.length > 0 && (
        <Banner tone="warning" icon={History} label="Import warnings" title={plural(report.warnings.length, 'thing', 'things')} body={<ul className="list-disc pl-5">{report.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>} />
      )}

      <Fold title="What would change, register by register" count={tables.length} {...fold('tables')} testId="import-report-tables">
        <GlassTable caption="What would change, register by register" columns={tableColumns} rows={tables} rowKey={(r) => r.table} initialSort={null} stickyHeader={false} dense />
      </Fold>

      {report.insights.length > 0 && (
        <Fold title="Worth knowing" count={report.insights.length} {...fold('insights')}>
          <ul className="flex flex-col gap-2.5">
            {report.insights.map((x) => (
              <li key={x.title} className="text-sm">
                <span className="font-medium text-fg">{x.title}</span> <span className="tabular text-fg-muted">({n(x.count)})</span>
                <span className="block text-[13px] leading-5 text-fg-muted">{x.detail}</span>
              </li>
            ))}
          </ul>
        </Fold>
      )}

      {t.issues > 0 && (
        <Fold title="Data issues" count={`${n(report.issues.bySeverity.error)} need fixing · ${n(report.issues.bySeverity.warning)} worth a look · ${n(report.issues.bySeverity.info)} for information`} {...fold('issues')} testId="import-report-issues">
          <p className="mb-3 text-[13px] leading-5 text-fg-muted">These land in the data issue register after the import, to be worked through there. They don’t stop it.</p>
          <ul className="flex flex-col gap-2.5">
            {report.issues.byKind.map((g) => (
              <li key={`${g.kind}-${g.severity}`} className="text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-fg">{g.label}</span>
                  <span className="tabular text-fg-muted">{n(g.count)}</span>
                  <SeverityBadge severity={g.severity} />
                </span>
                {g.examples.length > 0 && <span className="block truncate text-[13px] leading-5 text-fg-muted">For example: {g.examples.join('; ')}</span>}
              </li>
            ))}
          </ul>
        </Fold>
      )}

      {report.conflicts.length > 0 && (
        <Fold title="Values kept as they are here" count={t.conflicts} {...fold('conflicts')} testId="import-report-conflicts">
          <GlassTable caption="Values kept as they are here" columns={conflictColumns} rows={report.conflicts.slice(0, 50).map((c, i) => ({ ...c, i }))} rowKey={(c) => c.i} initialSort={null} stickyHeader={false} dense />
          {report.conflicts.length > 50 && <p className="mt-2 text-[13px] text-fg-muted">The first 50 are shown; the saved report lists {n(Math.min(t.conflicts, 200))}.</p>}
        </Fold>
      )}

      {report.dueDates.length > 0 && (
        <Fold title="Due dates" count={report.dueDates.length} {...fold('dueDates')}>
          <p className="mb-2 text-[13px] leading-5 text-fg-muted">Each deadline’s due date comes from the workbook where it gives one, and from the statutory rules where it doesn’t. Where the two differ, the workbook’s date is kept and the difference is listed under Data issues.</p>
          <ul className="flex flex-col gap-1 text-sm text-fg">
            {report.dueDates.map((d) => (
              <li key={d.kind}>
                {d.label}: {n(d.sourceMatchesRule + d.sourceOnly + d.sourceDiffersFromRule)} from the workbook, {n(d.rule)} from the rules
                {d.sourceDiffersFromRule > 0 && <span className="font-medium text-warning">, {n(d.sourceDiffersFromRule)} where the workbook differs</span>}
                {d.none > 0 && <span className="text-fg-muted">, {n(d.none)} with neither</span>}
              </li>
            ))}
          </ul>
        </Fold>
      )}

      <Fold title="Not imported, and why" count={report.excluded.length} {...fold('excluded')} testId="import-report-excluded">
        <ExclusionGroup title="Held for later" items={report.excluded.filter((x) => x.later)} action={heldAction} testId="import-report-held" />
        <ExclusionGroup title="Left out" items={report.excluded.filter((x) => !x.later)} testId="import-report-left-out" />
      </Fold>
    </div>
  )
}

/**
 * *Left out on purpose* (07 §5): how many clients and sheets the preview
 * leaves out, what leaving the clients out also leaves out per register (the
 * cascade, without the clients' own rows), which they are, and how to bring
 * them in. Nothing when nothing is left out. Visual only.
 */
function LeftOutOnPurpose({ leftOut }: { leftOut: ImportLeftOut }): JSX.Element | null {
  const { clientKeys, sheets } = leftOut
  if (clientKeys.length === 0 && sheets.length === 0) return null
  const also = leftOut.cascade.filter((c) => c.table !== 'clients' && c.count > 0)
  const rows = also.reduce((sum, c) => sum + c.count, 0)
  const counted = [clientKeys.length > 0 && plural(clientKeys.length, 'client'), sheets.length > 0 && plural(sheets.length, 'sheet')].filter(Boolean).join(' and ')
  return (
    <section className="hairline rounded-xl border px-4 py-3" aria-label="Left out on purpose" data-testid="import-report-left-out-on-purpose">
      <h4 className="text-sm font-semibold text-fg">Left out on purpose</h4>
      <p className="mt-1 text-[13px] leading-5 text-fg-muted">
        {counted} left out
        {rows > 0 ? `; this also leaves out ${plural(rows, 'row that belongs', 'rows that belong')} to ${clientKeys.length === 1 ? 'that client' : 'those clients'}:` : '.'}
      </p>
      {also.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg">
          {also.map((c) => (
            <li key={c.table}>
              {c.label} <span className="tabular text-fg-muted">{n(c.count)}</span>
            </li>
          ))}
        </ul>
      )}
      <dl className="mt-2 flex flex-col gap-1 text-[13px] leading-5">
        {clientKeys.length > 0 && (
          <div>
            <dt className="inline font-medium text-fg">Clients: </dt>
            <dd className="inline text-fg-muted">{clientKeys.join(', ')}</dd>
          </div>
        )}
        {sheets.length > 0 && (
          <div>
            <dt className="inline font-medium text-fg">Sheets, which are not read, so nothing on them is imported or checked: </dt>
            <dd className="inline text-fg-muted">{sheets.join(', ')}</dd>
          </div>
        )}
      </dl>
      <p className="mt-2 text-[13px] leading-5 text-fg-muted">Run the import again without them to bring them in: only what is missing is added.</p>
    </section>
  )
}

/** One group of the report's exclusions: what comes in later (with where, and the host's action), or what stays out (P3.111b). Visual only. */
function ExclusionGroup({ title, items, action, testId }: { title: string; items: ImportExclusion[]; action?: (item: ImportExclusion) => ReactNode; testId: string }): JSX.Element | null {
  if (items.length === 0) return null
  return (
    <section className="mt-3 first:mt-0" data-testid={testId}>
      <h4 className="mb-1.5 text-[13px] font-semibold text-fg">{title}</h4>
      <ul className="flex flex-col gap-2 text-sm">
        {items.map((x) => (
          <li key={x.what}>
            <span className="font-medium text-fg">{x.what}</span> <span className="tabular text-fg-muted">({n(x.count)})</span>
            <span className="block text-[13px] leading-5 text-fg-muted">{x.reason}</span>
            {x.later && <span className="block text-[13px] leading-5 text-fg-muted">Loaded later: {x.later}</span>}
            {action && <div className="mt-1.5">{action(x)}</div>}
          </li>
        ))}
      </ul>
    </section>
  )
}

// ── Earlier imports ─────────────────────────────────────────────────────────

export interface BatchListViewProps {
  batches: ImportBatch[]
  emptyIcon: LucideIcon
  /** The three newest only (Settings → Import), where the Import screen lists up to 50. */
  compact?: boolean
  /** An undo is under way. */
  undoing: boolean
  /** Asks first, then undoes that import. */
  onUndo: (batch: ImportBatch) => void
}

/** The imports made, newest first, with Undo on the most recent one still in place (partners). */
export function BatchListView({ batches, emptyIcon, compact = false, undoing, onUndo }: BatchListViewProps): JSX.Element {
  if (batches.length === 0) return <QuietEmpty icon={emptyIcon} title="No imports yet" body="Once the master workbook has been imported, each import is listed here and the most recent one can be undone." />
  return (
    <ul className="hairline divide-y">
      {batches.slice(0, compact ? 3 : 50).map((b) => (
        <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm" data-testid={`import-batch-${b.id}`}>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-fg" title={b.fileName}>
              {b.fileName} <span className="font-normal text-fg-muted">· {sizeWords(b.fileSize)}</span>
            </span>
            <span className="block text-[13px] leading-5 text-fg-muted">
              {batchWords(b)}. {totalsWords(b.totals)}.
            </span>
          </span>
          <BatchStatusBadge batch={b} />
          {b.canUndo && (
            <WriteButton size="sm" variant="secondary" icon={RotateCcw} loading={undoing} onClick={() => onUndo(b)} data-testid="import-undo">
              Undo
            </WriteButton>
          )}
        </li>
      ))}
    </ul>
  )
}
