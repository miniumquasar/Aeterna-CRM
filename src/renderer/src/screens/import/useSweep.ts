/**
 * The sweep (07 §6.4, OD-52): state and the calls for SweepDialog.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by
 * the import domain. Partners only (OD-19 (a)): the route asks for a
 * partner, and main refuses everyone else.
 *
 * The workbook brought hundreds of open periods long past their due date
 * that were never marked done. The dialog takes them one kind of deadline
 * at a time, through `deadlines.sweep`:
 *  - first, for every kind, a preview of everything already past due
 *    (`{ kind, olderThanDays: 0, action, preview: true }`, marking filed
 *    where the kind offers it, since that takes the periods kept as history
 *    too): a kind with nothing past due gets no row, only the count of such
 *    kinds;
 *  - then, for each kind shown, its own choices: "older than" (days, 365 to
 *    start with) and what to do, **Mark filed on the due date**, **Treat as
 *    history** or **Leave open** (the default: nothing changes until it is
 *    chosen), each counted live with a preview as they change (a short
 *    pause after typing). VAT returns and MTD updates offer only Treat as
 *    history and Leave open (OD-52: HMRC fills in the real filing dates once
 *    it is connected; main also leaves them open when filing for a client
 *    with a VAT number).
 * **Apply** asks first, with the totals ("Mark 97 accounts periods filed on
 * their due date and treat 140 confirmation statements as history?"), then
 * sweeps each kind chosen in turn, one call a kind; the toast carries what
 * was changed and what was left open. Success invalidates the deadlines,
 * the tiles' summary (the historic count), the data issues (a sweep
 * resolves the import issues pointing at its rows) and the previews, and
 * closes the dialog; a refusal part way says where it stopped and keeps
 * the dialog open. Sweeping is refused while AETERNA CRM is read-only
 * (P5.23), so Apply is a WriteButton.
 *
 *   const s = useSweep(onClose)
 *   if (s.body.state === 'ready') s.body.rows[0].setAction('historic')
 *   s.apply()
 */
import { useState } from 'react'
import { keepPreviousData, useQueries, useQueryClient } from '@tanstack/react-query'
import { SWEEP_LIMIT, type DeadlineKind, type SweepAction, type SweepDeadlinesInput, type SweepDeadlinesResult } from '@shared/contracts/compliance'
import { DEADLINE_KINDS, DEADLINE_KIND_INFO, doneWord } from '@shared/domain/deadlines'
import type { Channel } from '@shared/ipc/contract'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { apiQueryKey, call, errorMessage, useApiMutation } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { ISSUE_QUERIES } from '@renderer/screens/aml/kit'
import { COMPLIANCE_QUERIES } from '@renderer/screens/compliance/kit'

/** What a kind's periods are to have: one of the sweep's two actions, or nothing. */
export type SweepChoice = SweepAction | 'leave'

/** "Older than" to start with, in days. */
export const SWEEP_DEFAULT_DAYS = 365

/** The longest look-back main takes, in days (about 50 years; sweep.ts). */
const MAX_DAYS = 18_262

/** The kinds HMRC closes with the real received date once it is connected (OD-52): never marked filed by a sweep. */
const HMRC_CLOSES: ReadonlySet<DeadlineKind> = new Set<DeadlineKind>(['vat_return', 'mtd_update'])

/** How the counts and the question name a kind's periods: one, many. */
const NOUNS: Record<DeadlineKind, readonly [string, string]> = {
  accounts: ['accounts period', 'accounts periods'],
  ct600: ['Corporation Tax return', 'Corporation Tax returns'],
  ct_payment: ['Corporation Tax payment', 'Corporation Tax payments'],
  confirmation_statement: ['confirmation statement', 'confirmation statements'],
  vat_return: ['VAT return', 'VAT returns'],
  self_assessment: ['Self Assessment return', 'Self Assessment returns'],
  partnership_return: ['partnership return', 'partnership returns'],
  trust_return: ['trust and estate return', 'trust and estate returns'],
  payroll_year_end: ['payroll year end', 'payroll year ends'],
  p11d: ['P11D return', 'P11D returns'],
  cis_return: ['CIS monthly return', 'CIS monthly returns'],
  mtd_update: ['MTD quarterly update', 'MTD quarterly updates'],
  pension_redeclaration: ['auto-enrolment re-declaration', 'auto-enrolment re-declarations'],
  other: ['other deadline', 'other deadlines']
}

