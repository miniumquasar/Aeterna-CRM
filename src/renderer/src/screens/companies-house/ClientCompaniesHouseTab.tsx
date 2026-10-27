/**
 * The client file's Companies House tab: the company as the register has it
 * now — profile, filing dates, officers, people with significant control
 * and filing history — with Update the client from Companies House; what
 * the daily check and the stream have noticed about it; and, without the
 * firm's API key, what was last seen and how to add the key. Owned by the
 * integrations domain.
 */
import { useState } from 'react'
import { AlertTriangle, ExternalLink, Landmark, RefreshCw, Settings2 } from 'lucide-react'
import type { CompanyFiling, CompanyOfficer, CompanyPsc, CompanySection } from '@shared/contracts/integrations'
import { Banner } from '@renderer/components/system/Banner'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassBadge, GlassButton, GlassCard, GlassTable, Loading, LoadProblem, Reference, Skeleton, type Column } from '@renderer/components/ui'
import { useApiEvent, useApiQuery } from '@renderer/lib/api'
import { formatDate, formatDateTime, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem, Facts, QuietEmpty, type Fact } from '@renderer/screens/clients/kit/ui'
import { ChangesList, CompanyStatusBadge, DueCell, RedFlags } from './kit'
import { UpdateFromCompaniesHouseDialog } from './UpdateFromCompaniesHouseDialog'

const REGISTER = 'https://find-and-update.company-information.service.gov.uk/company/'

export default function ClientCompaniesHouseTab({ clientId }: ClientFileTabProps): JSX.Element {
  const client = useApiQuery('clients.get', { id: clientId })
  const local = useApiQuery('companiesHouse.forClient', { clientId })
  useApiEvent('companiesHouse.changed', () => void local.refetch())
  if (client.isError) return <ClientProblem error={client.error} onRetry={() => void client.refetch()} retrying={client.isFetching} what="The client" />
  if (local.isError) return <ClientProblem error={local.error} onRetry={() => void local.refetch()} retrying={local.isFetching} what="Companies House" />
  if (!client.data || !local.data) return <Loading label="Loading Companies House…" />
  const c = client.data
  const l = local.data

  if (!l.companyNumber) {
    return (
      <GlassCard title="Companies House">
        <QuietEmpty
          icon={Landmark}
          title={l.companyNumberProblem ? 'The company number needs a look' : 'No company number yet'}
          body={l.companyNumberProblem ?? `Add ${c.name}’s company number to the record and the register can be read here: the profile, officers, people with significant control, filings, and anything Companies House notices.`}
          action={
            <GlassButton size="sm" onClick={() => navigate('clientFile', { clientId, tab: 'overview' }, { replace: true })}>
              Open the overview
            </GlassButton>
          }
        />
      </GlassCard>
    )
  }
  return <Company clientId={clientId} clientName={c.name} companyNumber={l.companyNumber} local={l} />
}

