/**
 * The client file's Companies House tab, drawn: the company as the register
 * has it now — profile, filing dates, officers, people with significant
 * control and filing history — with Refresh and Update the client from
 * Companies House; what the daily check and the stream have noticed about
 * it; without the firm's API key, what was last seen and how to add the key;
 * and, with no company number on the record, the way to the overview.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useClientCompaniesHouseTab() and
 * useCompaniesHouseCompany(). Owned by the integrations domain.
 */
import { AlertTriangle, ExternalLink, Landmark, RefreshCw, Settings2 } from 'lucide-react'
import type { CompanyFiling, CompanyOfficer, CompanyPsc, CompanySection } from '@shared/contracts/integrations'
import { Banner } from '@renderer/components/system/Banner'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassBadge, GlassButton, GlassCard, GlassTable, LoadProblem, Reference, Skeleton, type Column } from '@renderer/components/ui'
import { formatDate, formatDateTime, plural } from '@renderer/lib/format'
import { Facts, QuietEmpty, type Fact } from '@renderer/screens/clients/kit/ui'
import { ChangesList, CompanyStatusBadge, DueCell, RedFlags } from './kit'
import { UpdateFromCompaniesHouseDialog } from './UpdateFromCompaniesHouseDialog'
import type { ClientCompaniesHouseNoNumber, ClientCompaniesHouseTabReady, CompanyOfficers, CompanyPscs } from './useClientCompaniesHouseTab'

export type ClientCompaniesHouseTabViewProps = ClientCompaniesHouseTabReady

/** No company number on the record, or one that needs a look, with the way to the overview. */
export function NoCompanyNumberView({ clientName, problem, openOverview }: Omit<ClientCompaniesHouseNoNumber, 'state'>): JSX.Element {
  return (
    <GlassCard title="Companies House">
      <QuietEmpty
        icon={Landmark}
        title={problem ? 'The company number needs a look' : 'No company number yet'}
        body={problem ?? `Add ${clientName}’s company number to the record and the register can be read here: the profile, officers, people with significant control, filings, and anything Companies House notices.`}
        action={
          <GlassButton size="sm" onClick={openOverview}>
            Open the overview
          </GlassButton>
        }
      />
    </GlassCard>
  )
}

/** The facts the card shows: the register's, or as last seen, or none before the first check. */
function companyFacts({ detail, seen: s, yearEnd }: Pick<ClientCompaniesHouseTabReady, 'detail' | 'seen' | 'yearEnd'>): Fact[] {
  const p = detail?.profile ?? null
  if (p) {
    return [
      { label: 'Status', value: <CompanyStatusBadge status={p.status} detail={p.statusDetail} size="md" /> },
      { label: 'Type', value: p.typeLabel, empty: 'Not given' },
      { label: 'Incorporated', value: p.incorporatedOn ? formatDate(p.incorporatedOn) : null, empty: 'Not given' },
      ...(p.ceasedOn ? [{ label: 'Ceased', value: formatDate(p.ceasedOn) }] : []),
      { label: 'Registered office', value: p.registeredOffice, empty: 'Not given' },
      { label: 'Nature of business (SIC)', value: p.sicCodes.length ? p.sicCodes.join(', ') : null, empty: 'None given' },
      { label: 'Accounts due', value: <DueCell date={p.accounts.nextDue} overdue={p.accounts.overdue} /> },
      { label: 'Accounts made up to', value: p.accounts.nextMadeUpTo ? `${formatDate(p.accounts.nextMadeUpTo)}${p.accounts.lastMadeUpTo ? ` · last filed to ${formatDate(p.accounts.lastMadeUpTo)}` : ''}` : null, empty: 'Not given' },
      { label: 'Confirmation statement due', value: <DueCell date={p.confirmationStatement.nextDue} overdue={p.confirmationStatement.overdue} /> },
      { label: 'Year end at Companies House', value: yearEnd, empty: 'Not given' },
      { label: 'Charges', value: p.hasCharges ? 'Charges registered' : 'None' },
      { label: 'Insolvency history', value: p.hasInsolvencyHistory ? <span className="font-medium text-danger">Yes</span> : 'None' }
    ]
  }
  if (s) {
    return [
      { label: 'Status', value: <CompanyStatusBadge status={s.status} detail={s.statusDetail} size="md" /> },
      { label: 'Registered office', value: s.registeredOffice, empty: 'Not seen' },
      { label: 'Accounts due', value: <DueCell date={s.accountsNextDue} overdue={s.accountsOverdue} /> },
      { label: 'Confirmation statement due', value: <DueCell date={s.csNextDue} overdue={s.csOverdue} /> },
      { label: 'Last accounts made up to', value: s.lastAccountsMadeUpTo ? formatDate(s.lastAccountsMadeUpTo) : null, empty: 'Not seen' },
      { label: 'Last checked', value: formatDateTime(s.checkedAt) }
    ]
  }
  return []
}

