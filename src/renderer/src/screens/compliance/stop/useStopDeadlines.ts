/**
 * Stop deadlines… on the client file's Deadlines tab (07 §36.5;
 * 02_AppFlow §13.9): state and actions for StopDeadlinesView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Managers and
 * partners only. Owned by the compliance domain.
 *
 * The flow: which fact is recorded (the business ceased, trading stopped,
 * or both, each with its own date), then the preview, then the stop; and
 * Undo, on the banner and on the toast after stopping.
 *
 * Companies House's cessation date (07 §36.5, C15.32c, C15.32d): for a
 * company or LLP, the preview gives `suggestedCeasedOn` while Companies
 * House's data is fresh. It is offered, never applied (OD-27 (a)): when it
 * isn't the date the business ceased in the form, *Use Companies House's
 * date* fills it in (a trading stop alone becomes both) and goes back to
 * the first step, for a person to check it and preview again. The
 * suggestion stays with the dialog until it closes.
 *
 * The client edit dialog's offer on Ceased or Dissolved (07 §36.5, C15.30a)
 * arrives with `stop: 'facts'` in the client file's route: the dialog is
 * open at its first step while the route asks, for a manager or partner
 * and not while read-only (as the route's `edit` param), and closing it
 * takes the param out of the route, so Back doesn't open it again.
 *
 * The channels:
 *  - `deadlines.previewStop`: what the stop would do, written and rolled
 *    back by main, so it writes nothing;
 *  - `deadlines.stop`: the stop, in one transaction, with the imported and
 *    manual rows a person marked not needed (the others are kept) and the
 *    status change, offered only when the date is today or earlier;
 *  - `deadlines.undoStop`: undoes the latest stop; a refusal ("{client} is
 *    now {status}; change the status first or keep the stop") is shown as
 *    main gives it. The rows the stop marked not needed are then offered
 *    for reopening, through the compliance kit's reopen.
 *
 * Main decides; a refusal is shown as main gives it, on its field when it
 * names one. The stop and its undo invalidate through COMPLIANCE_QUERIES
 * and CLIENT_QUERIES (the stop may change the client's status).
 *
 *   const s = useStopDeadlines(clientId, { available, stoppedOn, tradingStoppedOn })
 *   <StopDeadlinesView {...s} />
 */
import { useId, useState, type FormEvent } from 'react'
import type { StopFact, StopPreview, StopRow, StopStatus } from '@shared/contracts/compliance'
import type { CivilDate } from '@shared/domain/dates'
import { roleAtLeast } from '@shared/domain/roles'
import { toast } from '@renderer/components/ui'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { useApiMutation, type ApiCallError } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { navigate, useRoute } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { CLIENT_QUERIES, refusedField } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES, useDeadlineActions } from '../kit'

const INVALIDATES = [...COMPLIANCE_QUERIES, ...CLIENT_QUERIES]

/** The status choice that leaves the client's status as it is. */
export const STATUS_UNCHANGED = 'unchanged'
export type StopStatusChoice = StopStatus | typeof STATUS_UNCHANGED

export type StopStep = 'facts' | 'preview'

export interface StopDeadlinesState {
  /** Stop deadlines… is offered: the deadlines have loaded, the client is not a former client, and the person is a manager or partner. */
  available: boolean
  /** The stop recorded on the client, for the banner "Deadlines stopped from {date}"; null when none is. */
  stopped: { from: CivilDate; ceasedOn: CivilDate | null; tradingStoppedOn: CivilDate | null } | null
  /** Undo is offered on the banner (a manager or partner). */
  canUndo: boolean
  undoing: boolean
  undo: () => void
  /** After an undo: the rows the stop had marked not needed, offered for reopening. */
  reopenRows: StopRow[]
  reopening: boolean
  reopen: (row: StopRow) => void
  dismissReopen: () => void

