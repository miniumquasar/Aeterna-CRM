/**
 * The Companies House watch screen's Not found tab (07 §16.2): the client
 * companies the check couldn't find at Companies House, with the number as
 * the client record holds it and as it was looked up, and two ways to put
 * it right: Open client (the Registers tab, where the number is corrected)
 * and Search the register (the public Companies House search for the
 * client's name, opened outside the app). Visual only: the rows and the
 * actions come from useWatch.ts. Owned by the integrations domain.
 */
import { CircleCheck, ExternalLink } from 'lucide-react'
import type { ChNotFoundCompany } from '@shared/contracts/integrations'
import { EmptyState, GlassButton, GlassTable, Loading, LoadProblem, Reference, type Column } from '@renderer/components/ui'
import { formatDateTime } from '@renderer/lib/format'
import type { WatchNotFound } from './useWatch'

export function NotFoundTab({ notFound, openRegisters, registerSearchUrl }: { notFound: WatchNotFound; openRegisters: (clientId: number) => void; registerSearchUrl: (clientName: string) => string }): JSX.Element {
  if (notFound.state === 'loading') return <Loading label="Reading the companies not found…" />
  if (notFound.state === 'error') return <LoadProblem title="The companies not found couldn’t be read" error={notFound.error} onRetry={notFound.retry} retrying={notFound.retrying} />
  const columns: Column<ChNotFoundCompany>[] = [
    {
      id: 'client',
      header: 'Client',
      sortValue: (r) => r.client.name,
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium text-fg">{r.client.name}</span>
          <Reference className="text-xs text-fg-muted">{r.client.code}</Reference>
        </span>
      )
    },
    {
      id: 'number',
      header: 'Company number',
      width: '11rem',
      sortValue: (r) => r.numberAsHeld,
      cell: (r) => (
        <span className="flex flex-col">
          <Reference className="text-fg">{r.numberAsHeld}</Reference>
          {r.companyNumber !== r.numberAsHeld && <span className="text-xs text-fg-muted">Looked up as <Reference>{r.companyNumber}</Reference></span>}
        </span>
      )
    },
    { id: 'problem', header: 'What the check found', hideBelow: 'lg', cell: (r) => <span className="text-fg-muted">{r.problem}</span> },
    { id: 'checked', header: 'Checked', width: '10rem', hideBelow: 'md', sortValue: (r) => r.checkedAt, cell: (r) => <span className="text-fg-muted">{formatDateTime(r.checkedAt)}</span> },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (r) => (
        <span className="flex flex-wrap items-center justify-end gap-3" data-print="hide">
          <GlassButton size="sm" variant="ghost" onClick={() => openRegisters(r.client.id)} aria-label={`Open ${r.client.name}’s registers`}>
            Open client
          </GlassButton>
          <a
            href={registerSearchUrl(r.client.name)}
            target="_blank"
            rel="noreferrer"
            aria-label={`Search the register for ${r.client.name}`}
            className="inline-flex items-center gap-1 text-[13px] text-accent-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
          >
            Search the register <ExternalLink size={12} aria-hidden />
          </a>
        </span>
      )
    }
  ]
  return (
    <GlassTable
      caption="Client companies the check couldn’t find at Companies House"
      columns={columns}
      rows={notFound.rows}
      rowKey={(r) => `${r.client.id}:${r.companyNumber}`}
      initialSort={null}
      empty={<EmptyState size="sm" icon={CircleCheck} tone="success" title="Every client company was found" body="The check found every client’s company number at Companies House." />}
    />
  )
}
