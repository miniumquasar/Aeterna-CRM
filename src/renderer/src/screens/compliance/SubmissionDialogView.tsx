/**
 * One HMRC submission, drawn: the client (picked for a new one with none
 * given, otherwise named), the kind of return with its tax year or period
 * end, "The deadline it files" for a new one (a period still running listed
 * but not to be chosen), the deadline a submission being changed files, the
 * date submitted and HMRC's reference, what HMRC said, the amount and notes;
 * Delete for a partner. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from
 * useSubmissionDialog(). Owned by the compliance domain.
 */
import { Trash2, TriangleAlert } from 'lucide-react'
import { SUBMISSION_OUTCOMES, SUBMISSION_OUTCOME_LABELS } from '@shared/contracts/compliance'
import { HMRC_SUBMISSION_KINDS, HMRC_SUBMISSION_LABELS } from '@shared/domain/deadlines'
import { DateInput, Field, GlassButton, GlassModal, MoneyInput, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import type { SubmissionDialogState } from './useSubmissionDialog'

const KIND_OPTIONS = HMRC_SUBMISSION_KINDS.map((k) => ({ value: k, label: HMRC_SUBMISSION_LABELS[k] }))
const OUTCOME_OPTIONS = SUBMISSION_OUTCOMES.map((o) => ({ value: o, label: SUBMISSION_OUTCOME_LABELS[o] }))

export type SubmissionDialogViewProps = SubmissionDialogState

export function SubmissionDialogView({
  submission: s,
  today,
  pickClient,
  client,
  onClient,
  kind,
  onKind,
  focusKind,
  byTaxYear,
  periodRequired,
  taxYear,
  onTaxYear,
  taxYearHint,
  periodEnd,
  onPeriodEnd,
  deadlineChoices,
  deadlineValue,
  onDeadline,
  submittedOn,
  onSubmittedOn,
  reference,
  onReference,
  outcome,
  onOutcome,
  amount,
  onAmount,
  amountError,
  onAmountValidity,
  notes,
  onNotes,
  errors,
  problem,
  problemId,
  saving,
  deleting,
  submit,
  deleteSubmission,
  onClose,
  dismiss
}: SubmissionDialogViewProps): JSX.Element {
  const linked = s?.deadline
  return (
    <GlassModal
      open
      onClose={dismiss}
      title={s ? `${s.kindLabel} for ${s.client.name}` : 'Log an HMRC submission'}
      description={s ? `Submitted ${formatDate(s.submittedOn)}${s.submittedBy ? ` by ${s.submittedBy.name}` : ''}` : 'A return filed with HMRC, with its receipt, for the submissions log.'}
      size="lg"
      closeOnBackdrop={false}
      onSubmit={submit}
      footer={
        <>
          {s?.can.delete && (
            <GlassButton variant="ghost" icon={Trash2} className="mr-auto text-danger" onClick={deleteSubmission} loading={deleting} disabled={saving}>
              Delete
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={saving} aria-describedby={problem ? problemId : undefined} data-testid="submission-save">
            {s ? 'Save submission' : 'Log submission'}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="log HMRC submissions" />
        {pickClient && <ClientPicker label="Client" value={client} onChange={onClient} error={errors.clientId ?? null} />}
        {!pickClient && client && (
          <p className="text-sm text-fg-muted">
            For <span className="font-medium text-fg">{client.name}</span> ({client.code})
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Kind of return" error={errors.kind ?? null}>
            <Select value={kind} onChange={onKind} options={KIND_OPTIONS} data-autofocus={focusKind} />
          </Field>
          {byTaxYear ? (
            <Field label="Tax year" required={periodRequired} hint={taxYearHint ?? 'Like 2025-26'} error={errors.taxYear ?? null}>
              <TextInput value={taxYear} onChange={(e) => onTaxYear(e.target.value)} className="ref-figures" placeholder="2025-26" autoComplete="off" />
            </Field>
          ) : (
            <Field label="Period end" required={periodRequired} error={errors.periodEnd ?? null}>
              <DateInput value={periodEnd} onChange={onPeriodEnd} />
            </Field>
          )}
        </div>
        {deadlineChoices && (
          <Field label="The deadline it files" optional hint="It is marked filed with this date and reference.">
            <Select value={deadlineValue} placeholder="None: just log it" options={deadlineChoices} onChange={onDeadline} />
          </Field>
        )}
        {linked && (
          <p className="text-[13px] leading-5 text-fg-muted">
            Files the {linked.kindLabel} ({linked.period}), {linked.status === 'filed' ? 'marked filed' : 'now reopened'}.
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Submitted on" required error={errors.submittedOn ?? null}>
            <DateInput value={submittedOn} onChange={onSubmittedOn} max={today} />
          </Field>
          <Field label="HMRC reference" optional error={errors.reference ?? null}>
            <TextInput value={reference} onChange={(e) => onReference(e.target.value)} className="ref-figures" placeholder="The submission receipt or reference" autoComplete="off" spellCheck={false} maxLength={100} />
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="What HMRC said" error={errors.outcome ?? null}>
            <Select value={outcome} onChange={onOutcome} options={OUTCOME_OPTIONS} />
          </Field>
          <Field label="Amount" optional hint="Tax due on the return; below zero for a repayment" error={amountError ?? errors.amountPence ?? null}>
            <MoneyInput value={amount} onChange={onAmount} allowNegative label="The amount" onValidityChange={onAmountValidity} />
          </Field>
        </div>
        <Field label="Notes" optional error={errors.notes ?? null}>
          <TextArea value={notes} onChange={(e) => onNotes(e.target.value)} rows={2} maxLength={2000} />
        </Field>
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
