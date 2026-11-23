/**
 * Practice details, drawn: the firm's own identifiers (agent codes, AML
 * supervision, ICO, professional body, insurance, ACSP, …) by group with the
 * dates their renewals fall due, the firm's details and references from
 * Settings → Firm details, the authorisation requests and posted codes still
 * waiting on clients, and the practice's own stored logins; or, before the
 * first answer, the loading line, and the problem with Try again when the
 * overview can't be read. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from
 * usePracticeScreen(). Owned by the references domain.
 */
import { Building, CalendarClock, FileSignature, IdCard, Plus, Settings2, TriangleAlert } from 'lucide-react'
import type { PracticeIdentifier, WaitingAuthorisation } from '@shared/contracts/references'
import { GlassButton, GlassCard, GlassTable, Loading, LoadProblem, PageHeader, Reference, StatTile, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate, plural } from '@renderer/lib/format'
import { CopyButton, NoteMark, PersonChip, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { IdentifierDialog } from './IdentifierDialog'
import { VaultPanel } from './VaultPanel'
import { AuthorisationStatusBadge, RenewalCell } from './kit'
import type { PracticeFigures, PracticeScreenState } from './usePracticeScreen'

const IDENTIFIER_COLUMNS: Array<Column<PracticeIdentifier>> = [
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

const WAITING_COLUMNS: Array<Column<WaitingAuthorisation>> = [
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

export function PracticeScreenView(s: PracticeScreenState): JSX.Element {
  const canEdit = s.figures?.overview.canEdit ?? false
  return (
    <>
      <PageHeader
        title="Practice details"
        subtitle="The firm’s own references and renewals"
        icon={Building}
        actions={
          <>
            <GlassButton icon={Settings2} onClick={s.open.firm}>
              Firm details
            </GlassButton>
            {canEdit && (
              <WriteButton variant="primary" icon={Plus} onClick={() => s.openIdentifier(null)} data-testid="practice-add">
                Add a reference
              </WriteButton>
            )}
          </>
        }
      />
      {s.problem ? (
        <LoadProblem title="Practice details couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
      ) : !s.figures ? (
        <Loading label="Loading the practice’s details…" />
      ) : (
        <Overview figures={s.figures} s={s} />
      )}
      {s.dialog && <IdentifierDialog scope="practice" identifier={s.dialog.identifier} onClose={s.closeIdentifier} />}
    </>
  )
}

function Overview({ figures: f, s }: { figures: PracticeFigures; s: PracticeScreenState }): JSX.Element {
  const o = f.overview
  const firm = o.firm.details
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatTile label="References held" value={o.counts.held.toLocaleString('en-GB')} icon={IdCard} hint={`${f.heldFirm.length} on the firm record`} />
        <StatTile label="Renewals due soon" value={o.counts.dueSoon.toLocaleString('en-GB')} icon={CalendarClock} tone={o.counts.dueSoon ? 'warning' : 'neutral'} hint="Within 60 days" />
        <StatTile label="Renewals overdue" value={o.counts.overdue.toLocaleString('en-GB')} icon={TriangleAlert} tone={o.counts.overdue ? 'danger' : 'neutral'} hint={o.counts.overdue ? 'Renew and enter the new date' : 'None'} />
        <StatTile label="Waiting on clients" value={o.waiting.length.toLocaleString('en-GB')} icon={FileSignature} tone={f.waitingOverdue ? 'warning' : 'neutral'} hint={f.waitingOverdue ? `${plural(f.waitingOverdue, 'request')} past expiry` : 'Authorisation requests and posted codes'} />
      </div>

      <GlassCard
        title={f.firmTitle}
        subtitle={f.firmSubtitle}
        actions={
          <GlassButton size="sm" variant="ghost" onClick={s.open.firm} data-print="hide">
            Edit in Settings
          </GlassButton>
        }
      >
        {f.heldFirm.length ? (
          <dl className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-x-6 gap-y-3.5">
            {f.heldFirm.map((r) => (
              <div key={r.kind} className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{r.kindLabel}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-fg">
                  <Reference className="truncate">{r.display ?? r.value}</Reference>
                  {r.warning && <NoteMark note={{ verdict: 'invalid', note: r.warning }} />}
                  <CopyButton value={r.value ?? ''} what={r.kindLabel} />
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

      {f.groups.length === 0 ? (
        <GlassCard title="The firm’s identifiers" subtitle="Agent codes, the agent reference number, AML supervision, professional body, practising certificates, ICO, insurance, ACSP and more, with the dates their renewals fall due.">
          <QuietEmpty
            icon={IdCard}
            title="No identifiers recorded yet"
            body={o.canEdit ? 'Start with the agent reference number, the AML supervision number and the ICO registration: managers and partners are reminded from 60 days before each renewal.' : 'A partner or manager records them; renewals are then counted down here.'}
            action={
              o.canEdit ? (
                <WriteButton icon={Plus} onClick={() => s.openIdentifier(null)}>
                  Add a reference
                </WriteButton>
              ) : undefined
            }
          />
        </GlassCard>
      ) : (
        f.groups.map((g) => (
          <GlassCard key={g.category} title={g.category} subtitle={plural(g.rows.length, 'reference')} padding="sm">
            <GlassTable caption={g.category} columns={IDENTIFIER_COLUMNS} rows={g.rows} rowKey={(r) => r.id} onRowClick={o.canEdit ? s.openIdentifier : undefined} rowLabel={(r) => `Open the ${r.kindLabel}`} initialSort={null} stickyHeader={false} />
          </GlassCard>
        ))
      )}

      <GlassCard title="Authorisations waiting on clients" subtitle="Requests sent and codes posted that the client hasn’t completed yet, soonest expiry first." padding={o.waiting.length ? 'sm' : 'md'}>
        {o.waiting.length ? (
          <GlassTable caption="Authorisations waiting on clients" columns={WAITING_COLUMNS} rows={o.waiting} rowKey={(r) => r.id} onRowClick={s.open.waiting} rowLabel={(r) => `Open ${r.client.name}’s references`} initialSort={null} stickyHeader={false} />
        ) : (
          <QuietEmpty icon={FileSignature} title="Nothing waiting on clients" body="Authorisation requests and posted codes show here until the client completes them, with the ones past their expiry first." />
        )}
      </GlassCard>

      {o.vault.can.manage && <VaultPanel owner="practice" logins={o.logins} vault={o.vault} canManage={o.vault.can.manage} title="The practice’s stored logins" />}
    </div>
  )
}
