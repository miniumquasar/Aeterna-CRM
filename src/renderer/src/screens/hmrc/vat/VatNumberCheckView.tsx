/**
 * The client file's VAT number check, drawn (07 §25.1 *Check a UK VAT
 * number*, §30.2; C9.18, P8.48): **Check with HMRC**, with an optional *with
 * proof* tick, and HMRC's answer: the name and postcode HMRC holds for the
 * record's VAT number, each beside whether the client record and Companies
 * House agree, or the sentence that HMRC has no registration for the number.
 * A mismatch or a number HMRC doesn't know is listed under Issues by main.
 * Visual only (CLAUDE.md, State Separation): everything comes from
 * useClientVat()'s `numberCheck`.
 */
import { ShieldCheck } from 'lucide-react'
import type { HmrcVatCheckAgreement, HmrcVatNumberCheckResult } from '@shared/contracts/hmrc'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Checkbox, GlassBadge, GlassCard, Reference, type Tone } from '@renderer/components/ui'
import { formatDateTime } from '@renderer/lib/format'
import type { ClientVatState } from './useClientVat'

const AGREEMENT_LABEL: Record<HmrcVatCheckAgreement, string> = { match: 'Matches', differs: 'Differs', unknown: 'Nothing to compare' }
const AGREEMENT_TONE: Record<HmrcVatCheckAgreement, Tone> = { match: 'success', differs: 'warning', unknown: 'neutral' }

export function VatNumberCheckView(props: ClientVatState): JSX.Element | null {
  // The VAT section's other cards say when the record is still being read, or couldn't be.
  if (props.state !== 'ready') return null
  const c = props.numberCheck
  return (
    <GlassCard
      title="VAT number check"
      subtitle="The name and postcode HMRC holds for the client’s VAT number"
      actions={
        c.canCheck ? (
          <WriteButton size="sm" variant="secondary" icon={ShieldCheck} loading={c.checking} onClick={c.check} data-print="hide" data-testid="client-vat-check-number">
            Check with HMRC
          </WriteButton>
        ) : undefined
      }
      data-testid="client-vat-number-check"
    >
      <div className="flex flex-col gap-3">
        {c.canCheck ? (
          <Checkbox checked={c.withProof} onChange={c.setWithProof} disabled={c.checking} label="With proof" description="HMRC gives a consultation number proving the check was made, using the practice’s own VAT number." />
        ) : (
          <p className="text-[13px] text-fg-muted">{props.vatNumberProblem ?? 'Add the client’s VAT number before checking it with HMRC.'}</p>
        )}
        {c.error && (
          <p role="alert" className="text-[13px] text-danger" data-testid="client-vat-check-error">
            The check couldn’t be made: {c.error}
          </p>
        )}
        {c.result && <CheckResult result={c.result} />}
      </div>
    </GlassCard>
  )
}

function CheckResult({ result }: { result: HmrcVatNumberCheckResult }): JSX.Element {
  if (result.outcome === 'not_registered') {
    return (
      <div className="flex flex-col gap-1" data-testid="client-vat-check-result" data-outcome="not_registered">
        <div className="flex items-center gap-2">
          <GlassBadge size="sm" tone="danger" dot>
            Not registered
          </GlassBadge>
        </div>
        <p className="text-[13px] text-fg">{result.message}</p>
        <p className="text-[13px] text-fg-muted">It is listed under Issues.</p>
      </div>
    )
  }
  const cmp = result.comparison
  return (
    <div className="flex flex-col gap-3" data-testid="client-vat-check-result" data-outcome={result.outcome}>
      <div className="flex items-center gap-2">
        <GlassBadge size="sm" tone={result.outcome === 'match' ? 'success' : 'warning'} dot>
          {result.outcome === 'match' ? 'Matches the record' : 'Differs from the record'}
        </GlassBadge>
      </div>
      <dl className="flex flex-col divide-y divide-line/10 text-[13px]">
        <CheckRow label="Name" testId="client-vat-check-name" value={result.name} record={cmp.recordName} companiesHouse={cmp.companiesHouseName} />
        <CheckRow label="Postcode" testId="client-vat-check-postcode" value={result.address.postcode} record={cmp.recordPostcode} companiesHouse={cmp.companiesHousePostcode} />
      </dl>
      <p className="text-[13px] text-fg-muted">{result.message}</p>
      {(result.consultationNumber || result.processingDate) && (
        <p className="text-[13px] text-fg-muted" data-testid="client-vat-check-proof">
          {result.consultationNumber && (
            <>
              HMRC’s consultation number <Reference label="Consultation number">{result.consultationNumber}</Reference>
            </>
          )}
          {result.consultationNumber && result.processingDate ? ' · ' : ''}
          {result.processingDate && `checked by HMRC ${formatDateTime(result.processingDate)}`}
        </p>
      )}
    </div>
  )
}

function CheckRow(props: { label: string; testId: string; value: string | null; record: HmrcVatCheckAgreement; companiesHouse: HmrcVatCheckAgreement }): JSX.Element {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 py-2.5" data-testid={props.testId}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <dt className="text-fg-muted">{props.label} HMRC holds</dt>
        <dd className="font-medium text-fg">{props.value ?? 'Not given'}</dd>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Agreement source="Client record" value={props.record} />
        <Agreement source="Companies House" value={props.companiesHouse} />
      </div>
    </div>
  )
}

function Agreement({ source, value }: { source: string; value: HmrcVatCheckAgreement }): JSX.Element {
  return (
    <GlassBadge size="sm" tone={AGREEMENT_TONE[value]} dot>
      {source}: {AGREEMENT_LABEL[value]}
    </GlassBadge>
  )
}
