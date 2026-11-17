/**
 * One HMRC submission: logging a return filed (optionally the open
 * deadline it files, which is then marked filed), or editing one; partners
 * can delete. An open deadline whose period is still running is listed but
 * can't be chosen (the filing guard). Owned by the compliance domain.
 */
import { useId, useState, type FormEvent } from 'react'
import { Trash2, TriangleAlert } from 'lucide-react'
import {
  HMRC_SUBMISSION_KINDS,
  HMRC_SUBMISSION_LABELS,
  SUBMISSION_BY_TAX_YEAR,
  SUBMISSION_OUTCOMES,
  SUBMISSION_OUTCOME_LABELS,
  type DeadlineRow,
  type HmrcSubmission,
  type HmrcSubmissionKind,
  type SubmissionOutcome
} from '@shared/contracts/compliance'
import { normaliseTaxYear } from '@shared/contracts/clients'
import { compareDates, type CivilDate } from '@shared/domain/dates'
import { filingOpensOn } from '@shared/domain/deadlines'
import { DateInput, Field, GlassButton, GlassModal, MoneyInput, Select, TextArea, TextInput, toast, useConfirm, type SelectOption } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES, useToday } from './kit'

export interface SubmissionDialogProps {
  submission: HmrcSubmission | null
  /** A new one for this client (from the client file). */
  clientId?: number
  clientName?: string
  clientCode?: string
  onClose: () => void
}

const KIND_OPTIONS = HMRC_SUBMISSION_KINDS.map((k) => ({ value: k, label: HMRC_SUBMISSION_LABELS[k] }))
const OUTCOME_OPTIONS = SUBMISSION_OUTCOMES.map((o) => ({ value: o, label: SUBMISSION_OUTCOME_LABELS[o] }))

type Picked = { id: number; name: string; code: string } | null

/**
 * An open deadline as a choice for "The deadline it files". The shared
 * `filingOpensOn()` says when its period can first be filed (the filing
 * guard, 07 §36.4, which `hmrc.save` applies too): before that day the
 * period is still running, so the choice is listed disabled with the day it
 * ends; a period that has ended, or a kind that may be filed early, can be
 * chosen.
 */
function deadlineChoice(d: DeadlineRow, today: CivilDate): SelectOption<string> {
  const opens = filingOpensOn(d.kind, d.periodEnd)
  if (opens && compareDates(today, opens) < 0) return { value: String(d.id), label: `${d.period} · Period ends ${formatDate(d.periodEnd)}`, disabled: true }
  return { value: String(d.id), label: `${d.period} · due ${formatDate(d.dueDate)}` }
}

