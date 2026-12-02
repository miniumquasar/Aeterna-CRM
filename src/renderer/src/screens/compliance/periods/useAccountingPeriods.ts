/**
 * The Accounting periods card on the client file's Deadlines tab, and its
 * Change the accounting period… dialog (07 §36.7, *The screens*; 02_AppFlow
 * §13.10; C15.30): state and actions for AccountingPeriodsView.tsx and
 * ChangePeriodView.tsx, which draw what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the compliance domain.
 *
 * The card lists each period with its source (*Recorded*, *From a filing*,
 * *Worked out*, *Assumed shortened*) for everyone who may see the client.
 * Managers and partners change it: *Change the accounting period…* opens
 * the dialog in one of three modes (this period only; change the year end
 * from now on; the year end was recorded wrongly, change `correction`); an
 * assumed-shortened period (the plan problem `period_change_assumed`)
 * offers *Confirm as shortened* and *It was extended*, each opening the
 * dialog prefilled; a recorded period offers *Change…* and *Remove*.
 *
 * Companies House's notes (07 §36.7, *Companies House cross-check*;
 * C15.32b, C15.32d) are on the card for everyone who may see the client,
 * as main gives them with the list: only while its data is under 30 days
 * old, and never applied by themselves (OD-27 (a)). For a manager or
 * partner, `ch_period_differs` offers *Record Companies House's period*,
 * which opens the dialog prefilled from the note's `record` (origin
 * `companies_house`, its reason, the recorded period it changes, and the
 * year end from now on when it gives one) for a person to preview and
 * save; `ch_due_differs` offers *Use Companies House's date* when the note
 * names an open accounts row, which asks first and then makes the date an
 * override of that row through `deadlines.edit` with the note's reason
 * (Undo the override on the deadline puts the worked-out date back).
 *
 * The dialog asks for the period's first and last day, how it changed, the
 * AA01 notice date (required for a person's shortened or extended change),
 * the 7-day option (made up to a date within 7 days of the accounting
 * reference date, CA 2006 s390(3)), the day HMRC's notice to file was
 * served (optional, FA 1998 Sch 18 para 14(1)(d), P7.46b; the schema keeps
 * it on a period of account and on a Corporation Tax period alike) and, for
 * a partner, an exception to a limit of s392 with why. Then the preview:
 * checkAccountingPeriod()'s errors and warnings (the annual VAT warning
 * among them), the year end before and after, and the rows moved, given a
 * new date, added, brought back, retired, removed and noted; with the
 * reason and evidence, then the save. A change of the year end (the second
 * and third modes) sets the year end the period ends on: the accounting
 * reference date when the 7-day option is used, otherwise the last day.
 *
 * The channels:
 *  - `accountingPeriods.list`: the card's periods;
 *  - `accountingPeriods.preview`: what saving would do, run and rolled back
 *    by main, so it writes nothing;
 *  - `accountingPeriods.save`: the change, in one transaction;
 *  - `accountingPeriods.remove`: a recorded period removed, asked first;
 *  - `deadlines.edit`: Companies House's accounts due date as an override,
 *    asked first.
 *
 * Main decides; a refusal is shown as main gives it, on its field when it
 * names one (a refusal of a detail while the preview shows goes back to
 * the details). The save and the remove invalidate through
 * COMPLIANCE_QUERIES, CLIENT_QUERIES (the year end may change) and the
 * list; the override through COMPLIANCE_QUERIES and the list.
 *
 *   const s = useAccountingPeriods(clientId, { available: true })
 *   <AccountingPeriodsView {...s} />
 */
