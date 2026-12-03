/**
 * Work in progress: state and actions for WipScreenView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the work
 * domain.
 *
 * The channels:
 *  - `wip.list`: the entries in the chosen view, client, person and search,
 *    with the totals, the clients with unbilled work and the people to
 *    filter by (the last list stays on screen while the next one comes);
 *  - `clients.get`: the chosen client's name and code, for the client filter;
 *  - `wip.bill` (a client's Bill, or Bill these on one client's ticked
 *    entries), asked first, with its toast and Open the draft, and the
 *    toast that says nothing was unbilled when main found none (R-05);
 *  - `wip.setBillable` (Mark billable or Mark not billable on the ticked
 *    entries), with its toast;
 *  both invalidating through WORK_QUERIES.
 *
 * Also here: a link that filters to one client or starts recording work for
 * them (read once and then taken off the route), the ticked rows and what
 * they allow, the figures for the tiles, the header's line, and which dialog
 * is open. The view, client, person, search and dialog live in wipState.ts,
 * so coming back from a client file finds the list as it was.
 *
 *   const s = useWipScreen(params)
 *   <WipScreenView {...s} />
 */
import { useEffect, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { BillWipInput, WipClientTotal, WipEntry, WipTotals, WipView } from '@shared/contracts/work'
import type { PersonRef } from '@shared/contracts/clients'
import { daysBetween } from '@shared/domain/dates'
import type { RowKey } from '@renderer/components/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatAmountText, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { WORK_QUERIES } from './kit'
import { useWipState, type WipDialogRequest } from './wipState'

/** Unbilled work older than this many days is worth billing soon. */
const STALE_DAYS = 60

/** The chosen client, once its name has come. */
export interface WipClient {
  id: number
  name: string
  code: string
}

/** The dialog drawn over the list: work to record (for a client, if one is chosen) or an entry to open. */
export type WipScreenDialog = WipDialogRequest

export interface WipScreenState {
  /** Which entries: unbilled, billed or not billable. */
  show: WipView
  /** Changing the view clears the ticks. */
  setShow: (show: WipView) => void
  /** The search as typed. */
  search: string
  setSearch: (search: string) => void
  clientId: number | null
  /** The chosen client, or null for none (or while its name is on its way). */
  client: WipClient | null
  setClientId: (clientId: number | null) => void
  /** The by-client list chooses a client, or lets go of the one chosen. */
  toggleClient: (clientId: number) => void
  personId: number | null
  setPersonId: (personId: number | null) => void
  /** The people to filter by, once the list has come. */
  people: PersonRef[]
  /** A client, person or search filter is set. */
  filtered: boolean
  /** Clears the search and the client and person filters (the view stays). */
  clear: () => void
  /** The header's line under the title. */
  subtitle: string
  /** The list couldn't be loaded and nothing is shown yet. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** Nothing recorded at all, with no filter set: the screen's own empty state. */
  nothingAtAll: boolean
  /** The totals across everything the person may see, once the list has come. */
  totals: WipTotals | undefined
  /** The clients with unbilled work, most first, once the list has come. */
  byClient: WipClientTotal[] | undefined
  /** How many days the oldest unbilled work has waited (0 for none). */
  oldestDays: number
  /** The oldest unbilled work is worth billing soon. */
  oldestStale: boolean
  /** The list's rows, how many it found in all, and whether it is still on its way. */
  rows: WipEntry[]
  total: number
  loading: boolean
  /** Rows can be ticked (not in the billed view). */
  tickable: boolean
  /** The ticked rows' ids. */
  ticked: ReadonlySet<RowKey>
  setTicked: (keys: Set<RowKey>) => void
  clearTicks: () => void
  /** The ticked entries among the rows shown, and what they come to. */
  tickedEntries: WipEntry[]
  tickedPence: number
  /** The ticked entries are all one client's. */
  oneClient: boolean
  /** None of the ticked entries is on an invoice. */
  allUnbilled: boolean
  /** Every ticked entry is billable. */
  allBillable: boolean
  /** Bills one client's ticked entries on a draft invoice, asked first. */
  billTicked: () => void
  /** Bills every unbilled entry a client has, asked first. */
  billClient: (client: WipClientTotal) => void
  billing: boolean
  /** The client whose Bill is with the main process, or null. */
  billingClientId: number | null
  /** Marks the ticked entries billable or not billable. */
  markBillable: (billable: boolean) => void
  markingBillable: boolean
  /** The dialog drawn over the list, or null. */
  dialog: WipScreenDialog | null
  /** Opens Record work (for the chosen client, if any). */
  newEntry: () => void
  openEntry: (entry: WipEntry) => void
  closeDialog: () => void
  /** Goes to an invoice in Billing. */
  openInvoice: (invoiceId: number) => void
}

export function useWipScreen(params: RouteParams): WipScreenState {
  const state = useWipState()
  const { show, clientId, personId, search, dialog } = state
  const query = useDebounced(search.trim(), 150)
  const [selected, setSelected] = useState<Set<RowKey>>(new Set())
  const confirm = useConfirm()

  // A link may filter to one client, or start recording work for them.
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

  const rows = data?.rows ?? []
  const chosen = rows.filter((r) => selected.has(r.id))
  const oneClient = chosen.length > 0 && chosen.every((r) => r.client.id === chosen[0].client.id)
  const allUnbilled = chosen.every((r) => !r.invoice)
  const allBillable = chosen.every((r) => r.billable)
  const markBillable = (value: boolean): void => {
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

  const subtitle = totals?.unbilledEntries ? `${formatAmountText(totals.unbilledPence)} unbilled across ${plural(data?.byClient.length ?? 0, 'client')}` : 'Time and work not yet billed'
  const oldestDays = totals && data?.byClient.length ? data.byClient.reduce((d, c) => Math.max(d, daysBetween(c.oldest, data.today)), 0) : 0

  return {
    show,
    setShow: (v) => {
      state.set({ show: v })
      setSelected(new Set())
    },
    search,
    setSearch: (v) => state.set({ search: v }),
    clientId,
    client: clientRef.data ? { id: clientRef.data.id, name: clientRef.data.name, code: clientRef.data.code } : null,
    setClientId: (id) => state.set({ clientId: id }),
    toggleClient: (id) => state.set({ clientId: clientId === id ? null : id }),
    personId,
    setPersonId: (id) => state.set({ personId: id }),
    people: data?.people ?? [],
    filtered,
    clear: () => state.set({ clientId: null, personId: null, search: '' }),
    subtitle,
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    nothingAtAll: !!totals && totals.unbilledEntries === 0 && totals.billedPence === 0 && totals.notBillablePence === 0 && !filtered,
    totals,
    byClient: data?.byClient,
    oldestDays,
    oldestStale: oldestDays > STALE_DAYS,
    rows,
    total: data?.total ?? 0,
    loading: list.isPending,
    tickable: show !== 'billed',
    ticked: selected,
    setTicked: setSelected,
    clearTicks: () => setSelected(new Set()),
    tickedEntries: chosen,
    tickedPence: chosen.reduce((s, r) => s + r.valuePence, 0),
    oneClient,
    allUnbilled,
    allBillable,
    billTicked: () => {
      if (chosen.length > 0) void billEntries(chosen[0].client, chosen)
    },
    billClient: (c) => void billClient(c),
    billing: bill.isPending,
    billingClientId: bill.isPending ? (bill.variables?.clientId ?? null) : null,
    markBillable,
    markingBillable: billable.isPending,
    dialog,
    newEntry: () => state.set({ dialog: { kind: 'new', clientId } }),
    openEntry: (entry) => state.set({ dialog: { kind: 'edit', entry } }),
    closeDialog: () => state.set({ dialog: null }),
    openInvoice: (id) => navigate('billing', { tab: 'invoices', invoice: id })
  }
}
