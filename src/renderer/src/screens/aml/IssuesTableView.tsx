/**
 * The data issues table the Data issues screen and the client file's Issues
 * tab share, drawn: severity, the issue, its kind, the client and record it
 * concerns, when it was last seen and its status, with tick boxes; the bulk
 * bar over the ticked issues; and the dialog that asks why issues are
 * waived. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): what
 * they show and do comes from useIssuesTable.ts through IssuesTable.tsx.
 * Owned by the aml domain.
 */
import type { ReactNode } from 'react'
import { CircleCheck, RotateCcw, SearchX, Timer, X } from 'lucide-react'
import type { DataIssue } from '@shared/contracts/aml'
import { ISSUE_SEVERITY_RANK, issueRecordLines } from '@shared/domain/aml'
import { EmptyState, Field, GlassButton, GlassModal, GlassTable, Reference, TextArea, type Column, type RowKey } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate, plural } from '@renderer/lib/format'
import { IssueStatusBadge, SeverityBadge } from './kit'
import type { IssuesBulkBarState, WaiveDialogState } from './useIssuesTable'

export interface WaiveDialogViewProps {
  count: number
  pending: boolean
  onClose: () => void
  dialog: WaiveDialogState
}

/** Asks why the chosen issues aren't a problem. */
export function WaiveDialogView({ count, pending, onClose, dialog }: WaiveDialogViewProps): JSX.Element {
  return (
    <GlassModal
      open
      onClose={pending ? () => undefined : onClose}
      title={count === 1 ? 'Waive this issue?' : `Waive ${count} issues?`}
      description="A waived issue stays in the register with your reason, and isn’t raised again while it stands."
      size="sm"
      closeOnBackdrop={false}
      onSubmit={dialog.submit}
      footer={
        <>
          <GlassButton variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={pending} data-testid="issues-waive-confirm">
            Waive
          </WriteButton>
        </>
      }
    >
      <Field label="Why it isn’t a problem" required error={dialog.error}>
        <TextArea value={dialog.reason} onChange={(e) => dialog.setReason(e.target.value)} rows={3} maxLength={500} autoFocus placeholder="HMRC confirmed the reference by letter." />
      </Field>
    </GlassModal>
  )
}

export interface BulkBarViewProps {
  bar: IssuesBulkBarState
  pending: boolean
  onClear: () => void
  /** The Waive… dialog, while it is open. */
  waiveDialog: ReactNode
}

/** The actions on the ticked issues; nothing while none is ticked. */
export function BulkBarView({ bar, pending, onClear, waiveDialog }: BulkBarViewProps): JSX.Element | null {
  if (bar.count === 0) return null
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-surface-raised px-3 py-2 shadow-sm ring-1 ring-[color:var(--hairline)]" role="region" aria-label="Actions on the ticked issues" data-print="hide">
      <span className="text-sm font-medium text-fg">{plural(bar.count, 'issue')} ticked</span>
      <span className="mx-1 h-5 w-px bg-[color:var(--hairline)]" aria-hidden />
      <WriteButton size="sm" variant="secondary" icon={Timer} loading={pending} onClick={bar.markInProgress}>
        Mark in progress
      </WriteButton>
      <WriteButton size="sm" variant="primary" icon={CircleCheck} loading={pending} onClick={bar.markResolved} data-testid="issues-bulk-resolve">
        Mark resolved
      </WriteButton>
      <WriteButton size="sm" variant="secondary" onClick={bar.openWaive} disabled={pending}>
        Waive…
      </WriteButton>
      <WriteButton size="sm" variant="ghost" icon={RotateCcw} loading={pending} onClick={bar.reopen}>
        Reopen
      </WriteButton>
      <GlassButton size="sm" variant="ghost" icon={X} onClick={onClear} className="ml-auto">
        Clear
      </GlassButton>
      {bar.waiving && waiveDialog}
    </div>
  )
}

export interface IssuesTableProps {
  rows: readonly DataIssue[]
  loading: boolean
  selected: ReadonlySet<RowKey>
  onSelectionChange: (keys: Set<RowKey>) => void
  onOpen: (issue: DataIssue) => void
  /** Show the client column (off on a client's own tab). */
  showClient?: boolean
  /** What to say when there are no rows. */
  empty: { title: string; body: string; action?: JSX.Element; allDone?: boolean }
  caption: string
}

const CLIENT_COLUMN: Column<DataIssue> = {
  id: 'client',
  header: 'Client',
  width: '11rem',
  hideBelow: 'md',
  sortValue: (r) => r.client?.name ?? null,
  cell: (r) =>
    r.client ? (
      <span className="block min-w-0">
        <span className="block truncate text-fg">{r.client.name}</span>
        <Reference className="block text-xs text-fg-muted">{r.client.code}</Reference>
      </span>
    ) : (
      <span className="text-fg-muted">The practice</span>
    )
}

function RecordCell({ issue }: { issue: DataIssue }): JSX.Element {
  const record = issueRecordLines(issue.fieldLabel, issue.entityLabel)
  if (!record) return <span className="text-fg-subtle">—</span>
  return (
    <span className="block min-w-0">
      <span className="block truncate text-fg">{record.main}</span>
      {record.sub && <span className="block truncate text-xs text-fg-muted">{record.sub}</span>}
    </span>
  )
}

/** The issues, one a row, with tick boxes; a row opens its issue. */
export function IssuesTableView({ rows, loading, selected, onSelectionChange, onOpen, showClient = true, empty, caption }: IssuesTableProps): JSX.Element {
  const columns: Array<Column<DataIssue>> = [
    { id: 'severity', header: 'Severity', width: '7.5rem', sortValue: (r) => ISSUE_SEVERITY_RANK[r.severity], cell: (r) => <SeverityBadge severity={r.severity} /> },
    {
      id: 'issue',
      header: 'Issue',
      sortValue: (r) => r.title,
      cell: (r) => (
        <span className="block min-w-0 max-w-[22rem]">
          <span className="block truncate font-medium text-fg">{r.title}</span>
          <span className="block truncate text-xs text-fg-muted">{r.note ? `Note: ${r.note}` : (r.detail ?? '—')}</span>
        </span>
      )
    },
    { id: 'kind', header: 'Kind', width: '10rem', hideBelow: 'lg', sortValue: (r) => r.kindLabel, cell: (r) => <span className="line-clamp-2 text-[13px] text-fg-muted">{r.kindLabel}</span> },
    ...(showClient ? [CLIENT_COLUMN] : []),
    { id: 'record', header: 'Record', width: '9rem', hideBelow: 'lg', cell: (r) => <RecordCell issue={r} /> },
    { id: 'seen', header: 'Last seen', width: '7.5rem', hideBelow: 'lg', sortValue: (r) => r.lastSeenAt, cell: (r) => <span className="tabular text-fg-muted">{formatDate(r.lastSeenAt.slice(0, 10))}</span> },
    { id: 'status', header: 'Status', width: '7.5rem', sortValue: (r) => r.status, cell: (r) => <IssueStatusBadge status={r.status} /> }
  ]
  return (
    <GlassTable
      caption={caption}
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      onRowClick={onOpen}
      rowLabel={(r) => `Open the issue “${r.title}”${r.client ? ` for ${r.client.name}` : ''}`}
      selectedKeys={selected}
      onSelectionChange={onSelectionChange}
      initialSort={null}
      loading={loading}
      empty={<EmptyState size="sm" icon={empty.allDone ? CircleCheck : SearchX} tone={empty.allDone ? 'success' : 'accent'} title={empty.title} body={empty.body} action={empty.action} />}
    />
  )
}
