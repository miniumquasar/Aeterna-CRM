/**
 * The client file's Work tab: state and actions for ClientWorkTabView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * work domain.
 *
 * The channels:
 *  - `work.forClient`: the client's balance (owed, overdue, held on account
 *    and received), their open tasks and how many are done, the unbilled
 *    work in progress with its totals, the invoices and credit notes, and the
 *    receipts; a problem with Try again when it can't be read;
 *  - `wip.bill`: Bill unbilled, asked first, makes a draft invoice from every
 *    unbilled entry, with its toast, then opens the draft; invalidating
 *    through WORK_QUERIES.
 *
 * Also here: which dialog is open (a task, an entry of work, an invoice, or a
 * receipt, each new or opened on a row, a receipt perhaps for an invoice),
 * and All tasks and All work in progress for this client, opened through
 * navigate(). Each dialog runs its own saves.
 *
 *   const t = useClientWorkTab(clientId)
 *   if (t.state === 'ready') <ClientWorkTabView {...t} />
 */
import { useState } from 'react'
import type { ClientWork, ReceiptRow, TaskRow, WipEntry } from '@shared/contracts/work'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatAmountText, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { WORK_QUERIES } from './kit'

/** The dialog drawn over the tab: a task, an entry of work, an invoice or a receipt; `null` on a kind means a new one. */
export type ClientWorkDialog = { kind: 'task'; task: TaskRow | null } | { kind: 'wip'; entry: WipEntry | null } | { kind: 'invoice'; id: number | null } | { kind: 'receipt'; receipt: ReceiptRow | null; invoiceId?: number | null }

/** What ClientWorkTabView draws, and what it calls back, once the work has come. */
export interface ClientWorkTabReady {
  state: 'ready'
  /** The client whose file this is, for the dialogs' prefill. */
  clientId: number
  /** The client's work as last read. */
  work: ClientWork
  /** The dialog open over the tab, or null when none is. */
  dialog: ClientWorkDialog | null
  closeDialog: () => void
  /** Opens a task, or New task when null. */
  openTask: (task: TaskRow | null) => void
  /** Opens an entry of work, or Record work when null. */
  openWip: (entry: WipEntry | null) => void
  /** Opens an invoice, or New invoice when null. */
  openInvoice: (id: number | null) => void
  /** Opens a receipt, or Record a receipt (on account or for any invoice) when null. */
  openReceipt: (receipt: ReceiptRow | null) => void
  /** Record a receipt for that invoice (an invoice row's Receipt). */
  receiptFor: (invoiceId: number) => void
  /** Bill unbilled: asks first, then makes a draft invoice from every unbilled entry and opens it. */
  billUnbilled: () => Promise<void>
  /** The draft invoice is being made. */
  billing: boolean
  /** All tasks: the Tasks screen for this client. */
  allTasks: () => void
  /** All work in progress for this client: Work in progress for this client. */
  allWip: () => void
}

export type ClientWorkTabState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | ClientWorkTabReady

export function useClientWorkTab(clientId: number): ClientWorkTabState {
  const q = useApiQuery('work.forClient', { clientId })
  const [dialog, setDialog] = useState<ClientWorkDialog | null>(null)
  const confirm = useConfirm()
  const bill = useApiMutation('wip.bill', { invalidates: WORK_QUERIES })

  if (q.isError) return { state: 'error', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
  if (!q.data) return { state: 'loading' }
  const d = q.data
  const entries = d.wip.unbilled

  const billUnbilled = async (): Promise<void> => {
    const ok = await confirm({ title: `Bill ${plural(entries.length, 'entry', 'entries')} for ${d.client.name}?`, body: `A draft invoice for ${formatAmountText(d.wip.unbilledPence)} is made, with a line for each entry. You can change the lines before issuing it.`, confirmLabel: 'Make the draft invoice' })
    if (!ok) return
    bill.mutate(
      { clientId, entryIds: entries.map((e) => e.id) },
      {
        onSuccess: (r) => {
          toast.success('Draft invoice made', { description: r.note ?? undefined })
          setDialog({ kind: 'invoice', id: r.invoice.id })
        },
        onError: (e) => toast.error('The draft invoice couldn’t be made', { description: e.message })
      }
    )
  }

  return {
    state: 'ready',
    clientId,
    work: d,
    dialog,
    closeDialog: () => setDialog(null),
    openTask: (task) => setDialog({ kind: 'task', task }),
    openWip: (entry) => setDialog({ kind: 'wip', entry }),
    openInvoice: (id) => setDialog({ kind: 'invoice', id }),
    openReceipt: (receipt) => setDialog({ kind: 'receipt', receipt }),
    receiptFor: (invoiceId) => setDialog({ kind: 'receipt', receipt: null, invoiceId }),
    billUnbilled,
    billing: bill.isPending,
    allTasks: () => navigate('tasks', { clientId }),
    allWip: () => navigate('wip', { clientId })
  }
}
