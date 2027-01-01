/**
 * One enquiry: state and actions for EnquiryScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the intake domain.
 *
 * The channels:
 *  - `enquiries.get`: the enquiry in the route, read only when one is
 *    chosen, and again when `enquiries.changed` names it, or names none.
 *    One that isn't there, or isn't the person's, is said calmly;
 *  - `enquiries.setStatus`: the step that comes next (with Undo), and
 *    opening a lost one again;
 *  - `enquiries.erase`: erases a lost one now, for a partner, after asking
 *    and after the password (withReauth()).
 *
 * Also here: which dialog is open (Change, Mark as lost, Convert to a
 * client), each drawn by the container from its own hook.
 *
 *   const s = useEnquiryScreen(params)
 *   <EnquiryScreenView {...s} timeline={…} files={…} dialog={…} />
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Enquiry } from '@shared/contracts/intake'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { ENQUIRY_STATUS_LABELS, isOpenEnquiry, nextEnquiryStatus, type OpenEnquiryStatus } from '@shared/domain/intake'
import { roleAtLeast } from '@shared/domain/roles'
import { writesLetters } from '@shared/files-and-messages'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { currentSwitches } from '@renderer/lib/switches'
import type { RouteParams } from '@renderer/navigation/routes'
import { useConfirm } from '@renderer/stores/confirm'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { toast } from '@renderer/stores/toast'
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

  /** It is still being worked on: it can be changed, moved on, lost and converted. */
  isOpen: boolean
  /** The step that comes next, or null when converting it does. */
  next: OpenEnquiryStatus | null
  /** Takes the step that comes next. */
  moveOn: () => void
  /** Opens a lost one again. */
  reopen: () => void
  moving: boolean
  /** A lost one, for a partner. */
  canErase: boolean
  erase: () => void
  erasing: boolean

  /** The dialog that is open. */
  asked: 'change' | 'lost' | 'convert' | null
  ask: (dialog: 'change' | 'lost' | 'convert') => void
  closeDialog: () => void
  /** Client folders are on, and the folder is still the enquiry's. */
  withFiles: boolean
  /** The app writes proposals, and they are still the enquiry's. */
  withLetters: boolean
}

export function useEnquiryScreen(params: RouteParams): EnquiryScreenState {
  const enquiryId = typeof params.enquiryId === 'number' && params.enquiryId > 0 ? params.enquiryId : null
  const read = useApiQuery('enquiries.get', { id: enquiryId ?? 0 }, { enabled: enquiryId !== null })
  const queryClient = useQueryClient()
  const role = useActor()?.role
  const confirm = useConfirm()
  const setStatus = useApiMutation('enquiries.setStatus', { invalidates: ENQUIRY_QUERIES })
  const removal = useApiMutation('enquiries.erase', { invalidates: ['enquiries.list'] })
  const [asked, setAsked] = useState<EnquiryScreenState['asked']>(null)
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

  // One erased or given to somebody else while it was open is gone from the screen too.
  const shown = problem ? null : enquiry
  const next = shown ? nextEnquiryStatus(shown.status) : null

  /** Moves it to an open status; the step just taken can be taken back. */
  const moveTo = (id: number, status: OpenEnquiryStatus, back: OpenEnquiryStatus | null): void =>
    setStatus.mutate(
      { id, status },
      {
        onSuccess: () => toast.success(`Moved to ${ENQUIRY_STATUS_LABELS[status]}`, back ? { action: { label: 'Undo', onClick: () => moveTo(id, back, null) } } : undefined),
        onError: (err) => toast.error('The enquiry couldn’t be moved', { description: err.message })
      }
    )

  const erase = async (): Promise<void> => {
    if (!shown) return
    const ok = await confirm({
      title: `Erase ${shown.name} now?`,
      body: 'Its details, its timeline and its folder, with every file in it, are erased for good. A backup made before still holds them until it is tidied away.',
      confirmLabel: 'Erase',
      tone: 'danger'
    })
    if (!ok) return
    try {
      await withReauth(() => removal.mutateAsync({ id: shown.id }), { action: 'erase an enquiry' })
      toast.success('The enquiry is erased')
      navigate('clients', { tab: 'enquiries' })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('The enquiry wasn’t erased', { description: errorMessage(err) })
    }
  }

  return {
    enquiryId,
    enquiry: shown,
    problem,
    today: todayInLondon(new Date()),
    openList: () => navigate('clients', { tab: 'enquiries' }),
    openClient: () => {
      if (enquiry?.client) navigate('clientFile', { clientId: enquiry.client.id })
    },
    isOpen: shown !== null && isOpenEnquiry(shown.status),
    next,
    moveOn: () => {
      if (shown && next && isOpenEnquiry(shown.status)) moveTo(shown.id, next, shown.status)
    },
    // Somebody has been in touch with it before, so it isn't new again.
    reopen: () => {
      if (shown) moveTo(shown.id, 'contacted', null)
    },
    moving: setStatus.isPending,
    canErase: shown?.status === 'lost' && roleAtLeast(role, 'partner'),
    erase: () => void erase(),
    erasing: removal.isPending,
    asked,
    ask: setAsked,
    closeDialog: () => setAsked(null),
    withFiles: currentSwitches().clientFolders && shown !== null && shown.status !== 'won',
    withLetters: writesLetters(currentSwitches()) && shown !== null && shown.status !== 'won'
  }
}