/** The company as the register has it, or as last seen, with the cards under it. */
export function ClientCompaniesHouseTabView(t: ClientCompaniesHouseTabViewProps): JSX.Element {
  const { clientId, clientName, companyNumber, apiKey, canChangeSettings, seen: s, checkProblem, detail, flags, readProblem } = t
  const p = detail?.profile ?? null
  const facts = companyFacts(t)
  const registerLink = (
    <a href={t.registerUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-accent-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
      View on Companies House <ExternalLink size={12} aria-hidden />
    </a>
  )

  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      {!apiKey && (
        <Banner
          tone="info"
          icon={Landmark}
          label="Companies House key"
          title="The register can’t be read yet"
          body={canChangeSettings ? 'Add the practice’s Companies House API key in Settings → Companies House, and this tab shows the company as the register has it, with a daily check of every client company.' : 'Ask a partner or manager to add the practice’s Companies House API key in Settings → Companies House.'}
          actions={
            canChangeSettings ? (
              <GlassButton size="sm" icon={Settings2} onClick={t.openSettings}>
                Open Settings
              </GlassButton>
            ) : undefined
          }
        />
      )}
      {checkProblem && (
        <Banner
          tone="warning"
          icon={AlertTriangle}
          label="Companies House problem"
          title={checkProblem.problem}
          body={checkProblem.notFound ? `Company number ${companyNumber} was not on the register at the last check (${formatDateTime(checkProblem.checkedAt)}). Check the number on the client record.` : `At the last check, ${formatDateTime(checkProblem.checkedAt)}.`}
        />
      )}

      <GlassCard
        title={t.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Reference label="Company number">{companyNumber}</Reference>
            {detail ? <span>Read from Companies House {formatDateTime(detail.fetchedAt)}</span> : s ? <span>As last seen {formatDateTime(s.checkedAt)}</span> : null}
            {registerLink}
          </span>
        }
        actions={
          <span className="flex flex-wrap items-center gap-2" data-print="hide">
            {apiKey && (
              <GlassButton size="sm" variant="ghost" icon={RefreshCw} onClick={t.refresh} loading={t.refreshing} aria-label="Read Companies House again">
                Refresh
              </GlassButton>
            )}
            {apiKey && p && (
              <WriteButton size="sm" variant="primary" onClick={t.openUpdate} data-testid="ch-update-client">
                Update the client from Companies House
              </WriteButton>
            )}
          </span>
        }
      >
        {readProblem ? (
          <LoadProblem size="sm" title="Companies House couldn’t be read" error={readProblem} onRetry={t.refresh} retrying={t.retrying} />
        ) : t.reading ? (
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

      {t.officers && t.pscs && t.filings && (
        <>
          <OfficersCard {...t.officers} />
          <PscCard {...t.pscs} />
          <FilingsCard filings={t.filings} />
        </>
      )}

      <GlassCard title="Noticed by the daily check and the stream" subtitle={t.changes.length ? `${plural(t.changes.length, 'change')} in the last year, newest first` : 'Changes are recorded here as they are found; red flags raise a notification'}>
        <ChangesList changes={t.changes} />
      </GlassCard>

      {t.updating && <UpdateFromCompaniesHouseDialog clientId={clientId} clientName={clientName} onClose={t.closeUpdate} />}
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

const OFFICER_COLUMNS: Array<Column<CompanyOfficer>> = [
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

function OfficersCard({ section: officers, current, resigned, rows, showResigned, toggleResigned }: CompanyOfficers): JSX.Element {
  return (
    <GlassCard
      title="Officers"
      subtitle={officers.error ? undefined : `${plural(current, 'current officer')}${resigned ? `, ${resigned} resigned` : ''}`}
      padding="sm"
      actions={
        resigned ? (
          <GlassButton size="sm" variant="ghost" onClick={toggleResigned} aria-pressed={showResigned}>
            {showResigned ? 'Hide resigned' : 'Show resigned'}
          </GlassButton>
        ) : undefined
      }
    >
      <SectionProblem section={officers} what="The officers" />
      {!officers.error && (rows.length ? <GlassTable caption="Officers" columns={OFFICER_COLUMNS} rows={rows} rowKey={(o) => `${o.name}:${o.role}:${o.appointedOn ?? ''}`} initialSort={null} stickyHeader={false} /> : <p className="px-2 py-3 text-[13px] text-fg-muted">No officers are on the register.</p>)}
    </GlassCard>
  )
}

const PSC_COLUMNS: Array<Column<CompanyPsc>> = [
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

function PscCard({ section: pscs, current, ceased }: CompanyPscs): JSX.Element {
  return (
    <GlassCard title="People with significant control" subtitle={pscs.error ? undefined : `${plural(current, 'person', 'people')} now${ceased ? `, ${ceased} ceased` : ''}`} padding="sm">
      <SectionProblem section={pscs} what="The people with significant control" />
      {!pscs.error && (pscs.items.length ? <GlassTable caption="People with significant control" columns={PSC_COLUMNS} rows={pscs.items} rowKey={(x) => `${x.name}:${x.notifiedOn ?? ''}`} initialSort={null} stickyHeader={false} /> : <p className="px-2 py-3 text-[13px] text-fg-muted">None on the register.</p>)}
    </GlassCard>
  )
}

const FILING_COLUMNS: Array<Column<CompanyFiling>> = [
  { id: 'date', header: 'Date', width: '8rem', cell: (f) => <span className="tabular text-fg">{f.date ? formatDate(f.date) : '—'}</span> },
  { id: 'description', header: 'Filing', cell: (f) => <span className="text-fg">{f.description}</span> },
  { id: 'type', header: 'Form', width: '7rem', hideBelow: 'lg', cell: (f) => <span className="ref-figures text-fg-muted">{f.type ?? '—'}</span> },
  { id: 'pages', header: 'Pages', width: '5rem', align: 'end', hideBelow: 'xl', cell: (f) => <span className="tabular text-fg-muted">{f.pages ?? '—'}</span> }
]

function FilingsCard({ filings }: { filings: CompanySection<CompanyFiling> }): JSX.Element {
  return (
    <GlassCard title="Filing history" subtitle={filings.error ? undefined : filings.total > filings.items.length ? `The latest ${filings.items.length} of ${filings.total.toLocaleString('en-GB')} filings` : plural(filings.items.length, 'filing')} padding="sm">
      <SectionProblem section={filings} what="The filing history" />
      {!filings.error && (filings.items.length ? <GlassTable caption="Filing history" columns={FILING_COLUMNS} rows={filings.items} rowKey={(f) => f.transactionId} initialSort={null} stickyHeader={false} dense /> : <p className="px-2 py-3 text-[13px] text-fg-muted">Nothing filed yet.</p>)}
    </GlassCard>
  )
}
