/**
 * Billing: state and actions for BillingScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the work domain.
 *
 * The channel: `billing.summary`, what is owed, overdue and held, aged from
 * each invoice's due date, and the work not yet billed: the header's line,
 * the four tiles (or the problem with Try again in their place) and the
 * card of what is owed by age. The screen saves nothing itself: the
 * invoice, receipt and numbering dialogs and the tabs invalidate through
 * WORK_QUERIES.
 *
 * Also here: the tab shown (from the route), a link that asks for a dialog
 * ({ invoice: id } opens an invoice; { new: 'invoice' | 'receipt',
 * clientId } starts one; read once, then taken off the route, the tab
 * kept), which dialog is open (in billingState.ts, so a route change can
 * ask for one), whether Numbering is offered (managers and partners), the
 * age bands' colours from the theme's sequential chart scale (older is
 * darker), and where every tile and tab goes, so the view never reaches
 * the router.
 *
 *   const s = useBillingScreen(params)
 *   <BillingScreenView {...s} panel={the tab's content} dialog={the dialog asked for} />
 */
import { useEffect } from 'react'
import type { InvoiceRow, ReceiptRow, ReceivablesSummary } from '@shared/contracts/work'
import { AGED_BUCKETS, AGED_BUCKET_LABELS, type AgedBucket } from '@shared/domain/money'
import { roleAtLeast } from '@shared/domain/roles'
import type { Tone } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatAmountText, plural } from '@renderer/lib/format'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { useTheme } from '@renderer/theme'
import { useBillingState, type BillingDialogRequest } from './billingState'

/** The header's line while there is nothing owed and no invoice open, or until the totals have come. */
const QUIET_SUBTITLE = 'Invoices, receipts and what is owed'

/** The screen's three tabs. */
export type BillingTab = 'invoices' | 'receipts' | 'owed'

/** Why the totals couldn't be worked out, with Try again. */
export interface BillingProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

/** One of the four tiles. */
export interface BillingTile {
  /** The figure, once the totals have come; null while they are worked out. */
  pence: number | null
  tone: Tone
  /** The line under the figure; none for Owed, Overdue and Held on account until the totals have come. */
  hint: string | undefined
  /** Where the tile goes. */
  open: () => void
}

export interface BillingTiles {
  owed: BillingTile
  overdue: BillingTile
  held: BillingTile
  unbilled: BillingTile
}

/** One age band of what is owed. */
export interface BillingAgedBand {
  id: AgedBucket
  label: string
  pence: number
  /** Its colour on the theme's sequential chart scale: older is darker. */
  colour: string
  /** Its share of what is owed, in per cent (the bar's width). */
  share: number
  /** Its share rounded to a whole per cent, for the legend. */
  percent: number
}

/** What is owed by how long overdue, as one bar and its legend. */
export interface BillingAged {
  /** Every band, youngest first, for the legend. */
  bands: BillingAgedBand[]
  /** The bands with something in them, for the bar. */
  bar: BillingAgedBand[]
  /** The bar's words for a screen reader: each band in it and its sum. */
  label: string
}

export interface BillingScreenState {
  /** The header's line: what is owed and overdue, or what the screen is for. */
  subtitle: string
  /** Numbering is offered in the header (managers and partners). */
  numbering: boolean
  openNumbering: () => void
  /** Record a receipt, for no invoice in particular. */
  recordReceipt: () => void
  /** A new invoice, for no client in particular. */
  newInvoice: () => void
  /** Why the totals couldn't be worked out, while none have come; null otherwise. The tiles are not shown while it is set. */
  problem: BillingProblem | null
  tiles: BillingTiles
  /** What is owed by age, while anything is owed; null otherwise. */
  aged: BillingAged | null
  /** The tab shown, from the route. */
  tab: BillingTab
  /** Show another tab (called with the tab's id). */
  setTab: (id: string) => void
  /** Open an invoice (Invoices). */
  openInvoice: (invoiceId: number) => void
  /** Record a receipt against an invoice (Invoices). */
  receiptFor: (invoice: InvoiceRow) => void
  /** Open a receipt (Receipts). */
  openReceipt: (receipt: ReceiptRow) => void
  /** The dialog asked for by a button, a tab or a link; null while none is open. */
  dialogRequest: BillingDialogRequest | null
  closeDialog: () => void
}

/** The tab a route asks for: Invoices unless it names Receipts or Owed by client. */
function tabFrom(params: RouteParams): BillingTab {
  return params.tab === 'receipts' ? 'receipts' : params.tab === 'owed' ? 'owed' : 'invoices'
}

/** The header's line: what is owed by how many clients, and what is overdue. */
function subtitleFor(s: ReceivablesSummary | undefined): string {
  if (!s || (s.owedPence === 0 && s.openInvoices === 0)) return QUIET_SUBTITLE
  return [
    `${formatAmountText(s.owedPence)} owed by ${plural(s.clientsOwing, 'client')}`,
    s.overduePence > 0 ? `${formatAmountText(s.overduePence)} overdue on ${plural(s.overdueInvoices, 'invoice')}` : 'nothing overdue'
  ].join(' · ')
}

