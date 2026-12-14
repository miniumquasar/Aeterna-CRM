/**
 * The data issues table the Data issues screen and the client file's Issues
 * tab share, drawn: severity, the issue, its kind, the client and record it
 * concerns, when it was last seen and its status, with tick boxes; the bulk
 * bar over the ticked issues, or, with nothing ticked, All N matching…; the
 * dialog that asks why issues are waived; and the one that counts every
 * matching issue before changing them all. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): what they show and do comes from
 * useIssuesTable.ts through IssuesTable.tsx. Owned by the aml domain.
 */
import type { ReactNode } from 'react'
import { CircleCheck, ListChecks, RotateCcw, SearchX, Timer, X } from 'lucide-react'
import type { DataIssue } from '@shared/contracts/aml'
import { ISSUE_SEVERITY_RANK, ISSUE_STATUS_LABELS, issueRecordLines, type IssueStatus } from '@shared/domain/aml'
import { EmptyState, Field, FormProblem, GlassButton, GlassModal, GlassTable, Reference, Segmented, TextArea, type Column, type RowKey } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { IssueStatusBadge, SeverityBadge } from './kit'
import type { IssuesBulkBarState, MatchingDialogState, WaiveDialogState } from './useIssuesTable'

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
        <TextArea value={dialog.reason} onChange={(e) => dialog.setReason(e.target.value)} rows={3} maxLength={500} data-autofocus placeholder="HMRC confirmed the reference by letter." />
      </Field>
    </GlassModal>
  )
}

const MATCHING_STATUSES: IssueStatus[] = ['in_progress', 'resolved', 'waived', 'open']
const MATCHING_OPTIONS = MATCHING_STATUSES.map((s) => ({ value: s, label: ISSUE_STATUS_LABELS[s] }))

export interface MatchingDialogViewProps {
  dialog: MatchingDialogState
  pending: boolean
  onClose: () => void
}

/** One status for every issue the filters match: counted first, with a reason when waiving. */
export function MatchingDialogView({ dialog, pending, onClose }: MatchingDialogViewProps): JSX.Element {
  return (
    <GlassModal
      open
      onClose={pending ? () => undefined : onClose}
      title={dialog.title}
      description="Every issue the view, search and filters match, not only the ones shown. Each is checked against what you may see, and the audit log records each change and the filters used."
      size="sm"
      closeOnBackdrop={false}
      onSubmit={dialog.submit}
      footer={
        <>
          <GlassButton variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={pending || dialog.counting} disabled={!dialog.canConfirm} data-testid="issues-matching-confirm">
            {dialog.confirmLabel}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Segmented label="Change them to" value={dialog.status} onChange={dialog.choose} options={MATCHING_OPTIONS} size="sm" fullWidth />
        {dialog.problem ? (
          <FormProblem message={dialog.problem} spaced={false} />
        ) : (
          <p className="text-sm text-fg-muted" aria-live="polite" data-testid="issues-matching-count">
            {dialog.countLine}
          </p>
        )}
        {dialog.status === 'waived' && (
          <Field label="Why they aren’t a problem" required error={dialog.reasonError}>
            <TextArea value={dialog.reason} onChange={(e) => dialog.setReason(e.target.value)} rows={3} maxLength={500} placeholder="Informational: checked once, nothing to put right." />
          </Field>
        )}
      </div>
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

/** With nothing ticked: the way to change every issue the filters match. */
function MatchingBarView({ bar, pending }: { bar: IssuesBulkBarState; pending: boolean }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-2 px-1" role="region" aria-label="Actions on every matching issue" data-print="hide">
      <span className="text-[13px] text-fg-muted">Tick issues to change them, or change every issue that matches at once.</span>
      <WriteButton size="sm" variant="secondary" icon={ListChecks} onClick={bar.openMatching} disabled={pending} className="ml-auto" data-testid="issues-matching-open">
        All {formatCount(bar.matchingTotal)} matching…
      </WriteButton>
      {bar.matchingDialog && <MatchingDialogView dialog={bar.matchingDialog} pending={pending} onClose={bar.closeMatching} />}
    </div>
  )
}

/** The actions on the ticked issues; with none ticked, All N matching… where the list offers it, else nothing. */
export function BulkBarView({ bar, pending, onClear, waiveDialog }: BulkBarViewProps): JSX.Element | null {
  if (bar.count === 0) return bar.matchingTotal > 0 || bar.matchingDialog ? <MatchingBarView bar={bar} pending={pending} /> : null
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