  /** The dialog is open. */
  open: boolean
  step: StopStep
  fact: StopFact
  setFact: (v: StopFact) => void
  ceasedOn: CivilDate | null
  setCeasedOn: (v: CivilDate | null) => void
  tradingCeasedOn: CivilDate | null
  setTradingCeasedOn: (v: CivilDate | null) => void
  /** The preview, once it has come. */
  preview: StopPreview | null
  previewing: boolean
  /**
   * Companies House's cessation date from the last preview, for a person to
   * confirm (never applied by itself); `filledIn` once it is the date the
   * business ceased in the form. Null when Companies House gives none.
   */
  suggestion: { ceasedOn: CivilDate; filledIn: boolean } | null
  /** Use Companies House's date: the date the business ceased becomes it (a trading stop alone becomes both), back at the first step. */
  takeSuggestion: () => void
  /** Of the preview's imported and manual rows, the ids marked not needed; the others are kept. */
  notNeeded: ReadonlySet<number>
  setNotNeeded: (id: number, notNeeded: boolean) => void
  /** The status change, offered only when the preview says the date is today or earlier. */
  status: StopStatusChoice
  setStatus: (v: StopStatusChoice) => void
  /** A refusal on one field, by field name. */
  errors: Record<string, string>
  /** A refusal that belongs to no field, as main gave it. */
  problem: string | null
  problemId: string
  stopping: boolean
  /** Open the dialog at its first step. */
  start: () => void
  /** The first step: ask for the preview. The second: stop. */
  submit: (e: FormEvent<HTMLFormElement>) => void
  /** Back from the preview to the facts. */
  back: () => void
  /** Close, unless it is working. */
  dismiss: () => void
}

const FIELDS = ['fact', 'ceasedOn', 'tradingCeasedOn', 'notNeeded', 'status'] as const

export interface StopDeadlinesOptions {
  /** The deadlines have loaded and the client is not a former client. */
  available: boolean
  stoppedOn: CivilDate | null
  tradingStoppedOn: CivilDate | null
}

