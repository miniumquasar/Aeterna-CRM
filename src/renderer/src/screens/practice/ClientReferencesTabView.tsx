/**
 * The client file's References tab, drawn: the references on the client
 * record and its registers (sealed ones shown only on request), the ones
 * worked out from them, the client's further references, the agent
 * authorisations per tax service with the posted code's standing, the
 * client's permission for the practice to hold their government sign-in, and
 * the stored logins. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useClientReferencesTab().
 * Owned by the references domain.
 */
import { FileSignature, IdCard, Plus, ShieldCheck } from 'lucide-react'
import type { AgentAuthorisation, ClientIdentifier } from '@shared/contracts/references'
import { NOT_STORED } from '@shared/domain/reference-types'
import { GlassBadge, GlassButton, GlassCard, GlassTable, Reference, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import { CopyButton, KeyReference, NoteMark, PersonChip, QuietEmpty, SealedReference } from '@renderer/screens/clients/kit/ui'
import { AuthorisationDialog } from './AuthorisationDialog'
import { ConsentDialog } from './ConsentDialog'
import { IdentifierDialog } from './IdentifierDialog'
import { VaultPanel } from './VaultPanel'
import { AuthorisationStatusBadge, CodeStatusBadge } from './kit'
import type { ClientReferencesTabReady } from './useClientReferencesTab'

const IDENTIFIER_COLUMNS: Array<Column<ClientIdentifier>> = [
  {
    id: 'kind',
    header: 'Reference',
    cell: (r) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium text-fg">{r.kindLabel}</span>
        <span className="block truncate text-xs text-fg-muted">{[r.context, r.issuer].filter(Boolean).join(' · ') || r.categoryLabel}</span>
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
  { id: 'dates', header: 'Dates', width: '11rem', hideBelow: 'lg', cell: (r) => <span className="tabular text-fg-muted">{[r.issuedOn ? `From ${formatDate(r.issuedOn)}` : null, r.validTo ? `to ${formatDate(r.validTo)}` : null].filter(Boolean).join(' ') || '—'}</span> },
  {
    id: 'status',
    header: 'In use',
    width: '7rem',
    cell: (r) => (
      <GlassBadge tone={r.status === 'active' ? 'success' : 'neutral'} dot size="sm">
        {r.status === 'active' ? 'In use' : 'Closed'}
      </GlassBadge>
    )
  }
]

const AUTHORISATION_COLUMNS: Array<Column<AgentAuthorisation>> = [
  {
    id: 'service',
    header: 'Service',
    cell: (r) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium text-fg">{r.serviceLabel}</span>
        <span className="block truncate text-xs text-fg-muted">{r.methodLabel ?? 'How it was asked for isn’t recorded'}</span>
      </span>
    )
  },
  { id: 'status', header: 'Status', width: '11rem', cell: (r) => <AuthorisationStatusBadge authorisation={r} /> },
  {
    id: 'dates',
    header: 'Dates',
    width: '13rem',
    hideBelow: 'lg',
    cell: (r) => (
      <span className="tabular block text-xs leading-5 text-fg-muted">
        {r.status === 'active' && r.authorisedOn && <span className="block">Authorised {formatDate(r.authorisedOn)}</span>}
        {r.requestedOn && r.status !== 'active' && <span className="block">Requested {formatDate(r.requestedOn)}</span>}
        {r.codePostedOn && r.status !== 'active' && <span className="block">Code posted {formatDate(r.codePostedOn)}</span>}
        {r.expiresOn && (r.status === 'requested' || r.status === 'code_posted' || r.status === 'expired') && <span className={r.overdue ? 'block font-medium text-danger' : 'block'}>{r.overdue ? 'Ran out' : 'Expires'} {formatDate(r.expiresOn)}</span>}
        {r.removedOn && <span className="block">Removed {formatDate(r.removedOn)}</span>}
      </span>
    )
  },
  { id: 'code', header: 'Posted code', width: '11rem', hideBelow: 'md', cell: (r) => <CodeStatusBadge authorisation={r} /> }
]

export function ClientReferencesTabView({
  sheet: d,
  client,
  held,
  missing,
  highlight,
  identifier,
  openIdentifier,
  closeIdentifier,
  authorisation,
  openAuthorisation,
  closeAuthorisation,
  consent,
  openConsent,
  closeConsent,
  withdraw,
  withdrawing
}: ClientReferencesTabReady): JSX.Element {
  const active = d.consent.active
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <GlassCard title="On the client record" subtitle="Change these on the client record itself (Edit, at the top of the file).">
        {held.length ? (
          <dl className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-x-6 gap-y-3.5">
            {held.map((c) =>
              c.sealed ? (
                <SealedReference key={c.key} label={c.label} set={c.sealed.set} reveal={{ kind: c.sealed.kind, id: c.sealed.id, field: c.sealed.field }} />
              ) : (
                <KeyReference key={c.key} label={`${c.label}${c.source !== 'Client record' ? ` · ${c.source}` : ''}`} value={c.value ?? ''} display={c.display ?? undefined} note={c.note ?? undefined} />
              )
            )}
            {d.derived.map((x) => (
              <div key={x.label} className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{x.label}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-fg">
                  <Reference className="truncate">{x.value}</Reference>
                  <CopyButton value={x.value} what={x.label} />
                </dd>
                <dd className="text-xs text-fg-muted">{x.note}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <QuietEmpty icon={IdCard} title="No references held on the client record yet" body="Add the UTR, VAT number, PAYE reference and the rest with Edit at the top of the file." />
        )}
        {missing.length > 0 && held.length > 0 && <p className="mt-3 text-xs text-fg-subtle">Not held: {missing.map((c) => c.label).join(', ')}.</p>}
      </GlassCard>

      <GlassCard
        title="More references"
        subtitle="Customs, pensions, property, penalties, insolvency and anything else HMRC or others know this client by, each checked by its own rule."
        padding={d.identifiers.length ? 'sm' : 'md'}
        actions={
          <WriteButton size="sm" icon={Plus} onClick={() => openIdentifier(null)} data-testid="identifier-add" data-print="hide">
            Add a reference
          </WriteButton>
        }
      >
        {d.identifiers.length ? (
          <GlassTable
            caption="Further references"
            columns={IDENTIFIER_COLUMNS}
            rows={d.identifiers}
            rowKey={(r) => r.id}
            onRowClick={openIdentifier}
            rowLabel={(r) => `Open the ${r.kindLabel}`}
            highlightKey={highlight ?? undefined}
            initialSort={null}
            stickyHeader={false}
          />
        ) : (
          <QuietEmpty icon={IdCard} title="No further references yet" body="EORI numbers, CIS references, the Trust Registration Service, CGT on UK property, SDLT, ATED, charity and pension references all go here." />
        )}
      </GlassCard>

      <GlassCard
        title="Agent authorisations"
        subtitle="Whether HMRC deals with the practice for each tax, how it was asked for, and what is still waiting on the client."
        padding={d.authorisations.length ? 'sm' : 'md'}
        actions={
          <WriteButton size="sm" icon={Plus} onClick={() => openAuthorisation(null)} data-testid="authorisation-add" data-print="hide">
            Record an authorisation
          </WriteButton>
        }
      >
        {d.authorisations.length ? (
          <GlassTable caption="Agent authorisations" columns={AUTHORISATION_COLUMNS} rows={d.authorisations} rowKey={(r) => r.id} onRowClick={openAuthorisation} rowLabel={(r) => `Open the ${r.serviceLabel} authorisation`} initialSort={null} stickyHeader={false} />
        ) : (
          <QuietEmpty icon={FileSignature} title="No agent authorisations recorded" body="Record each service as it is requested, so the onboarding gap for the 64-8 closes and the posted codes are chased before they run out." />
        )}
      </GlassCard>

      {d.can.manage && (
        <GlassCard
          title="Permission to hold sign-in details"
          subtitle="Needed before this client’s HMRC or GOV.UK sign-in details can be stored."
          actions={
            active ? (
              // Not a WriteButton: withdrawing deletes the client's stored government sign-ins, so it stays open while read-only (vault.withdrawConsent is allowWhenReadOnly).
              <GlassButton size="sm" variant="secondary" onClick={() => void withdraw()} loading={withdrawing} data-testid="consent-withdraw" data-print="hide">
                Withdraw permission
              </GlassButton>
            ) : (
              <WriteButton size="sm" icon={ShieldCheck} onClick={openConsent} data-testid="consent-record" data-print="hide">
                Record permission
              </WriteButton>
            )
          }
        >
          {active ? (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2 xl:grid-cols-4">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">On record</dt>
                <dd className="mt-0.5 text-sm text-fg">
                  <GlassBadge tone="success" dot>
                    Given {formatDate(active.givenOn)}
                  </GlassBadge>
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">How</dt>
                <dd className="mt-0.5 text-sm text-fg">{active.methodLabel}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">Recorded by</dt>
                <dd className="mt-0.5 text-sm text-fg">
                  <PersonChip person={active.recordedBy} fallback="—" size="sm" />
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">Filed</dt>
                <dd className="mt-0.5 text-sm text-fg">{active.evidence ?? <span className="text-fg-subtle">Not noted</span>}</dd>
              </div>
              {active.scope && (
                <div className="sm:col-span-2">
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">What it covers</dt>
                  <dd className="mt-0.5 text-sm text-fg">{active.scope}</dd>
                </div>
              )}
            </dl>
          ) : (
            <QuietEmpty
              icon={ShieldCheck}
              title="No permission on record"
              body={d.consent.history.length ? `Withdrawn ${formatDate(d.consent.history[0].withdrawnOn)} by ${d.consent.history[0].withdrawnBy?.name ?? 'someone'}. A new permission can be recorded.` : 'A client’s government sign-in is stored only while their written permission is on record; withdrawing it deletes the sign-ins at once.'}
            />
          )}
        </GlassCard>
      )}

      <VaultPanel owner="client" client={{ id: d.client.id, name: d.client.name, hasPermission: !!active }} logins={d.logins} vault={d.vault} canManage={d.can.manage} />

      <p className="text-xs leading-5 text-fg-subtle">
        {NOT_STORED.map((n) => (
          <span key={n.item} className="block">
            <span className="text-fg-muted">{n.item}:</span> {n.reason}
          </span>
        ))}
      </p>

      {identifier && <IdentifierDialog scope="client" clientId={d.client.id} clientName={d.client.name} identifier={identifier.item} onClose={closeIdentifier} />}
      {authorisation && <AuthorisationDialog client={client} authorisation={authorisation.item} taken={d.authorisations.map((a) => a.service)} vault={d.vault} onClose={closeAuthorisation} />}
      {consent && <ConsentDialog client={client} onClose={closeConsent} />}
    </div>
  )
}
