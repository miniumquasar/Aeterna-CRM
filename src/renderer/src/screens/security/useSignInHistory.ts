/**
 * Security → the sign-in history: state for SignInHistoryView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * analytics domain.
 *
 * useSignInHistory({ manager }) holds how far back to look (the last 30 days
 * at first), whose sign-ins (everyone's, or one person's, for partners and
 * managers; staff see their own) and whether only failed attempts show, and
 * reads `security.signIns` with them: at most SIGN_IN_LIMIT events, newest
 * first, the last list kept while another is read. It says when the sign-ins
 * couldn't be read and nothing was read before, with Try again, and when more
 * were there than were read. It changes nothing, so nothing is invalidated;
 * nothing it works out is worked out anywhere else, so nothing moves to
 * @shared/domain.
 *
 *   const history = useSignInHistory({ manager })
 *   <SignInHistoryView {...history} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { SIGN_IN_DAY_CHOICES, type SignInHistoryEvent } from '@shared/contracts/analytics'
import type { SelectOption } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'

/** The most sign-ins read at once. */
export const SIGN_IN_LIMIT = 300

/** How far back to look, as the drop-down holds it: '7', '30', '90' or '365'. */
export type SignInDays = `${number}`

const DAY_LABELS: Record<(typeof SIGN_IN_DAY_CHOICES)[number], string> = { 7: 'The last 7 days', 30: 'The last 30 days', 90: 'The last 90 days', 365: 'The last year' }

/** How far back to look: the periods the main process accepts, in words. */
export const SIGN_IN_DAY_OPTIONS: readonly SelectOption<SignInDays>[] = SIGN_IN_DAY_CHOICES.map((d) => ({ value: String(d) as SignInDays, label: DAY_LABELS[d] }))

export interface SignInHistoryProps {
  /** Partners and managers: everyone's sign-ins, the Who column and the person filter. */
  manager: boolean
}

/** The sign-ins couldn't be read, and nothing was read before. */
export interface SignInHistoryProblem {
  error: ApiCallError
  /** Try again. */
  retry: () => void
  retrying: boolean
}

export interface SignInHistoryState {
  /** Partners and managers: everyone's sign-ins, the Who column and the person filter. */
  manager: boolean
  days: SignInDays
  dayOptions: readonly SelectOption<SignInDays>[]
  chooseDays: (days: SignInDays) => void
  /** The person chosen, by id, or '' for everyone (partners and managers). */
  person: string
  /** The people with sign-ins in the period, for the person filter. */
  personOptions: SelectOption<string>[]
  choosePerson: (person: string) => void
  /** Only wrong passwords, unknown usernames and refused attempts. */
  failedOnly: boolean
  setFailedOnly: (failedOnly: boolean) => void
  /** Set when the sign-ins couldn't be read and nothing was read before; the table shows otherwise. */
  problem: SignInHistoryProblem | null
  /** Being read for the first time. */
  loading: boolean
  /** The sign-ins read, newest first. */
  events: SignInHistoryEvent[]
  /** More sign-ins were there than were read. */
  truncated: boolean
  /** How many are read at most, for the line under a truncated list. */
  limit: number
}

export function useSignInHistory({ manager }: SignInHistoryProps): SignInHistoryState {
  const [days, setDays] = useState<SignInDays>('30')
  const [failedOnly, setFailedOnly] = useState(false)
  const [person, setPerson] = useState('')
  const history = useApiQuery('security.signIns', { days: Number(days), failedOnly, userId: person ? Number(person) : null, limit: SIGN_IN_LIMIT }, { placeholderData: keepPreviousData })
  const data = history.data

  return {
    manager,
    days,
    dayOptions: SIGN_IN_DAY_OPTIONS,
    chooseDays: setDays,
    person,
    personOptions: (data?.people ?? []).map((p) => ({ value: String(p.id), label: p.name })),
    choosePerson: setPerson,
    failedOnly,
    setFailedOnly,
    problem: history.isError && !data ? { error: history.error, retry: () => void history.refetch(), retrying: history.isFetching } : null,
    loading: history.isPending,
    events: data?.events ?? [],
    truncated: data?.truncated ?? false,
    limit: SIGN_IN_LIMIT
  }
}
