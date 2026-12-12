/**
 * Onboarding gaps: state and actions for OnboardingGapsScreenView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * compliance domain.
 *
 * The channels:
 *  - `onboarding.gaps`: every current client still missing something it
 *    must have on file, the last list kept while it is read again;
 *  - `onboarding.recheck`: Recheck all clients, with its toast;
 *  - in useMarkDialog(), `onboarding.mark` (Provided, or Not needed with a
 *    reason) and `onboarding.unmark` (the toast's Undo).
 *
 * Every mutation invalidates through COMPLIANCE_QUERIES.
 *
 * useOnboardingGapsScreen() also holds the header's line, the requirement
 * chip, the search, the type of client, who looks after them (managers and
 * partners), the sort, the rows they leave in that order, Clear, Copy as
 * table, the gap being marked, and where a client's name and Open the
 * client list go, so the view never reaches the router.
 *
 *   const s = useOnboardingGapsScreen()
 *   <OnboardingGapsScreenView {...s} dialog={s.marking && <MarkDialog row={s.marking.row} gap={s.marking.gap} onClose={s.closeMark} />} />
 *
 *   <MarkDialogView {...useMarkDialog(row, gap, onClose)} />
 */
import { useMemo, useState, type FormEvent } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { GapClientRow, GapsWorklist, Requirement } from '@shared/contracts/compliance'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, type ClientType } from '@shared/domain/clients'
import { roleAtLeast } from '@shared/domain/roles'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatDateTime, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { copyTable } from '@renderer/lib/copy-table'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES } from './kit'

export type GapSort = 'name' | 'most' | 'code'

const SORTS: SelectOption<GapSort>[] = [
  { value: 'name', label: 'Name A–Z' },
  { value: 'most', label: 'Most gaps first' },
  { value: 'code', label: 'Client code' }
]
const TYPE_OPTIONS: SelectOption<ClientType>[] = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
/** A value for one cell of the copied table: no tabs or line breaks. */
const cell = (v: string): string => v.replace(/[\t\r\n]+/g, ' ')

/** A gap opened to be marked provided or waived. */
export interface GapMarking {
  row: GapClientRow
  gap: Requirement
}

export interface OnboardingGapsScreenState {
  /** The list as read (the last one kept while it is read again), or null until it is first read. */
  data: GapsWorklist | null
  /** Why the list couldn't be read, while nothing was read yet; null otherwise. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The header's line: how many gaps across how many clients, and when every client was last checked. */
  subtitle: string
  /** The requirement chip on, or null for All gaps. */
  requirement: string | null
  setRequirement: (key: string | null) => void
  search: string
  setSearch: (v: string) => void
  type: ClientType | ''
  setType: (v: ClientType | '') => void
  typeOptions: readonly SelectOption<ClientType>[]
  /** A person's id, 'none' for Nobody, or '' for anyone. */
  assignee: string
  setAssignee: (v: string) => void
  /** Who looks after them, for managers and partners (the people listed, then Nobody); null for anyone else. */
  assigneeOptions: readonly SelectOption<string>[] | null
  sort: GapSort
  setSort: (v: GapSort) => void
  sortOptions: readonly SelectOption<GapSort>[]
  /** The rows the chip, the search and the filters leave, in the order chosen. */
  visible: GapClientRow[]
  /** A chip, the search or a filter is on. */
  filtered: boolean
  /** Take off the chip, the search and the filters (the sort stays). */
  clear: () => void
  /** Copy the rows shown as a table. */
  copy: () => void
  rechecking: boolean
  /** Recheck all clients, with a toast saying how it went. */
  recheck: () => void
  /** The gap being marked, or null. */
  marking: GapMarking | null
  openMark: (row: GapClientRow, gap: Requirement) => void
  closeMark: () => void
  /** Go to a client's file. */
  openClient: (clientId: number) => void
  /** Go to the client list. */
  openClientList: () => void
}

