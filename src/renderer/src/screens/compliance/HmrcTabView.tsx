/**
 * The HMRC submissions log, drawn: every return filed, newest first, with
 * the search and the filters by kind, outcome, person and dates; a row opens
 * it to edit; Log a submission; or the problem with Try again when the log
 * can't be read, and the empty state before anything is logged. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useHmrcTab(). Owned by the compliance domain.
 */
import { Landmark, Plus, SearchX, X } from 'lucide-react'
import {
  SUBMISSION_OUTCOMES,
  SUBMISSION_OUTCOME_LABELS,
  type HmrcSubmission,
  type SubmissionOutcome
} from '@shared/contracts/compliance'
import { HMRC_SUBMISSION_KINDS, HMRC_SUBMISSION_LABELS } from '@shared/domain/deadlines'
import { Amount, DateInput, EmptyState, GlassBadge, GlassButton, GlassTable, LoadProblem, Reference, SearchInput, Select, type BadgeTone, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { SubmissionDialog } from './SubmissionDialog'
import type { HmrcTabState } from './useHmrcTab'

const KIND_OPTIONS = HMRC_SUBMISSION_KINDS.map((k) => ({ value: k, label: HMRC_SUBMISSION_LABELS[k] }))
const OUTCOME_OPTIONS = SUBMISSION_OUTCOMES.map((o) => ({ value: o, label: SUBMISSION_OUTCOME_LABELS[o] }))
const OUTCOME_TONE: Record<SubmissionOutcome, BadgeTone> = { accepted: 'success', pending: 'warning', rejected: 'danger' }

const COLUMNS: Array<Column<HmrcSubmission>> = [
  { id: 'submitted', header: 'Submitted', width: '8rem', sortValue: (r) => r.submittedOn, cell: (r) => <span className="tabular text-fg">{formatDate(r.submittedOn)}</span> },
  {
    id: 'return',
    header: 'Return',
    sortValue: (r) => r.kindLabel,
    cell: (r) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium text-fg">{r.kindLabel}</span>
        <span className="block truncate text-xs text-fg-muted">{r.period ?? r.notes ?? '—'}</span>
      </span>
    )
  },
  {
    id: 'client',
    header: 'Client',
    sortValue: (r) => r.client.name,
    cell: (r) => (
      <span className="block min-w-0">
        <span className="block truncate text-fg">{r.client.name}</span>
        <Reference className="block text-xs text-fg-muted">{r.client.code}</Reference>
      </span>
    )
  },
  { id: 'reference', header: 'Reference', width: '11rem', hideBelow: 'lg', cell: (r) => (r.reference ? <Reference>{r.reference}</Reference> : <span className="text-fg-subtle">—</span>) },
  { id: 'amount', header: 'Amount', width: '8rem', align: 'end', hideBelow: 'xl', sortValue: (r) => r.amountPence, cell: (r) => <Amount pence={r.amountPence} /> },
  { id: 'by', header: 'By', width: '11rem', hideBelow: 'lg', sortValue: (r) => r.submittedBy?.name ?? null, cell: (r) => <PersonChip person={r.submittedBy} fallback="—" /> },
  {
    id: 'outcome',
    header: 'HMRC',
    width: '8rem',
    sortValue: (r) => r.outcome,
    cell: (r) => (
      <GlassBadge tone={OUTCOME_TONE[r.outcome]} dot size="sm">
        {SUBMISSION_OUTCOME_LABELS[r.outcome]}
      </GlassBadge>
    )
  }
]

export function HmrcTabView(s: HmrcTabState): JSX.Element {
  const dialog = s.dialog && <SubmissionDialog submission={s.dialog.submission} onClose={s.closeSubmission} />
  const logButton = (
    <WriteButton variant="primary" icon={Plus} onClick={() => s.openSubmission(null)} data-testid="hmrc-log">
      Log a submission
    </WriteButton>
  )

  if (s.problem) {
    return (
      <>
        <LoadProblem title="The submissions log couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
        {dialog}
      </>
    )
  }

  if (s.nothingLogged) {
    return (
      <>
        <EmptyState
          icon={Landmark}
          title="No HMRC submissions logged yet"
          body="Each return filed with HMRC goes here with its receipt, who filed it and what HMRC said. Marking a deadline filed can log it at the same time."
          action={logButton}
        />
        {dialog}
      </>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3" data-print="hide">
        <div className="min-w-[16rem] flex-1">
          <SearchInput value={s.search} onChange={s.setSearch} label="Search submissions" placeholder="A client, a reference, a note" />
        </div>
        {logButton}
      </div>
      <div className="flex flex-wrap items-center gap-2" data-print="hide">
        <Select size="sm" aria-label="Kind of return" value={s.kind} placeholder="Any return" options={KIND_OPTIONS} onChange={s.setKind} className="w-56" />
        <Select size="sm" aria-label="What HMRC said" value={s.outcome} placeholder="Any outcome" options={OUTCOME_OPTIONS} onChange={s.setOutcome} className="w-40" />
        {s.personOptions.length > 0 && <Select size="sm" aria-label="Submitted by" value={s.person} placeholder="Anyone" options={s.personOptions} onChange={s.setPerson} className="w-44" />}
        <span className="flex items-center gap-2 text-[13px] text-fg-muted">
          <span>Submitted from</span>
          <DateInput aria-label="Submitted from" value={s.from} onChange={s.setFrom} className="w-40" />
          <span>to</span>
          <DateInput aria-label="Submitted to" value={s.to} onChange={s.setTo} className="w-40" />
        </span>
        {s.filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
            Clear
          </GlassButton>
        )}
      </div>
      <GlassTable
        caption="HMRC submissions"
        columns={COLUMNS}
        rows={s.list?.rows ?? []}
        rowKey={(r) => r.id}
        onRowClick={(r) => s.openSubmission(r)}
        rowLabel={(r) => `Open ${r.kindLabel} for ${r.client.name}, submitted ${formatDate(r.submittedOn)}`}
        initialSort={null}
        loading={s.loading}
        empty={<EmptyState size="sm" icon={SearchX} title="Nothing matches" body="No submission matches the search and filters." action={<GlassButton onClick={s.clear}>Clear the search and filters</GlassButton>} />}
      />
      {s.list && s.capped && (
        <p className="text-[13px] text-fg-muted">
          Showing the first {formatCount(s.list.rows.length)} of {plural(s.list.total, 'submission')}. Narrow the list with the search or the filters.
        </p>
      )}
      {dialog}
    </div>
  )
}
