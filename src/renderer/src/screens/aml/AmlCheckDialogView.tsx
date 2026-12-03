/**
 * One AML check, drawn: the client (picked for a new check with none given),
 * the check, the risk, enhanced due diligence (marked as required for high
 * risk or a PEP or sanctions match), the ID evidence with its sealed number,
 * the screening, and the outcome with the next review date; Delete for a
 * partner once the retention period has passed. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useAmlCheckDialog(). Owned by the aml domain.
 */
import { ShieldAlert, Trash2, TriangleAlert } from 'lucide-react'
import {
  AML_CHECK_KINDS,
  AML_CHECK_KIND_HINTS,
  AML_CHECK_KIND_LABELS,
  CDD_OUTCOMES,
  CDD_OUTCOME_LABELS,
  ID_EVIDENCE_LABELS,
  ID_EVIDENCE_TYPES,
  PEP_OUTCOMES,
  PEP_OUTCOME_LABELS,
  REVIEW_MONTHS_BY_RISK,
  RISK_LEVELS,
  RISK_LEVEL_LABELS,
  SANCTIONS_OUTCOMES,
  SANCTIONS_OUTCOME_LABELS,
  VERIFICATION_METHODS,
  VERIFICATION_METHOD_LABELS
} from '@shared/domain/aml'
import { Checkbox, DateInput, Field, GlassButton, GlassModal, GlassPanel, Reference, Segmented, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import { ClientPicker, PersonSelect } from '@renderer/screens/clients/kit/fields'
import { SealedIdNumber } from './kit'
import type { AmlCheckDialogState } from './useAmlCheckDialog'

const KIND_OPTIONS = AML_CHECK_KINDS.map((k) => ({ value: k, label: AML_CHECK_KIND_LABELS[k] }))
const RISK_OPTIONS = RISK_LEVELS.map((r) => ({ value: r, label: `${RISK_LEVEL_LABELS[r]} · review in ${REVIEW_MONTHS_BY_RISK[r]} months` }))
const ID_OPTIONS = ID_EVIDENCE_TYPES.map((t) => ({ value: t, label: ID_EVIDENCE_LABELS[t] }))
const METHOD_OPTIONS = VERIFICATION_METHODS.map((m) => ({ value: m, label: VERIFICATION_METHOD_LABELS[m] }))
const PEP_OPTIONS = PEP_OUTCOMES.map((o) => ({ value: o, label: PEP_OUTCOME_LABELS[o] }))
const SANCTIONS_OPTIONS = SANCTIONS_OUTCOMES.map((o) => ({ value: o, label: SANCTIONS_OUTCOME_LABELS[o] }))
const OUTCOME_OPTIONS = CDD_OUTCOMES.map((o) => ({ value: o, label: CDD_OUTCOME_LABELS[o] }))
const MASKED = '•••• •••• ••'

function SectionTitle({ children }: { children: string }): JSX.Element {
  return <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{children}</h3>
}

export type AmlCheckDialogViewProps = AmlCheckDialogState

export function AmlCheckDialogView({
  check: c,
  today,
  clientFixed,
  client,
  onClient,
  kind,
  onKind,
  checkedOn,
  onCheckedOn,
  checkedById,
  onCheckedBy,
  people,
  risk,
  onRisk,
  riskReasons,
  onRiskReasons,
  eddRequired,
  eddDone,
  onEddDone,
  eddNotes,
  onEddNotes,
  sourceOfFunds,
  onSourceOfFunds,
  sourceOfWealth,
  onSourceOfWealth,
  idType,
  onIdType,
  idNumber,
  onIdNumber,
  changeIdNumber,
  removeIdNumber,
  keepIdNumber,
  idExpires,
  idExpiresOn,
  onIdExpiresOn,
  method,
  onMethod,
  electronicRef,
  onElectronicRef,
  pep,
  onPep,
  sanctions,
  onSanctions,
  outcome,
  onOutcome,
  usual,
  reviewOverride,
  reviewDueOn,
  onReviewDueOn,
  backToUsualDate,
  notes,
  onNotes,
  errors,
  problem,
  problemId,
  saving,
  deleting,
  submit,
  deleteCheck,
  dismiss
}: AmlCheckDialogViewProps): JSX.Element {
  const electronicRefField = (
    <Field label="Electronic check reference" optional error={errors.electronicCheckRef ?? null}>
      <TextInput value={electronicRef} onChange={(e) => onElectronicRef(e.target.value)} className="ref-figures" maxLength={100} autoComplete="off" spellCheck={false} placeholder="The provider’s check or report ID" />
    </Field>
  )
  return (
    <GlassModal
      open
      onClose={dismiss}
      title={c ? `${c.kindLabel} for ${c.client.name}` : kind === 'cdd' ? 'Record customer due diligence' : 'Record a review'}
      description={c ? `Checked ${formatDate(c.checkedOn)}${c.checkedBy ? ` by ${c.checkedBy.name}` : ''}` : AML_CHECK_KIND_HINTS[kind]}
      size="xl"
      closeOnBackdrop={false}
      onSubmit={submit}
      footer={
        <>
          {c?.can.delete && (
            <GlassButton variant="ghost" icon={Trash2} className="mr-auto text-danger" onClick={deleteCheck} loading={deleting} disabled={saving}>
              Delete
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={dismiss} disabled={saving}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={saving} aria-describedby={problem ? problemId : undefined} data-testid="aml-save">
            {c ? 'Save check' : 'Record check'}
          </WriteButton>
        </>
      }
    >
      <div className="-mr-2 flex max-h-[calc(100vh-17rem)] flex-col gap-5 overflow-y-auto pr-2 pt-1">
        <ReadOnlyNote what="record AML checks" />
        {!clientFixed && <ClientPicker label="Client" value={client} onChange={onClient} error={errors.clientId ?? null} />}
        {clientFixed && client && (
          <p className="text-sm text-fg-muted">
            For <span className="font-medium text-fg">{client.name}</span> <Reference>{client.code}</Reference>
          </p>
        )}

        <section className="flex flex-col gap-3" aria-labelledby={`${problemId}-check`}>
          <SectionTitle>The check</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Kind of check" hint={AML_CHECK_KIND_HINTS[kind]} error={errors.kind ?? null}>
              <Select value={kind} onChange={onKind} options={KIND_OPTIONS} data-autofocus={!c && clientFixed} />
            </Field>
            <Field label="Date checked" required error={errors.checkedOn ?? null}>
              <DateInput value={checkedOn} onChange={onCheckedOn} max={today} />
            </Field>
            <PersonSelect label="Checked by" value={checkedById} onChange={onCheckedBy} people={people} emptyLabel="Me" error={errors.checkedById ?? null} />
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <SectionTitle>Risk</SectionTitle>
          <Field label="Risk level" hint="Sets when the next review falls due." error={errors.riskLevel ?? null}>
            <Segmented label="Risk level" value={risk} onChange={onRisk} options={RISK_OPTIONS} size="sm" fullWidth />
          </Field>
          <Field label="Why that level" optional error={errors.riskReasons ?? null}>
            <TextArea value={riskReasons} onChange={(e) => onRiskReasons(e.target.value)} rows={2} maxLength={2000} placeholder="The client’s business, where they are, how they were introduced, anything unusual." />
          </Field>
        </section>

        <GlassPanel as="section" tone={eddRequired ? 'warning' : 'sunken'} padding="sm" className="flex flex-col gap-3" aria-label="Enhanced due diligence">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle>Enhanced due diligence</SectionTitle>
            {eddRequired && (
              <span className="flex items-center gap-1.5 text-[13px] font-medium text-warning">
                <ShieldAlert size={14} aria-hidden /> Required before this check can be saved
              </span>
            )}
          </div>
          <Checkbox
            checked={eddDone}
            onChange={onEddDone}
            label="Enhanced due diligence done"
            description={eddRequired ? 'High risk, a politically exposed person or a sanctions match: extra evidence, senior approval, and the source of funds and wealth.' : 'Only needed for high-risk clients.'}
          />
          {errors.eddDone && (
            <p role="alert" className="text-[13px] leading-5 text-danger">
              {errors.eddDone}
            </p>
          )}
          <Field label="What was done" optional={!eddRequired} required={eddRequired} error={errors.eddNotes ?? null}>
            <TextArea value={eddNotes} onChange={(e) => onEddNotes(e.target.value)} rows={2} maxLength={2000} placeholder="Extra identity evidence, senior manager approval, independent sources checked." />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Source of funds" optional error={errors.sourceOfFunds ?? null}>
              <TextInput value={sourceOfFunds} onChange={(e) => onSourceOfFunds(e.target.value)} maxLength={2000} placeholder="Where the money for this work comes from" />
            </Field>
            <Field label="Source of wealth" optional error={errors.sourceOfWealth ?? null}>
              <TextInput value={sourceOfWealth} onChange={(e) => onSourceOfWealth(e.target.value)} maxLength={2000} placeholder="How the client’s wealth was built up" />
            </Field>
          </div>
        </GlassPanel>

        <section className="flex flex-col gap-3">
          <SectionTitle>ID evidence</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Kind of evidence" optional error={errors.idType ?? null}>
              <Select value={idType} placeholder="None recorded" onChange={onIdType} options={ID_OPTIONS} />
            </Field>
            {idNumber === undefined ? (
              <Field label="Document number" optional hint="Held sealed; shown only on request, and that is recorded.">
                <div className="flex items-center gap-2">
                  <span className="field-control flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 text-sm text-fg-muted">
                    {c ? <SealedIdNumber checkId={c.id} set /> : <Reference>{MASKED}</Reference>}
                  </span>
                  <GlassButton size="sm" onClick={changeIdNumber}>
                    Change
                  </GlassButton>
                  <GlassButton size="sm" variant="ghost" onClick={removeIdNumber}>
                    Remove
                  </GlassButton>
                </div>
              </Field>
            ) : idNumber === null ? (
              <Field label="Document number" optional hint="It will be removed when you save.">
                <div className="flex items-center gap-2">
                  <span className="field-control flex h-9 flex-1 items-center rounded-xl px-3 text-sm text-fg-subtle line-through">
                    <Reference>{MASKED}</Reference>
                  </span>
                  <GlassButton size="sm" variant="ghost" onClick={keepIdNumber}>
                    Keep it
                  </GlassButton>
                </div>
              </Field>
            ) : (
              <Field label="Document number" optional hint="Sealed when saved; shown only on request, and that is recorded." error={errors.idNumber ?? null}>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <TextInput value={idNumber} onChange={(e) => onIdNumber(e.target.value)} className="ref-figures" maxLength={60} autoComplete="off" spellCheck={false} />
                  </div>
                  {c?.idNumber.set && (
                    <GlassButton size="sm" variant="ghost" onClick={keepIdNumber}>
                      Keep the one held
                    </GlassButton>
                  )}
                </div>
              </Field>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {idExpires && (
              <Field label="Expires on" optional error={errors.idExpiresOn ?? null}>
                <DateInput value={idExpiresOn} onChange={onIdExpiresOn} />
              </Field>
            )}
            <Field label="How it was verified" optional error={errors.verificationMethod ?? null}>
              <Select value={method} placeholder="Not recorded" onChange={onMethod} options={METHOD_OPTIONS} />
            </Field>
            {!idExpires && electronicRefField}
          </div>
          {idExpires && electronicRefField}
        </section>

        <section className="flex flex-col gap-3">
          <SectionTitle>Screening</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Politically exposed person" error={errors.pepOutcome ?? null}>
              <Select value={pep} onChange={onPep} options={PEP_OPTIONS} />
            </Field>
            <Field label="Sanctions" error={errors.sanctionsOutcome ?? null}>
              <Select value={sanctions} onChange={onSanctions} options={SANCTIONS_OPTIONS} />
            </Field>
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <SectionTitle>Outcome</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Outcome" error={errors.outcome ?? null}>
              <Select value={outcome} onChange={onOutcome} options={OUTCOME_OPTIONS} />
            </Field>
            <Field
              label="Next review due"
              hint={reviewOverride ? `The usual date for ${RISK_LEVEL_LABELS[risk].toLowerCase()} risk is ${formatDate(usual)}.` : `${REVIEW_MONTHS_BY_RISK[risk]} months after the check, for ${RISK_LEVEL_LABELS[risk].toLowerCase()} risk.`}
              error={errors.reviewDueOn ?? null}
            >
              <div className="flex items-center gap-2">
                <DateInput value={reviewDueOn} onChange={onReviewDueOn} min={checkedOn ?? undefined} className="flex-1" />
                {reviewOverride && (
                  <GlassButton size="sm" variant="ghost" onClick={backToUsualDate}>
                    Use the usual date
                  </GlassButton>
                )}
              </div>
            </Field>
          </div>
          <Field label="Notes" optional error={errors.notes ?? null}>
            <TextArea value={notes} onChange={(e) => onNotes(e.target.value)} rows={2} maxLength={4000} />
          </Field>
        </section>
      </div>
      {problem && (
        <p id={problemId} role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
          <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
          {problem}
        </p>
      )}
    </GlassModal>
  )
}