function Company({ clientId, clientName, companyNumber, local: l }: { clientId: number; clientName: string; companyNumber: string; local: NonNullable<ReturnType<typeof useApiQuery<'companiesHouse.forClient'>>['data']> }): JSX.Element {
  const live = useApiQuery('companiesHouse.company', { companyNumber }, { enabled: l.apiKey, staleTime: 5 * 60_000, retry: false })
  const [updating, setUpdating] = useState(false)
  const p = live.data?.profile ?? null
  const s = l.state

  const facts: Fact[] = p
    ? [
        { label: 'Status', value: <CompanyStatusBadge status={p.status} detail={p.statusDetail} size="md" /> },
        { label: 'Type', value: p.typeLabel, empty: 'Not given' },
        { label: 'Incorporated', value: p.incorporatedOn ? formatDate(p.incorporatedOn) : null, empty: 'Not given' },
        ...(p.ceasedOn ? [{ label: 'Ceased', value: formatDate(p.ceasedOn) }] : []),
        { label: 'Registered office', value: p.registeredOffice, empty: 'Not given' },
        { label: 'Nature of business (SIC)', value: p.sicCodes.length ? p.sicCodes.join(', ') : null, empty: 'None given' },
        { label: 'Accounts due', value: <DueCell date={p.accounts.nextDue} overdue={p.accounts.overdue} /> },
        { label: 'Accounts made up to', value: p.accounts.nextMadeUpTo ? `${formatDate(p.accounts.nextMadeUpTo)}${p.accounts.lastMadeUpTo ? ` · last filed to ${formatDate(p.accounts.lastMadeUpTo)}` : ''}` : null, empty: 'Not given' },
        { label: 'Confirmation statement due', value: <DueCell date={p.confirmationStatement.nextDue} overdue={p.confirmationStatement.overdue} /> },
        { label: 'Year end at Companies House', value: p.accounts.referenceDate ? `${p.accounts.referenceDate.day} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][p.accounts.referenceDate.month - 1]}` : null, empty: 'Not given' },
        { label: 'Charges', value: p.hasCharges ? 'Charges registered' : 'None' },
        { label: 'Insolvency history', value: p.hasInsolvencyHistory ? <span className="font-medium text-danger">Yes</span> : 'None' }
      ]
    : s
      ? [
          { label: 'Status', value: <CompanyStatusBadge status={s.status} detail={s.statusDetail} size="md" /> },
          { label: 'Registered office', value: s.registeredOffice, empty: 'Not seen' },
          { label: 'Accounts due', value: <DueCell date={s.accountsNextDue} overdue={s.accountsOverdue} /> },
          { label: 'Confirmation statement due', value: <DueCell date={s.csNextDue} overdue={s.csOverdue} /> },
          { label: 'Last accounts made up to', value: s.lastAccountsMadeUpTo ? formatDate(s.lastAccountsMadeUpTo) : null, empty: 'Not seen' },
          { label: 'Last checked', value: formatDateTime(s.checkedAt) }
        ]
      : []

  const flags = p?.redFlags ?? s?.redFlags ?? []
  const registerLink = (
    <a href={`${REGISTER}${companyNumber}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-accent-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
      View on Companies House <ExternalLink size={12} aria-hidden />
    </a>
  )

  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      {!l.apiKey && (
        <Banner
          tone="info"
          icon={Landmark}
          label="Companies House key"
          title="The register can’t be read yet"
          body={l.canChangeSettings ? 'Add the practice’s Companies House API key in Settings → Companies House, and this tab shows the company as the register has it, with a daily check of every client company.' : 'Ask a partner or manager to add the practice’s Companies House API key in Settings → Companies House.'}
          actions={
            l.canChangeSettings ? (
              <GlassButton size="sm" icon={Settings2} onClick={() => navigate('settings', { section: 'companiesHouse' })}>
                Open Settings
              </GlassButton>
            ) : undefined
          }
        />
      )}
      {s?.problem && (
        <Banner tone="warning" icon={AlertTriangle} label="Companies House problem" title={s.problem} body={s.problem.startsWith('Not found') ? `Company number ${companyNumber} was not on the register at the last check (${formatDateTime(s.checkedAt)}). Check the number on the client record.` : `At the last check, ${formatDateTime(s.checkedAt)}.`} />
      )}

      <GlassCard
        title={p?.name ?? s?.companyName ?? clientName}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Reference label="Company number">{companyNumber}</Reference>
            {p ? <span>Read from Companies House {formatDateTime(live.data!.fetchedAt)}</span> : s ? <span>As last seen {formatDateTime(s.checkedAt)}</span> : null}
            {registerLink}
          </span>
        }
        actions={
          <span className="flex flex-wrap items-center gap-2" data-print="hide">
            {l.apiKey && (
              <GlassButton size="sm" variant="ghost" icon={RefreshCw} onClick={() => void live.refetch()} loading={live.isFetching && !live.isPending} aria-label="Read Companies House again">
                Refresh
              </GlassButton>
            )}
            {l.apiKey && p && (
              <WriteButton size="sm" variant="primary" onClick={() => setUpdating(true)} data-testid="ch-update-client">
                Update the client from Companies House
              </WriteButton>
            )}
          </span>
        }
      >
        {live.isError ? (
          <LoadProblem size="sm" title="Companies House couldn’t be read" error={live.error} onRetry={() => void live.refetch()} retrying={live.isFetching} />
        ) : l.apiKey && live.isPending ? (
          <Skeleton lines={4} />
        ) : facts.length ? (
          <div className="flex flex-col gap-4">
            <RedFlags flags={flags} size="md" />
            <Facts items={facts} columns={2} />
          </div>
        ) : (
          <QuietEmpty icon={Landmark} title="Not checked yet" body="The daily check reads every client company a couple of minutes after the app opens with the API key saved. Until then, nothing is known about this company here." />
        )}
      </GlassCard>

      {p && (
        <>
          <OfficersCard officers={live.data!.officers} />
          <PscCard pscs={live.data!.pscs} />
          <FilingsCard filings={live.data!.filings} />
        </>
      )}

      <GlassCard title="Noticed by the daily check and the stream" subtitle={l.changes.length ? `${plural(l.changes.length, 'change')} in the last year, newest first` : 'Changes are recorded here as they are found; red flags raise a notification'}>
        <ChangesList changes={l.changes} />
      </GlassCard>

      {updating && <UpdateFromCompaniesHouseDialog clientId={clientId} clientName={clientName} onClose={() => setUpdating(false)} />}
    </div>
  )
}

function SectionProblem({ section, what }: { section: CompanySection<unknown>; what: string }): JSX.Element | null {
  return section.error ? (
    <p className="flex items-center gap-2 text-[13px] text-warning">
      <AlertTriangle size={14} aria-hidden />
      {what} couldn’t be read: {section.error}
    </p>
  ) : null
}

function OfficersCard({ officers }: { officers: CompanySection<CompanyOfficer> }): JSX.Element {
  const [showResigned, setShowResigned] = useState(false)
  const active = officers.items.filter((o) => o.active)
  const resigned = officers.items.filter((o) => !o.active)
  const rows = showResigned ? officers.items : active
  const columns: Array<Column<CompanyOfficer>> = [
    {
      id: 'name',
      header: 'Name',
      cell: (o) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">{o.name}</span>
          {(o.occupation || o.nationality) && <span className="block truncate text-xs text-fg-muted">{[o.occupation, o.nationality, o.countryOfResidence].filter(Boolean).join(' · ')}</span>}
        </span>
      )
    },
    { id: 'role', header: 'Role', width: '12rem', cell: (o) => o.roleLabel },
    { id: 'appointed', header: 'Appointed', width: '8rem', cell: (o) => <span className="tabular">{o.appointedOn ? formatDate(o.appointedOn) : '—'}</span> },
    { id: 'status', header: 'Status', width: '10rem', cell: (o) => (o.active ? <GlassBadge tone="success" dot>Current</GlassBadge> : <GlassBadge dot>Resigned {o.resignedOn ? formatDate(o.resignedOn) : ''}</GlassBadge>) },
    { id: 'dob', header: 'Born', width: '7rem', hideBelow: 'lg', cell: (o) => (o.dateOfBirth ? `${String(o.dateOfBirth.month).padStart(2, '0')}/${o.dateOfBirth.year}` : '—') }
  ]
  return (
    <GlassCard
      title="Officers"
      subtitle={officers.error ? undefined : `${plural(active.length, 'current officer')}${resigned.length ? `, ${resigned.length} resigned` : ''}`}
      padding="sm"
      actions={
        resigned.length ? (
          <GlassButton size="sm" variant="ghost" onClick={() => setShowResigned((v) => !v)} aria-pressed={showResigned}>
            {showResigned ? 'Hide resigned' : 'Show resigned'}
          </GlassButton>
        ) : undefined
      }
    >
      <SectionProblem section={officers} what="The officers" />
      {!officers.error && (rows.length ? <GlassTable caption="Officers" columns={columns} rows={rows} rowKey={(o) => `${o.name}:${o.role}:${o.appointedOn ?? ''}`} initialSort={null} stickyHeader={false} /> : <p className="px-2 py-3 text-[13px] text-fg-muted">No officers are on the register.</p>)}
    </GlassCard>
  )
}

function PscCard({ pscs }: { pscs: CompanySection<CompanyPsc> }): JSX.Element {
  const columns: Array<Column<CompanyPsc>> = [
    {
      id: 'name',
      header: 'Name',
      cell: (x) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">{x.name}</span>
          <span className="block truncate text-xs text-fg-muted">{[x.kindLabel, x.nationality, x.countryOfResidence].filter(Boolean).join(' · ')}</span>
        </span>
      )
    },
    { id: 'control', header: 'Nature of control', cell: (x) => (x.naturesOfControl.length ? <ul className="list-disc pl-4 text-[13px]">{x.naturesOfControl.map((n) => <li key={n}>{n}</li>)}</ul> : '—') },
    { id: 'notified', header: 'Notified', width: '8rem', cell: (x) => <span className="tabular">{x.notifiedOn ? formatDate(x.notifiedOn) : '—'}</span> },
    { id: 'status', header: 'Status', width: '10rem', cell: (x) => (x.active ? <GlassBadge tone="success" dot>Current</GlassBadge> : <GlassBadge dot>Ceased {x.ceasedOn ? formatDate(x.ceasedOn) : ''}</GlassBadge>) }
  ]
  return (
    <GlassCard title="People with significant control" subtitle={pscs.error ? undefined : `${plural(pscs.items.filter((x) => x.active).length, 'person', 'people')} now${pscs.items.some((x) => !x.active) ? `, ${pscs.items.filter((x) => !x.active).length} ceased` : ''}`} padding="sm">
      <SectionProblem section={pscs} what="The people with significant control" />
      {!pscs.error && (pscs.items.length ? <GlassTable caption="People with significant control" columns={columns} rows={pscs.items} rowKey={(x) => `${x.name}:${x.notifiedOn ?? ''}`} initialSort={null} stickyHeader={false} /> : <p className="px-2 py-3 text-[13px] text-fg-muted">None on the register.</p>)}
    </GlassCard>
  )
}

function FilingsCard({ filings }: { filings: CompanySection<CompanyFiling> }): JSX.Element {
  const columns: Array<Column<CompanyFiling>> = [
    { id: 'date', header: 'Date', width: '8rem', cell: (f) => <span className="tabular text-fg">{f.date ? formatDate(f.date) : '—'}</span> },
    { id: 'description', header: 'Filing', cell: (f) => <span className="text-fg">{f.description}</span> },
    { id: 'type', header: 'Form', width: '7rem', hideBelow: 'lg', cell: (f) => <span className="ref-figures text-fg-muted">{f.type ?? '—'}</span> },
    { id: 'pages', header: 'Pages', width: '5rem', align: 'end', hideBelow: 'xl', cell: (f) => <span className="tabular text-fg-muted">{f.pages ?? '—'}</span> }
  ]
  return (
    <GlassCard title="Filing history" subtitle={filings.error ? undefined : filings.total > filings.items.length ? `The latest ${filings.items.length} of ${filings.total.toLocaleString('en-GB')} filings` : plural(filings.items.length, 'filing')} padding="sm">
      <SectionProblem section={filings} what="The filing history" />
      {!filings.error && (filings.items.length ? <GlassTable caption="Filing history" columns={columns} rows={filings.items} rowKey={(f) => f.transactionId} initialSort={null} stickyHeader={false} dense /> : <p className="px-2 py-3 text-[13px] text-fg-muted">Nothing filed yet.</p>)}
    </GlassCard>
  )
}
