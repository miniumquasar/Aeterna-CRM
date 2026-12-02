/**
 * Billing's "Owed by client", drawn: every client with invoices or
 * receipts, most owed first, aged from each invoice's due date, with money
 * held on account; a row opens the client's Work tab; or the problem with
 * Try again when what is owed can't be worked out, and Nothing owed when no
 * client has an invoice or a receipt. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows comes from useOwedTab().
 * Owned by the work domain.
 */
import { CheckCircle2 } from 'lucide-react'
import type { ClientBalance } from '@shared/contracts/work'
import { Amount, EmptyState, GlassTable, LoadProblem, type Column } from '@renderer/components/ui'
import { formatAmountText } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { ClientCell } from './kit'
import type { OwedTabState } from './useOwedTab'

const aged = (id: keyof ClientBalance['aged'], header: string): Column<ClientBalance> => ({
  id,
  header,
  width: '6.25rem',
  align: 'end',
  hideBelow: 'lg',
  sortValue: (r) => r.aged[id],
  cell: (r) => (r.aged[id] > 0 ? <Amount pence={r.aged[id]} className={id === 'current' ? 'text-fg' : 'text-danger'} /> : <span className="text-fg-subtle">—</span>)
})

const COLUMNS: Array<Column<ClientBalance>> = [
  { id: 'client', header: 'Client', sortValue: (r) => r.client.name, cell: (r) => <ClientCell client={r.client} /> },
  { id: 'assignee', header: 'Looked after by', width: '10rem', hideBelow: 'xl', sortValue: (r) => r.assignee?.name ?? null, cell: (r) => <PersonChip person={r.assignee} fallback="Nobody yet" /> },
  { id: 'owed', header: 'Owed', width: '7.25rem', align: 'end', sortValue: (r) => r.owedPence, cell: (r) => <Amount pence={r.owedPence} className={r.owedPence > 0 ? 'font-medium text-fg' : 'text-fg-muted'} /> },
  { id: 'overdue', header: 'Overdue', width: '7.25rem', align: 'end', hideBelow: 'md', sortValue: (r) => r.overduePence, cell: (r) => (r.overduePence > 0 ? <Amount pence={r.overduePence} className="font-medium text-danger" /> : <span className="text-fg-subtle">—</span>) },
  aged('current', 'Not yet due'),
  aged('days1to30', '1–30 days'),
  aged('days31to60', '31–60'),
  aged('days61to90', '61–90'),
  aged('over90', 'Over 90'),
  { id: 'credit', header: 'Held', width: '6.25rem', align: 'end', hideBelow: 'xl', sortValue: (r) => r.creditPence, cell: (r) => (r.creditPence > 0 ? <Amount pence={r.creditPence} className="text-success" /> : <span className="text-fg-subtle">—</span>) }
]

export type OwedTabViewProps = OwedTabState

export function OwedTabView(s: OwedTabViewProps): JSX.Element {
  if (s.problem) return <LoadProblem title="What is owed couldn’t be worked out" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
  return (
    <GlassTable
      caption="Owed by client"
      columns={COLUMNS}
      rows={s.rows}
      rowKey={(r) => r.clientId}
      onRowClick={s.open}
      rowLabel={(r) => `Open ${r.client.name}’s work tab: ${r.owedPence > 0 ? `${formatAmountText(r.owedPence)} owed` : 'nothing owed'}`}
      initialSort={null}
      loading={s.loading}
      empty={<EmptyState size="sm" tone="success" icon={CheckCircle2} title="Nothing owed" body="Clients with issued invoices or money received show here, most owed first, aged from each invoice’s due date." />}
    />
  )
}