/** Every query a sweep changes: the deadlines, the tiles' historic count, the import issues it resolves, and its own previews. */
const SWEEP_QUERIES: readonly Channel[] = [...COMPLIANCE_QUERIES, 'import.heldSummary', ...ISSUE_QUERIES, 'deadlines.sweep']

/** The action a kind's own counts are taken with while it is left open: the widest it offers. */
const widest = (kind: DeadlineKind): SweepAction => (HMRC_CLOSES.has(kind) ? 'historic' : 'file_on_due_date')

/** '97 accounts periods', '1 VAT return'. */
const periods = (kind: DeadlineKind, n: number): string => plural(n, NOUNS[kind][0], NOUNS[kind][1])

const listWords = (items: readonly string[]): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** The days as typed, if a whole number main takes; otherwise null. */
function daysOf(typed: string): number | null {
  const t = typed.trim()
  if (!/^\d{1,5}$/.test(t)) return null
  const n = Number(t)
  return n <= MAX_DAYS ? n : null
}

const previewOf = (kind: DeadlineKind, olderThanDays: number, action: SweepAction): SweepDeadlinesInput => ({ kind, olderThanDays, action, preview: true })

/** What one kind is set to: the days as typed and the choice. */
interface KindChoice {
  days: string
  action: SweepChoice
}

const startingChoices = (): Record<DeadlineKind, KindChoice> =>
  Object.fromEntries(DEADLINE_KINDS.map((k) => [k, { days: String(SWEEP_DEFAULT_DAYS), action: 'leave' }])) as Record<DeadlineKind, KindChoice>

/** One kind of deadline with something past due: its choices and their live count. */
export interface SweepKindRow {
  kind: DeadlineKind
  /** 'Annual accounts'. */
  label: string
  /** 'filed', or 'paid' for a payment: the word Mark … on the due date takes. */
  done: 'filed' | 'paid'
  /** VAT returns and MTD updates: only Treat as history and Leave open (OD-52). */
  hmrcCloses: boolean
  /** Open periods of the kind already past due, at any age, that a sweep could take. */
  pastDue: number
  /** "Older than", as typed. */
  days: string
  setDays: (value: string) => void
  /** Why the days can't be taken, or null. */
  daysError: string | null
  action: SweepChoice
  setAction: (value: SweepChoice) => void
  /** The count for the days and choice is being taken. */
  counting: boolean
  /** The count for the days and choice, once taken: how many match, and how many would change. */
  count: SweepDeadlinesResult | null
  /** '97 to mark filed on the due date; 3 stay open', or 'Counting…'. */
  countLine: string
  /** The count couldn't be taken. */
  problem: { message: string; retry: () => void; retrying: boolean } | null
}

export type SweepBody =
  | { state: 'loading' }
  | { state: 'error'; error: unknown; retry: () => void; retrying: boolean }
  /** Nothing of any kind is past due: there is nothing to sweep. */
  | { state: 'none' }
  | {
      state: 'ready'
      /** The kinds with something past due, in DEADLINE_KINDS order. */
      rows: readonly SweepKindRow[]
      /** Kinds with nothing past due, which get no row. */
      quiet: number
    }

export interface SweepState {
  body: SweepBody
  /** '237 periods to change', 'Nothing chosen to change yet' or 'Counting…', beside Apply. */
  totalLine: string
  /** A refusal or a problem that belongs to no row (nothing chosen, the sweep stopped part way). */
  problem: string | null
  /** Asks with the totals, then sweeps each kind chosen. */
  apply: () => void
  applying: boolean
  /** Closes the dialog, unless the sweep is on its way. */
  close: () => void
}