/** The four tiles' figures, tones and lines, as the totals stand (none yet while they are worked out). */
function tilesFor(s: ReceivablesSummary | undefined): BillingTiles {
  return {
    owed: {
      pence: s ? s.owedPence : null,
      tone: s && s.owedPence > 0 ? 'accent' : 'neutral',
      hint: s ? (s.openInvoices ? `${plural(s.openInvoices, 'open invoice')}${s.draftInvoices ? ` · ${plural(s.draftInvoices, 'draft')}` : ''}` : s.draftInvoices ? plural(s.draftInvoices, 'draft') : 'Every invoice is settled') : undefined,
      open: () => navigate('billing', { tab: 'invoices' })
    },
    overdue: {
      pence: s ? s.overduePence : null,
      tone: s && s.overduePence > 0 ? 'danger' : 'success',
      hint: s ? (s.overdueInvoices ? plural(s.overdueInvoices, 'invoice past its due date', 'invoices past their due date') : 'Nothing past its due date') : undefined,
      open: () => navigate('billing', { tab: 'owed' })
    },
    held: {
      pence: s ? s.creditPence : null,
      tone: s && s.creditPence > 0 ? 'info' : 'neutral',
      hint: s ? (s.creditPence > 0 ? 'Received beyond what was owed' : `${formatAmountText(s.receivedPence)} received in all`) : undefined,
      open: () => navigate('billing', { tab: 'receipts' })
    },
    unbilled: {
      pence: s ? s.unbilledWipPence : null,
      tone: s && s.unbilledWipPence > 0 ? 'warning' : 'neutral',
      hint: s && s.unbilledWipPence > 0 ? 'Ready to put on an invoice' : 'Work in progress',
      open: () => navigate('wip')
    }
  }
}

/** What is owed by age, each band coloured by its place on the sequential scale (the last colour for any band beyond it). */
function agedFor(s: ReceivablesSummary, colours: readonly string[]): BillingAged {
  const total = s.owedPence
  const bands = AGED_BUCKETS.map((b, i): BillingAgedBand => {
    const pence = s.aged[b]
    const share = (pence / total) * 100
    return { id: b, label: AGED_BUCKET_LABELS[b], pence, colour: colours[Math.min(i, colours.length - 1)], share, percent: Math.round(share) }
  })
  const bar = bands.filter((b) => b.pence > 0)
  return { bands, bar, label: bar.map((b) => `${b.label}: ${formatAmountText(b.pence)}`).join('; ') }
}

export function useBillingScreen(params: RouteParams): BillingScreenState {
  const actor = useActor()
  const { dialog, set } = useBillingState()
  const { tokens } = useTheme()
  const summary = useApiQuery('billing.summary', undefined)
  const s = summary.data

  // A link may ask for a dialog: an invoice from Go to…, a new invoice or receipt for a client.
  const paramsKey = JSON.stringify(params)
  useEffect(() => {
    const p = JSON.parse(paramsKey) as Record<string, string | number>
    const keep: Record<string, string | number> = typeof p.tab === 'string' ? { tab: p.tab } : {}
    const clientId = typeof p.clientId === 'number' && p.clientId > 0 ? p.clientId : null
    const state = useBillingState.getState()
    if (typeof p.invoice === 'number' && p.invoice > 0) state.set({ dialog: { kind: 'invoice', id: p.invoice } })
    else if (p.new === 'invoice') state.set({ dialog: { kind: 'newInvoice', prefill: { clientId } } })
    else if (p.new === 'receipt') state.set({ dialog: { kind: 'receipt', receipt: null, prefill: { clientId } } })
    else return
    navigate('billing', keep, { replace: true })
  }, [paramsKey])

  return {
    subtitle: subtitleFor(s),
    numbering: roleAtLeast(actor?.role, 'manager'),
    openNumbering: () => set({ dialog: { kind: 'settings' } }),
    recordReceipt: () => set({ dialog: { kind: 'receipt', receipt: null } }),
    newInvoice: () => set({ dialog: { kind: 'newInvoice' } }),
    problem: summary.isError && !s ? { error: summary.error, retry: () => void summary.refetch(), retrying: summary.isFetching } : null,
    tiles: tilesFor(s),
    aged: s && s.owedPence > 0 ? agedFor(s, tokens.chartSequential) : null,
    tab: tabFrom(params),
    setTab: (id) => navigate('billing', { tab: id }, { replace: true }),
    openInvoice: (id) => set({ dialog: { kind: 'invoice', id } }),
    receiptFor: (inv) => set({ dialog: { kind: 'receipt', receipt: null, prefill: { clientId: inv.client.id, invoiceId: inv.id } } }),
    openReceipt: (r) => set({ dialog: { kind: 'receipt', receipt: r } }),
    dialogRequest: dialog,
    closeDialog: () => set({ dialog: null })
  }
}
