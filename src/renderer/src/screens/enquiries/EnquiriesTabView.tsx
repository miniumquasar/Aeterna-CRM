/**
 * The Enquiries list, drawn: the view switch with how many there are in each,
 * the search and Add an enquiry; the filters (the step of an open one, where
 * they came from and, for a manager or a partner, whose they are); the list,
 * with its empty states; and its pages. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useEnquiriesTab(). Owned by the intake domain.
 */
import { Fragment, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Inbox, Plus, SearchX, X } from 'lucide-react'
import type { EnquiryListItem } from '@shared/contracts/intake'
import { ENQUIRY_SOURCES, ENQUIRY_SOURCE_LABELS, ENQUIRY_STATUS_LABELS, OPEN_ENQUIRY_STATUSES, type EnquirySource, type OpenEnquiryStatus } from '@shared/domain/intake'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassButton, GlassTable, LoadProblem, SearchInput, Segmented, Select, type Column } from '@renderer/components/ui'
import { formatCount, formatRelative, plural } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { EnquiryStatusBadge, eraseWords } from './enquiriesKit'
import { ENQUIRY_VIEWS, type EnquiriesTabState, type EnquiryView } from './useEnquiriesTab'

const VIEW_LABELS: Record<EnquiryView, string> = { open: 'Open', won: 'Won', lost: 'Lost', all: 'All' }
const STEP_OPTIONS = OPEN_ENQUIRY_STATUSES.map((s) => ({ value: s, label: ENQUIRY_STATUS_LABELS[s] }))
const SOURCE_OPTIONS = ENQUIRY_SOURCES.map((s) => ({ value: s, label: ENQUIRY_SOURCE_LABELS[s] }))

export interface EnquiriesTabViewProps extends EnquiriesTabState {
  /** Add an enquiry, while it is open. */
  dialog?: ReactNode
}