/** The count's line for a kind, by its choice. */
function countLine(kind: DeadlineKind, days: number, action: SweepChoice, count: SweepDeadlinesResult): string {
  const older = `older than ${plural(days, 'day')}`
  if (count.matched === 0) return `None ${older}`
  if (action === 'leave') return `${formatCount(count.matched)} ${older}, left open`
  const left = count.matched - count.changed
  const does = action === 'historic' ? 'to treat as history' : `to mark ${doneWord(kind)} on the due date`
  const rest =
    left === 0
      ? ''
      : count.changed >= SWEEP_LIMIT
        ? `; ${formatCount(left)} more wait for another sweep (at most ${formatCount(SWEEP_LIMIT)} at once)`
        : `; ${formatCount(left)} stay open: their due date isn’t after the period’s end`
  return `${formatCount(count.changed)} ${older} ${does}${rest}`
}

/** "mark 97 accounts periods filed on their due date", "treat 140 confirmation statements as history". */
const askPart = (kind: DeadlineKind, action: SweepAction, n: number): string =>
  action === 'historic' ? `treat ${periods(kind, n)} as history` : `mark ${periods(kind, n)} ${doneWord(kind)} on ${n === 1 ? 'its' : 'their'} due date`

/** "97 accounts periods marked filed on their due date", "140 confirmation statements treated as history". */
const donePart = (kind: DeadlineKind, action: SweepAction, n: number): string =>
  action === 'historic' ? `${periods(kind, n)} treated as history` : `${periods(kind, n)} marked ${doneWord(kind)} on ${n === 1 ? 'its' : 'their'} due date`

/** One kind's sweep as asked, and what main did. */
interface Swept {
  kind: DeadlineKind
  action: SweepAction
  result: SweepDeadlinesResult
}

