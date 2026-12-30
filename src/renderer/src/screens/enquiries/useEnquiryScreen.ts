/**
 * One enquiry: state and actions for EnquiryScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the intake domain.
 *
 * The channel:
 *  - `enquiries.get`: the enquiry in the route, read only when one is
 *    chosen, and again when `enquiries.changed` names it, or names none.
 *    One that isn't there, or isn't the person's, is said calmly.
 *
 *   <EnquiryScreenView {...useEnquiryScreen(params)} />
 */
import { useQueryClient } from '@tanstack/react-query'
import type { Enquiry } from '@shared/contracts/intake'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { ENQUIRY_QUERIES } from './enquiriesKit'

/** Why the enquiry couldn't be read: it isn't there, it is somebody else's, or another problem, which can be tried again. */
export type EnquiryProblem = { kind: 'not_found' | 'forbidden' } | { kind: 'other'; error: ApiCallError; retry: () => void; retrying: boolean }

export interface EnquiryScreenState {
  /** The enquiry chosen in the route, or null: the way to the list. */
  enquiryId: number | null
  /** The enquiry, once read. */
  enquiry: Enquiry | null
  problem: EnquiryProblem | null
  today: CivilDate
  /** All enquiries. */
  openList: () => void
  /** The client a won one became. */
  openClient: () => void
}

export function useEnquiryScreen(params: RouteParams): EnquiryScreenState {
  const enquiryId = typeof params.enquiryId === 'number' && params.enquiryId > 0 ? params.enquiryId : null
  const read = useApiQuery('enquiries.get', { id: enquiryId ?? 0 }, { enabled: enquiryId !== null })
  const queryClient = useQueryClient()
  useApiEvent('enquiries.changed', (changed) => {
    if (changed.enquiryId !== null && changed.enquiryId !== enquiryId) return
    for (const channel of ENQUIRY_QUERIES) void queryClient.invalidateQueries({ queryKey: [channel] })
  })

  const enquiry = read.data ?? null
  const code = read.error?.code
  const problem: EnquiryProblem | null = !read.isError
    ? null
    : code === 'not_found' || code === 'forbidden'
      ? { kind: code }
      : { kind: 'other', error: read.error, retry: () => void read.refetch(), retrying: read.isFetching }

  return {
    enquiryId,
    // One erased or given to somebody else while it was open is gone from the screen too.
    enquiry: problem ? null : enquiry,
    problem,
    today: todayInLondon(new Date()),
    openList: () => navigate('clients', { tab: 'enquiries' }),
    openClient: () => {
      if (enquiry?.client) navigate('clientFile', { clientId: enquiry.client.id })
    }
  }
}