import { useId, useState, type FormEvent } from 'react'
import {
  CH_NOTE_ACTION_LABELS,
  type AccountingPeriodChange,
  type AccountingPeriodLimitException,
  type AccountingPeriodScope,
  type ListedPeriod,
  type PeriodChDueNote,
  type PeriodChNote,
  type PeriodChPeriodNote,
  type PeriodEffect,
  type PeriodInputOrigin,
  type PeriodList,
  type PeriodPreview,
  type PeriodPreviewInput
} from '@shared/contracts/compliance'
import { PERIOD_EXCEPTION_REASON_MISSING, PERIOD_REASON_MISSING } from '@shared/domain/accounting-periods'
import type { YearEnd } from '@shared/domain/clients'
import { addYears, type CivilDate } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import { roleAtLeast } from '@shared/domain/roles'
import { confirmAction, toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { useActor } from '@renderer/stores/session'
import { CLIENT_QUERIES, refusedField } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES } from '../kit'

const INVALIDATES: readonly Channel[] = [...COMPLIANCE_QUERIES, ...CLIENT_QUERIES, 'accountingPeriods.list']
/** Companies House's date as an override changes a deadline, and ends its note. */
const OVERRIDE_INVALIDATES: readonly Channel[] = [...COMPLIANCE_QUERIES, 'accountingPeriods.list']

/** The three ways of changing a period (07 §36.7, *The screens*). */
export const CHANGE_MODES = ['this_period', 'year_end', 'correction'] as const
export type ChangeMode = (typeof CHANGE_MODES)[number]

/** How the period changed, offered in each mode; the first is the default. */
export const MODE_CHANGES: Record<ChangeMode, readonly AccountingPeriodChange[]> = {
  this_period: ['one_off', 'shortened', 'extended', 'first', 'final'],
  year_end: ['shortened', 'extended'],
  correction: ['correction']
}

export type ChangeStep = 'details' | 'preview'

/** What the dialog opens with: a mode, and any values already known. */
export interface ChangePrefill {
  mode: ChangeMode
  /** The recorded period to change; left out, a new one is recorded. */
  id?: number | null
  scope?: AccountingPeriodScope
  startsOn?: CivilDate | null
  endsOn?: CivilDate | null
  change?: AccountingPeriodChange
  origin?: PeriodInputOrigin
  referenceDate?: CivilDate | null
  noticeOn?: CivilDate | null
  ctNoticeServedOn?: CivilDate | null
  limitException?: AccountingPeriodLimitException | null
  limitExceptionReason?: string | null
  reason?: string | null
  evidence?: string | null
}

export interface ChangePeriodState {
  /** The dialog is open. */
  open: boolean
  step: ChangeStep
  /** The client's name, once the list has come. */
  client: string
  /** The year end on the client's record (or Companies House's), for the wording; null for none. */
  yearEnd: YearEnd | null
  /** The recorded period being changed, or null for a new one. */
  editingId: number | null
  /** Who fixed the period: a person, or Companies House's period recorded as it is. */
  origin: PeriodInputOrigin
  mode: ChangeMode
  setMode: (v: ChangeMode) => void
  /** A period of account, or a Corporation Tax period only: chosen only for this period only. */
  scope: AccountingPeriodScope
  setScope: (v: AccountingPeriodScope) => void
  scopeChoice: boolean
  startsOn: CivilDate | null
  setStartsOn: (v: CivilDate | null) => void
  endsOn: CivilDate | null
  setEndsOn: (v: CivilDate | null) => void
  change: AccountingPeriodChange
  setChange: (v: AccountingPeriodChange) => void
  /** The changes offered in this mode. */
  changes: readonly AccountingPeriodChange[]
  /** The AA01 notice date is asked for (a shortened or extended change). */
  noticeShown: boolean
  /** ... and is required (a person's change). */
  noticeRequired: boolean
  noticeOn: CivilDate | null
  setNoticeOn: (v: CivilDate | null) => void
  /** The 7-day option: made up to a date within 7 days of the accounting reference date (CA 2006 s390(3)). */
  withinSevenDays: boolean
  setWithinSevenDays: (v: boolean) => void
  referenceDate: CivilDate | null
  setReferenceDate: (v: CivilDate | null) => void
  /** The year end the change sets (the second and third modes), from the reference date or the last day; null when it stays. */
  newYearEnd: YearEnd | null
  /** The day HMRC's notice to file was served (optional; P7.46b). */
  ctNoticeServedOn: CivilDate | null
  setCtNoticeServedOn: (v: CivilDate | null) => void
  /** A partner may record an exception to a limit of CA 2006 s392. */
  partner: boolean
  limitException: AccountingPeriodLimitException | null
  setLimitException: (v: AccountingPeriodLimitException | null) => void
  limitExceptionReason: string
  setLimitExceptionReason: (v: string) => void
  /** Required to save; asked for with the preview. */
  reason: string
  setReason: (v: string) => void
  evidence: string
  setEvidence: (v: string) => void
  /** The preview, once it has come. */
  preview: PeriodPreview | null
  previewing: boolean
  saving: boolean
  /** The preview has come and its check has no errors. */
  canSave: boolean
  /** A refusal on one field, by field name. */
  errors: Record<string, string>
  /** A refusal that belongs to no field, as main gave it. */
  problem: string | null
  problemId: string
  /** The details: ask for the preview. The preview: save. */
  submit: (e: FormEvent<HTMLFormElement>) => void
  /** Back from the preview to the details. */
  back: () => void
  /** Close, unless it is working. */
  dismiss: () => void
}