export function useSweep(onClose: () => void): SweepState {
  const [choices, setChoices] = useState<Record<DeadlineKind, KindChoice>>(startingChoices)
  const [problem, setProblem] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const settled = useDebounced(choices, 300)
  const confirm = useConfirm()
  const queryClient = useQueryClient()
  const sweep = useApiMutation('deadlines.sweep')

  const base = useQueries({
    queries: DEADLINE_KINDS.map((kind) => {
      const req = previewOf(kind, 0, widest(kind))
      return { queryKey: apiQueryKey('deadlines.sweep', req), queryFn: () => call('deadlines.sweep', req) }
    })
  })
  const shown = DEADLINE_KINDS.filter((_, i) => (base[i].data?.matched ?? 0) > 0)
  const counts = useQueries({
    queries: shown.map((kind) => {
      const c = settled[kind]
      const days = daysOf(c.days)
      const req = previewOf(kind, days ?? 0, c.action === 'leave' ? widest(kind) : c.action)
      return { queryKey: apiQueryKey('deadlines.sweep', req), queryFn: () => call('deadlines.sweep', req), enabled: days !== null, placeholderData: keepPreviousData }
    })
  })

  const change = (kind: DeadlineKind, next: Partial<KindChoice>): void => {
    setChoices((all) => ({ ...all, [kind]: { ...all[kind], ...next } }))
    setProblem(null)
  }

  const rows: SweepKindRow[] = shown.map((kind, i) => {
    const c = choices[kind]
    const q = counts[i]
    const days = daysOf(c.days)
    const fresh = settled[kind] === c
    const counting = days !== null && (!fresh || q.isPending || q.isPlaceholderData)
    const count = days !== null && fresh && q.data && !q.isPlaceholderData ? q.data : null
    return {
      kind,
      label: DEADLINE_KIND_INFO[kind].label,
      done: doneWord(kind),
      hmrcCloses: HMRC_CLOSES.has(kind),
      pastDue: base[DEADLINE_KINDS.indexOf(kind)].data?.matched ?? 0,
      days: c.days,
      setDays: (value) => change(kind, { days: value.replace(/[^\d]/g, '') }),
      daysError: days === null ? `Enter a whole number of days, from 0 to ${formatCount(MAX_DAYS)}.` : null,
      action: c.action,
      setAction: (value) => change(kind, { action: value }),
      counting,
      count,
      countLine: count && days !== null ? countLine(kind, days, c.action, count) : counting ? 'Counting…' : '',
      problem: q.isError && fresh && days !== null ? { message: errorMessage(q.error), retry: () => void q.refetch(), retrying: q.isFetching } : null
    }
  })

  const failed = base.find((q) => q.isError)
  const body: SweepBody = base.some((q) => q.isPending)
    ? { state: 'loading' }
    : failed
      ? { state: 'error', error: failed.error, retry: () => base.filter((q) => q.isError).forEach((q) => void q.refetch()), retrying: base.some((q) => q.isFetching) }
      : rows.length === 0
        ? { state: 'none' }
        : { state: 'ready', rows, quiet: DEADLINE_KINDS.length - rows.length }

  const chosen = rows.filter((r) => r.action !== 'leave')
  const counting = chosen.some((r) => r.counting)
  const total = chosen.reduce((n, r) => n + (r.count?.changed ?? 0), 0)
  const totalLine = chosen.length === 0 ? 'Nothing chosen to change yet' : counting ? 'Counting…' : total === 0 ? 'Nothing to change' : `${plural(total, 'period')} to change`

  const apply = async (): Promise<void> => {
    if (applying || body.state !== 'ready') return
    setProblem(null)
    if (chosen.length === 0) return setProblem('Choose Mark filed on the due date or Treat as history for at least one kind.')
    const wrong = chosen.find((r) => r.daysError)
    if (wrong) return setProblem(`Correct the days for ${wrong.label} first.`)
    if (counting) return setProblem('Wait for the counts to be taken, then apply.')
    const blocked = chosen.find((r) => r.problem)
    if (blocked) return setProblem(`The ${blocked.label} couldn’t be counted; try its count again first.`)
    const plan = chosen.flatMap((r) =>
      r.count && r.count.changed > 0 && r.action !== 'leave' ? [{ kind: r.kind, action: r.action, olderThanDays: daysOf(r.days) ?? 0, n: r.count.changed }] : []
    )
    if (plan.length === 0) return setProblem('Nothing the choices cover would change: every period they take is left open.')
    const yes = await confirm({
      title: `${upperFirst(listWords(plan.map((p) => askPart(p.kind, p.action, p.n))))}?`,
      body: 'Each change is recorded in the audit log, and the import issues that point at a swept period are resolved. A period marked filed can be reopened, and one treated as history made live work again, from the client’s file.',
      confirmLabel: 'Sweep'
    })
    if (!yes) return

    setApplying(true)
    const swept: Swept[] = []
    let stopped: { kind: DeadlineKind; error: unknown } | null = null
    for (const p of plan) {
      try {
        swept.push({ kind: p.kind, action: p.action, result: await sweep.mutateAsync({ kind: p.kind, olderThanDays: p.olderThanDays, action: p.action }) })
      } catch (error) {
        stopped = { kind: p.kind, error }
        break
      }
    }
    await Promise.all(SWEEP_QUERIES.map((c) => queryClient.invalidateQueries({ queryKey: [c] })))
    setApplying(false)

    const changed = swept.reduce((n, s) => n + s.result.changed, 0)
    const leftOpen = swept.reduce((n, s) => n + s.result.matched - s.result.changed, 0)
    const did = swept.filter((s) => s.result.changed > 0).map((s) => donePart(s.kind, s.action, s.result.changed))
    const left = leftOpen > 0 ? ` ${upperFirst(plural(leftOpen, 'period'))} left open.` : ''
    if (changed > 0) toast.success(`Swept ${plural(changed, 'old open period')}`, { description: `${upperFirst(listWords(did))}.${left}` })
    else if (swept.length > 0) toast.info('Nothing was swept', { description: `The periods chosen had been dealt with already.${left}` })
    if (stopped) {
      const where = DEADLINE_KIND_INFO[stopped.kind].label
      toast.error(`The sweep stopped at ${where}`, { description: errorMessage(stopped.error) })
      setProblem(`The sweep stopped at ${where}: ${errorMessage(stopped.error)} The kinds before it were swept; the counts show what is left.`)
      return
    }
    onClose()
  }

  return {
    body,
    totalLine,
    problem,
    apply: () => void apply(),
    applying,
    close: () => {
      if (!applying) onClose()
    }
  }
}
