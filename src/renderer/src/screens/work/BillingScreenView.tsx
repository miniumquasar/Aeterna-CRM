/**
 * Billing, drawn: the header with its line, Numbering (managers and
 * partners), Record a receipt and New invoice; the four tiles (Owed,
 * Overdue, Held on account, Unbilled work), or the problem with Try again
 * in their place; what is owed by age, as one bar and its legend; and the
 * Invoices, Receipts and Owed by client tabs. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useBillingScreen(), and the container fills the slots for the tab's
 * content and the dialog asked for. Owned by the work domain.
 */
import type { ReactNode } from 'react'
import { BadgePoundSterling, Hourglass, PiggyBank, Plus, Receipt, Settings2, TriangleAlert, Wallet, type LucideIcon } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Amount, GlassButton, GlassCard, LoadProblem, PageHeader, StatTile, Tabs } from '@renderer/components/ui'
import { formatCount } from '@renderer/lib/format'
import type { BillingAged, BillingScreenState, BillingTile } from './useBillingScreen'

const TABS = [
  { id: 'invoices', label: 'Invoices', icon: Receipt },
  { id: 'receipts', label: 'Receipts', icon: Wallet },
  { id: 'owed', label: 'Owed by client', icon: BadgePoundSterling }
] as const

export interface BillingScreenViewProps extends BillingScreenState {
  /** The tab's content (InvoicesTab, ReceiptsTab or OwedTab), filled by the container. */
  panel: ReactNode
  /** The dialog asked for (an invoice, a receipt or the numbering), filled by the container; nothing while none is. */
  dialog: ReactNode
}

export function BillingScreenView({ panel, dialog, ...s }: BillingScreenViewProps): JSX.Element {
  return (
    <>
      <PageHeader
        title="Billing"
        icon={Receipt}
        subtitle={s.subtitle}
        actions={
          <>
            {s.numbering && (
              <GlassButton variant="ghost" icon={Settings2} onClick={s.openNumbering}>
                Numbering
              </GlassButton>
            )}
            <WriteButton icon={Wallet} onClick={s.recordReceipt} data-testid="billing-receipt">
              Record a receipt
            </WriteButton>
            <WriteButton variant="primary" icon={Plus} onClick={s.newInvoice} data-testid="billing-new-invoice">
              New invoice
            </WriteButton>
          </>
        }
      />
      {s.problem ? (
        <GlassCard className="mb-[var(--gap-section)]">
          <LoadProblem size="sm" title="The totals couldn’t be worked out" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
        </GlassCard>
      ) : (
        <div className="mb-[var(--gap-section)] grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Tile label="Owed" icon={BadgePoundSterling} tile={s.tiles.owed} />
          <Tile label="Overdue" icon={TriangleAlert} tile={s.tiles.overdue} />
          <Tile label="Held on account" icon={PiggyBank} tile={s.tiles.held} />
          <Tile label="Unbilled work" icon={Hourglass} tile={s.tiles.unbilled} />
        </div>
      )}
      {s.aged && <AgedCard aged={s.aged} />}
      <Tabs label="Billing" tabs={TABS} value={s.tab} onChange={s.setTab}>
        {panel}
      </Tabs>
      {dialog}
    </>
  )
}

/** One tile: its figure (loading until the totals have come), tone, line and where it goes. */
function Tile({ label, icon, tile }: { label: string; icon: LucideIcon; tile: BillingTile }): JSX.Element {
  return <StatTile label={label} value={tile.pence === null ? '' : <Amount pence={tile.pence} />} loading={tile.pence === null} icon={icon} tone={tile.tone} hint={tile.hint} onClick={tile.open} />
}

/** What is owed by how long overdue, as one bar and its legend (the sequential chart scale: older is darker). */
function AgedCard({ aged }: { aged: BillingAged }): JSX.Element {
  return (
    <GlassCard title="What is owed, by age" subtitle="From each invoice’s due date, after receipts and credit notes" className="mb-[var(--gap-section)]">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-fg/[0.06]" role="img" aria-label={aged.label}>
        {aged.bar.map((b) => (
          <span key={b.id} style={{ width: `${b.share}%`, backgroundColor: b.colour }} className="h-full" />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {aged.bands.map((b) => (
          <li key={b.id} className="flex items-center gap-2">
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: b.colour }} />
            <span className="text-fg-muted">{b.label}</span>
            <Amount pence={b.pence} className={b.pence > 0 ? 'text-fg' : 'text-fg-subtle'} />
            {b.pence > 0 && <span className="text-xs text-fg-muted">{formatCount(b.percent)}%</span>}
          </li>
        ))}
      </ul>
    </GlassCard>
  )
}
