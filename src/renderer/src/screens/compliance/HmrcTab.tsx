/**
 * The HMRC submissions log: every return filed, newest first, with filters
 * by kind, outcome, person and dates and a search; a row opens it to edit;
 * Log a submission; partners delete. Owned by the compliance domain.
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { Landmark, Plus, SearchX, X } from 'lucide-react'
import {
  HMRC_SUBMISSION_KINDS,
  HMRC_SUBMISSION_LABELS,
  SUBMISSION_OUTCOMES,
  SUBMISSION_OUTCOME_LABELS,
  type HmrcSubmission,
  type HmrcSubmissionKind,
  type SubmissionOutcome
} from '@shared/contracts/compliance'
import { Amount, DateInput, EmptyState, GlassBadge, GlassButton, GlassTable, LoadProblem, Reference, SearchInput, Select, type BadgeTone, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { SubmissionDialog } from './SubmissionDialog'

const KIND_OPTIONS = HMRC_SUBMISSION_KINDS.map((k) => ({ value: k, label: HMRC_SUBMISSION_LABELS[k] }))
const OUTCOME_OPTIONS = SUBMISSION_OUTCOMES.map((o) => ({ value: o, label: SUBMISSION_OUTCOME_LABELS[o] }))
const OUTCOME_TONE: Record<SubmissionOutcome, BadgeTone> = { accepted: 'success', pending: 'warning', rejected: 'danger' }

export default function HmrcTab(): JSX.Element {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<HmrcSubmissionKind | ''>('')
  const [outcome, setOutcome] = useState<SubmissionOutcome | ''>('')
  const [person, setPerson] = useState('')
  const [from, setFrom] = useState<string | null>(null)
  const [to, setTo] = useState<string | null>(null)
  const [open, setOpen] = useState<{ submission: HmrcSubmission | null } | null>(null)
  const query = useDebounced(search.trim(), 150)
  const list = useApiQuery('hmrc.list', { search: query, kind: kind || null, outcome: outcome || null, submittedBy: person ? Number(person) : null, from, to }, { placeholderData: keepPreviousData })
  const data = list.data
  const filtered = query !== '' || kind !== '' || outcome !== '' || person !== '' || from !== null || to !== null
  const clear = (): void => {
    setSearch('')
    setKind('')
    setOutcome('')
    setPerson('')
    setFrom(null)
    setTo(null)
  }

  const columns: Array<Column<HmrcSubmission>> = [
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

  const dialog = open && <SubmissionDialog submission={open.submission} onClose={() => setOpen(null)} />
  const logButton = (
    <WriteButton variant="primary" icon={Plus} onClick={() => setOpen({ submission: null })} data-testid="hmrc-log">
      Log a submission
    </WriteButton>
  )

  if (list.isError && !data) {
    return (
      <>
        <LoadProblem title="The submissions log couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
        {dialog}
      </>
    )
  }

  if (data && data.total === 0 && !filtered) {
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
          <SearchInput value={search} onChange={setSearch} label="Search submissions" placeholder="A client, a reference, a note" />
        </div>
        {logButton}
      </div>
      <div className="flex flex-wrap items-center gap-2" data-print="hide">
        <Select size="sm" aria-label="Kind of return" value={kind} placeholder="Any return" options={KIND_OPTIONS} onChange={setKind} className="w-56" />
        <Select size="sm" aria-label="What HMRC said" value={outcome} placeholder="Any outcome" options={OUTCOME_OPTIONS} onChange={setOutcome} className="w-40" />
        {(data?.people.length ?? 0) > 0 && (
          <Select size="sm" aria-label="Submitted by" value={person} placeholder="Anyone" options={(data?.people ?? []).map((p) => ({ value: String(p.id), label: p.name }))} onChange={setPerson} className="w-44" />
        )}
        <span className="flex items-center gap-2 text-[13px] text-fg-muted">
          <span>Submitted from</span>
          <DateInput aria-label="Submitted from" value={from} onChange={setFrom} className="w-40" />
          <span>to</span>
          <DateInput aria-label="Submitted to" value={to} onChange={setTo} className="w-40" />
        </span>
        {filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
            Clear
          </GlassButton>
        )}
      </div>
      <GlassTable
        caption="HMRC submissions"
        columns={columns}
        rows={data?.rows ?? []}
        rowKey={(r) => r.id}
        onRowClick={(r) => setOpen({ submission: r })}
        rowLabel={(r) => `Open ${r.kindLabel} for ${r.client.name}, submitted ${formatDate(r.submittedOn)}`}
        initialSort={null}
        loading={list.isPending}
        empty={<EmptyState size="sm" icon={SearchX} title="Nothing matches" body="No submission matches the search and filters." action={<GlassButton onClick={clear}>Clear the search and filters</GlassButton>} />}
      />
      {data && data.total > data.rows.length && (
        <p className="text-[13px] text-fg-muted">
          Showing the first {formatCount(data.rows.length)} of {plural(data.total, 'submission')}. Narrow the list with the search or the filters.
        </p>
      )}
      {dialog}
    </div>
  )
}
