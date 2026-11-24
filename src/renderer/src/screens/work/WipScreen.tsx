/**
 * Work in progress: time and fixed fees not yet billed, with the total per
 * client and a Bill button that puts a client's entries on a draft invoice;
 * tick boxes bill or write off a selection; the billed and not-billable
 * entries are a filter away. Owned by the work domain.
 *
 * Links can open it: { clientId } filters to one client; { new: 'entry', clientId } records work for them.
 */
import { useEffect, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { BadgePoundSterling, Clock, Hourglass, Plus, Receipt, SearchX, Users, X } from 'lucide-react'
import type { BillWipInput, WipClientTotal, WipEntry, WipView } from '@shared/contracts/work'
import { WIP_VIEWS, WIP_VIEW_LABELS, formatMinutes } from '@shared/domain/work'
import { daysBetween } from '@shared/domain/dates'
import { Amount, EmptyState, GlassBadge, GlassButton, GlassCard, GlassTable, LoadProblem, PageHeader, Reference, SearchInput, Segmented, Select, StatTile, Skeleton, toast, useConfirm, type Column, type RowKey } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatAmountText, formatCount, formatDate, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { BulkBar, ClientCell, ClientFilter, StandingBadge, Sub, WORK_QUERIES } from './kit'
import { WipDialog } from './WipDialog'
import { useWipState } from './wipState'

export default function WipScreen({ params }: ScreenProps): JSX.Element {
  const state = useWipState()
  const { show, clientId, personId, search, dialog } = state
  const query = useDebounced(search.trim(), 150)
  const [selected, setSelected] = useState<Set<RowKey>>(new Set())
  const confirm = useConfirm()

  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const p = JSON.parse(paramsKey) as Record<string, string | number>
    if (Object.keys(p).length === 0) return
    const clientId = typeof p.clientId === 'number' && p.clientId > 0 ? p.clientId : null
    const s = useWipState.getState()
    if (p.new === 'entry') s.set({ dialog: { kind: 'new', clientId } })
    else if (clientId) s.set({ clientId })
    navigate('wip', {}, { replace: true })
  }, [paramsKey])

  const list = useApiQuery('wip.list', { show, clientId, personId, search: query }, { placeholderData: keepPreviousData })
  const clientRef = useApiQuery('clients.get', { id: clientId ?? 0 }, { enabled: clientId !== null })
  const bill = useApiMutation('wip.bill', { invalidates: WORK_QUERIES })
  const billable = useApiMutation('wip.setBillable', { invalidates: WORK_QUERIES })
  const data = list.data
  const totals = data?.totals
  const filtered = clientId !== null || personId !== null || query !== ''
  const clear = (): void => state.set({ clientId: null, personId: null, search: '' })

  const askAndBill = async (client: { id: number; name: string }, count: number, total: number, req: BillWipInput): Promise<void> => {
    const ok = await confirm({
      title: `Bill ${plural(count, 'entry', 'entries')} for ${client.name}?`,
      body: `A draft invoice for ${formatAmountText(total)} is made, with a line for each entry. You can change the lines before issuing it.`,
      confirmLabel: 'Make the draft invoice'
    })
    if (!ok) return
    bill.mutate(req, {
      onSuccess: (r) => {
        setSelected(new Set())
        toast.success(`Draft invoice made for ${client.name}`, { description: r.note ?? undefined, action: { label: 'Open the draft', onClick: () => navigate('billing', { tab: 'invoices', invoice: r.invoice.id }) } })
      },
      onError: (e) => {
        // Main bills what is unbilled when it runs; if that turns out to be nothing, say so (R-05).
        if (req.allUnbilled && e.code === 'conflict' && !e.field) toast.info(`Nothing unbilled for ${client.name}`)
        else toast.error('The draft invoice couldn’t be made', { description: e.message })
      }
    })
  }
  const billEntries = (client: { id: number; name: string }, entries: Array<{ id: number; valuePence: number }>): Promise<void> =>
    askAndBill(client, entries.length, entries.reduce((s, e) => s + e.valuePence, 0), { clientId: client.id, entryIds: entries.map((e) => e.id) })
  // Main reads and bills every unbilled entry the client has in one step, however many (R-05);
  // the question uses the client's figures from the list.
  const billClient = async (c: WipClientTotal): Promise<void> => {
    if (c.entries === 0) {
      toast.info(`Nothing unbilled for ${c.client.name}`)
      return
    }
    await askAndBill(c.client, c.entries, c.unbilledPence, { clientId: c.client.id, allUnbilled: true })
  }

  const chosen = (data?.rows ?? []).filter((r) => selected.has(r.id))
  const oneClient = chosen.length > 0 && chosen.every((r) => r.client.id === chosen[0].client.id)
  const allUnbilled = chosen.every((r) => !r.invoice)
  const allBillable = chosen.every((r) => r.billable)
  const setBillableFor = (value: boolean): void => {
    billable.mutate(
      { ids: chosen.map((r) => r.id), billable: value },
      {
        onSuccess: (r) => {
          toast.success(value ? `${plural(r.changed, 'entry', 'entries')} marked billable` : `${plural(r.changed, 'entry', 'entries')} marked not billable`)
          setSelected(new Set())
        },
        onError: (e) => toast.error('The entries couldn’t be changed', { description: e.message })
      }
    )
  }

  const columns: Array<Column<WipEntry>> = [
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

  const header = (
    <PageHeader
      title="Work in progress"
      icon={Hourglass}
      subtitle={totals ? (totals.unbilledEntries ? `${formatAmountText(totals.unbilledPence)} unbilled across ${plural(data?.byClient.length ?? 0, 'client')}` : 'Time and work not yet billed') : 'Time and work not yet billed'}
      actions={
        <WriteButton variant="primary" icon={Plus} onClick={() => state.set({ dialog: { kind: 'new', clientId } })} data-testid="wip-new">
          Record work
        </WriteButton>
      }
    />
  )

  const dialogEl =
    dialog?.kind === 'new' ? (
      <WipDialog entry={null} prefill={{ clientId: dialog.clientId }} onClose={() => state.set({ dialog: null })} />
    ) : dialog?.kind === 'edit' ? (
      <WipDialog entry={dialog.entry} onClose={() => state.set({ dialog: null })} onOpenInvoice={(id) => navigate('billing', { tab: 'invoices', invoice: id })} />
    ) : null

  if (list.isError && !data) {
    return (
      <>
        {header}
        <LoadProblem title="Work in progress couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} />
        {dialogEl}
      </>
    )
  }

  const nothingAtAll = !!totals && totals.unbilledEntries === 0 && totals.billedPence === 0 && totals.notBillablePence === 0 && !filtered
  if (data && nothingAtAll) {
    return (
      <>
        {header}
        <EmptyState
          icon={Hourglass}
          title="No work in progress yet"
          body="Record time at an hourly rate, or a fixed fee, against a client. Unbilled work adds up here per client, ready to put on an invoice with one click."
          action={
            <WriteButton variant="primary" icon={Plus} onClick={() => state.set({ dialog: { kind: 'new' } })}>
              Record work
            </WriteButton>
          }
        />
        {dialogEl}
      </>
    )
  }

  const oldestDays = totals && data?.byClient.length ? data.byClient.reduce((d, c) => Math.max(d, daysBetween(c.oldest, data.today)), 0) : 0

  return (
    <>
      {header}
      <div className="mb-[var(--gap-section)] grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Unbilled" value={totals ? <Amount pence={totals.unbilledPence} /> : ''} loading={!totals} icon={BadgePoundSterling} tone={totals && totals.unbilledPence > 0 ? 'accent' : 'neutral'} hint={totals ? plural(totals.unbilledEntries, 'entry', 'entries') : undefined} />
        <StatTile label="Unbilled time" value={totals ? formatMinutes(totals.unbilledMinutes) : ''} loading={!totals} icon={Clock} countUp={false} />
        <StatTile label="Clients with unbilled work" value={data ? formatCount(data.byClient.length) : ''} loading={!data} icon={Users} />
        <StatTile label="Oldest unbilled" value={data ? (oldestDays ? `${formatCount(oldestDays)} days` : '—') : ''} loading={!data} icon={Hourglass} tone={oldestDays > 60 ? 'warning' : 'neutral'} countUp={false} hint={oldestDays > 60 ? 'Worth billing soon' : undefined} />
      </div>

      <div className="grid grid-cols-1 gap-[var(--gap-section)] xl:grid-cols-[21rem_1fr]">
        <GlassCard title="By client" subtitle="Unbilled work, most first" padding="sm" className="self-start">
          {!data ? (
            <div className="px-2 py-2">
              <Skeleton lines={3} />
            </div>
          ) : data.byClient.length === 0 ? (
            <p className="px-2 py-2 text-[13px] text-fg-muted">Nothing is waiting to be billed.</p>
          ) : (
            <ul className="hairline divide-y">
              {data.byClient.map((c) => (
                <li key={c.client.id} className="flex items-center gap-3 px-2 py-2.5">
                  <button type="button" onClick={() => state.set({ clientId: clientId === c.client.id ? null : c.client.id })} aria-pressed={clientId === c.client.id} className="min-w-0 flex-1 rounded-lg text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
                    <span className="block truncate text-sm font-medium text-fg">{c.client.name}</span>
                    <span className="flex items-baseline gap-1.5 text-xs text-fg-muted">
                      <Amount pence={c.unbilledPence} className="text-[13px] font-medium text-fg" />
                      <span className="truncate">
                        · {plural(c.entries, 'entry', 'entries')} · from {formatDate(c.oldest)}
                      </span>
                    </span>
                  </button>
                  <WriteButton size="sm" icon={Receipt} aria-label={`Bill ${c.client.name}`} onClick={() => void billClient(c)} loading={bill.isPending && bill.variables?.clientId === c.client.id}>
                    Bill
                  </WriteButton>
                </li>
              ))}
            </ul>
          )}
        </GlassCard>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3" data-print="hide">
            <Segmented
              label="Which entries"
              value={show}
              onChange={(v: WipView) => {
                state.set({ show: v })
                setSelected(new Set())
              }}
              options={WIP_VIEWS.map((v) => ({ value: v, label: WIP_VIEW_LABELS[v] }))}
            />
            <div className="min-w-[14rem] flex-1">
              <SearchInput value={search} onChange={(v) => state.set({ search: v })} label="Search work in progress" placeholder="A client, a description, a service" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2" data-print="hide">
            <ClientFilter value={clientRef.data ? { id: clientRef.data.id, name: clientRef.data.name, code: clientRef.data.code } : null} onChange={(c) => state.set({ clientId: c?.id ?? null })} />
            {(data?.people.length ?? 0) > 0 && (
              <Select size="sm" aria-label="Who did it" value={personId === null ? '' : String(personId)} placeholder="Anyone" options={(data?.people ?? []).map((p) => ({ value: String(p.id), label: p.name }))} onChange={(v) => state.set({ personId: v ? Number(v) : null })} className="w-44" />
            )}
            {filtered && (
              <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
                Clear
              </GlassButton>
            )}
          </div>
          <GlassTable
            caption="Work in progress"
            columns={columns}
            rows={data?.rows ?? []}
            rowKey={(r) => r.id}
            onRowClick={(r) => state.set({ dialog: { kind: 'edit', entry: r } })}
            rowLabel={(r) => `Open the entry “${r.description}” for ${r.client.name}, ${formatAmountText(r.valuePence)}`}
            initialSort={null}
            selectedKeys={show === 'billed' ? undefined : selected}
            onSelectionChange={show === 'billed' ? undefined : setSelected}
            loading={list.isPending}
            empty={
              filtered ? (
                <EmptyState size="sm" icon={SearchX} title="Nothing matches" body="No entry matches the search and filters." action={<GlassButton onClick={clear}>Clear the search and filters</GlassButton>} />
              ) : (
                <EmptyState size="sm" tone="success" icon={Hourglass} title={show === 'unbilled' ? 'Nothing unbilled' : `Nothing ${WIP_VIEW_LABELS[show].toLowerCase()}`} body={show === 'unbilled' ? 'Every billable entry is on an invoice.' : 'No entries of this kind yet.'} />
              )
            }
          />
          {data && data.total > data.rows.length && (
            <p className="text-[13px] text-fg-muted">
              Showing the first {formatCount(data.rows.length)} of {plural(data.total, 'entry', 'entries')}. Narrow the list with the search or the filters.
            </p>
          )}
          {selected.size > 0 && (
            <BulkBar label="Ticked entries">
              <span className="text-sm font-medium text-fg">
                {plural(chosen.length, 'entry', 'entries')} ticked · <Amount pence={chosen.reduce((s, r) => s + r.valuePence, 0)} />
              </span>
              {oneClient && allUnbilled && allBillable && (
                <WriteButton size="sm" variant="primary" icon={Receipt} loading={bill.isPending} onClick={() => void billEntries(chosen[0].client, chosen)}>
                  Bill these
                </WriteButton>
              )}
              {!oneClient && <span className="text-[13px] text-fg-muted">Tick one client’s entries to bill them together.</span>}
              {allUnbilled && (
                <WriteButton size="sm" loading={billable.isPending} onClick={() => setBillableFor(!allBillable)}>
                  {allBillable ? 'Mark not billable' : 'Mark billable'}
                </WriteButton>
              )}
              <GlassButton size="sm" variant="ghost" icon={X} onClick={() => setSelected(new Set())} className="ml-auto">
                Clear
              </GlassButton>
            </BulkBar>
          )}
        </div>
      </div>
      {dialogEl}
    </>
  )
}
