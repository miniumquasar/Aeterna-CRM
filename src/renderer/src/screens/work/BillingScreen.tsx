/**
 * Billing: what is owed, overdue and held, aged from each invoice's due
 * date; then invoices, receipts and the balance by client, each a tab.
 * Owned by the work domain.
 *
 * Links can open it: { tab: 'invoices' | 'receipts' | 'owed', invoice: id }
 * opens an invoice; { new: 'invoice' | 'receipt', clientId } starts one.
 */
import { useEffect } from 'react'
import { BadgePoundSterling, Hourglass, PiggyBank, Plus, Receipt, Settings2, TriangleAlert, Wallet } from 'lucide-react'
import type { AgedBuckets } from '@shared/contracts/work'
import { AGED_BUCKETS, AGED_BUCKET_LABELS } from '@shared/domain/money'
import { roleAtLeast } from '@shared/domain/roles'
import { Amount, GlassButton, GlassCard, LoadProblem, PageHeader, StatTile, Tabs } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { formatAmountText, formatCount, plural } from '@renderer/lib/format'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { useTheme } from '@renderer/theme'
import { BillingSettingsDialog } from './BillingSettingsDialog'
import { InvoiceDialog } from './InvoiceDialog'
import { InvoicesTab } from './InvoicesTab'
import { OwedTab } from './OwedTab'
import { ReceiptDialog } from './ReceiptDialog'
import { ReceiptsTab } from './ReceiptsTab'
import { useBillingState } from './billingState'

const TABS = [
  { id: 'invoices', label: 'Invoices', icon: Receipt },
  { id: 'receipts', label: 'Receipts', icon: Wallet },
  { id: 'owed', label: 'Owed by client', icon: BadgePoundSterling }
] as const
type TabId = (typeof TABS)[number]['id']