export function useStopDeadlines(clientId: number, { available, stoppedOn, tradingStoppedOn }: StopDeadlinesOptions): StopDeadlinesState {
  const manager = roleAtLeast(useActor()?.role, 'manager')
  const readOnly = useReadOnly().readOnly
  const route = useRoute()
  /** The edit dialog's offer asks for the dialog at its first step. */
  const asked = route.id === 'clientFile' && route.params.stop === 'facts'
  const problemId = useId()
  const actions = useDeadlineActions()

  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<StopStep>('facts')
  const [fact, setFactRaw] = useState<StopFact>('ceased')
  const [ceasedOn, setCeasedOnRaw] = useState<CivilDate | null>(null)
  const [tradingCeasedOn, setTradingCeasedOnRaw] = useState<CivilDate | null>(null)
  const [preview, setPreview] = useState<StopPreview | null>(null)
  const [suggested, setSuggested] = useState<CivilDate | null>(null)
  const [notNeeded, setNotNeededRaw] = useState<ReadonlySet<number>>(new Set())
  const [status, setStatusRaw] = useState<StopStatusChoice>(STATUS_UNCHANGED)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [reopenRows, setReopenRows] = useState<StopRow[]>([])

  const previewStop = useApiMutation('deadlines.previewStop')
  const stopIt = useApiMutation('deadlines.stop', { invalidates: INVALIDATES })
  const undoIt = useApiMutation('deadlines.undoStop', { invalidates: INVALIDATES })
  const working = previewStop.isPending || stopIt.isPending

  const fresh = (): void => {
    setErrors({})
    setProblem(null)
  }
  /** A changed fact or date makes the preview stale. */
  const changed =
    <T>(set: (v: T) => void) =>
    (v: T): void => {
      set(v)
      fresh()
      setPreview(null)
    }

  const refused = (err: ApiCallError): void => {
    const f = refusedField(err)
    if (f.field && (FIELDS as readonly string[]).includes(f.field)) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }

  /** Back to the first step with nothing filled in. */
  const reset = (): void => {
    setStep('facts')
    setFactRaw('ceased')
    setCeasedOnRaw(null)
    setTradingCeasedOnRaw(null)
    setPreview(null)
    setSuggested(null)
    setNotNeededRaw(new Set())
    setStatusRaw(STATUS_UNCHANGED)
    fresh()
  }

  const close = (): void => {
    setOpen(false)
    reset()
    if (!asked) return
    // Out of the route, replaced, so Back doesn't open the dialog again.
    const { stop: _stop, ...rest } = route.params
    navigate('clientFile', rest, { replace: true })
  }

  /** What the form says before anything is sent: only the dates left empty. */
  const missing = (): Record<string, string> => {
    const e: Record<string, string> = {}
    if (fact !== 'trading' && !ceasedOn) e.ceasedOn = 'Enter the date the business ceased.'
    if (fact !== 'ceased' && !tradingCeasedOn) e.tradingCeasedOn = 'Enter the date trading stopped.'
    return e
  }

  const dates = {
    ...(fact !== 'trading' ? { ceasedOn } : {}),
    ...(fact !== 'ceased' ? { tradingCeasedOn } : {})
  }

  const askPreview = (): void => {
    previewStop.mutate(
      { clientId, fact, ...dates },
      {
        onSuccess: (p) => {
          setPreview(p)
          setSuggested(p.suggestedCeasedOn ?? null)
          setNotNeededRaw(new Set())
          setStatusRaw(STATUS_UNCHANGED)
          setStep('preview')
        },
        onError: refused
      }
    )
  }

  const undo = (): void => {
    if (undoIt.isPending) return
    undoIt.mutate(
      { clientId },
      {
        onSuccess: (r) => {
          const back = r.revived.length + r.remade
          toast.success('The stop is undone', {
            description: [back ? `${back} deadline${back === 1 ? '' : 's'} back on the list.` : null, r.reopen.length ? `${r.reopen.length} marked not needed by the stop can be reopened.` : null]
              .filter(Boolean)
              .join(' ') || undefined
          })
          setReopenRows(r.reopen)
        },
        onError: (e) => toast.error('The stop couldn’t be undone', { description: refusedField(e).message })
      }
    )
  }

  const doStop = (p: StopPreview): void => {
    stopIt.mutate(
      {
        clientId,
        fact: p.fact,
        ...(p.ceasedOn ? { ceasedOn: p.ceasedOn } : {}),
        ...(p.tradingCeasedOn ? { tradingCeasedOn: p.tradingCeasedOn } : {}),
        notNeeded: p.choose.filter((r) => notNeeded.has(r.id)).map((r) => r.id),
        status: p.statusOffered && status !== STATUS_UNCHANGED ? status : null
      },
      {
        onSuccess: (r) => {
          const gone = r.removed.length + r.retired.length
          toast.success(`Deadlines stopped from ${formatDate(r.from, 'long')}`, {
            description: [gone ? `${gone} deadline${gone === 1 ? '' : 's'} no longer apply.` : null, r.notNeeded.length ? `${r.notNeeded.length} marked not needed.` : null]
              .filter(Boolean)
              .join(' ') || undefined,
            action: { label: 'Undo', onClick: undo }
          })
          setReopenRows([])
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
      doStop(preview)
      return
    }
    const empty = missing()
    if (Object.keys(empty).length > 0) {
      setErrors(empty)
      return
    }
    askPreview()
  }

  /** Companies House's date as the date the business ceased, back at the first step to check and preview; nothing is sent. */
  const takeSuggestion = (): void => {
    if (!suggested || working) return
    if (fact === 'trading') setFactRaw('both')
    setCeasedOnRaw(suggested)
    setPreview(null)
    setStep('facts')
    fresh()
  }

  const from = stoppedOn ?? tradingStoppedOn
  const offered = available && manager

  return {
    available: offered,
    stopped: from ? { from, ceasedOn: stoppedOn, tradingStoppedOn } : null,
    canUndo: manager,
    undoing: undoIt.isPending,
    undo,
    reopenRows,
    reopening: actions.reopening,
    reopen: (row) => {
      actions.reopen({ id: row.id, kindLabel: row.label })
      setReopenRows((rows) => rows.filter((r) => r.id !== row.id))
    },
    dismissReopen: () => setReopenRows([]),

    open: open || (asked && offered && !readOnly),
    step,
    fact,
    setFact: changed(setFactRaw),
    ceasedOn,
    setCeasedOn: changed(setCeasedOnRaw),
    tradingCeasedOn,
    setTradingCeasedOn: changed(setTradingCeasedOnRaw),
    preview,
    previewing: previewStop.isPending,
    suggestion: suggested ? { ceasedOn: suggested, filledIn: fact !== 'trading' && ceasedOn === suggested } : null,
    takeSuggestion,
    notNeeded,
    setNotNeeded: (id, yes) => {
      setNotNeededRaw((s) => {
        const next = new Set(s)
        if (yes) next.add(id)
        else next.delete(id)
        return next
      })
      fresh()
    },
    status,
    setStatus: (v) => {
      setStatusRaw(v)
      fresh()
    },
    errors,
    problem,
    problemId,
    stopping: stopIt.isPending,
    start: () => {
      reset()
      setOpen(true)
    },
    submit,
    back: () => {
      if (working) return
      setStep('facts')
      fresh()
    },
    dismiss: () => {
      if (!working) close()
    }
  }
}
