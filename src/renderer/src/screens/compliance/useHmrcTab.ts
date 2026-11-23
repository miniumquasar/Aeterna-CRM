/**
 * The HMRC submissions log: state and actions for HmrcTabView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * compliance domain.
 *
 * The channel, read once: `hmrc.list` with the search (once typing pauses)
 * and the filters by kind, outcome, person and dates, keeping the rows last
 * read on screen while the next answer comes. The log saves nothing itself:
 * the submission dialog logs, edits and deletes, invalidating through
 * COMPLIANCE_QUERIES, so nothing invalidates here.
 *
 * Also here: the search and the five filters, whether any is set and the way
 * to clear them all; the people who have logged submissions, as the choices
 * for Submitted by; whether nothing is logged at all with no filter set; and
 * the submission dialog, open on a row to edit it or with none to log one.
 *
 *   const s = useHmrcTab()
 *   <HmrcTabView {...s} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { HmrcList, HmrcSubmission, HmrcSubmissionKind, SubmissionOutcome } from '@shared/contracts/compliance'
import type { CivilDate } from '@shared/domain/dates'
import type { SelectOption } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'

/** The log couldn't be read and nothing is shown yet, with its error and a way to ask again. */
export interface HmrcTabProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

/** The submission dialog, open on a submission to edit it, or with none to log one. */
export interface HmrcSubmissionDialog {
  submission: HmrcSubmission | null
}

export interface HmrcTabState {
  /** The search as typed. */
  search: string
  setSearch: (search: string) => void
  /** The kind of return, or '' for any. */
  kind: HmrcSubmissionKind | ''
  setKind: (kind: HmrcSubmissionKind | '') => void
  /** What HMRC said, or '' for any outcome. */
  outcome: SubmissionOutcome | ''
  setOutcome: (outcome: SubmissionOutcome | '') => void
  /** Who submitted it, as a person's id, or '' for anyone. */
  person: string
  setPerson: (person: string) => void
  /** The people who have logged submissions, as the choices for Submitted by; empty hides that filter. */
  personOptions: Array<SelectOption<string>>
  /** Submitted on or after, and on or before. */
  from: CivilDate | null
  setFrom: (from: CivilDate | null) => void
  to: CivilDate | null
  setTo: (to: CivilDate | null) => void
  /** A search (once typing pauses) or a filter is set. */
  filtered: boolean
  /** Clears the search and every filter. */
  clear: () => void
  /** The log as last read, kept while the next answer comes; undefined before the first. */
  list: HmrcList | undefined
  /** The first answer hasn't come yet. */
  loading: boolean
  /** More submissions match than the log shows. */
  capped: boolean
  /** The log couldn't be read and nothing is shown yet. */
  problem: HmrcTabProblem | null
  /** Nothing is logged at all, with no search or filter set: the tab's own empty state. */
  nothingLogged: boolean
  /** The submission dialog; null when shut. */
  dialog: HmrcSubmissionDialog | null
  /** Opens the submission dialog on a submission, or with null to log one. */
  openSubmission: (submission: HmrcSubmission | null) => void
  closeSubmission: () => void
}

export function useHmrcTab(): HmrcTabState {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<HmrcSubmissionKind | ''>('')
  const [outcome, setOutcome] = useState<SubmissionOutcome | ''>('')
  const [person, setPerson] = useState('')
  const [from, setFrom] = useState<CivilDate | null>(null)
  const [to, setTo] = useState<CivilDate | null>(null)
  const [dialog, setDialog] = useState<HmrcSubmissionDialog | null>(null)
  const query = useDebounced(search.trim(), 150)
  const list = useApiQuery('hmrc.list', { search: query, kind: kind || null, outcome: outcome || null, submittedBy: person ? Number(person) : null, from, to }, { placeholderData: keepPreviousData })
  const data = list.data
  const filtered = query !== '' || kind !== '' || outcome !== '' || person !== '' || from !== null || to !== null

  return {
    search,
    setSearch,
    kind,
    setKind,
    outcome,
    setOutcome,
    person,
    setPerson,
    personOptions: (data?.people ?? []).map((p) => ({ value: String(p.id), label: p.name })),
    from,
    setFrom,
    to,
    setTo,
    filtered,
    clear: () => {
      setSearch('')
      setKind('')
      setOutcome('')
      setPerson('')
      setFrom(null)
      setTo(null)
    },
    list: data,
    loading: list.isPending,
    capped: data !== undefined && data.total > data.rows.length,
    problem: list.isError && !data ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
    nothingLogged: data !== undefined && data.total === 0 && !filtered,
    dialog,
    openSubmission: (submission) => setDialog({ submission }),
    closeSubmission: () => setDialog(null)
  }
}