/** A Companies House note on the card, with its action (07 §36.7; C15.32d). */
export interface ChNoteState {
  /** Unique on the card. */
  key: string
  code: PeriodChNote['code']
  /** What differs, and what to do, as main gives it. */
  message: string
  /** *Record Companies House's period* or *Use Companies House's date*. */
  actionLabel: string
  /** The action is offered: to a manager or partner, and for the date only with an open accounts row to change. */
  offered: boolean
  /** Its date is being saved as an override. */
  acting: boolean
  /** Another note's date is being saved. */
  disabled: boolean
  /** The period: open the dialog prefilled. The date: ask, then make it an override. */
  act: () => void
}

export interface AccountingPeriodsState {
  /** The card is shown. */
  available: boolean
  /** The periods couldn't be loaded. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The client's periods, once they have come. */
  data: PeriodList | undefined
  /** Change the accounting period… and the row actions are offered (a manager or partner). */
  canChange: boolean
  /** Open the dialog with nothing filled in. */
  startChange: () => void
  /** An assumed-shortened period: open the dialog prefilled as shortened. */
  confirmShortened: (p: ListedPeriod) => void
  /** An assumed-shortened period: open the dialog prefilled as extended to the next year end. */
  itWasExtended: (p: ListedPeriod) => void
  /** A recorded period a person or Companies House fixed can be changed or removed (a stop's is undone with the stop). */
  editable: (p: ListedPeriod) => boolean
  changeRecorded: (p: ListedPeriod) => void
  removeRecorded: (p: ListedPeriod) => void
  /** The recorded period being removed, by id; null for none. */
  removing: number | null
  /** Companies House's notes on the periods and the accounts due date; empty while they agree, or while it supplies nothing fresh. */
  companiesHouse: ChNoteState[]
  dialog: ChangePeriodState
}

export interface AccountingPeriodsOptions {
  /** The card is offered (the client file's deadlines can be shown). Left out, true. */
  available?: boolean
}

/** The fields main may name; the rest are on the preview step. */
const DETAIL_FIELDS = ['scope', 'startsOn', 'endsOn', 'change', 'origin', 'referenceDate', 'noticeOn', 'ctNoticeServedOn', 'limitException', 'limitExceptionReason'] as const
const PREVIEW_FIELDS = ['reason', 'evidence'] as const

