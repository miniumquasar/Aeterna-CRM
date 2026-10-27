/**
 * Practice details: the firm's own identifiers (agent codes, AML
 * supervision, ICO, professional body, insurance, ACSP, …) with the dates
 * their renewals fall due, the firm's details and references from Settings
 * → Firm details, the authorisation requests and posted codes still waiting
 * on clients, and the practice's own stored logins. Owned by the references
 * domain.
 */
import { useState } from 'react'
import { Building, CalendarClock, FileSignature, IdCard, Plus, Settings2, TriangleAlert } from 'lucide-react'
import type { PracticeIdentifier, PracticeOverview, WaitingAuthorisation } from '@shared/contracts/references'
import { GlassButton, GlassCard, GlassTable, Loading, LoadProblem, PageHeader, Reference, StatTile, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { formatDate, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { CopyButton, NoteMark, PersonChip, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { IdentifierDialog } from './IdentifierDialog'
import { VaultPanel } from './VaultPanel'
import { AuthorisationStatusBadge, RenewalCell } from './kit'

export default function PracticeScreen(): JSX.Element {
  const q = useApiQuery('practice.overview', undefined)
  return (
    <>
      <PageHeader title="Practice details" subtitle="The firm’s own references and renewals" icon={Building} actions={<HeaderActions overview={q.data ?? null} />} />
      {q.isError ? <LoadProblem title="Practice details couldn’t be loaded" error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} /> : !q.data ? <Loading label="Loading the practice’s details…" /> : <Overview o={q.data} />}
    </>
  )
}

function HeaderActions({ overview: o }: { overview: PracticeOverview | null }): JSX.Element {
  const [adding, setAdding] = useState(false)
  return (
    <>
      <GlassButton icon={Settings2} onClick={() => navigate('settings', { section: 'firm' })}>
        Firm details
      </GlassButton>
      {o?.canEdit && (
        <WriteButton variant="primary" icon={Plus} onClick={() => setAdding(true)} data-testid="practice-add">
          Add a reference
        </WriteButton>
      )}
      {adding && <IdentifierDialog scope="practice" identifier={null} onClose={() => setAdding(false)} />}
    </>
  )
}

function Overview({ o }: { o: PracticeOverview }): JSX.Element {
  const [editing, setEditing] = useState<PracticeIdentifier | null>(null)
  const firm = o.firm.details
  const heldFirm = o.fromFirm.filter((f) => f.value)
  const categories = [...new Set(o.identifiers.map((i) => i.categoryLabel))]
  const address = firm ? [firm.addressLine1, firm.addressLine2, firm.town, firm.county, firm.postcode].filter(Boolean).join(', ') : ''

  const columns: Array<Column<PracticeIdentifier>> = [
    {
      id: 'kind',
      header: 'Reference',
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">{r.kindLabel}</span>
          <span className="block truncate text-xs text-fg-muted">{[r.context, r.issuer].filter(Boolean).join(' · ') || r.issuerLabel}</span>
        </span>
      )
    },
    {
      id: 'value',
      header: 'Value',
      cell: (r) => (
        <span className="flex min-w-0 items-center gap-1.5">
          <Reference className="truncate">{r.value}</Reference>
          {r.note && <NoteMark note={r.note} />}
          <CopyButton value={r.value} what={r.kindLabel} />
        </span>
      )
    },
    { id: 'issued', header: 'Issued', width: '8rem', hideBelow: 'lg', cell: (r) => <span className="tabular text-fg-muted">{r.issuedOn ? formatDate(r.issuedOn) : '—'}</span> },
    { id: 'renewal', header: 'Renewal', width: '11rem', cell: (r) => <RenewalCell renewalDue={r.renewalDue} renewal={r.renewal} /> }
  ]

  const waitingColumns: Array<Column<WaitingAuthorisation>> = [
    {
      id: 'client',
      header: 'Client',
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">{r.client.name}</span>
          <span className="block truncate text-xs text-fg-muted">{r.client.code}</span>
        </span>
      )
    },
    { id: 'service', header: 'Service', width: '12rem', cell: (r) => r.serviceLabel },
    { id: 'status', header: 'Status', width: '11rem', cell: (r) => <AuthorisationStatusBadge authorisation={r} /> },
    { id: 'expires', header: 'Expires', width: '9rem', cell: (r) => <span className={r.overdue ? 'tabular font-medium text-danger' : 'tabular text-fg'}>{r.expiresOn ? formatDate(r.expiresOn) : '—'}</span> },
    { id: 'who', header: 'Looked after by', width: '11rem', hideBelow: 'lg', cell: (r) => <PersonChip person={r.assignee} fallback="Nobody yet" /> }
  ]

  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatTile label="References held" value={o.counts.held.toLocaleString('en-GB')} icon={IdCard} hint={`${o.fromFirm.filter((f) => f.value).length} on the firm record`} />
        <StatTile label="Renewals due soon" value={o.counts.dueSoon.toLocaleString('en-GB')} icon={CalendarClock} tone={o.counts.dueSoon ? 'warning' : 'neutral'} hint="Within 60 days" />
        <StatTile label="Renewals overdue" value={o.counts.overdue.toLocaleString('en-GB')} icon={TriangleAlert} tone={o.counts.overdue ? 'danger' : 'neutral'} hint={o.counts.overdue ? 'Renew and enter the new date' : 'None'} />
        <StatTile label="Waiting on clients" value={o.waiting.length.toLocaleString('en-GB')} icon={FileSignature} tone={o.waiting.some((w) => w.overdue) ? 'warning' : 'neutral'} hint={o.waiting.some((w) => w.overdue) ? `${plural(o.waiting.filter((w) => w.overdue).length, 'request')} past expiry` : 'Authorisation requests and posted codes'} />
      </div>

      <GlassCard
        title={firm?.name ?? 'The firm'}
        subtitle={firm ? [firm.tradingName ? `Trading as ${firm.tradingName}` : null, address || null].filter(Boolean).join(' · ') || 'Address not entered yet' : 'The firm’s details haven’t been entered yet.'}
        actions={
          <GlassButton size="sm" variant="ghost" onClick={() => navigate('settings', { section: 'firm' })} data-print="hide">
            Edit in Settings
          </GlassButton>
        }
      >
        {heldFirm.length ? (
          <dl className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-x-6 gap-y-3.5">
            {heldFirm.map((f) => (
              <div key={f.kind} className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{f.kindLabel}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-fg">
                  <Reference className="truncate">{f.display ?? f.value}</Reference>
                  {f.warning && <NoteMark note={{ verdict: 'invalid', note: f.warning }} />}
                  <CopyButton value={f.value ?? ''} what={f.kindLabel} />
                </dd>
              </div>
            ))}
            {firm?.email && (
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">Email</dt>
                <dd className="mt-0.5 truncate text-sm text-fg">{firm.email}</dd>
              </div>
            )}
            {firm?.phone && (
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">Phone</dt>
                <dd className="mt-0.5 text-sm text-fg">{firm.phone}</dd>
              </div>
            )}
          </dl>
        ) : (
          <QuietEmpty icon={Building} title="The firm’s own tax references aren’t on the firm record yet" body="The company number, VAT number, Corporation Tax UTR and PAYE reference go in Settings → Firm details, and show here." />
        )}
      </GlassCard>

      {o.identifiers.length === 0 ? (
        <GlassCard title="The firm’s identifiers" subtitle="Agent codes, the agent reference number, AML supervision, professional body, practising certificates, ICO, insurance, ACSP and more, with the dates their renewals fall due.">
          <QuietEmpty
            icon={IdCard}
            title="No identifiers recorded yet"
            body={o.canEdit ? 'Start with the agent reference number, the AML supervision number and the ICO registration: managers and partners are reminded from 60 days before each renewal.' : 'A partner or manager records them; renewals are then counted down here.'}
            action={
              o.canEdit ? (
                <AddButton />
              ) : undefined
            }
          />
        </GlassCard>
      ) : (
        categories.map((category) => {
          const rows = o.identifiers.filter((i) => i.categoryLabel === category)
          return (
            <GlassCard key={category} title={category} subtitle={plural(rows.length, 'reference')} padding="sm">
              <GlassTable caption={category} columns={columns} rows={rows} rowKey={(r) => r.id} onRowClick={o.canEdit ? (r) => setEditing(r) : undefined} rowLabel={(r) => `Open the ${r.kindLabel}`} initialSort={null} stickyHeader={false} />
            </GlassCard>
          )
        })
      )}

      <GlassCard title="Authorisations waiting on clients" subtitle="Requests sent and codes posted that the client hasn’t completed yet, soonest expiry first." padding={o.waiting.length ? 'sm' : 'md'}>
        {o.waiting.length ? (
          <GlassTable caption="Authorisations waiting on clients" columns={waitingColumns} rows={o.waiting} rowKey={(r) => r.id} onRowClick={(r) => navigate('clientFile', { clientId: r.client.id, tab: 'references' })} rowLabel={(r) => `Open ${r.client.name}’s references`} initialSort={null} stickyHeader={false} />
        ) : (
          <QuietEmpty icon={FileSignature} title="Nothing waiting on clients" body="Authorisation requests and posted codes show here until the client completes them, with the ones past their expiry first." />
        )}
      </GlassCard>

      {o.vault.can.manage && <VaultPanel owner="practice" logins={o.logins} vault={o.vault} canManage={o.vault.can.manage} title="The practice’s stored logins" />}

      {editing && <IdentifierDialog scope="practice" identifier={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function AddButton(): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <WriteButton icon={Plus} onClick={() => setOpen(true)}>
        Add a reference
      </WriteButton>
      {open && <IdentifierDialog scope="practice" identifier={null} onClose={() => setOpen(false)} />}
    </>
  )
}
