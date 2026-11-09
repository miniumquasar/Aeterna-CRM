/**
 * Companies House watch (07 §16.2): how the daily check stands — the status
 * line, the four tiles, Check every client company now and when it last
 * ran — and the Red flags tab, every watched company with a red flag as
 * last seen, each with Open client, Update from Companies House and Open
 * Risk. The Changes and Not found tabs come with P6.15. Visual only: every
 * call and action is in useWatch.ts. Owned by the integrations domain.
 */
import { AlertTriangle, Building2, CircleCheck, Radar, RefreshCw, SearchX, ShieldAlert } from 'lucide-react'
import type { ChFlaggedCompany } from '@shared/contracts/integrations'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassBadge, GlassButton, GlassTable, Loading, LoadProblem, PageHeader, Reference, StatTile, Tabs, type Column } from '@renderer/components/ui'
import { formatCount, formatDate, formatDateTime } from '@renderer/lib/format'
import { RedFlags } from './kit'
import { UpdateFromCompaniesHouseDialog } from './UpdateFromCompaniesHouseDialog'
import { useWatch, type WatchReady } from './useWatch'

const TABS = [{ id: 'flags', label: 'Red flags', icon: AlertTriangle }] as const

export default function WatchScreen(): JSX.Element {
  const w = useWatch()
  const header = (
    <PageHeader
      title="Companies House"
      icon={Radar}
      subtitle="The daily check of every client company, and what it found"
      actions={
        w.state === 'ready' && w.canChange ? (
          <WriteButton icon={RefreshCw} onClick={w.checkNow} loading={w.checking} disabled={!!w.checkBlocked} title={w.checkBlocked ?? undefined} data-testid="ch-watch-check-now">
            Check every client company now
          </WriteButton>
        ) : undefined
      }
    />
  )
  if (w.state === 'loading')
    return (
      <>
        {header}
        <Loading label="Reading the Companies House watch…" />
      </>
    )
  if (w.state === 'error')
    return (
      <>
        {header}
        <LoadProblem title="The Companies House watch couldn’t be read" error={w.error} onRetry={w.retry} retrying={w.retrying} />
      </>
    )
  return (
    <>
      {header}
      <div className="flex flex-col gap-[var(--gap-section)]">
        <Summary w={w} />
        <Tabs tabs={TABS} value="flags" onChange={() => undefined} label="Companies House watch">
          <FlagsTab w={w} />
        </Tabs>
      </div>
      {w.updating && <UpdateFromCompaniesHouseDialog clientId={w.updating.clientId} clientName={w.updating.clientName} onClose={w.closeUpdate} />}
    </>
  )
}

function Summary({ w }: { w: WatchReady }): JSX.Element {
  const s = w.status
  const tone = s.tone === 'ok' ? 'success' : s.tone === 'attention' ? 'warning' : 'neutral'
  return (
    <section aria-label="How the watch stands" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <GlassBadge tone={tone} dot>
          {s.tone === 'off' ? 'Off' : s.running ? 'Running' : s.tone === 'attention' ? 'Needs a look' : 'Up to date'}
        </GlassBadge>
        <p className="text-[13px] leading-5 text-fg" data-testid="ch-watch-status">
          {s.text}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Client companies" value={formatCount(s.companies, '0')} icon={Building2} />
        <StatTile label="Red flags" value={formatCount(s.redFlags, '0')} icon={ShieldAlert} tone={s.redFlags ? 'danger' : 'neutral'} />
        <StatTile label="Not found" value={formatCount(s.notFound, '0')} icon={SearchX} tone={s.notFound ? 'warning' : 'neutral'} />
        <StatTile label="Last check" value={s.lastRun ? formatDateTime(s.lastRun.finishedAt) : 'Not yet'} icon={CircleCheck} countUp={false} />
      </div>
      {s.running && (
        <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-accent-soft" role="progressbar" aria-label="The check" aria-valuemin={0} aria-valuemax={s.running.total} aria-valuenow={s.running.done}>
          <div className="h-full rounded-full bg-accent-text" style={{ width: `${Math.max(2, (s.running.done / Math.max(1, s.running.total)) * 100)}%` }} />
        </div>
      )}
      <p className="text-[13px] text-fg-muted" data-testid="ch-watch-last-check">
        Last check: {s.lastRun ? `${formatDateTime(s.lastRun.finishedAt)}${s.lastRun.stoppedBecause ? ` (stopped: ${s.lastRun.stoppedBecause})` : ''}` : 'not yet run'}
        {w.canChange && w.checkBlocked && !s.running ? ` · ${w.checkBlocked}` : ''}
      </p>
    </section>
  )
}

function FlagsTab({ w }: { w: WatchReady }): JSX.Element {
  const columns: Column<ChFlaggedCompany>[] = [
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
      id: 'company',
      header: 'Company',
      sortValue: (r) => r.companyName ?? r.companyNumber,
      hideBelow: 'lg',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-fg">{r.companyName ?? '—'}</span>
          <Reference className="text-xs text-fg-muted">{r.companyNumber}</Reference>
        </span>
      )
    },
    { id: 'flags', header: 'Red flags', cell: (r) => <RedFlags flags={r.redFlags} /> },
    { id: 'since', header: 'Since', width: '7rem', sortValue: (r) => r.since, cell: (r) => (r.since ? formatDate(r.since.slice(0, 10)) : <span className="text-fg-subtle">—</span>) },
    { id: 'status', header: 'In the app', width: '7rem', hideBelow: 'md', sortValue: (r) => r.clientStatusLabel, cell: (r) => <span className="text-fg-muted">{r.clientStatusLabel}</span> },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (r) => (
        <span className="flex flex-wrap justify-end gap-1.5" data-print="hide">
          <GlassButton size="sm" variant="ghost" onClick={() => w.openClient(r.client.id)} aria-label={`Open ${r.client.name}`}>
            Open client
          </GlassButton>
          {w.canChange && (
            <WriteButton size="sm" variant="ghost" onClick={() => w.startUpdate(r)} aria-label={`Update ${r.client.name} from Companies House`}>
              Update from Companies House
            </WriteButton>
          )}
          <GlassButton size="sm" variant="ghost" onClick={w.openRisk}>
            Open Risk
          </GlassButton>
        </span>
      )
    }
  ]
  return (
    <GlassTable
      caption="Companies with a red flag as last seen"
      columns={columns}
      rows={w.flagged}
      rowKey={(r) => `${r.client.id}:${r.companyNumber}`}
      initialSort={null}
      empty={<EmptyState size="sm" icon={CircleCheck} tone="success" title="No red flags as last seen" body="No client company has a strike-off, insolvency, a status other than active or anything overdue at Companies House at its last check." />}
    />
  )
}
