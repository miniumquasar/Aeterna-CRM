/**
 * Work in progress, drawn: the header with its line and Record work; the
 * four tiles (unbilled, unbilled time, clients with unbilled work, the
 * oldest unbilled); the clients with unbilled work, most first, each with
 * Bill; the view, the search and the client and person filters; the
 * entries' table with its tick boxes (not in the billed view); the empty
 * states; the bulk bar for the ticked entries (Bill these, Mark billable or
 * Mark not billable); and the entry dialog. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useWipScreen(). Owned by the work domain.
 */
import { BadgePoundSterling, Clock, Hourglass, Plus, Receipt, SearchX, Users, X } from 'lucide-react'
import type { WipEntry } from '@shared/contracts/work'
import { WIP_VIEWS, WIP_VIEW_LABELS, formatMinutes } from '@shared/domain/work'
import { Amount, EmptyState, GlassBadge, GlassButton, GlassCard, GlassTable, LoadProblem, PageHeader, Reference, SearchInput, Segmented, Select, StatTile, Skeleton, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatAmountText, formatCount, formatDate, plural } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { BulkBar, ClientCell, ClientFilter, StandingBadge, Sub } from './kit'
import { WipDialog } from './WipDialog'
import type { WipScreenDialog, WipScreenState } from './useWipScreen'

const COLUMNS: Array<Column<WipEntry>> = [
  { id: 'date', header: 'Date', width: '7.5rem', sortValue: (r) => r.entryDate, cell: (r) => <span className="tabular whitespace-nowrap text-fg">{formatDate(r.entryDate)}</span> },
  { id: 'client', header: 'Client', width: '12rem', sortValue: (r) => r.client.name, cell: (r) => <ClientCell client={r.client} /> },
  {
    id: 'work',
    header: 'Work',
    sortValue: (r) => r.description,
    cell: (r) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium text-fg">{r.description}</span>
        <Sub>{[r.serviceLabel, r.kind === 'time' ? `${formatMinutes(r.minutes)} at ${formatAmountText(r.ratePence)} an hour` : 'Fixed fee'].filter(Boolean).join(' · ')}</Sub>
      </span>
    )
  },
  { id: 'value', header: 'Value', width: '7rem', align: 'end', sortValue: (r) => r.valuePence, cell: (r) => <Amount pence={r.valuePence} /> },
  {
    id: 'status',
    header: 'Status',
    width: '8.5rem',
    sortValue: (r) => (r.invoice ? 2 : r.billable ? 0 : 1),
    cell: (r) =>
      r.invoice ? (
        <span className="flex items-center gap-1.5">
          <StandingBadge standing={r.invoice.status === 'draft' ? 'draft' : r.invoice.status === 'cancelled' ? 'cancelled' : r.invoice.status === 'paid' ? 'paid' : 'open'} />
          <Reference className="text-xs text-fg-muted">{r.invoice.number ?? 'Draft'}</Reference>
        </span>
      ) : r.billable ? (
        <GlassBadge tone="warning" dot size="sm">
          Unbilled
        </GlassBadge>
      ) : (
        <GlassBadge tone="neutral" dot size="sm">
          Not billable
        </GlassBadge>
      )
  },
  { id: 'who', header: 'Who', width: '10rem', hideBelow: 'xl', sortValue: (r) => r.person?.name ?? null, cell: (r) => <PersonChip person={r.person} fallback="—" /> }
]

