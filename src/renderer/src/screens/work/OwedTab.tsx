/**
 * Billing's "Owed by client": every client with invoices or receipts, most
 * owed first, aged from each invoice's due date, with money held on
 * account. A row opens the client's Work tab. Owned by the work domain.
 */
import { CheckCircle2 } from 'lucide-react'
import type { ClientBalance } from '@shared/contracts/work'
import { Amount, EmptyState, GlassTable, LoadProblem, type Column } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { formatAmountText } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { ClientCell } from './kit'

const aged = (id: keyof ClientBalance['aged'], header: string): Column<ClientBalance> => ({
  id,
  header,
  width: '6.25rem',
  align: 'end',
  hideBelow: 'lg',
  sortValue: (r) => r.aged[id],
  cell: (r) => (r.aged[id] > 0 ? <Amount pence={r.aged[id]} className={id === 'current' ? 'text-fg' : 'text-danger'} /> : <span className="text-fg-subtle">—</span>)
})

export function OwedTab(): JSX.Element {
  const q = useApiQuery('billing.owedByClient', undefined)
  if (q.isError) return <LoadProblem title="What is owed couldn’t be worked out" error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
  const rows = q.data ?? []
  const columns: Array<Column<ClientBalance>> = [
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
  return (
    <GlassTable
      caption="Owed by client"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.clientId}
      onRowClick={(r) => navigate('clientFile', { clientId: r.client.id, tab: 'work' })}
      rowLabel={(r) => `Open ${r.client.name}’s work tab: ${r.owedPence > 0 ? `${formatAmountText(r.owedPence)} owed` : 'nothing owed'}`}
      initialSort={null}
      loading={q.isPending}
      empty={<EmptyState size="sm" tone="success" icon={CheckCircle2} title="Nothing owed" body="Clients with issued invoices or money received show here, most owed first, aged from each invoice’s due date." />}
    />
  )
}