export function useOnboardingGapsScreen(): OnboardingGapsScreenState {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const list = useApiQuery('onboarding.gaps', undefined, { placeholderData: keepPreviousData })
  const recheckGaps = useApiMutation('onboarding.recheck', { invalidates: COMPLIANCE_QUERIES })
  const [requirement, setRequirement] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [type, setType] = useState<ClientType | ''>('')
  const [assignee, setAssignee] = useState('')
  const [sort, setSort] = useState<GapSort>('name')
  const [marking, setMarking] = useState<GapMarking | null>(null)
  const query = useDebounced(search.trim().toLowerCase(), 150)
  const data = list.data ?? null

  const visible = useMemo(() => {
    const rows = (data?.rows ?? []).filter(
      (r) =>
        (!requirement || r.gaps.some((g) => g.key === requirement)) &&
        (!type || r.client.type === type) &&
        (!assignee || (assignee === 'none' ? r.assignee === null : String(r.assignee?.id) === assignee)) &&
        (!query || r.client.name.toLowerCase().includes(query) || r.client.code.toLowerCase().includes(query))
    )
    return [...rows].sort((a, b) =>
      sort === 'most'
        ? b.gaps.length - a.gaps.length || a.client.name.localeCompare(b.client.name, 'en-GB')
        : sort === 'code'
          ? a.client.code.localeCompare(b.client.code, 'en-GB', { numeric: true })
          : a.client.name.localeCompare(b.client.name, 'en-GB')
    )
  }, [data, requirement, type, assignee, query, sort])
  const filtered = requirement !== null || type !== '' || assignee !== '' || query !== ''
  const clear = (): void => {
    setRequirement(null)
    setType('')
    setAssignee('')
    setSearch('')
  }

  const copy = (): void => {
    const rows = [
      ['Client', 'Code', 'Type', 'Looked after by', 'Missing'],
      ...visible.map((r) => [cell(r.client.name), r.client.code, CLIENT_TYPE_LABELS[r.client.type], cell(r.assignee?.name ?? 'Nobody'), r.gaps.map((g) => g.label).join('; ')])
    ]
    // On a Mac the rows also go on the clipboard as an HTML table (P9.74t); the text is as before.
    void copyTable(rows.map((r) => r.join('\t')).join('\n'), rows, `${plural(visible.length, 'row')} as a table`)
  }

  const recheck = (): void =>
    recheckGaps.mutate(undefined, {
      onSuccess: (r) =>
        toast.success(`Checked ${plural(r.clientsChecked, 'client')} in ${(r.ms / 1000).toFixed(1)} seconds`, {
          description: r.marksSettled ? `${plural(r.marksSettled, 'mark')} made by hand ${r.marksSettled === 1 ? 'is' : 'are'} now covered by the record, so dropped.` : undefined
        }),
      onError: (e) => toast.error('The check didn’t finish', { description: e.message })
    })

  const checked = data?.checkedAt ? ` · last checked ${formatDateTime(data.checkedAt)}` : ''
  const subtitle = data
    ? data.totals.gaps === 0
      ? `Every current client has what they need on file${checked}`
      : `${plural(data.totals.gaps, 'gap')} across ${plural(data.totals.clientsWithGaps, 'client')}${checked}`
    : 'What each client still needs to provide'

  return {
    data,
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    subtitle,
    requirement,
    setRequirement,
    search,
    setSearch,
    type,
    setType,
    typeOptions: TYPE_OPTIONS,
    assignee,
    setAssignee,
    assigneeOptions: manager && data ? [...data.people.map((p) => ({ value: String(p.id), label: p.name })), { value: 'none', label: 'Nobody' }] : null,
    sort,
    setSort,
    sortOptions: SORTS,
    visible,
    filtered,
    clear,
    copy,
    rechecking: recheckGaps.isPending,
    recheck,
    marking,
    openMark: (row, gap) => setMarking({ row, gap }),
    closeMark: () => setMarking(null),
    openClient: (clientId) => navigate('clientFile', { clientId }),
    openClientList: () => navigate('clients')
  }
}

// ── Provided or waived ──────────────────────────────────────────────────────

export interface MarkDialogState {
  /** The gap being marked. */
  gap: Requirement
  /** The client it is for. */
  clientName: string
  /** Not needed was chosen: the reason box shows, with Back and Waive. */
  waive: boolean
  /** Not needed…: ask for the reason. */
  chooseWaive: () => void
  /** Back from the reason to the two choices. */
  back: () => void
  reason: string
  /** Type the reason (clearing the last problem). */
  setReason: (v: string) => void
  /** The reason is missing, or why the mark was refused, as given. */
  error: string | null
  saving: boolean
  /** Mark it provided, or waived with the reason while the reason box shows. */
  submit: (e: FormEvent<HTMLFormElement>) => void
  /** Cancel. */
  onClose: () => void
  /** Close, unless it is saving. */
  dismiss: () => void
}

export function useMarkDialog(row: { client: { id: number; name: string } }, gap: Requirement, onClose: () => void): MarkDialogState {
  const [waive, setWaive] = useState(false)
  const [reason, setReasonText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const mark = useApiMutation('onboarding.mark', { invalidates: COMPLIANCE_QUERIES })
  const unmark = useApiMutation('onboarding.unmark', { invalidates: COMPLIANCE_QUERIES })

  const send = (status: 'provided' | 'waived'): void => {
    if (status === 'waived' && !reason.trim()) {
      setError('Say why it isn’t needed, so the rest of the practice knows.')
      return
    }
    mark.mutate(
      { clientId: row.client.id, requirement: gap.key, status, reason: status === 'waived' ? reason.trim() : null },
      {
        onSuccess: () => {
          toast.success(status === 'provided' ? `${gap.label} marked provided` : `${gap.label} waived`, {
            description: row.client.name,
            action: { label: 'Undo', onClick: () => unmark.mutate({ clientId: row.client.id, requirement: gap.key }, { onError: (e) => toast.error('The mark couldn’t be taken back', { description: e.message }) }) }
          })
          onClose()
        },
        onError: (e) => setError(refusedField(e).message)
      }
    )
  }

  return {
    gap,
    clientName: row.client.name,
    waive,
    chooseWaive: () => setWaive(true),
    back: () => setWaive(false),
    reason,
    setReason: (v) => {
      setReasonText(v)
      setError(null)
    },
    error,
    saving: mark.isPending,
    submit: (e) => {
      e.preventDefault()
      send(waive ? 'waived' : 'provided')
    },
    onClose,
    dismiss: mark.isPending ? () => undefined : onClose
  }
}
