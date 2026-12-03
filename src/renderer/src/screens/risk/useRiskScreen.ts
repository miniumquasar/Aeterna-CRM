/**
 * Risk: state and actions for RiskScreenView.tsx, which draws what this
 * returns (03_UI_Spec §7.1, OD-2 strict). Owned by the analytics domain.
 *
 * The channels:
 *  - `risk.report`: every live client the person may see (staff, their
 *    own), scored, with the counts by band, the reasons for the filter, the
 *    practice-wide gaps, the people for Whose clients and the sources that
 *    took part; a problem with Try again when it can't be worked out;
 *  - `risk.exportCsv`: Save as CSV…, with its toast saying how many clients
 *    were saved and where, or why it couldn't be. It changes nothing, so
 *    nothing is invalidated.
 *
 * Also here: the filters (band, whose, reason, the search, and the clients
 * with nothing found), narrowed through filterRisks() in words.ts; Clear;
 * the first hundred rows and Show all; the rows opened to every reason; How
 * the score works opened or closed; the header's line; and where each
 * reason, gap and client is dealt with, opened through navigate().
 *
 *   const s = useRiskScreen()
 *   <RiskScreenView {...s} />
 */
import { useMemo, useState } from 'react'
import type { ClientRisk, RiskBand, RiskReport, RiskTarget } from '@shared/contracts/analytics'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import type { RouteId } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { filterRisks, unchecked, type RiskWhose } from './words'

/** Rows drawn before Show all. */
const FIRST_ROWS = 100

/** A read that failed, with its error and a way to ask again. */
export interface RiskProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

/** What RiskScreenView draws, and what it calls back. */
export interface RiskScreenState {
  /** The report as last read, if any. */
  data: RiskReport | undefined
  /** The report couldn't be worked out and there is nothing to show. */
  problem: RiskProblem | null
  /** The person signed in is staff, so the list is their own clients. */
  staff: boolean
  /** The header's line. */
  subtitle: string
  /** Save as CSV…: saves the list through main's save dialog. */
  save: () => void
  /** A save is under way. */
  saving: boolean
  band: RiskBand | 'all'
  /** A tile: shows that band, or every band when it is already shown; Nothing found also shows those clients. */
  chooseBand: (b: RiskBand) => void
  whose: RiskWhose
  setWhose: (w: RiskWhose) => void
  /** Whose clients' choices: everyone's (or all mine, for staff), mine, nobody's yet, then each other person. */
  whoseOptions: SelectOption<RiskWhose>[]
  reason: string
  setReason: (r: string) => void
  /** Reason's choices: any reason, then each reason with how many clients it applies to. */
  reasonOptions: SelectOption<string>[]
  /** The search as typed. */
  search: string
  setSearch: (s: string) => void
  /** Clients with nothing found are listed too. */
  showClear: boolean
  setShowClear: (v: boolean) => void
  /** A band, whose, reason or search narrows the list. */
  filtered: boolean
  /** Takes the band, whose, reason and search off. */
  clear: () => void
  /** How many clients the filters leave. */
  matching: number
  /** The rows drawn: the first hundred, or all after Show all. */
  rows: ClientRisk[]
  /** More match than are drawn: Show all is offered. */
  more: boolean
  showAll: () => void
  /** The clients whose rows are opened to every reason. */
  expanded: ReadonlySet<number>
  /** Opens or closes a client's row. */
  toggle: (clientId: number) => void
  /** How the score works is opened. */
  howOpen: boolean
  toggleHow: () => void
  /** The parts of the app not checked yet on this copy, in words. */
  notChecked: string[]
  /** Opens where a reason or a practice-wide gap is dealt with. */
  open: (target: RiskTarget) => void
  /** Opens a client's file. */
  openClient: (clientId: number) => void
  /** Opens Clients. */
  openClients: () => void
}

export function useRiskScreen(): RiskScreenState {
  const actor = useActor()
  const report = useApiQuery('risk.report', undefined)
  const exportCsv = useApiMutation('risk.exportCsv')
  const [band, setBand] = useState<RiskBand | 'all'>('all')
  const [whose, setWhose] = useState<RiskWhose>('everyone')
  const [reason, setReason] = useState('all')
  const [search, setSearch] = useState('')
  const [showClear, setShowClear] = useState(false)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [all, setAll] = useState(false)
  const [howOpen, setHowOpen] = useState(false)
  const query = useDebounced(search.trim(), 150)
  const data = report.data
  const staff = actor?.role === 'staff'
  const me = actor?.id ?? null

  const shown = useMemo(() => (data ? filterRisks(data.rows, { band, whose, reason, search: query, me, showClear }) : []), [data, band, whose, reason, query, me, showClear])

  return {
    data,
    problem: report.isError && !data ? { error: report.error, retry: () => void report.refetch(), retrying: report.isFetching } : null,
    staff,
    subtitle: data ? (data.rows.length === 0 ? 'Every client scored from reasons that can each be checked and opened' : `${plural(data.rows.length, 'client')} scored · ${formatCount(data.counts.high)} high, ${formatCount(data.counts.medium)} medium`) : 'Clients ranked by risk, with the reasons',
    save: () =>
      exportCsv.mutate(undefined, {
        onSuccess: (r) => {
          if (r.saved) toast.success(`Saved ${plural(r.clients, 'client')} as CSV`, { description: r.path ?? undefined, durationMs: 9000 })
        },
        onError: (e) => toast.error('The risk list couldn’t be saved', { description: errorMessage(e) })
      }),
    saving: exportCsv.isPending,
    band,
    chooseBand: (b) => {
      setBand(band === b ? 'all' : b)
      if (b === 'clear') setShowClear(true)
    },
    whose,
    setWhose,
    whoseOptions: [
      { value: 'everyone', label: staff ? 'All my clients' : 'Everyone’s' },
      ...(staff ? [] : [{ value: 'mine' as RiskWhose, label: 'Mine' }, { value: 'unassigned' as RiskWhose, label: 'Nobody’s yet' }]),
      ...(data?.people ?? []).filter((p) => p.id !== actor?.id).map((p) => ({ value: `person:${p.id}` as RiskWhose, label: p.name }))
    ],
    reason,
    setReason,
    reasonOptions: [{ value: 'all', label: 'Any reason' }, ...(data?.reasons ?? []).map((r) => ({ value: r.code, label: `${r.label} (${formatCount(r.clients)})` }))],
    search,
    setSearch,
    showClear,
    setShowClear,
    filtered: band !== 'all' || whose !== 'everyone' || reason !== 'all' || query !== '',
    clear: () => {
      setBand('all')
      setWhose('everyone')
      setReason('all')
      setSearch('')
    },
    matching: shown.length,
    rows: all ? shown : shown.slice(0, FIRST_ROWS),
    more: !all && shown.length > FIRST_ROWS,
    showAll: () => setAll(true),
    expanded,
    toggle: (id) =>
      setExpanded((s) => {
        const next = new Set(s)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    howOpen,
    toggleHow: () => setHowOpen((v) => !v),
    notChecked: data ? unchecked(data.sources) : [],
    open: (t) => navigate(t.route as RouteId, t.params),
    openClient: (clientId) => navigate('clientFile', { clientId }),
    openClients: () => navigate('clients')
  }
}