export function SubmissionDialog({ submission: s, clientId, clientName, clientCode, onClose }: SubmissionDialogProps): JSX.Element {
  const today = useToday()
  const [client, setClient] = useState<Picked>(s ? { id: s.client.id, name: s.client.name, code: s.client.code } : clientId && clientName && clientCode ? { id: clientId, name: clientName, code: clientCode } : null)
  const [kind, setKind] = useState<HmrcSubmissionKind>(s?.kind ?? 'vat_return')
  const [periodEnd, setPeriodEnd] = useState<string | null>(s?.periodEnd ?? null)
  const [taxYear, setTaxYear] = useState(s?.taxYear ?? '')
  const [submittedOn, setSubmittedOn] = useState<string | null>(s?.submittedOn ?? today)
  const [reference, setReference] = useState(s?.reference ?? '')
  const [outcome, setOutcome] = useState<SubmissionOutcome>(s?.outcome ?? 'accepted')
  const [amount, setAmount] = useState<number | null>(s?.amountPence ?? null)
  const [amountError, setAmountError] = useState<string | null>(null)
  const [notes, setNotes] = useState(s?.notes ?? '')
  const [deadlineId, setDeadlineId] = useState<number | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const confirm = useConfirm()
  const save = useApiMutation('hmrc.save', { invalidates: COMPLIANCE_QUERIES })
  const remove = useApiMutation('hmrc.delete', { invalidates: COMPLIANCE_QUERIES })
  const byTaxYear = SUBMISSION_BY_TAX_YEAR.has(kind)
  const forClient = useApiQuery('deadlines.forClient', { clientId: client?.id ?? 0 }, { enabled: !s && client !== null })
  const openForKind: DeadlineRow[] = (forClient.data?.open ?? []).filter((d) => d.submissionKind === kind)
  const linked = s?.deadline

  const clear = (field: string): void => {
    setErrors((e) => {
      const n = { ...e }
      delete n[field]
      return n
    })
    setProblem(null)
  }

  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    if (!s && !client) {
      setErrors({ clientId: 'Choose the client the return was for.' })
      return
    }
    if (!submittedOn) {
      setErrors({ submittedOn: 'Enter the date it was submitted.' })
      return
    }
    if (amountError) return
    const values = {
      kind,
      periodEnd: byTaxYear ? null : periodEnd,
      taxYear: byTaxYear ? taxYear.trim() || null : null,
      submittedOn,
      reference: reference.trim() || null,
      outcome,
      amountPence: amount,
      notes: notes.trim() || null,
      ...(deadlineId !== null && !s ? { deadlineId } : {})
    }
    const req = s ? { id: s.id, values } : { values: { ...values, clientId: client!.id } }
    save.mutate(req, {
      onSuccess: (r) => {
        toast.success(s ? 'Submission saved' : `${HMRC_SUBMISSION_LABELS[r.submission.kind]} logged`, { description: r.note ?? undefined })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        if (f.field) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const del = async (): Promise<void> => {
    if (!s) return
    const ok = await confirm({ title: 'Delete this HMRC submission?', body: `The ${s.kindLabel} for ${s.client.name}, submitted ${formatDate(s.submittedOn)}, leaves the log. A deadline it filed stays filed.`, confirmLabel: 'Delete submission', tone: 'danger' })
    if (!ok) return
    remove.mutate({ id: s.id }, { onSuccess: () => {
      toast.success('Submission deleted')
      onClose()
    }, onError: (e) => setProblem(e.message) })
  }

  const taxYearHint = taxYear.trim() && !normaliseTaxYear(taxYear) ? 'Write it like 2025-26.' : undefined

  return (
    <GlassModal
      open
      onClose={save.isPending ? () => undefined : onClose}
      title={s ? `${s.kindLabel} for ${s.client.name}` : 'Log an HMRC submission'}
      description={s ? `Submitted ${formatDate(s.submittedOn)}${s.submittedBy ? ` by ${s.submittedBy.name}` : ''}` : 'A return filed with HMRC, with its receipt, for the submissions log.'}
      size="lg"
      closeOnBackdrop={false}
      onSubmit={submit}
      footer={
        <>
          {s?.can.delete && (
            <GlassButton variant="ghost" icon={Trash2} className="mr-auto text-danger" onClick={() => void del()} loading={remove.isPending} disabled={save.isPending}>
              Delete
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={save.isPending} aria-describedby={problem ? problemId : undefined} data-testid="submission-save">
            {s ? 'Save submission' : 'Log submission'}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="log HMRC submissions" />
        {!s && !clientId && <ClientPicker label="Client" value={client} onChange={(c) => {
          setClient(c)
          setDeadlineId(null)
          clear('clientId')
        }} error={errors.clientId ?? null} />}
        {(s || clientId) && client && (
          <p className="text-sm text-fg-muted">
            For <span className="font-medium text-fg">{client.name}</span> ({client.code})
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Kind of return" error={errors.kind ?? null}>
            <Select value={kind} onChange={(k) => {
              setKind(k)
              setDeadlineId(null)
              clear('kind')
            }} options={KIND_OPTIONS} autoFocus={!s && !!clientId} />
          </Field>
          {byTaxYear ? (
            <Field label="Tax year" required={kind !== 'other'} hint={taxYearHint ?? 'Like 2025-26'} error={errors.taxYear ?? null}>
              <TextInput value={taxYear} onChange={(e) => {
                setTaxYear(e.target.value)
                clear('taxYear')
              }} className="ref-figures" placeholder="2025-26" autoComplete="off" />
            </Field>
          ) : (
            <Field label="Period end" required={kind !== 'other'} error={errors.periodEnd ?? null}>
              <DateInput value={periodEnd} onChange={(v) => {
                setPeriodEnd(v)
                clear('periodEnd')
              }} />
            </Field>
          )}
        </div>
        {!s && client && openForKind.length > 0 && (
          <Field label="The deadline it files" optional hint="It is marked filed with this date and reference.">
            <Select
              value={deadlineId === null ? '' : String(deadlineId)}
              placeholder="None: just log it"
              options={openForKind.map((d) => deadlineChoice(d, forClient.data?.today ?? today))}
              onChange={(v) => {
                const chosen = openForKind.find((d) => String(d.id) === v)
                setDeadlineId(v ? Number(v) : null)
                if (chosen) {
                  if (byTaxYear && chosen.taxYear) setTaxYear(chosen.taxYear)
                  if (!byTaxYear) setPeriodEnd(chosen.periodEnd)
                }
                clear('deadlineId')
              }}
            />
          </Field>
        )}
        {linked && (
          <p className="text-[13px] leading-5 text-fg-muted">
            Files the {linked.kindLabel} ({linked.period}), {linked.status === 'filed' ? 'marked filed' : 'now reopened'}.
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Submitted on" required error={errors.submittedOn ?? null}>
            <DateInput value={submittedOn} onChange={(v) => {
              setSubmittedOn(v)
              clear('submittedOn')
            }} max={today} />
          </Field>
          <Field label="HMRC reference" optional error={errors.reference ?? null}>
            <TextInput value={reference} onChange={(e) => {
              setReference(e.target.value)
              clear('reference')
            }} className="ref-figures" placeholder="The submission receipt or reference" autoComplete="off" spellCheck={false} maxLength={100} />
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="What HMRC said" error={errors.outcome ?? null}>
            <Select value={outcome} onChange={setOutcome} options={OUTCOME_OPTIONS} />
          </Field>
          <Field label="Amount" optional hint="Tax due on the return; below zero for a repayment" error={amountError ?? errors.amountPence ?? null}>
            <MoneyInput value={amount} onChange={setAmount} allowNegative label="The amount" onValidityChange={setAmountError} />
          </Field>
        </div>
        <Field label="Notes" optional error={errors.notes ?? null}>
          <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} />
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