/** The year end a date falls on: its day and month. */
const yearEndOf = (date: CivilDate): YearEnd => ({ month: Number(date.slice(5, 7)), day: Number(date.slice(8, 10)) })

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/**
 * What *Record Companies House's period* opens the dialog with: the note's
 * period as main prefilled it, in the mode its change belongs to (a
 * correction in its own mode; a shortened or extended period that sets the
 * year end from now on in that mode; otherwise this period only).
 */
function companiesHousePrefill(r: PeriodChPeriodNote['record']): ChangePrefill {
  const mode: ChangeMode = r.change === 'correction' ? 'correction' : r.yearEnd && MODE_CHANGES.year_end.includes(r.change) ? 'year_end' : 'this_period'
  return {
    mode,
    id: r.id ?? null,
    scope: r.scope,
    startsOn: r.startsOn,
    endsOn: r.endsOn,
    change: r.change,
    origin: r.origin,
    referenceDate: r.referenceDate ?? null,
    noticeOn: r.noticeOn ?? null,
    ctNoticeServedOn: r.ctNoticeServedOn ?? null,
    reason: r.reason,
    evidence: r.evidence ?? null
  }
}

const chNoteKey = (n: PeriodChNote): string =>
  n.code === 'ch_period_differs' ? `${n.code}:${n.which}:${n.companiesHouse.startsOn}:${n.companiesHouse.endsOn}` : `${n.code}:${n.period.end}`

/** What a change did, in a sentence for its toast; undefined for nothing. */
function effectSentence(e: PeriodEffect): string | undefined {
  const parts = [
    e.moved.length ? `${count(e.moved.length, 'deadline')} moved` : null,
    e.redated.length ? `${count(e.redated.length, 'new due date')}` : null,
    e.added.length ? `${e.added.length} added` : null,
    e.revived.length ? `${e.revived.length} brought back` : null,
    e.retired.length ? `${e.retired.length} no longer apply` : null,
    e.removed.length ? `${e.removed.length} removed` : null,
    e.noted.length ? `${e.noted.length} to check (from the workbook or added by hand)` : null
  ].filter(Boolean)
  return parts.length ? `${parts.join(', ')}.` : undefined
}

