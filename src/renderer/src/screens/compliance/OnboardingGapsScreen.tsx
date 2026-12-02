/**
 * Onboarding gaps: every current client still missing something it must
 * have on file (by type of client and service), with a chip per
 * requirement and its count, filters by type and who looks after them,
 * Copy as table, Recheck all clients, and Provided / Waived (with a
 * reason) on each gap, kept on recheck. Owned by the compliance domain.
 */
import { useMemo, useState, type FormEvent } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { Check, ClipboardCopy, ClipboardList, PartyPopper, RefreshCw, SearchX, Undo2, X } from 'lucide-react'
import type { ClientType } from '@shared/contracts/clients'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS } from '@shared/domain/clients'
import type { GapClientRow, Requirement } from '@shared/contracts/compliance'
import { roleAtLeast } from '@shared/domain/roles'
import { EmptyState, Field, GlassButton, GlassCard, GlassModal, LoadProblem, Loading, PageHeader, SearchInput, Select, TextArea, toast } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatCount, formatDateTime, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { PersonChip, copyText, refusedField } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES, Chip } from './kit'

type Sort = 'name' | 'most' | 'code'
const SORTS: Array<{ value: Sort; label: string }> = [
  { value: 'name', label: 'Name A–Z' },
  { value: 'most', label: 'Most gaps first' },
  { value: 'code', label: 'Client code' }
]
const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
const cell = (v: string): string => v.replace(/[\t\r\n]+/g, ' ')