export default function BillingScreen({ params }: ScreenProps): JSX.Element {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const tab: TabId = params.tab === 'receipts' ? 'receipts' : params.tab === 'owed' ? 'owed' : 'invoices'
  const { dialog, set } = useBillingState()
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

  const close = (): void => set({ dialog: null })
  const openDialog =
    dialog?.kind === 'invoice' ? (
      <InvoiceDialog invoiceId={dialog.id} onClose={close} showClientLink />
    ) : dialog?.kind === 'newInvoice' ? (
      <InvoiceDialog invoiceId={null} prefill={dialog.prefill} onClose={close} showClientLink />
    ) : dialog?.kind === 'receipt' ? (
      <ReceiptDialog receipt={dialog.receipt} prefill={dialog.prefill} onClose={close} />
    ) : dialog?.kind === 'settings' ? (
      <BillingSettingsDialog onClose={close} />
    ) : null

  const subtitle = s
    ? s.owedPence === 0 && s.openInvoices === 0
      ? 'Invoices, receipts and what is owed'
      : [`${formatAmountText(s.owedPence)} owed by ${plural(s.clientsOwing, 'client')}`, s.overduePence > 0 ? `${formatAmountText(s.overduePence)} overdue on ${plural(s.overdueInvoices, 'invoice')}` : 'nothing overdue'].join(' · ')
    : 'Invoices, receipts and what is owed'

  return (
    <>
      <PageHeader
        title="Billing"
        icon={Receipt}
        subtitle={subtitle}
        actions={
          <>
            {manager && (
              <GlassButton variant="ghost" icon={Settings2} onClick={() => set({ dialog: { kind: 'settings' } })}>
                Numbering
              </GlassButton>
            )}
            <WriteButton icon={Wallet} onClick={() => set({ dialog: { kind: 'receipt', receipt: null } })} data-testid="billing-receipt">
              Record a receipt
            </WriteButton>
            <WriteButton variant="primary" icon={Plus} onClick={() => set({ dialog: { kind: 'newInvoice' } })} data-testid="billing-new-invoice">
              New invoice
            </WriteButton>
          </>
        }
      />
      {summary.isError && !s ? (
        <GlassCard className="mb-[var(--gap-section)]">
          <LoadProblem size="sm" title="The totals couldn’t be worked out" error={summary.error} onRetry={() => void summary.refetch()} retrying={summary.isFetching} />
        </GlassCard>
      ) : (
        <div className="mb-[var(--gap-section)] grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatTile label="Owed" value={s ? <Amount pence={s.owedPence} /> : ''} loading={!s} icon={BadgePoundSterling} tone={s && s.owedPence > 0 ? 'accent' : 'neutral'} hint={s ? (s.openInvoices ? `${plural(s.openInvoices, 'open invoice')}${s.draftInvoices ? ` · ${plural(s.draftInvoices, 'draft')}` : ''}` : s.draftInvoices ? plural(s.draftInvoices, 'draft') : 'Every invoice is settled') : undefined} onClick={() => navigate('billing', { tab: 'invoices' })} />
          <StatTile label="Overdue" value={s ? <Amount pence={s.overduePence} /> : ''} loading={!s} icon={TriangleAlert} tone={s && s.overduePence > 0 ? 'danger' : 'success'} hint={s ? (s.overdueInvoices ? plural(s.overdueInvoices, 'invoice past its due date', 'invoices past their due date') : 'Nothing past its due date') : undefined} onClick={() => navigate('billing', { tab: 'owed' })} />
          <StatTile label="Held on account" value={s ? <Amount pence={s.creditPence} /> : ''} loading={!s} icon={PiggyBank} tone={s && s.creditPence > 0 ? 'info' : 'neutral'} hint={s ? (s.creditPence > 0 ? 'Received beyond what was owed' : `${formatAmountText(s.receivedPence)} received in all`) : undefined} onClick={() => navigate('billing', { tab: 'receipts' })} />
          <StatTile label="Unbilled work" value={s ? <Amount pence={s.unbilledWipPence} /> : ''} loading={!s} icon={Hourglass} tone={s && s.unbilledWipPence > 0 ? 'warning' : 'neutral'} hint={s && s.unbilledWipPence > 0 ? 'Ready to put on an invoice' : 'Work in progress'} onClick={() => navigate('wip')} />
        </div>
      )}
      {s && s.owedPence > 0 && <AgedCard aged={s.aged} total={s.owedPence} />}
      <Tabs label="Billing" tabs={TABS} value={tab} onChange={(id) => navigate('billing', { tab: id }, { replace: true })}>
        {tab === 'invoices' && <InvoicesTab onOpen={(id) => set({ dialog: { kind: 'invoice', id } })} onNew={() => set({ dialog: { kind: 'newInvoice' } })} onReceipt={(inv) => set({ dialog: { kind: 'receipt', receipt: null, prefill: { clientId: inv.client.id, invoiceId: inv.id } } })} />}
        {tab === 'receipts' && <ReceiptsTab onOpen={(r) => set({ dialog: { kind: 'receipt', receipt: r } })} onNew={() => set({ dialog: { kind: 'receipt', receipt: null } })} />}
        {tab === 'owed' && <OwedTab />}
      </Tabs>
      {openDialog}
    </>
  )
}

/** What is owed by how long overdue, as one bar and its legend (the sequential chart scale: older is darker). */
function AgedCard({ aged, total }: { aged: AgedBuckets; total: number }): JSX.Element {
  const { tokens } = useTheme()
  const colours = tokens.chartSequential
  const parts = AGED_BUCKETS.map((b, i) => ({ id: b, label: AGED_BUCKET_LABELS[b], pence: aged[b], colour: colours[Math.min(i, colours.length - 1)] })).filter((p) => p.pence > 0)
  return (
    <GlassCard title="What is owed, by age" subtitle="From each invoice’s due date, after receipts and credit notes" className="mb-[var(--gap-section)]">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-fg/[0.06]" role="img" aria-label={parts.map((p) => `${p.label}: ${formatAmountText(p.pence)}`).join('; ')}>
        {parts.map((p) => (
          <span key={p.id} style={{ width: `${(p.pence / total) * 100}%`, backgroundColor: p.colour }} className="h-full" />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {AGED_BUCKETS.map((b, i) => (
          <li key={b} className="flex items-center gap-2">
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colours[Math.min(i, colours.length - 1)] }} />
            <span className="text-fg-muted">{AGED_BUCKET_LABELS[b]}</span>
            <Amount pence={aged[b]} className={aged[b] > 0 ? 'text-fg' : 'text-fg-subtle'} />
            {total > 0 && aged[b] > 0 && <span className="text-xs text-fg-muted">{formatCount(Math.round((aged[b] / total) * 100))}%</span>}
          </li>
        ))}
      </ul>
    </GlassCard>
  )
}