export function useAccountingPeriods(clientId: number, { available = true }: AccountingPeriodsOptions = {}): AccountingPeriodsState {
  const role = useActor()?.role
  const manager = roleAtLeast(role, 'manager')
  const partner = roleAtLeast(role, 'partner')
  const problemId = useId()

  const q = useApiQuery('accountingPeriods.list', { clientId }, { enabled: available })
  const previewIt = useApiMutation('accountingPeriods.preview')
  const saveIt = useApiMutation('accountingPeriods.save', { invalidates: INVALIDATES })
  const removeIt = useApiMutation('accountingPeriods.remove', { invalidates: INVALIDATES })
  const overrideIt = useApiMutation('deadlines.edit', { invalidates: OVERRIDE_INVALIDATES })
  const working = previewIt.isPending || saveIt.isPending

  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<ChangeStep>('details')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [origin, setOrigin] = useState<PeriodInputOrigin>('person')
  const [mode, setModeRaw] = useState<ChangeMode>('this_period')
  const [scope, setScopeRaw] = useState<AccountingPeriodScope>('accounts')
  const [startsOn, setStartsOnRaw] = useState<CivilDate | null>(null)
  const [endsOn, setEndsOnRaw] = useState<CivilDate | null>(null)
  const [change, setChangeRaw] = useState<AccountingPeriodChange>('one_off')
  const [noticeOn, setNoticeOnRaw] = useState<CivilDate | null>(null)
  const [withinSevenDays, setWithinSevenDaysRaw] = useState(false)
  const [referenceDate, setReferenceDateRaw] = useState<CivilDate | null>(null)
  const [ctNoticeServedOn, setCtNoticeServedOnRaw] = useState<CivilDate | null>(null)
  const [limitException, setLimitExceptionRaw] = useState<AccountingPeriodLimitException | null>(null)
  const [limitExceptionReason, setLimitExceptionReasonRaw] = useState('')
  const [reason, setReasonRaw] = useState('')
  const [evidence, setEvidenceRaw] = useState('')
  const [preview, setPreview] = useState<PeriodPreview | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [removing, setRemoving] = useState<number | null>(null)
  const [overriding, setOverriding] = useState<number | null>(null)

  const fresh = (): void => {
    setErrors({})
    setProblem(null)
  }
  /** A changed detail makes the preview stale. */
  const changed =
    <T>(set: (v: T) => void) =>
    (v: T): void => {
      set(v)
      fresh()
      setPreview(null)
    }
  /** A changed reason or evidence keeps the preview. */
  const typed =
    (set: (v: string) => void) =>
    (v: string): void => {
      set(v)
      fresh()
    }

  const noticeShown = change === 'shortened' || change === 'extended'
  const noticeRequired = noticeShown && origin === 'person'
  const yearEndChanges = mode !== 'this_period'
  const endOfPattern = withinSevenDays && referenceDate ? referenceDate : endsOn
  const newYearEnd = yearEndChanges && endOfPattern ? yearEndOf(endOfPattern) : null

  const refused = (err: ApiCallError): void => {
    const f = refusedField(err)
    // The year end is worked out from the last day (or the reference date), so a refusal of it belongs there.
    const field = f.field === 'yearEnd' ? (withinSevenDays ? 'referenceDate' : 'endsOn') : f.field
    if (field && (DETAIL_FIELDS as readonly string[]).includes(field)) {
      setStep('details')
      setPreview(null)
      setErrors({ [field]: f.message })
    } else if (field && (PREVIEW_FIELDS as readonly string[]).includes(field)) setErrors({ [field]: f.message })
    else setProblem(f.message)
  }

  const close = (): void => {
    setOpen(false)
    setPreview(null)
  }

  /** What the details say before anything is sent: only what was left empty. */
  const missing = (): Record<string, string> => {
    const e: Record<string, string> = {}
    if (!startsOn) e.startsOn = 'Enter the first day of the period.'
    if (!endsOn) e.endsOn = 'Enter the last day of the period.'
    if (noticeRequired && !noticeOn) e.noticeOn = 'Enter the day the AA01 notice was given to Companies House: a shortened or extended period needs it.'
    if (withinSevenDays && !referenceDate) e.referenceDate = 'Enter the accounting reference date the period is made up to within 7 days of.'
    if (limitException && !limitExceptionReason.trim()) e.limitExceptionReason = PERIOD_EXCEPTION_REASON_MISSING
    return e
  }

  const input = (): PeriodPreviewInput => ({
    clientId,
    id: editingId,
    scope: yearEndChanges ? 'accounts' : scope,
    startsOn: startsOn!,
    endsOn: endsOn!,
    change,
    origin,
    referenceDate: withinSevenDays ? referenceDate : null,
    noticeOn: noticeShown ? noticeOn : null,
    ctNoticeServedOn,
    limitException: partner ? limitException : null,
    limitExceptionReason: partner && limitException ? limitExceptionReason.trim() : null,
    reason: reason.trim() || null,
    evidence: evidence.trim() || null,
    yearEnd: newYearEnd
  })

  const askPreview = (): void => {
    previewIt.mutate(input(), {
      onSuccess: (p) => {
        setPreview(p)
        setStep('preview')
      },
      onError: refused
    })
  }

  const doSave = (): void => {
    const why = reason.trim()
    if (!why) {
      setErrors({ reason: PERIOD_REASON_MISSING })
      return
    }
    saveIt.mutate(
      { ...input(), reason: why },
      {
        onSuccess: (r) => {
          toast.success(editingId === null ? 'The accounting period is recorded' : 'The accounting period is changed', { description: effectSentence(r) })
          close()
        },
        onError: refused
      }
    )
  }

  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    if (working) return
    if (step === 'preview' && preview) {
      if (preview.check.errors.length === 0) doSave()
      return
    }
    const empty = missing()
    if (Object.keys(empty).length > 0) {
      setErrors(empty)
      return
    }
    askPreview()
  }

  const openWith = (p: ChangePrefill): void => {
    const changes = MODE_CHANGES[p.mode]
    const c = p.change && changes.includes(p.change) ? p.change : changes[0]!
    setModeRaw(p.mode)
    setEditingId(p.id ?? null)
    setOrigin(p.origin ?? 'person')
    setScopeRaw(p.mode === 'this_period' ? (p.scope ?? 'accounts') : 'accounts')
    setStartsOnRaw(p.startsOn ?? null)
    setEndsOnRaw(p.endsOn ?? null)
    setChangeRaw(c)
    setNoticeOnRaw(p.noticeOn ?? null)
    setWithinSevenDaysRaw(!!p.referenceDate)
    setReferenceDateRaw(p.referenceDate ?? null)
    setCtNoticeServedOnRaw(p.ctNoticeServedOn ?? null)
    setLimitExceptionRaw(p.limitException ?? null)
    setLimitExceptionReasonRaw(p.limitExceptionReason ?? '')
    setReasonRaw(p.reason ?? '')
    setEvidenceRaw(p.evidence ?? '')
    setPreview(null)
    setStep('details')
    fresh()
    setOpen(true)
  }

  const editable = (p: ListedPeriod): boolean => p.source === 'recorded' && p.id !== null && (p.origin === 'person' || p.origin === 'companies_house')

  const removeRecorded = (p: ListedPeriod): void => {
    const id = p.id
    if (id === null || removeIt.isPending) return
    void (async () => {
      const ok = await confirmAction({
        title: 'Remove this accounting period?',
        body: `The period ${formatDate(p.startsOn, 'long')} to ${formatDate(p.endsOn, 'long')} is no longer recorded, and the deadlines are worked out again: rows it moved move back, and rows it retired come back. A year end it changed is put back if nothing has changed it since.`,
        confirmLabel: 'Remove the period',
        tone: 'danger'
      })
      if (!ok) return
      setRemoving(id)
      removeIt.mutate(
        { id },
        {
          onSuccess: (r) => toast.success('The accounting period is removed', { description: effectSentence(r) }),
          onError: (e) => toast.error('The accounting period couldn’t be removed', { description: refusedField(e).message }),
          onSettled: () => setRemoving(null)
        }
      )
    })()
  }

  /** *Use Companies House's date*: asked first, then the open accounts row's date as an override, with the note's reason. */
  const takeCompaniesHouseDate = (n: PeriodChDueNote): void => {
    const use = n.use
    if (!use || overrideIt.isPending) return
    void (async () => {
      const ok = await confirmAction({
        title: 'Use Companies House’s date?',
        body: `The accounts for the period ending ${formatDate(n.period.end, 'long')} become due on ${formatDate(use.dueDate, 'long')}, Companies House’s date, instead of ${formatDate(n.ours, 'long')}. The deadline is changed by hand with the reason “${use.why}” Undo the override on the deadline puts the worked-out date back.`,
        confirmLabel: 'Use Companies House’s date'
      })
      if (!ok) return
      setOverriding(use.id)
      overrideIt.mutate(
        { id: use.id, dueDate: use.dueDate, why: use.why },
        {
          onSuccess: (r) =>
            toast.success('Companies House’s date is used', { description: r.note ?? `${r.deadline.kindLabel}, ${r.deadline.period}: due ${formatDate(r.deadline.dueDate)}.` }),
          onError: (e) => toast.error('Companies House’s date couldn’t be used', { description: refusedField(e).message }),
          onSettled: () => setOverriding(null)
        }
      )
    })()
  }

  const list = q.data

  const companiesHouse = (list?.companiesHouse ?? []).map((n): ChNoteState => {
    const base = { key: chNoteKey(n), code: n.code, message: n.message, actionLabel: CH_NOTE_ACTION_LABELS[n.code] }
    if (n.code === 'ch_period_differs') return { ...base, offered: manager, acting: false, disabled: false, act: () => openWith(companiesHousePrefill(n.record)) }
    const id = n.use?.id ?? null
    return {
      ...base,
      offered: manager && id !== null,
      acting: id !== null && overriding === id,
      disabled: overriding !== null && overriding !== id,
      act: () => takeCompaniesHouseDate(n)
    }
  })

  return {
    available,
    problem: q.isError ? { error: q.error, retry: () => void q.refetch(), retrying: q.isFetching } : null,
    data: list,
    canChange: manager,
    startChange: () => openWith({ mode: 'this_period' }),
    confirmShortened: (p) => openWith({ mode: 'year_end', startsOn: p.startsOn, endsOn: p.endsOn, change: 'shortened' }),
    itWasExtended: (p) => openWith({ mode: 'year_end', startsOn: p.startsOn, endsOn: addYears(p.endsOn, 1, { monthEnd: 'keep' }), change: 'extended' }),
    editable,
    changeRecorded: (p) => {
      if (!editable(p)) return
      openWith({
        mode: p.change === 'correction' ? 'correction' : 'this_period',
        id: p.id,
        scope: p.scope,
        startsOn: p.startsOn,
        endsOn: p.endsOn,
        change: p.change ?? undefined,
        origin: p.origin === 'companies_house' ? 'companies_house' : 'person',
        referenceDate: p.referenceDate,
        noticeOn: p.noticeOn,
        ctNoticeServedOn: p.ctNoticeServedOn,
        limitException: p.limitException,
        limitExceptionReason: p.limitExceptionReason,
        reason: p.reason,
        evidence: p.evidence
      })
    },
    removeRecorded,
    removing,
    companiesHouse,

    dialog: {
      open,
      step,
      client: list?.client ?? '',
      yearEnd: list?.yearEnd ?? null,
      editingId,
      origin,
      mode,
      setMode: changed((m: ChangeMode) => {
        setModeRaw(m)
        if (!MODE_CHANGES[m].includes(change)) setChangeRaw(MODE_CHANGES[m][0]!)
        if (m !== 'this_period') setScopeRaw('accounts')
      }),
      scope: yearEndChanges ? 'accounts' : scope,
      setScope: changed(setScopeRaw),
      scopeChoice: !yearEndChanges,
      startsOn,
      setStartsOn: changed(setStartsOnRaw),
      endsOn,
      setEndsOn: changed(setEndsOnRaw),
      change,
      setChange: changed(setChangeRaw),
      changes: MODE_CHANGES[mode],
      noticeShown,
      noticeRequired,
      noticeOn,
      setNoticeOn: changed(setNoticeOnRaw),
      withinSevenDays,
      setWithinSevenDays: changed(setWithinSevenDaysRaw),
      referenceDate,
      setReferenceDate: changed(setReferenceDateRaw),
      newYearEnd,
      ctNoticeServedOn,
      setCtNoticeServedOn: changed(setCtNoticeServedOnRaw),
      partner,
      limitException,
      setLimitException: changed(setLimitExceptionRaw),
      limitExceptionReason,
      setLimitExceptionReason: changed(setLimitExceptionReasonRaw),
      reason,
      setReason: typed(setReasonRaw),
      evidence,
      setEvidence: typed(setEvidenceRaw),
      preview,
      previewing: previewIt.isPending,
      saving: saveIt.isPending,
      canSave: !!preview && preview.check.errors.length === 0,
      errors,
      problem,
      problemId,
      submit,
      back: () => {
        if (working) return
        setStep('details')
        fresh()
      },
      dismiss: () => {
        if (!working) close()
      }
    }
  }
}
