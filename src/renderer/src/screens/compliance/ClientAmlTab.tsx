/**
 * The client file's AML tab: the client's standing from its latest check
 * (risk, review date, due diligence, ID evidence, screening), the
 * retention rule, Record a check or a review, and every check on file,
 * newest first; a row opens it to edit. Owned by the aml domain.
 */
import { useState } from 'react'
import { Archive, Plus, ShieldCheck, ShieldQuestion } from 'lucide-react'
import type { AmlCheck } from '@shared/contracts/aml'
import { AML_RETENTION_YEARS, ID_EVIDENCE_LABELS, VERIFICATION_METHOD_LABELS } from '@shared/domain/aml'
import { GlassBadge, GlassCard, GlassTable, Loading, type Column } from '@renderer/components/ui'
import { Banner } from '@renderer/components/system/Banner'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { formatDate, plural } from '@renderer/lib/format'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem, PersonChip, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { AmlCheckDialog } from '@renderer/screens/aml/AmlCheckDialog'
import { AmlStateBadge, Fact, OutcomeBadge, ReviewCell, RiskBadge, ScreeningBadge, SealedIdNumber, orDash, screeningWords } from '@renderer/screens/aml/kit'

export default function ClientAmlTab({ clientId }: ClientFileTabProps): JSX.Element {
  const q = useApiQuery('aml.forClient', { clientId })
  const [open, setOpen] = useState<{ check: AmlCheck | null } | null>(null)

  if (q.isError) return <ClientProblem error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} what="The AML checks" />
  if (!q.data) return <Loading label="Loading the AML checks…" />
  const d = q.data
  const latest = d.checks[0] ?? null
  const client = { id: d.client.id, name: d.client.name, code: d.client.code }
  const dialog = open && <AmlCheckDialog check={open.check} client={client} defaultKind={latest ? 'review' : 'cdd'} onClose={() => setOpen(null)} />

  const recordButton = (
    <WriteButton variant={latest ? 'secondary' : 'primary'} size="sm" icon={Plus} onClick={() => setOpen({ check: null })} data-testid="aml-record-client" data-print="hide">
      {latest ? 'Record a review' : 'Record customer due diligence'}
    </WriteButton>
  )

  const columns: Array<Column<AmlCheck>> = [
    { id: 'date', header: 'Checked', width: '8rem', cell: (r) => <span className="tabular text-fg">{formatDate(r.checkedOn)}</span> },
    {
      id: 'kind',
      header: 'Check',
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">
            {r.kindLabel}
            {r.latest && (
              <GlassBadge tone="accent" size="sm" className="ml-2">
                Latest
              </GlassBadge>
            )}
          </span>
          <span className="block truncate text-xs text-fg-muted">{r.riskReasons ?? r.notes ?? '—'}</span>
        </span>
      )
    },
    { id: 'risk', header: 'Risk', width: '8.5rem', cell: (r) => <RiskBadge risk={r.riskLevel} /> },
    { id: 'outcome', header: 'Outcome', width: '11rem', cell: (r) => <OutcomeBadge outcome={r.outcome} /> },
    { id: 'screening', header: 'Screening', width: '10rem', hideBelow: 'lg', cell: (r) => <ScreeningBadge pep={r.pepOutcome} sanctions={r.sanctionsOutcome} /> },
    {
      id: 'evidence',
      header: 'ID evidence',
      width: '12rem',
      hideBelow: 'xl',
      cell: (r) =>
        r.idType ? (
          <span className="block min-w-0">
            <span className="block truncate text-fg">{ID_EVIDENCE_LABELS[r.idType]}</span>
            {r.idExpiresOn && <span className={r.idExpired ? 'block text-xs font-medium text-danger' : 'block text-xs text-fg-muted'}>{r.idExpired ? 'Expired' : 'Expires'} {formatDate(r.idExpiresOn)}</span>}
          </span>
        ) : (
          <span className="text-fg-subtle">—</span>
        )
    },
    { id: 'review', header: 'Review due', width: '9rem', cell: (r) => <ReviewCell reviewDueOn={r.reviewDueOn} today={d.today} muted={!r.latest || d.retention.noLonger} /> },
    { id: 'by', header: 'By', width: '10rem', hideBelow: 'lg', cell: (r) => <PersonChip person={r.checkedBy} fallback="—" /> }
  ]

  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      {d.retention.noLonger && (
        <Banner
          tone="info"
          icon={Archive}
          label="AML records kept on file"
          title={`Kept on file${d.retention.keepUntil ? ` until ${formatDate(d.retention.keepUntil)}` : ''}`}
          body={
            d.retention.keepUntil
              ? `The practice no longer acts for ${d.client.name}${d.retention.relationshipEndedOn ? ` (the relationship ended ${formatDate(d.retention.relationshipEndedOn)})` : ''}. AML records are kept for ${AML_RETENTION_YEARS} years after that${d.retention.deletable ? '; the period has passed, so a partner may delete them' : ''}.`
              : `The practice no longer acts for ${d.client.name}. AML records are kept for ${AML_RETENTION_YEARS} years after the relationship ends: enter the date it ended on the client’s record so the retention period is known.`
          }
        />
      )}

      <GlassCard title="AML standing" subtitle={latest ? `From the ${latest.kindLabel.toLowerCase()} of ${formatDate(latest.checkedOn)}` : 'No check recorded yet'} actions={recordButton}>
        {latest ? (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2 xl:grid-cols-4">
            <Fact label="Standing">
              <AmlStateBadge state={d.standing.state} size="md" />
            </Fact>
            <Fact label="Risk level">
              <RiskBadge risk={d.standing.riskLevel} size="md" />
            </Fact>
            <Fact label="Next review">
              <ReviewCell reviewDueOn={d.standing.reviewDueOn} today={d.today} muted={d.retention.noLonger} />
            </Fact>
            <Fact label="Customer due diligence">
              <OutcomeBadge outcome={latest.outcome} size="md" />
            </Fact>
            <Fact label="ID evidence">
              {latest.idType ? (
                <>
                  {ID_EVIDENCE_LABELS[latest.idType]}
                  {latest.idExpiresOn && <span className={latest.idExpired ? ' font-medium text-danger' : ' text-fg-muted'}> · {latest.idExpired ? 'expired' : 'expires'} {formatDate(latest.idExpiresOn)}</span>}
                  {latest.verificationMethod && <span className="block text-[13px] text-fg-muted">{VERIFICATION_METHOD_LABELS[latest.verificationMethod]}</span>}
                </>
              ) : (
                <span className="text-fg-subtle">None recorded</span>
              )}
            </Fact>
            <Fact label="Document number">
              <SealedIdNumber checkId={latest.id} set={latest.idNumber.set} />
            </Fact>
            <Fact label="Screening">
              {screeningWords(latest.pepOutcome, latest.sanctionsOutcome).text}
              {latest.electronicCheckRef && <span className="ref-figures block text-[13px] text-fg-muted">Ref {latest.electronicCheckRef}</span>}
            </Fact>
            <Fact label="Checked by">
              <PersonChip person={latest.checkedBy} fallback="—" size="sm" />
            </Fact>
            <Fact label="Enhanced due diligence" className="sm:col-span-2">
              {latest.eddDone ? <span>Done{latest.eddNotes ? <span className="block text-[13px] text-fg-muted">{latest.eddNotes}</span> : null}</span> : <span className="text-fg-muted">Not needed</span>}
            </Fact>
            {latest.sourceOfFunds && <Fact label="Source of funds">{orDash(latest.sourceOfFunds)}</Fact>}
            {latest.sourceOfWealth && <Fact label="Source of wealth">{orDash(latest.sourceOfWealth)}</Fact>}
            {latest.notes && (
              <Fact label="Notes" className="sm:col-span-2">
                {latest.notes}
              </Fact>
            )}
          </dl>
        ) : d.retention.noLonger ? (
          <QuietEmpty icon={ShieldCheck} title="No AML checks on file" body="None were recorded while the practice acted for this client." />
        ) : (
          <QuietEmpty
            icon={ShieldQuestion}
            title="Customer due diligence not yet recorded"
            body="Money Laundering Regulations 2017: identify and verify the client before work starts. Record who was checked, how, the risk level and the ID evidence; the review date follows from the risk."
          />
        )}
      </GlassCard>

      {d.checks.length > 0 && (
        <GlassCard title="Checks on file" subtitle={`${plural(d.checks.length, 'check')}, newest first`} padding="sm">
          <GlassTable
            caption="AML checks on file"
            columns={columns}
            rows={d.checks}
            rowKey={(r) => r.id}
            onRowClick={(r) => setOpen({ check: r })}
            rowLabel={(r) => `Open the ${r.kindLabel.toLowerCase()} of ${formatDate(r.checkedOn)}`}
            initialSort={null}
            stickyHeader={false}
          />
          <p className="px-2 pb-1 pt-3 text-[13px] text-fg-muted">
            AML records are kept for {AML_RETENTION_YEARS} years after the relationship ends. Only a partner can delete one, and only after that.
          </p>
        </GlassCard>
      )}
      {dialog}
    </div>
  )
}