export function EnquiriesTabView({ dialog, ...s }: EnquiriesTabViewProps): JSX.Element {
  const { pagination } = s
  const addButton = (
    <WriteButton variant="primary" icon={Plus} onClick={s.add} data-testid="enquiry-add">
      Add an enquiry
    </WriteButton>
  )

  const columns: Array<Column<EnquiryListItem>> = [
    {
      id: 'name',
      header: 'Enquiry',
      sortValue: s.orderValue,
      cell: (r) => {
        const under = r.eraseOn ? eraseWords(r.eraseOn, s.today) : (r.wants ?? r.contactName)
        return (
          <span className="block min-w-0">
            <span className="block truncate font-medium text-fg">{r.name}</span>
            {under && <span className="block truncate text-xs text-fg-muted">{under}</span>}
          </span>
        )
      }
    },
    { id: 'status', header: 'Status', width: '9.5rem', sortValue: s.orderValue, cell: (r) => <EnquiryStatusBadge status={r.status} size="sm" /> },
    { id: 'source', header: 'Came from', width: '8.5rem', hideBelow: 'lg', sortValue: s.orderValue, cell: (r) => <span className="text-fg-muted">{ENQUIRY_SOURCE_LABELS[r.source]}</span> },
    // A member of staff sees only their own, so whose they are says nothing.
    ...(s.manager ? [{ id: 'owner', header: 'Owner', width: '12rem', hideBelow: 'md' as const, sortValue: s.orderValue, cell: (r: EnquiryListItem) => <PersonChip person={r.owner} fallback="Nobody yet" /> }] : []),
    { id: 'updated', header: 'Last changed', width: '10rem', sortValue: s.orderValue, cell: (r) => <span className="text-fg-muted">{formatRelative(r.updatedAt)}</span> }
  ]

  // Keyed, so the dialog stays the same one when the list changes shape under it: the first enquiry added turns the
  // empty screen into the list before the dialog has closed and opened it (as on the client list, P4.19a).
  const page = (content: ReactNode): JSX.Element => (
    <>
      <Fragment key="list">{content}</Fragment>
      <Fragment key="dialog">{dialog}</Fragment>
    </>
  )

  if (s.problem) return page(<LoadProblem title="The enquiries couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />)

  if (s.noneYet) {
    return page(
      <EmptyState
        icon={Inbox}
        title={s.manager ? 'No enquiries yet' : 'No enquiries are yours yet'}
        body="Note down whoever asks about your services: what they want, and every call and message until they are a client or not. A lost one’s details are erased after a while."
        action={addButton}
      />
    )
  }

  const empty = s.narrowed ? (
    <EmptyState size="sm" icon={SearchX} title="No enquiries match" body={`Nothing matches${s.query ? ` “${s.query}”` : ''} here.`} action={<GlassButton onClick={s.clear}>Clear the search and filters</GlassButton>} />
  ) : (
    <EmptyState size="sm" icon={Inbox} title={s.view === 'open' ? 'No open enquiries' : `No ${VIEW_LABELS[s.view].toLowerCase()} enquiries`} action={<GlassButton onClick={s.showAll}>Show all</GlassButton>} />
  )

  return page(
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3" data-print="hide">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label="Which enquiries" value={s.view} onChange={s.setView} options={ENQUIRY_VIEWS.map((v) => ({ value: v, label: s.counts ? `${VIEW_LABELS[v]} · ${formatCount(s.counts[v])}` : VIEW_LABELS[v] }))} />
          <div className="min-w-[14rem] flex-1">
            <SearchInput value={s.search} onChange={s.setSearch} label="Search enquiries" placeholder="Name, contact, email, number or what they want" />
          </div>
          {addButton}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {s.view === 'open' && <Select size="sm" aria-label="Step" value={s.step ?? ''} placeholder="Any step" options={STEP_OPTIONS} onChange={(v) => s.setStep((v || null) as OpenEnquiryStatus | null)} className="w-40" />}
          <Select size="sm" aria-label="Came from" value={s.source ?? ''} placeholder="From anywhere" options={SOURCE_OPTIONS} onChange={(v) => s.setSource((v || null) as EnquirySource | null)} className="w-40" />
          {s.manager && (
            <Select
              size="sm"
              aria-label="Owner"
              value={s.owner === null ? '' : String(s.owner)}
              placeholder="Anyone’s"
              options={[{ value: 'none', label: 'Nobody’s yet' }, ...s.people.map((p) => ({ value: String(p.id), label: p.name }))]}
              onChange={(v) => s.setOwner(v === '' ? null : v === 'none' ? 'none' : Number(v))}
              className="w-48"
            />
          )}
          {s.narrowed && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
              Clear the search and filters
            </GlassButton>
          )}
        </div>
      </div>

      <div>
        <GlassTable caption="Enquiries" columns={columns} rows={s.rows} rowKey={(r) => r.id} onRowClick={s.openEnquiry} rowLabel={(r) => `Open ${r.name}`} sort={s.tableSort} onSortChange={s.onSort} loading={s.loading} empty={empty} />
        {pagination && (
          <nav aria-label="Pages of enquiries" className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[13px] text-fg-muted" data-print="hide">
            <span className="tabular">
              {formatCount(pagination.from)}–{formatCount(pagination.to)} of {plural(s.total, 'enquiry', 'enquiries')}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <GlassButton size="sm" variant="ghost" icon={ChevronLeft} disabled={pagination.page <= 1} onClick={s.previousPage}>
                Previous
              </GlassButton>
              <span className="tabular">
                Page {formatCount(pagination.page)} of {formatCount(pagination.pages)}
              </span>
              <GlassButton size="sm" variant="ghost" icon={ChevronRight} iconPosition="end" disabled={pagination.page >= pagination.pages} onClick={s.nextPage}>
                Next
              </GlassButton>
            </span>
          </nav>
        )}
      </div>
    </div>
  )
}