export function WipScreenView(s: WipScreenState): JSX.Element {
  const { show, totals, byClient, filtered } = s

  const header = (
    <PageHeader
      title="Work in progress"
      icon={Hourglass}
      subtitle={s.subtitle}
      actions={
        <WriteButton variant="primary" icon={Plus} onClick={s.newEntry} data-testid="wip-new">
          Record work
        </WriteButton>
      }
    />
  )

  const dialog = <WipDialogView dialog={s.dialog} onClose={s.closeDialog} onOpenInvoice={s.openInvoice} />

  if (s.problem) {
    return (
      <>
        {header}
        <LoadProblem title="Work in progress couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
        {dialog}
      </>
    )
  }

  if (s.nothingAtAll) {
    return (
      <>
        {header}
        <EmptyState
          icon={Hourglass}
          title="No work in progress yet"
          body="Record time at an hourly rate, or a fixed fee, against a client. Unbilled work adds up here per client, ready to put on an invoice with one click."
          action={
            <WriteButton variant="primary" icon={Plus} onClick={s.newEntry}>
              Record work
            </WriteButton>
          }
        />
        {dialog}
      </>
    )
  }

  return (
    <>
      {header}
      <div className="mb-[var(--gap-section)] grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Unbilled" value={totals ? <Amount pence={totals.unbilledPence} /> : ''} loading={!totals} icon={BadgePoundSterling} tone={totals && totals.unbilledPence > 0 ? 'accent' : 'neutral'} hint={totals ? plural(totals.unbilledEntries, 'entry', 'entries') : undefined} />
        <StatTile label="Unbilled time" value={totals ? formatMinutes(totals.unbilledMinutes) : ''} loading={!totals} icon={Clock} countUp={false} />
        <StatTile label="Clients with unbilled work" value={byClient ? formatCount(byClient.length) : ''} loading={!byClient} icon={Users} />
        <StatTile label="Oldest unbilled" value={byClient ? (s.oldestDays ? `${formatCount(s.oldestDays)} days` : '—') : ''} loading={!byClient} icon={Hourglass} tone={s.oldestStale ? 'warning' : 'neutral'} countUp={false} hint={s.oldestStale ? 'Worth billing soon' : undefined} />
      </div>

      <div className="grid grid-cols-1 gap-[var(--gap-section)] xl:grid-cols-[21rem_1fr]">
        <GlassCard title="By client" subtitle="Unbilled work, most first" padding="sm" className="self-start">
          {!byClient ? (
            <div className="px-2 py-2">
              <Skeleton lines={3} />
            </div>
          ) : byClient.length === 0 ? (
            <p className="px-2 py-2 text-[13px] text-fg-muted">Nothing is waiting to be billed.</p>
          ) : (
            <ul className="hairline divide-y">
              {byClient.map((c) => (
                <li key={c.client.id} className="flex items-center gap-3 px-2 py-2.5">
                  <button type="button" onClick={() => s.toggleClient(c.client.id)} aria-pressed={s.clientId === c.client.id} className="min-w-0 flex-1 rounded-lg text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
                    <span className="block truncate text-sm font-medium text-fg">{c.client.name}</span>
                    <span className="flex items-baseline gap-1.5 text-xs text-fg-muted">
                      <Amount pence={c.unbilledPence} className="text-[13px] font-medium text-fg" />
                      <span className="truncate">
                        · {plural(c.entries, 'entry', 'entries')} · from {formatDate(c.oldest)}
                      </span>
                    </span>
                  </button>
                  <WriteButton size="sm" icon={Receipt} aria-label={`Bill ${c.client.name}`} onClick={() => s.billClient(c)} loading={s.billingClientId === c.client.id}>
                    Bill
                  </WriteButton>
                </li>
              ))}
            </ul>
          )}
        </GlassCard>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3" data-print="hide">
            <Segmented label="Which entries" value={show} onChange={s.setShow} options={WIP_VIEWS.map((v) => ({ value: v, label: WIP_VIEW_LABELS[v] }))} />
            <div className="min-w-[14rem] flex-1">
              <SearchInput value={s.search} onChange={s.setSearch} label="Search work in progress" placeholder="A client, a description, a service" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2" data-print="hide">
            <ClientFilter value={s.client} onChange={(c) => s.setClientId(c?.id ?? null)} />
            {s.people.length > 0 && (
              <Select size="sm" aria-label="Who did it" value={s.personId === null ? '' : String(s.personId)} placeholder="Anyone" options={s.people.map((p) => ({ value: String(p.id), label: p.name }))} onChange={(v) => s.setPersonId(v ? Number(v) : null)} className="w-44" />
            )}
            {filtered && (
              <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
                Clear
              </GlassButton>
            )}
          </div>
          <GlassTable
            caption="Work in progress"
            columns={COLUMNS}
            rows={s.rows}
            rowKey={(r) => r.id}
            onRowClick={s.openEntry}
            rowLabel={(r) => `Open the entry “${r.description}” for ${r.client.name}, ${formatAmountText(r.valuePence)}`}
            initialSort={null}
            selectedKeys={s.tickable ? s.ticked : undefined}
            onSelectionChange={s.tickable ? s.setTicked : undefined}
            loading={s.loading}
            empty={
              filtered ? (
                <EmptyState size="sm" icon={SearchX} title="Nothing matches" body="No entry matches the search and filters." action={<GlassButton onClick={s.clear}>Clear the search and filters</GlassButton>} />
              ) : (
                <EmptyState size="sm" tone="success" icon={Hourglass} title={show === 'unbilled' ? 'Nothing unbilled' : `Nothing ${WIP_VIEW_LABELS[show].toLowerCase()}`} body={show === 'unbilled' ? 'Every billable entry is on an invoice.' : 'No entries of this kind yet.'} />
              )
            }
          />
          {s.total > s.rows.length && (
            <p className="text-[13px] text-fg-muted">
              Showing the first {formatCount(s.rows.length)} of {plural(s.total, 'entry', 'entries')}. Narrow the list with the search or the filters.
            </p>
          )}
          {s.ticked.size > 0 && (
            <BulkBar label="Ticked entries">
              <span className="text-sm font-medium text-fg">
                {plural(s.tickedEntries.length, 'entry', 'entries')} ticked · <Amount pence={s.tickedPence} />
              </span>
              {s.oneClient && s.allUnbilled && s.allBillable && (
                <WriteButton size="sm" variant="primary" icon={Receipt} loading={s.billing} onClick={s.billTicked}>
                  Bill these
                </WriteButton>
              )}
              {!s.oneClient && <span className="text-[13px] text-fg-muted">Tick one client’s entries to bill them together.</span>}
              {s.allUnbilled && (
                <WriteButton size="sm" loading={s.markingBillable} onClick={() => s.markBillable(!s.allBillable)}>
                  {s.allBillable ? 'Mark not billable' : 'Mark billable'}
                </WriteButton>
              )}
              <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clearTicks} className="ml-auto">
                Clear
              </GlassButton>
            </BulkBar>
          )}
        </div>
      </div>
      {dialog}
    </>
  )
}

/** The entry dialog over the list: work to record (for a client, if one was chosen) or an entry to open. */
function WipDialogView({ dialog, onClose, onOpenInvoice }: { dialog: WipScreenDialog | null; onClose: () => void; onOpenInvoice: (invoiceId: number) => void }): JSX.Element | null {
  if (dialog?.kind === 'new') return <WipDialog entry={null} prefill={{ clientId: dialog.clientId }} onClose={onClose} />
  if (dialog?.kind === 'edit') return <WipDialog entry={dialog.entry} onClose={onClose} onOpenInvoice={onOpenInvoice} />
  return null
}
