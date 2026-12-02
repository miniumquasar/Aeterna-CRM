/**
 * The AML screen's list: state and actions for AmlTabView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the aml
 * domain.
 *
 * The channel:
 *  - `aml.list`: every client with its AML standing, reviews overdue first,
 *    then due soon, then those with no check yet, with the counts for the
 *    tiles, the chips and who looks after them; read again as the search
 *    (settled for 150 ms), the chip, the risk, the person or which clients
 *    change, the last list kept while it is read again.
 *
 * The tab saves nothing itself: Record a check's dialog (AmlCheckDialog)
 * saves, and invalidates through AML_QUERIES.
 *
 * Also here: the search, the chip or tile on, the risk level, who looks
 * after them, which clients, their options, whether anything is filtered
 * and Clear, whether Record a check is open, and where a row and Open
 * Clients go, so the view never reaches the router.
 *
 *   const s = useAmlTab()
 *   <AmlTabView {...s} dialog={s.recording && <AmlCheckDialog check={null} client={null} onClose={s.closeRecord} />} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { AmlList, AmlListQuery } from '@shared/contracts/aml'
import { AML_LIST_FILTERS, AML_LIST_FILTER_LABELS, RISK_LEVELS, RISK_LEVEL_LABELS, type AmlListFilter, type RiskLevel } from '@shared/domain/aml'
import type { SegmentedOption, SelectOption } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'

/** Which clients the list holds: current ones, those the practice no longer acts for, or everyone. */
export type AmlListView = NonNullable<AmlListQuery['view']>

const VIEW_OPTIONS: SegmentedOption<AmlListView>[] = [
  { value: 'current', label: 'Current clients' },
  { value: 'no_longer', label: 'No longer clients' },
  { value: 'all', label: 'Everyone' }
]
const RISK_OPTIONS: SelectOption<RiskLevel>[] = RISK_LEVELS.map((r) => ({ value: r, label: `${RISK_LEVEL_LABELS[r]} risk` }))
/** The chips under the search: every filter but All, each with its label. */
const CHIPS: Array<{ filter: AmlListFilter; label: string }> = AML_LIST_FILTERS.filter((k) => k !== 'all').map((k) => ({ filter: k, label: AML_LIST_FILTER_LABELS[k] }))

export interface AmlTabState {
  /** The list as read (the last one kept while it is read again), or undefined until it is first read. */
  data: AmlList | undefined
  /** The list is being read for the first time. */
  loading: boolean
  /** Why the list couldn't be read, while nothing was read yet; null otherwise. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** There are no clients at all, and nothing is filtered: the tab says what to do first. */
  noClients: boolean
  search: string
  setSearch: (v: string) => void
  /** The chip (or tile) on, or 'all'. */
  filter: AmlListFilter
  /** Turn a chip or tile on, or off again when it is the one on. */
  toggleFilter: (f: AmlListFilter) => void
  /** The chips under the search, in order, with their labels. */
  chips: ReadonlyArray<{ filter: AmlListFilter; label: string }>
  /** The risk level chosen, or '' for any. */
  risk: RiskLevel | ''
  setRisk: (v: RiskLevel | '') => void
  riskOptions: readonly SelectOption<RiskLevel>[]
  /** 'me', 'unassigned', a person's id, or '' for anyone. */
  person: string
  setPerson: (v: string) => void
  /** My clients, Unassigned, then each person, with their counts once the list is read. */
  personOptions: readonly SelectOption<string>[]
  view: AmlListView
  setView: (v: AmlListView) => void
  viewOptions: readonly SegmentedOption<AmlListView>[]
  /** The search, a chip, a filter or a view other than Current clients is on. */
  filtered: boolean
  /** Take off the search, the chip and the filters, and go back to Current clients. */
  clear: () => void
  /** Record a check is open. */
  recording: boolean
  openRecord: () => void
  closeRecord: () => void
  /** Go to a client's AML tab. */
  openClient: (clientId: number) => void
  /** Go to the client list (the no-clients state's Open Clients). */
  openClients: () => void
}

export function useAmlTab(): AmlTabState {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<AmlListFilter>('all')
  const [risk, setRisk] = useState<RiskLevel | ''>('')
  const [person, setPerson] = useState('')
  const [view, setView] = useState<AmlListView>('current')
  const [recording, setRecording] = useState(false)
  const query = useDebounced(search.trim(), 150)
  const assignee = person === '' ? null : person === 'me' || person === 'unassigned' ? person : Number(person)
  const list = useApiQuery('aml.list', { search: query, filter, risk: risk || null, assignee, view }, { placeholderData: keepPreviousData })
  const data = list.data
  const filtered = query !== '' || filter !== 'all' || risk !== '' || person !== '' || view !== 'current'

  const clear = (): void => {
    setSearch('')
    setFilter('all')
    setRisk('')
    setPerson('')
    setView('current')
  }

  return {
    data,
    loading: list.isPending,
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    noClients: data !== undefined && data.total === 0 && !filtered,
    search,
    setSearch,
    filter,
    toggleFilter: (f) => setFilter((current) => (current === f ? 'all' : f)),
    chips: CHIPS,
    risk,
    setRisk,
    riskOptions: RISK_OPTIONS,
    person,
    setPerson,
    personOptions: [
      { value: 'me', label: `My clients${data ? ` (${formatCount(data.facets.mine)})` : ''}` },
      { value: 'unassigned', label: `Unassigned${data ? ` (${formatCount(data.facets.unassigned)})` : ''}` },
      ...(data?.facets.people ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${formatCount(p.count)})` }))
    ],
    view,
    setView,
    viewOptions: VIEW_OPTIONS,
    filtered,
    clear,
    recording,
    openRecord: () => setRecording(true),
    closeRecord: () => setRecording(false),
    openClient: (clientId) => navigate('clientFile', { clientId, tab: 'aml' }),
    openClients: () => navigate('clients')
  }
}
