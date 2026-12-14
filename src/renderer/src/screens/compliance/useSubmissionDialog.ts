/**
 * One HMRC submission's dialog: state and actions for
 * SubmissionDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the compliance domain.
 *
 * The channels:
 *  - `deadlines.forClient`: the open deadlines of the client picked or given,
 *    asked for only for a new submission once there is a client; those of
 *    the kind chosen are offered as "The deadline it files";
 *  - `hmrc.save`: a new submission for the client picked or given (with the
 *    open deadline it files, which main then marks filed), or the changes to
 *    the one open, with the toast (and main's note) and the dialog closed; a
 *    refusal on a field goes under it, any other above the buttons;
 *  - `hmrc.delete`: the submission open, for a partner, asked first, with the
 *    toast and the dialog closed.
 *
 * Both changes invalidate through COMPLIANCE_QUERIES. Also here: every field
 * as typed (a new one starts from the client given, a VAT return, accepted
 * and submitted today), the dialog's own checks (a client, the date it was
 * submitted, an amount that reads), whether the kind is filed by tax year
 * or by period end, and the open deadlines as choices: one whose period is
 * still running is listed but can't be chosen (the filing guard, through the
 * shared `filingOpensOn()`), and one chosen fills in its tax year or period
 * end.
 *
 *   const s = useSubmissionDialog({ submission, clientId, clientName, clientCode, onClose })
 *   <SubmissionDialogView {...s} />
 */
import { useId, useState, type FormEvent } from 'react'
import type {
  DeadlineRow,
  HmrcSubmission,
  HmrcSubmissionKind,
  SubmissionOutcome
} from '@shared/contracts/compliance'
import { normaliseTaxYear } from '@shared/domain/clients'
import { compareDates, type CivilDate } from '@shared/domain/dates'
import { filingOpensOn, HMRC_SUBMISSION_LABELS, SUBMISSION_BY_TAX_YEAR } from '@shared/domain/deadlines'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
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

/** A client, as picked, given or the submission's own. */
export type SubmissionClient = { id: number; name: string; code: string }

/** What SubmissionDialogView draws, and what it calls back. */
export interface SubmissionDialogState {
  /** The submission being changed, or null for a new one. */
  submission: HmrcSubmission | null
  today: CivilDate
  /** A new submission with no client given: the client is picked. */
  pickClient: boolean
  /** The client it is for: the one picked, given or the submission's own. */
  client: SubmissionClient | null
  onClient: (client: SubmissionClient | null) => void
  kind: HmrcSubmissionKind
  onKind: (kind: HmrcSubmissionKind) => void
  /** Focus the kind first: a new submission for a client given. */
  focusKind: boolean
  /** The kind is filed by tax year (Self Assessment and the like), not by period end. */
  byTaxYear: boolean
  /** The tax year or period end is required (any kind but Other). */
  periodRequired: boolean
  taxYear: string
  onTaxYear: (text: string) => void
  /** How to write the tax year, while what is typed doesn't read as one. */
  taxYearHint: string | undefined
  periodEnd: CivilDate | null
  onPeriodEnd: (date: CivilDate | null) => void
  /**
   * The client's open deadlines of the kind chosen, as choices for "The
   * deadline it files" (one whose period is still running listed disabled,
   * reading when it ends); null when none is offered (a submission being
   * changed, no client yet, or none open of that kind).
   */
  deadlineChoices: SelectOption<string>[] | null
  /** The deadline chosen, as the choice's value, or '' for none. */
  deadlineValue: string
  /** Choose a deadline (filling in its tax year or period end), or '' for none. */
  onDeadline: (value: string) => void
  submittedOn: CivilDate | null
  onSubmittedOn: (date: CivilDate | null) => void
  reference: string
  onReference: (text: string) => void
  outcome: SubmissionOutcome
  onOutcome: (outcome: SubmissionOutcome) => void
  /** Pence, or null for no amount. */
  amount: number | null
  onAmount: (pence: number | null) => void
  /** The amount as typed doesn't read, with the sentence why. */
  amountError: string | null
  onAmountValidity: (error: string | null) => void
  notes: string
  onNotes: (text: string) => void
  /** The dialog's own checks and main's refusal, by field. */
  errors: Record<string, string>
  /** A refusal that names no field. */
  problem: string | null
  problemId: string
  saving: boolean
  deleting: boolean
  /** Check the form, then save the submission. */
  submit: (e: FormEvent<HTMLFormElement>) => void
  /** Ask, then delete the submission open. */
  deleteSubmission: () => void
  onClose: () => void
  /** Close, unless the submission is saving. */
  dismiss: () => void
}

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

export function useSubmissionDialog({ submission: s, clientId, clientName, clientCode, onClose }: SubmissionDialogProps): SubmissionDialogState {
  const today = useToday()
  const [client, setClient] = useState<SubmissionClient | null>(s ? { id: s.client.id, name: s.client.name, code: s.client.code } : clientId && clientName && clientCode ? { id: clientId, name: clientName, code: clientCode } : null)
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
  const pickClient = !s && !clientId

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

  return {
    submission: s,
    today,
    pickClient,
    client,
    onClient: (c) => {
      setClient(c)
      setDeadlineId(null)
      clear('clientId')
    },
    kind,
    onKind: (k) => {
      setKind(k)
      setDeadlineId(null)
      clear('kind')
    },
    focusKind: !s && !!clientId,
    byTaxYear,
    periodRequired: kind !== 'other',
    taxYear,
    onTaxYear: (v) => {
      setTaxYear(v)
      clear('taxYear')
    },
    taxYearHint: taxYear.trim() && !normaliseTaxYear(taxYear) ? 'Write it like 2025-26.' : undefined,
    periodEnd,
    onPeriodEnd: (v) => {
      setPeriodEnd(v)
      clear('periodEnd')
    },
    deadlineChoices: !s && client && openForKind.length > 0 ? openForKind.map((d) => deadlineChoice(d, forClient.data?.today ?? today)) : null,
    deadlineValue: deadlineId === null ? '' : String(deadlineId),
    onDeadline: (v) => {
      const chosen = openForKind.find((d) => String(d.id) === v)
      setDeadlineId(v ? Number(v) : null)
      if (chosen) {
        if (byTaxYear && chosen.taxYear) setTaxYear(chosen.taxYear)
        if (!byTaxYear) setPeriodEnd(chosen.periodEnd)
      }
      clear('deadlineId')
    },
    submittedOn,
    onSubmittedOn: (v) => {
      setSubmittedOn(v)
      clear('submittedOn')
    },
    reference,
    onReference: (v) => {
      setReference(v)
      clear('reference')
    },
    outcome,
    onOutcome: setOutcome,
    amount,
    onAmount: setAmount,
    amountError,
    onAmountValidity: setAmountError,
    notes,
    onNotes: setNotes,
    errors,
    problem,
    problemId,
    saving: save.isPending,
    deleting: remove.isPending,
    submit,
    deleteSubmission: () => void del(),
    onClose,
    dismiss: () => {
      if (!save.isPending) onClose()
    }
  }
}