export default function OnboardingGapsScreen(): JSX.Element {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const list = useApiQuery('onboarding.gaps', undefined, { placeholderData: keepPreviousData })
  const recheck = useApiMutation('onboarding.recheck', { invalidates: COMPLIANCE_QUERIES })
  const [requirement, setRequirement] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [type, setType] = useState<ClientType | ''>('')
  const [assignee, setAssignee] = useState('')
  const [sort, setSort] = useState<Sort>('name')
  const [marking, setMarking] = useState<{ row: GapClientRow; gap: Requirement } | null>(null)
  const query = useDebounced(search.trim().toLowerCase(), 150)
  const data = list.data

  const visible = useMemo(() => {
    const rows = (data?.rows ?? []).filter(
      (r) =>
        (!requirement || r.gaps.some((g) => g.key === requirement)) &&
        (!type || r.client.type === type) &&
        (!assignee || (assignee === 'none' ? r.assignee === null : String(r.assignee?.id) === assignee)) &&
        (!query || r.client.name.toLowerCase().includes(query) || r.client.code.toLowerCase().includes(query))
    )
    return [...rows].sort((a, b) =>
      sort === 'most'
        ? b.gaps.length - a.gaps.length || a.client.name.localeCompare(b.client.name, 'en-GB')
        : sort === 'code'
          ? a.client.code.localeCompare(b.client.code, 'en-GB', { numeric: true })
          : a.client.name.localeCompare(b.client.name, 'en-GB')
    )
  }, [data, requirement, type, assignee, query, sort])
  const filtered = requirement !== null || type !== '' || assignee !== '' || query !== ''
  const clear = (): void => {
    setRequirement(null)
    setType('')
    setAssignee('')
    setSearch('')
  }

  const copy = (): void => {
    const lines = [
      ['Client', 'Code', 'Type', 'Looked after by', 'Missing'].join('\t'),
      ...visible.map((r) => [cell(r.client.name), r.client.code, CLIENT_TYPE_LABELS[r.client.type], cell(r.assignee?.name ?? 'Nobody'), r.gaps.map((g) => g.label).join('; ')].join('\t'))
    ]
    void copyText(lines.join('\n'), `${plural(visible.length, 'row')} as a table`)
  }

  const runRecheck = (): void =>
    recheck.mutate(undefined, {
      onSuccess: (r) =>
        toast.success(`Checked ${plural(r.clientsChecked, 'client')} in ${(r.ms / 1000).toFixed(1)} seconds`, {
          description: r.marksSettled ? `${plural(r.marksSettled, 'mark')} made by hand ${r.marksSettled === 1 ? 'is' : 'are'} now covered by the record, so dropped.` : undefined
        }),
      onError: (e) => toast.error('The check didn’t finish', { description: e.message })
    })

  const header = (
    <PageHeader
      title="Onboarding gaps"
      icon={ClipboardList}
      subtitle={
        data
          ? data.totals.gaps === 0
            ? `Every current client has what they need on file${data.checkedAt ? ` · last checked ${formatDateTime(data.checkedAt)}` : ''}`
            : `${plural(data.totals.gaps, 'gap')} across ${plural(data.totals.clientsWithGaps, 'client')}${data.checkedAt ? ` · last checked ${formatDateTime(data.checkedAt)}` : ''}`
          : 'What each client still needs to provide'
      }
      actions={
        <>
          <GlassButton variant="ghost" icon={ClipboardCopy} onClick={copy} disabled={visible.length === 0}>
            Copy as table
          </GlassButton>
          <WriteButton icon={RefreshCw} loading={recheck.isPending} onClick={runRecheck} data-testid="gaps-recheck">
            Recheck all clients
          </WriteButton>
        </>
      }
    >
      {data && data.totals.gaps > 0 && (
        <div className="flex flex-col gap-3" data-print="hide">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show clients missing">
            <Chip label="All gaps" on={requirement === null} onToggle={() => setRequirement(null)} />
            {data.requirements.map((r) => (
              <Chip key={r.key} label={r.label} count={r.clients} on={requirement === r.key} onToggle={() => setRequirement(requirement === r.key ? null : r.key)} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[14rem] flex-1">
              <SearchInput value={search} onChange={setSearch} label="Find a client" placeholder="Name or code" size="sm" />
            </div>
            <Select size="sm" aria-label="Type of client" value={type} placeholder="Any type" options={TYPE_OPTIONS} onChange={setType} className="w-40" />
            {manager && (
              <Select
                size="sm"
                aria-label="Looked after by"
                value={assignee}
                placeholder="Anyone looking after"
                options={[...data.people.map((p) => ({ value: String(p.id), label: p.name })), { value: 'none', label: 'Nobody' }]}
                onChange={setAssignee}
                className="w-48"
              />
            )}
            <Select size="sm" aria-label="Sort" value={sort} options={SORTS} onChange={setSort} className="w-40" />
            {filtered && (
              <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
                Clear
              </GlassButton>
            )}
          </div>
        </div>
      )}
    </PageHeader>
  )

  const dialog = marking && <MarkDialog row={marking.row} gap={marking.gap} onClose={() => setMarking(null)} />

  if (list.isError && !data) {
    return (
      <>
        {header}
        <LoadProblem title="The gaps couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
      </>
    )
  }
  if (!data) {
    return (
      <>
        {header}
        <Loading label="Checking every client…" />
      </>
    )
  }

  if (data.totals.gaps === 0) {
    const none = data.totals.clientsChecked === 0
    return (
      <>
        {header}
        <EmptyState
          tone={none ? 'accent' : 'success'}
          icon={none ? ClipboardList : PartyPopper}
          title={none ? 'No current clients to check' : 'No gaps'}
          body={
            none
              ? 'Gaps are worked out for the clients the practice acts for now: what each must have on file by type of client and service.'
              : 'Every current client has what they need on file: contact details, an engagement letter, AML due diligence, and the references their services need.'
          }
          action={<GlassButton onClick={() => navigate('clients')}>Open the client list</GlassButton>}
        />
        {dialog}
      </>
    )
  }

  return (
    <>
      {header}
      {visible.length === 0 ? (
        <EmptyState size="sm" icon={SearchX} title="No clients match" body="Nothing matches the search and filters." action={<GlassButton onClick={clear}>Clear the search and filters</GlassButton>} />
      ) : (
        <GlassCard padding="none">
          <ul className="hairline divide-y" aria-label="Clients with gaps">
            {visible.map((r) => (
              <li key={r.client.id} className="grid gap-x-6 gap-y-2.5 px-5 py-3.5 lg:grid-cols-[19rem_minmax(0,1fr)]">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => navigate('clientFile', { clientId: r.client.id })}
                    className="rounded text-left text-sm font-medium text-fg hover:text-accent-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    {r.client.name}
                  </button>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
                    <span className="ref-figures">{r.client.code}</span>
                    <span aria-hidden>·</span>
                    <span>{CLIENT_TYPE_LABELS[r.client.type]}</span>
                    <span aria-hidden>·</span>
                    <PersonChip person={r.assignee} fallback="Nobody looks after them" />
                    <span aria-hidden>·</span>
                    <span className="tabular">
                      {formatCount(r.gaps.length)} of {r.applies} missing
                    </span>
                  </p>
                </div>
                <ul className="flex min-w-0 flex-wrap gap-1.5" aria-label={`What ${r.client.name} is missing`}>
                  {r.gaps.map((g) => (
                    <li key={g.key}>
                      <WriteButton
                        size="sm"
                        variant="secondary"
                        className={g.key === requirement ? 'bg-accent-soft ring-1 ring-accent/45' : undefined}
                        aria-label={`${g.label}: mark provided or waived for ${r.client.name}`}
                        onClick={() => setMarking({ row: r, gap: g })}
                      >
                        {g.label}
                      </WriteButton>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </GlassCard>
      )}
      {dialog}
    </>
  )
}

// ── Provided or waived ──────────────────────────────────────────────────────

/** The two ways to close a gap by hand, with the reason it is asked for. */
export function MarkDialog({ row, gap, onClose }: { row: { client: { id: number; name: string } }; gap: Requirement; onClose: () => void }): JSX.Element {
  const [waive, setWaive] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const mark = useApiMutation('onboarding.mark', { invalidates: COMPLIANCE_QUERIES })
  const unmark = useApiMutation('onboarding.unmark', { invalidates: COMPLIANCE_QUERIES })
  const submit = (status: 'provided' | 'waived'): void => {
    if (status === 'waived' && !reason.trim()) {
      setError('Say why it isn’t needed, so the rest of the practice knows.')
      return
    }
    mark.mutate(
      { clientId: row.client.id, requirement: gap.key, status, reason: status === 'waived' ? reason.trim() : null },
      {
        onSuccess: () => {
          toast.success(status === 'provided' ? `${gap.label} marked provided` : `${gap.label} waived`, {
            description: row.client.name,
            action: { label: 'Undo', onClick: () => unmark.mutate({ clientId: row.client.id, requirement: gap.key }, { onError: (e) => toast.error('The mark couldn’t be taken back', { description: e.message }) }) }
          })
          onClose()
        },
        onError: (e) => setError(refusedField(e).message)
      }
    )
  }
  return (
    <GlassModal
      open
      onClose={mark.isPending ? () => undefined : onClose}
      title={gap.label}
      description={`${row.client.name} · ${gap.reason}`}
      size="sm"
      closeOnBackdrop={false}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        submit(waive ? 'waived' : 'provided')
      }}
      footer={
        <>
          <GlassButton variant="ghost" onClick={waive ? () => setWaive(false) : onClose} icon={waive ? Undo2 : undefined} disabled={mark.isPending}>
            {waive ? 'Back' : 'Cancel'}
          </GlassButton>
          {waive ? (
            <WriteButton variant="primary" type="submit" loading={mark.isPending}>
              Waive
            </WriteButton>
          ) : (
            <>
              <WriteButton onClick={() => setWaive(true)} disabled={mark.isPending}>
                Not needed…
              </WriteButton>
              <WriteButton variant="primary" type="submit" icon={Check} loading={mark.isPending} data-testid="gap-provided">
                Mark as provided
              </WriteButton>
            </>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <ReadOnlyNote what="mark gaps" />
        {waive ? (
          <Field label="Why it isn’t needed" required error={error}>
            <TextArea
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                setError(null)
              }}
              rows={3}
              maxLength={500}
              autoFocus
            />
          </Field>
        ) : (
          <>
            <p className="text-sm leading-6 text-fg">
              <span className="font-medium">Provided</span> means it is held somewhere the record doesn’t show (a paper file, another system). <span className="font-medium">Not needed</span> waives it, with a reason.
            </p>
            <p className="text-[13px] leading-5 text-fg-muted">Either way the mark stands until the record has it; if the field is later cleared, the gap shows again.</p>
            {error && (
              <p role="alert" className="text-[13px] leading-5 text-danger">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </GlassModal>
  )
}
