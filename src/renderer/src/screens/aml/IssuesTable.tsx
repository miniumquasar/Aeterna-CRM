/**
 * The data issues table the Data issues screen and the client file's Issues
 * tab share: severity, the issue, the client and record it concerns, its
 * source, when it was last seen and its status; tick boxes for working
 * through many at once, with the bulk bar (in progress, resolved, waived
 * with a reason, reopened). Owned by the aml domain.
 */
import { useState, type FormEvent } from 'react'
import { CircleCheck, RotateCcw, SearchX, Timer, X } from 'lucide-react'
import { ISSUE_STATUS_LABELS, type DataIssue, type IssueStatus } from '@shared/contracts/aml'
import { EmptyState, Field, GlassButton, GlassModal, GlassTable, Reference, TextArea, toast, type Column, type RowKey } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { formatDate, plural } from '@renderer/lib/format'
import { ISSUE_QUERIES, IssueStatusBadge, SeverityBadge } from './kit'

export interface IssueActions {
  /** Changes the status of one or many issues, saying so. */
  setStatus: (ids: number[], status: IssueStatus, reason?: string | null, onDone?: () => void) => void
  pending: boolean
}

export function useIssueActions(): IssueActions {
  const change = useApiMutation('issues.setStatus', { invalidates: ISSUE_QUERIES })
  return {
    pending: change.isPending,
    setStatus(ids, status, reason, onDone) {
      change.mutate(
        { ids, status, reason: reason ?? null },
        {
          onSuccess: (r) => {
            const word = status === 'open' ? 'reopened' : status === 'waived' ? 'waived' : `marked ${ISSUE_STATUS_LABELS[status].toLowerCase()}`
            toast.success(r.changed === 0 ? 'Nothing to change: they were already so' : `${r.changed === 1 ? '1 issue' : `${r.changed} issues`} ${word}`)
            onDone?.()
          },
          onError: (e) => toast.error('The issues couldn’t be changed', { description: errorMessage(e) })
        }
      )
    }
  }
}

/** Asks why the chosen issues aren't a problem. */
export function WaiveDialog({ count, onClose, onWaive, pending }: { count: number; onClose: () => void; onWaive: (reason: string) => void; pending: boolean }): JSX.Element {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    if (!reason.trim()) {
      setError('Say why it isn’t a problem, for whoever reads the register later.')
      return
    }
    onWaive(reason.trim())
  }
  return (
    <GlassModal
      open
      onClose={pending ? () => undefined : onClose}
      title={count === 1 ? 'Waive this issue?' : `Waive ${count} issues?`}
      description="A waived issue stays in the register with your reason, and isn’t raised again while it stands."
      size="sm"
      closeOnBackdrop={false}
      onSubmit={submit}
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
      <Field label="Why it isn’t a problem" required error={error}>
        <TextArea
          value={reason}
          onChange={(e) => {
            setReason(e.target.value)
            setError(null)
          }}
          rows={3}
          maxLength={500}
          autoFocus
          placeholder="HMRC confirmed the reference by letter."
        />
      </Field>
    </GlassModal>
  )
}

/** The actions on the ticked issues. */
export function BulkBar({ selected, onClear, actions }: { selected: ReadonlySet<RowKey>; onClear: () => void; actions: IssueActions }): JSX.Element | null {
  const [waiving, setWaiving] = useState(false)
  if (selected.size === 0) return null
  const ids = [...selected].map(Number)
  const done = (): void => onClear()
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-surface-raised px-3 py-2 shadow-sm ring-1 ring-line" role="region" aria-label="Actions on the ticked issues" data-print="hide">
      <span className="text-sm font-medium text-fg">{plural(selected.size, 'issue')} ticked</span>
      <span className="mx-1 h-5 w-px bg-line" aria-hidden />
      <WriteButton size="sm" variant="secondary" icon={Timer} loading={actions.pending} onClick={() => actions.setStatus(ids, 'in_progress', null, done)}>
        Mark in progress
      </WriteButton>
      <WriteButton size="sm" variant="primary" icon={CircleCheck} loading={actions.pending} onClick={() => actions.setStatus(ids, 'resolved', null, done)} data-testid="issues-bulk-resolve">
        Mark resolved
      </WriteButton>
      <WriteButton size="sm" variant="secondary" onClick={() => setWaiving(true)} disabled={actions.pending}>
        Waive…
      </WriteButton>
      <WriteButton size="sm" variant="ghost" icon={RotateCcw} loading={actions.pending} onClick={() => actions.setStatus(ids, 'open', null, done)}>
        Reopen
      </WriteButton>
      <GlassButton size="sm" variant="ghost" icon={X} onClick={onClear} className="ml-auto">
        Clear
      </GlassButton>
      {waiving && (
        <WaiveDialog
          count={ids.length}
          pending={actions.pending}
          onClose={() => setWaiving(false)}
          onWaive={(reason) =>
            actions.setStatus(ids, 'waived', reason, () => {
              setWaiving(false)
              done()
            })
          }
        />
      )}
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

export function IssuesTable({ rows, loading, selected, onSelectionChange, onOpen, showClient = true, empty, caption }: IssuesTableProps): JSX.Element {
  const columns: Array<Column<DataIssue>> = [
    { id: 'severity', header: 'Severity', width: '8.5rem', sortValue: (r) => ({ error: 0, warning: 1, info: 2 })[r.severity], cell: (r) => <SeverityBadge severity={r.severity} /> },
    {
      id: 'issue',
      header: 'Issue',
      sortValue: (r) => r.title,
      cell: (r) => (
        <span className="block min-w-0 max-w-[30rem]">
          <span className="block truncate font-medium text-fg">{r.title}</span>
          <span className="block truncate text-xs text-fg-muted">{r.note ? `Note: ${r.note}` : (r.detail ?? '—')}</span>
        </span>
      )
    },
    ...(showClient
      ? [
          {
            id: 'client',
            header: 'Client',
            width: '14rem',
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
          } as Column<DataIssue>
        ]
      : []),
    {
      id: 'record',
      header: 'Record',
      width: '12rem',
      hideBelow: 'lg',
      cell: (r) =>
        r.entityLabel || r.fieldLabel ? (
          <span className="block min-w-0">
            <span className="block truncate text-fg">{r.fieldLabel ? r.fieldLabel.charAt(0).toUpperCase() + r.fieldLabel.slice(1) : r.entityLabel}</span>
            {r.fieldLabel && r.entityLabel && <span className="block truncate text-xs text-fg-muted">{r.entityLabel}</span>}
          </span>
        ) : (
          <span className="text-fg-subtle">—</span>
        )
    },
    { id: 'source', header: 'Source', width: '10rem', hideBelow: 'xl', sortValue: (r) => r.sourceLabel, cell: (r) => <span className="text-fg-muted">{r.sourceLabel}</span> },
    { id: 'seen', header: 'Last seen', width: '8rem', hideBelow: 'lg', sortValue: (r) => r.lastSeenAt, cell: (r) => <span className="tabular text-fg-muted">{formatDate(r.lastSeenAt.slice(0, 10))}</span> },
    { id: 'status', header: 'Status', width: '8.5rem', sortValue: (r) => r.status, cell: (r) => <IssueStatusBadge status={r.status} /> }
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
